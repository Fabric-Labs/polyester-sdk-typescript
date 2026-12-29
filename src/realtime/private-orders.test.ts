import { create, fromBinary, toBinary, type MessageInitShape } from "@bufbuild/protobuf";
import { BinaryWriter, WireType } from "@bufbuild/protobuf/wire";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OrderSchema } from "../gen/orders/v1/orders_read_pb.js";
import { SwapPurpose } from "../gen/polyester/type/v1/swap_purpose_pb.js";
import { SwapSchema } from "../gen/swap/v1/swap_pb.js";
import {
    Channel,
    ClientMessageSchema,
    RequestError_Code,
    ServerMessageSchema,
    UnavailableReason,
    Unsubscribed_Reason,
    type ClientMessage,
} from "../gen/privatews/v1/private_ws_pb.js";
import { AuthenticationError, NetworkError, RealtimeError } from "../shared/errors.js";
import { formatPublicId } from "../utils/public-id.js";
import { RealtimeClient } from "./client.js";
import {
    MAX_PRIVATE_FRAME_BYTES,
    MAX_SNAPSHOT_BYTES,
    MAX_SNAPSHOT_ORDERS,
    PRIVATE_WS_SUBPROTOCOL,
    PrivateOrderStream,
} from "./private-orders.js";
import { TokenFetchCancelledError } from "./token-fetch-cancelled.js";

type Frame = MessageInitShape<typeof ServerMessageSchema>["frame"];

class FakeWebSocket {
    static instances: FakeWebSocket[] = [];
    readyState = 0;
    binaryType = "blob";
    sent: ClientMessage[] = [];
    closed: { code: number; reason?: string } | undefined;
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: { message?: string; error?: unknown }) => void) | null = null;
    onclose: ((event: { code: number; reason: string }) => void) | null = null;

    constructor(
        readonly url: string,
        readonly protocol: string,
    ) {
        FakeWebSocket.instances.push(this);
    }

    send(data: Uint8Array): void {
        this.sent.push(fromBinary(ClientMessageSchema, data));
    }

    close(code = 1000, reason?: string): void {
        this.readyState = 3;
        this.closed = { code, reason };
    }

    open(): void {
        this.readyState = 1;
        this.onopen?.();
    }

    receive(sub: string, seq: bigint, frame: Frame): void {
        const bytes = toBinary(
            ServerMessageSchema,
            create(ServerMessageSchema, { sub, seq, frame }),
        );
        this.onmessage?.({ data: bytes.slice().buffer });
    }

    /** Sends the frame padded with an unknown field to exactly `bytes` bytes. */
    receivePadded(sub: string, seq: bigint, frame: Frame, bytes: number): void {
        const base = toBinary(
            ServerMessageSchema,
            create(ServerMessageSchema, { sub, seq, frame }),
        );
        const pad = (n: number) =>
            new BinaryWriter()
                .tag(1000, WireType.LengthDelimited)
                .bytes(new Uint8Array(n))
                .finish();
        let n = bytes - base.length;
        while (base.length + pad(n).length > bytes) n--;
        const data = new Uint8Array(bytes);
        data.set(base);
        data.set(pad(n), base.length);
        this.onmessage?.({ data: data.buffer });
    }

    serverClose(code: number, reason = ""): void {
        this.readyState = 3;
        this.onclose?.({ code, reason });
    }

    failConnect(code = 1006, errorEvent?: { message?: string; error?: unknown }): void {
        this.readyState = 3;
        if (errorEvent) this.onerror?.(errorEvent);
        this.onclose?.({ code, reason: "" });
    }

    ops(kind: NonNullable<ClientMessage["op"]["case"]>) {
        return this.sent.filter((msg) => msg.op.case === kind).map((msg) => msg.op.value!);
    }
}

const ACCOUNT = formatPublicId("account", 42n);
const OTHER_ACCOUNT = formatPublicId("account", 43n);
const flush = () => vi.advanceTimersByTimeAsync(0);
const order = (orderId: bigint) => create(OrderSchema, { orderId, symbolId: 1, version: 1 });

function setup(
    overrides: {
        fetchConnectToken?: () => Promise<string>;
        fetchSubscribeToken?: (channel: string) => Promise<string>;
    } = {},
) {
    const fetchConnectToken = vi.fn(overrides.fetchConnectToken ?? (async () => "connect-token"));
    const fetchSubscribeToken = vi.fn(overrides.fetchSubscribeToken ?? (async () => "sub-token"));
    const stream = new PrivateOrderStream({
        url: "wss://api.test/v1/ws/private",
        fetchConnectToken,
        fetchSubscribeToken,
    });
    const handlers = {
        onEvent: vi.fn(),
        onConnected: vi.fn(),
        onDisconnected: vi.fn(),
        onError: vi.fn(),
    };
    const unsubscribe = stream.connect({ accountId: ACCOUNT, ...handlers });
    return { stream, handlers, unsubscribe, fetchConnectToken, fetchSubscribeToken };
}

function subscriber(stream: PrivateOrderStream, accountId = ACCOUNT) {
    const handlers = {
        onEvent: vi.fn(),
        onConnected: vi.fn(),
        onDisconnected: vi.fn(),
        onError: vi.fn(),
    };
    const unsubscribe = stream.connect({ accountId, ...handlers });
    return { handlers, unsubscribe };
}

function snapshot(ws: FakeWebSocket, sub: string, cursor: string, orders = [order(1n)]): void {
    ws.receive(sub, 1n, { case: "snapshotBegin", value: {} });
    ws.receive(sub, 2n, { case: "snapshotPage", value: { orders } });
    ws.receive(sub, 3n, { case: "snapshotEnd", value: { cursor, count: orders.length } });
}

/** Opens every socket that has not opened yet, then lets token fetches settle. */
async function openAll(): Promise<void> {
    await flush();
    for (const ws of FakeWebSocket.instances) if (ws.readyState === 0) ws.open();
    await flush();
}

/** Opens the latest socket and confirms the newest subscribe request as `sub`. */
async function confirm(sub = "s1"): Promise<FakeWebSocket> {
    await flush();
    const ws = FakeWebSocket.instances.at(-1)!;
    if (ws.readyState === 0) ws.open();
    await flush();
    const request = ws.ops("subscribe").at(-1) as { id: string };
    ws.receive(sub, 0n, { case: "subscribed", value: { id: request.id, account: 42n } });
    return ws;
}

describe("PrivateOrderStream", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        FakeWebSocket.instances = [];
        vi.stubGlobal("WebSocket", FakeWebSocket);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("authenticates, subscribes, and installs paged snapshots whole", async () => {
        const { handlers, fetchSubscribeToken } = setup();
        await flush();
        const ws = FakeWebSocket.instances[0]!;
        expect(ws.url).toBe("wss://api.test/v1/ws/private");
        expect(ws.protocol).toBe(PRIVATE_WS_SUBPROTOCOL);
        expect(ws.binaryType).toBe("arraybuffer");

        await confirm();
        expect(ws.sent[0]!.op).toMatchObject({ case: "auth", value: { token: "connect-token" } });
        expect(ws.ops("subscribe")[0]).toMatchObject({
            channel: Channel.ORDERS,
            account: 42n,
            token: "sub-token",
            cursor: "",
        });
        expect(fetchSubscribeToken).toHaveBeenCalledWith(`private:spot:orders:${ACCOUNT}`);
        expect(handlers.onConnected).toHaveBeenCalledOnce();

        ws.receive("s1", 1n, { case: "snapshotBegin", value: { epoch: 1n } });
        ws.receive("s1", 2n, { case: "snapshotPage", value: { orders: [order(1n)] } });
        ws.receive("s1", 3n, { case: "snapshotPage", value: { orders: [order(2n)] } });
        expect(handlers.onEvent).not.toHaveBeenCalled();
        ws.receive("s1", 4n, { case: "snapshotEnd", value: { cursor: "c1", count: 2 } });
        ws.receive("s1", 5n, { case: "unit", value: { nextCursor: "c2", orders: [order(1n)] } });
        ws.receive("s1", 6n, { case: "unavailable", value: {} });
        ws.receive("s1", 7n, { case: "available", value: {} });

        expect(handlers.onEvent.mock.calls.map(([event]) => event.type)).toEqual([
            "snapshot",
            "unit",
            "stale",
            "stale",
        ]);
        expect(
            handlers.onEvent.mock.calls[0]![0].orders.map((o: { orderId: bigint }) => o.orderId),
        ).toEqual([1n, 2n]);
        expect(handlers.onEvent.mock.calls.slice(2).map(([event]) => event.stale)).toEqual([
            true,
            false,
        ]);
        expect(handlers.onError).not.toHaveBeenCalled();
    });

    it("resubscribes from the last applied cursor after a sequence gap", async () => {
        const { handlers } = setup();
        const ws = await confirm();
        ws.receive("s1", 1n, { case: "snapshotBegin", value: {} });
        ws.receive("s1", 2n, { case: "snapshotEnd", value: { cursor: "c1", count: 0 } });
        ws.receive("s1", 4n, { case: "unit", value: { nextCursor: "c9", orders: [order(1n)] } });
        await flush();

        expect(ws.ops("unsubscribe")).toEqual([expect.objectContaining({ sub: "s1" })]);
        expect(ws.ops("subscribe").at(-1)).toMatchObject({ cursor: "c1" });
        expect(handlers.onEvent.mock.calls.map(([event]) => event.type)).toEqual(["snapshot"]);

        // Frames for the dropped subscription are ignored.
        ws.receive("s1", 5n, { case: "unit", value: { nextCursor: "c10" } });
        expect(handlers.onEvent).toHaveBeenCalledOnce();
    });

    it("rejects a snapshot whose pages disagree with its count and takes a fresh one", async () => {
        const { handlers } = setup();
        const ws = await confirm();
        ws.receive("s1", 1n, { case: "snapshotBegin", value: {} });
        ws.receive("s1", 2n, { case: "snapshotPage", value: { orders: [order(1n)] } });
        ws.receive("s1", 3n, { case: "snapshotEnd", value: { cursor: "c1", count: 2 } });
        await flush();

        expect(handlers.onEvent).not.toHaveBeenCalled();
        expect(ws.ops("subscribe").at(-1)).toMatchObject({ cursor: "" });
    });

    it("refreshes expiring tokens and resubscribes when a subscription token lapses", async () => {
        const { fetchConnectToken } = setup();
        const ws = await confirm();
        ws.receive("s1", 1n, { case: "snapshotBegin", value: {} });
        ws.receive("s1", 2n, { case: "snapshotEnd", value: { cursor: "c1", count: 0 } });

        ws.receive("", 0n, { case: "tokenExpiring", value: { expiresTsSec: 1n } });
        ws.receive("s1", 0n, { case: "subscribeExpiring", value: { expiresTsSec: 1n } });
        await flush();
        expect(fetchConnectToken).toHaveBeenCalledTimes(2);
        expect(ws.ops("auth")).toHaveLength(2);
        expect(ws.ops("subscribeRefresh")).toEqual([
            expect.objectContaining({ sub: "s1", token: "sub-token" }),
        ]);

        ws.receive("s1", 0n, {
            case: "unsubscribed",
            value: { reason: Unsubscribed_Reason.TOKEN_EXPIRED },
        });
        await flush();
        expect(ws.ops("subscribe")).toHaveLength(2);
        expect(ws.ops("subscribe").at(-1)).toMatchObject({ cursor: "c1" });
    });

    it("reconnects with backoff and resumes from the last cursor", async () => {
        const { handlers } = setup();
        const first = await confirm();
        first.receive("s1", 1n, { case: "snapshotBegin", value: {} });
        first.receive("s1", 2n, { case: "snapshotEnd", value: { cursor: "c1", count: 0 } });

        first.serverClose(1001);
        expect(handlers.onDisconnected).toHaveBeenCalledOnce();

        // The first retry waits 0.5-1 s: the 500 ms base plus jitter.
        await vi.advanceTimersByTimeAsync(499);
        expect(FakeWebSocket.instances).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(501);
        expect(FakeWebSocket.instances).toHaveLength(2);

        const second = await confirm("s2");
        expect(second.ops("subscribe")).toEqual([expect.objectContaining({ cursor: "c1" })]);
        expect(handlers.onConnected).toHaveBeenCalledTimes(2);
        second.receive("s2", 1n, { case: "unit", value: { nextCursor: "c2" } });
        expect(handlers.onEvent).toHaveBeenCalledTimes(2);
    });

    it("drops a frame over the size limit undecoded and reconnects without the staged snapshot", async () => {
        const { handlers } = setup();
        const ws = await confirm();
        ws.receive("s1", 1n, { case: "snapshotBegin", value: {} });
        ws.receive("s1", 2n, { case: "snapshotPage", value: { orders: [order(1n)] } });
        // Not a decodable message: only the size check can report it.
        ws.onmessage?.({ data: new Uint8Array(MAX_PRIVATE_FRAME_BYTES + 1).fill(0xff).buffer });

        expect(handlers.onError).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "decode",
                error: expect.objectContaining({ message: expect.stringContaining("exceeds") }),
            }),
        );
        expect(ws.closed).toMatchObject({ code: 1009 });
        expect(handlers.onDisconnected).toHaveBeenCalledOnce();

        await vi.advanceTimersByTimeAsync(1_000);
        const next = await confirm("s2");
        expect(next).not.toBe(ws);
        // A page for the old staging no longer counts.
        next.receive("s2", 0n, { case: "snapshotPage", value: { orders: [order(1n)] } });
        snapshot(next, "s2", "c1", [order(2n)]);
        expect(handlers.onEvent).toHaveBeenCalledWith({ type: "snapshot", orders: [order(2n)] });
    });

    it("accepts a frame of exactly the size limit", async () => {
        const { handlers } = setup();
        const ws = await confirm();
        ws.receive("s1", 1n, { case: "snapshotBegin", value: {} });
        ws.receivePadded(
            "s1",
            2n,
            { case: "snapshotPage", value: { orders: [order(1n)] } },
            MAX_PRIVATE_FRAME_BYTES,
        );
        ws.receive("s1", 3n, { case: "snapshotEnd", value: { cursor: "c1", count: 1 } });

        expect(handlers.onError).not.toHaveBeenCalled();
        expect(ws.closed).toBeUndefined();
        expect(handlers.onEvent).toHaveBeenCalledWith({ type: "snapshot", orders: [order(1n)] });
    });

    it("installs a snapshot of exactly the order limit and applies later units", async () => {
        const { handlers } = setup();
        const ws = await confirm();
        const page = Array.from({ length: 256 }, () => order(1n));
        let seq = 1n;
        ws.receive("s1", seq++, { case: "snapshotBegin", value: {} });
        for (let left = MAX_SNAPSHOT_ORDERS; left > 0; left -= page.length) {
            const orders = page.slice(0, Math.min(left, page.length));
            ws.receive("s1", seq++, { case: "snapshotPage", value: { orders } });
        }
        ws.receive("s1", seq++, {
            case: "snapshotEnd",
            value: { cursor: "c1", count: MAX_SNAPSHOT_ORDERS },
        });
        ws.receive("s1", seq++, { case: "unit", value: { nextCursor: "c2", orders: [order(2n)] } });

        expect(handlers.onError).not.toHaveBeenCalled();
        expect(handlers.onEvent.mock.calls.map(([event]) => event.type)).toEqual([
            "snapshot",
            "unit",
        ]);
        expect(handlers.onEvent.mock.calls[0]![0].orders).toHaveLength(MAX_SNAPSHOT_ORDERS);
    });

    it("ends the subscription when snapshot pages exceed the order limit", async () => {
        const { handlers } = setup();
        const ws = await confirm();
        const page = Array.from({ length: 256 }, () => order(1n));
        let seq = 1n;
        ws.receive("s1", seq++, { case: "snapshotBegin", value: {} });
        for (let staged = 0; staged <= MAX_SNAPSHOT_ORDERS; staged += page.length) {
            ws.receive("s1", seq++, { case: "snapshotPage", value: { orders: page } });
        }
        ws.receive("s1", seq++, { case: "snapshotEnd", value: { cursor: "c1", count: 0 } });
        await vi.advanceTimersByTimeAsync(20_000);

        expect(handlers.onError).toHaveBeenCalledOnce();
        expect(handlers.onError).toHaveBeenCalledWith(
            expect.objectContaining({ type: "snapshot", error: expect.any(RealtimeError) }),
        );
        expect(handlers.onDisconnected).toHaveBeenCalledOnce();
        expect(handlers.onEvent).not.toHaveBeenCalled();
        expect(ws.ops("unsubscribe")).toEqual([expect.objectContaining({ sub: "s1" })]);
        expect(ws.ops("subscribe")).toHaveLength(1);
        expect(ws.closed).toMatchObject({ code: 1000 });
    });

    it("bounds snapshot bytes across pages that never end", async () => {
        const { handlers } = setup();
        const ws = await confirm();
        let seq = 1n;
        ws.receive("s1", seq++, { case: "snapshotBegin", value: {} });
        const pages = MAX_SNAPSHOT_BYTES / MAX_PRIVATE_FRAME_BYTES;
        const page: Frame = { case: "snapshotPage", value: { orders: [order(1n)] } };
        for (let i = 0; i < pages; i++) {
            ws.receivePadded("s1", seq++, page, MAX_PRIVATE_FRAME_BYTES);
        }
        expect(handlers.onError).not.toHaveBeenCalled();

        ws.receive("s1", seq++, page);
        expect(handlers.onError).toHaveBeenCalledWith(
            expect.objectContaining({ type: "snapshot" }),
        );
        expect(handlers.onDisconnected).toHaveBeenCalledOnce();
        expect(ws.ops("unsubscribe")).toEqual([expect.objectContaining({ sub: "s1" })]);
    });

    it("drops a connection that sends nothing for 3 seconds", async () => {
        setup();
        const ws = await confirm();
        await vi.advanceTimersByTimeAsync(2_999);
        ws.receive("", 0n, { case: "heartbeat", value: { serverTsNs: 1n } });
        await vi.advanceTimersByTimeAsync(2_999);
        expect(ws.closed).toBeUndefined();

        await vi.advanceTimersByTimeAsync(1);
        expect(ws.closed).toMatchObject({ code: 4000 });
        await vi.advanceTimersByTimeAsync(1_000);
        expect(FakeWebSocket.instances).toHaveLength(2);
    });

    it("retries an unreadable cursor fresh and ends a forbidden subscription", async () => {
        const { handlers } = setup();
        await flush();
        const ws = FakeWebSocket.instances[0]!;
        ws.open();
        await flush();
        const first = ws.ops("subscribe")[0] as { id: string };
        ws.receive("", 0n, {
            case: "error",
            value: { id: first.id, code: RequestError_Code.CURSOR_INVALID },
        });
        await flush();
        const second = ws.ops("subscribe")[1] as { id: string; cursor: string };
        expect(second.cursor).toBe("");

        ws.receive("", 0n, {
            case: "error",
            value: { id: second.id, code: RequestError_Code.FORBIDDEN, message: "forbidden" },
        });

        expect(handlers.onError).toHaveBeenCalledWith(
            expect.objectContaining({ type: "subscribe", error: expect.any(RealtimeError) }),
        );
        expect(handlers.onDisconnected).toHaveBeenCalledOnce();
        expect(ws.closed).toMatchObject({ code: 1000 });
    });

    it("stops on a non-retryable connect token failure", async () => {
        const { handlers } = setup({
            fetchConnectToken: async () => {
                throw new AuthenticationError("signed out");
            },
        });
        await flush();
        await vi.advanceTimersByTimeAsync(20_000);

        expect(handlers.onError).toHaveBeenCalledWith(
            expect.objectContaining({ type: "connection_token" }),
        );
        expect(handlers.onDisconnected).toHaveBeenCalledOnce();
        expect(FakeWebSocket.instances).toHaveLength(0);
    });

    it("unsubscribes on the server and closes the idle connection", async () => {
        const { unsubscribe } = setup();
        const ws = await confirm();
        unsubscribe();
        await flush();

        expect(ws.ops("unsubscribe")).toEqual([expect.objectContaining({ sub: "s1" })]);
        expect(ws.closed).toMatchObject({ code: 1000 });
    });

    it("unsubscribes a subscription the server confirms after its consumer left", async () => {
        const { stream } = setup();
        const ws = await confirm("s1");
        const late = subscriber(stream, OTHER_ACCOUNT);
        await flush();
        const request = ws.ops("subscribe").at(-1) as { id: string };
        late.unsubscribe();
        await flush();

        ws.receive("s2", 0n, { case: "subscribed", value: { id: request.id, account: 42n } });

        expect(ws.ops("unsubscribe")).toEqual([expect.objectContaining({ sub: "s2" })]);
        expect(late.handlers.onConnected).not.toHaveBeenCalled();
    });

    it("does not refresh or revive a subscription removed while its token was loading", async () => {
        let resolveRefresh: (token: string) => void = () => {};
        const { stream, fetchSubscribeToken } = setup();
        const ws = await confirm("s1");
        const other = subscriber(stream, OTHER_ACCOUNT);
        await confirm("s2");
        fetchSubscribeToken.mockImplementationOnce(
            () => new Promise<string>((resolve) => (resolveRefresh = resolve)),
        );

        ws.receive("s2", 0n, { case: "subscribeExpiring", value: { expiresTsSec: 1n } });
        await flush();
        other.unsubscribe();
        resolveRefresh("late-token");
        await flush();

        expect(ws.ops("subscribeRefresh")).toEqual([]);
        expect(ws.ops("subscribe")).toHaveLength(2);
    });

    describe("staleness across a resumed subscription", () => {
        const staleEvents = (handlers: { onEvent: ReturnType<typeof vi.fn> }) =>
            handlers.onEvent.mock.calls
                .map(([event]) => event)
                .filter((event) => event.type === "stale" || event.type === "ready");

        /** Marks order 1 stale, then reconnects and confirms the resumed subscription as s2. */
        async function resumeStale() {
            const env = setup();
            const first = await confirm("s1");
            snapshot(first, "s1", "c1");
            first.receive("s1", 4n, {
                case: "unavailable",
                value: { reason: UnavailableReason.ORDER_UNAVAILABLE, orderIds: [1n] },
            });
            first.receive("s1", 5n, { case: "ready", value: {} });
            first.serverClose(1001);
            await vi.advanceTimersByTimeAsync(10_000);
            const ws = await confirm("s2");
            return { ...env, ws };
        }

        it("keeps the stale marker through Subscribed and gives it to a late subscriber", async () => {
            const { stream, handlers, ws } = await resumeStale();
            const late = subscriber(stream);
            await flush();

            expect(staleEvents(handlers)).toEqual([
                { type: "stale", stale: true, orderIds: [1n] },
                { type: "ready" },
            ]);
            expect(late.handlers.onEvent.mock.calls.map(([event]) => event)).toEqual([
                { type: "snapshot", orders: [order(1n)] },
                { type: "stale", stale: true, orderIds: [1n] },
            ]);

            // QA's sequence: the replacement re-sends Unavailable, then Available.
            ws.receive("s2", 1n, {
                case: "unavailable",
                value: { reason: UnavailableReason.ORDER_UNAVAILABLE, orderIds: [1n] },
            });
            ws.receive("s2", 2n, { case: "ready", value: {} });
            ws.receive("s2", 3n, { case: "available", value: {} });
            expect(
                staleEvents(handlers)
                    .filter((event) => event.type === "stale")
                    .map((event) => event.stale),
            ).toEqual([true, true, false]);
        });

        it("clears on a quiet resume's Ready, before delivering it", async () => {
            const { handlers, ws } = await resumeStale();
            ws.receive("s2", 1n, { case: "ready", value: {} });

            expect(staleEvents(handlers)).toEqual([
                { type: "stale", stale: true, orderIds: [1n] },
                { type: "ready" },
                { type: "stale", stale: false },
                { type: "ready" },
            ]);
        });

        it("lets a repeated Unavailable replace the set and holds it past Ready", async () => {
            const { stream, handlers, ws } = await resumeStale();
            ws.receive("s2", 1n, {
                case: "unavailable",
                value: { reason: UnavailableReason.ORDER_UNAVAILABLE, orderIds: [2n] },
            });
            ws.receive("s2", 2n, { case: "ready", value: {} });

            expect(staleEvents(handlers).slice(2)).toEqual([
                { type: "stale", stale: true, orderIds: [2n] },
                { type: "ready" },
            ]);
            const late = subscriber(stream);
            await flush();
            expect(staleEvents(late.handlers)).toEqual([
                { type: "stale", stale: true, orderIds: [2n] },
                { type: "ready" },
            ]);
        });
    });

    it.each([4400, 4403])("stops instead of reconnecting after close code %i", async (code) => {
        const { handlers, fetchConnectToken } = setup();
        const ws = await confirm();
        ws.serverClose(code);
        await vi.advanceTimersByTimeAsync(60_000);

        expect(FakeWebSocket.instances).toHaveLength(1);
        expect(fetchConnectToken).toHaveBeenCalledOnce();
        expect(handlers.onDisconnected).toHaveBeenCalledOnce();
        const [{ error }] = handlers.onError.mock.calls.at(-1)!;
        expect(error).toMatchObject({ realtimeCode: code, retryable: false });
    });

    it("fetches the connect token before opening the socket", async () => {
        let resolveToken: (token: string) => void = () => {};
        setup({ fetchConnectToken: () => new Promise((resolve) => (resolveToken = resolve)) });
        await vi.advanceTimersByTimeAsync(10_000);
        expect(FakeWebSocket.instances).toHaveLength(0);

        resolveToken("connect-token");
        await flush();
        const ws = FakeWebSocket.instances[0]!;
        ws.open();
        expect(ws.sent[0]!.op).toMatchObject({ case: "auth", value: { token: "connect-token" } });
    });

    it("waits at least 0.5 seconds before the first reconnect", async () => {
        vi.spyOn(Math, "random").mockReturnValue(0);
        setup();
        const ws = await confirm();
        ws.serverClose(1001);

        await vi.advanceTimersByTimeAsync(499);
        expect(FakeWebSocket.instances).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(1);
        await flush();
        expect(FakeWebSocket.instances).toHaveLength(2);
    });

    it("retries close code 1013 with jittered backoff and at least a 1 second delay", async () => {
        const randomSpy = vi.spyOn(Math, "random").mockReturnValue(0);
        setup();
        const ws = await confirm();
        ws.serverClose(1013, "try again later");

        // Attempt 0 with random=0 -> 1000 ms lower bound.
        await vi.advanceTimersByTimeAsync(999);
        expect(FakeWebSocket.instances).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(1);
        await flush();
        expect(FakeWebSocket.instances).toHaveLength(2);

        // Attempt 1 with random=0.5 -> ceiling 4000 ms, jittered to 3000 ms.
        randomSpy.mockReturnValue(0.5);
        await openAll();
        FakeWebSocket.instances[1]!.serverClose(1013, "try again later");
        await vi.advanceTimersByTimeAsync(2_999);
        expect(FakeWebSocket.instances).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(1);
        await flush();
        expect(FakeWebSocket.instances).toHaveLength(3);
    });

    it("keeps backing off when connections authenticate and then close right away", async () => {
        vi.spyOn(Math, "random").mockReturnValue(0);
        setup();
        const first = await confirm();
        first.receive("", 0n, { case: "authenticated", value: { expiresTsSec: 1n } });
        first.serverClose(4408);
        await vi.advanceTimersByTimeAsync(500);
        await openAll();
        const second = FakeWebSocket.instances[1]!;
        second.receive("", 0n, { case: "authenticated", value: { expiresTsSec: 1n } });
        second.serverClose(4408);

        await vi.advanceTimersByTimeAsync(999);
        expect(FakeWebSocket.instances).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(1);
        await flush();
        expect(FakeWebSocket.instances).toHaveLength(3);
    });

    it("retries a connect token failure that is not an SDK error", async () => {
        let calls = 0;
        const { handlers, fetchConnectToken } = setup({
            fetchConnectToken: async () => {
                if (calls++ === 0) throw new SyntaxError("Unexpected token <");
                return "connect-token";
            },
        });
        await openAll();
        await vi.advanceTimersByTimeAsync(10_000);
        await openAll();

        expect(fetchConnectToken).toHaveBeenCalledTimes(2);
        expect(handlers.onDisconnected).not.toHaveBeenCalled();
        expect(FakeWebSocket.instances.at(-1)!.ops("subscribe")).toHaveLength(1);
    });

    it("resubscribes when the server ends a subscription for any reason", async () => {
        setup();
        const ws = await confirm();
        ws.receive("s1", 1n, { case: "snapshotBegin", value: {} });
        ws.receive("s1", 2n, { case: "snapshotEnd", value: { cursor: "c1", count: 0 } });
        ws.receive("s1", 0n, {
            case: "unsubscribed",
            value: { reason: Unsubscribed_Reason.REASON_UNSPECIFIED },
        });
        await flush();

        expect(ws.ops("subscribe")).toHaveLength(2);
        expect(ws.ops("subscribe").at(-1)).toMatchObject({ cursor: "c1" });
    });

    it("backs off resubscribes that keep failing before delivering anything", async () => {
        vi.spyOn(Math, "random").mockReturnValue(0);
        setup();
        const ws = await confirm("s1");
        ws.receive("s1", 1n, { case: "snapshotBegin", value: {} });
        ws.receive("s1", 2n, { case: "snapshotEnd", value: { cursor: "c1", count: 1 } });
        await flush();
        expect(ws.ops("subscribe")).toHaveLength(2);

        await confirm("s2");
        ws.receive("s2", 1n, { case: "snapshotBegin", value: {} });
        ws.receive("s2", 2n, { case: "snapshotEnd", value: { cursor: "c1", count: 1 } });
        await flush();
        expect(ws.ops("subscribe")).toHaveLength(2);

        await vi.advanceTimersByTimeAsync(1_000);
        await flush();
        expect(ws.ops("subscribe")).toHaveLength(3);
    });

    it("releases a refresh request once the server confirms it", async () => {
        const { handlers } = setup();
        const ws = await confirm("s1");
        ws.receive("s1", 0n, { case: "subscribeExpiring", value: { expiresTsSec: 1n } });
        await flush();
        const refresh = ws.ops("subscribeRefresh")[0] as { id: string };
        ws.receive("s1", 0n, { case: "subscribeRefreshed", value: { id: refresh.id } });

        // A late reply to the same ID no longer matches a pending refresh, so it is dropped.
        ws.receive("s1", 0n, {
            case: "error",
            value: { id: refresh.id, code: RequestError_Code.FORBIDDEN },
        });
        expect(handlers.onError).not.toHaveBeenCalled();
    });

    it("notifies a terminal failure after a reconnect only once", async () => {
        const { handlers, fetchConnectToken } = setup();
        const ws = await confirm();
        ws.serverClose(1001);
        fetchConnectToken.mockImplementation(async () => {
            throw new AuthenticationError("signed out");
        });
        await vi.advanceTimersByTimeAsync(10_000);
        await openAll();

        expect(handlers.onError).toHaveBeenCalledWith(
            expect.objectContaining({ type: "connection_token" }),
        );
        expect(handlers.onDisconnected).toHaveBeenCalledOnce();
    });

    it("does not report errors for its own unsubscribe to other subscriptions", async () => {
        const { stream, handlers } = setup();
        const ws = await confirm("s1");
        const other = subscriber(stream, OTHER_ACCOUNT);
        await confirm("s2");
        ws.receive("s1", 2n, { case: "unit", value: { nextCursor: "c1" } });
        const unsubscribe = ws.ops("unsubscribe")[0] as { id: string };

        ws.receive("s1", 0n, {
            case: "error",
            value: { id: unsubscribe.id, code: RequestError_Code.SUBSCRIPTION_UNKNOWN },
        });

        expect(handlers.onError).not.toHaveBeenCalled();
        expect(other.handlers.onError).not.toHaveBeenCalled();
    });

    it("cancels a pending subscribe token retry on unsubscribe", async () => {
        const { unsubscribe } = setup({
            fetchSubscribeToken: async () => {
                throw new NetworkError("offline");
            },
        });
        await openAll();
        unsubscribe();
        await flush();

        expect(vi.getTimerCount()).toBe(0);
    });

    it("shares one server subscription per account and catches a late consumer up", async () => {
        const { stream, handlers } = setup();
        const ws = await confirm("s1");
        snapshot(ws, "s1", "c1", [order(1n), order(2n)]);
        ws.receive("s1", 4n, {
            case: "unit",
            value: { nextCursor: "c2", orders: [order(3n)], removedOrderIds: [1n] },
        });
        ws.receive("s1", 5n, { case: "unavailable", value: {} });

        const late = subscriber(stream);
        await flush();

        expect(ws.ops("subscribe")).toHaveLength(1);
        expect(late.handlers.onConnected).toHaveBeenCalledOnce();
        const events = late.handlers.onEvent.mock.calls.map(([event]) => event);
        expect(events.map((event) => event.type)).toEqual(["snapshot", "stale"]);
        expect(events[0].orders.map((o: { orderId: bigint }) => o.orderId)).toEqual([2n, 3n]);
        expect(events[1]).toEqual({ type: "stale", stale: true });

        ws.receive("s1", 6n, { case: "unit", value: { nextCursor: "c3", orders: [order(4n)] } });
        expect(late.handlers.onEvent).toHaveBeenCalledTimes(3);
        expect(handlers.onEvent).toHaveBeenCalledTimes(4);
    });

    it("narrows an order-unavailable view to its order IDs, also for a late consumer", async () => {
        const { stream, handlers } = setup();
        const ws = await confirm("s1");
        snapshot(ws, "s1", "c1", [order(1n), order(2n)]);
        ws.receive("s1", 4n, {
            case: "unavailable",
            value: { reason: UnavailableReason.ORDER_UNAVAILABLE, orderIds: [2n] },
        });

        const late = subscriber(stream);
        await flush();
        ws.receive("s1", 5n, {
            case: "unavailable",
            value: { reason: UnavailableReason.FAILOVER },
        });

        const stale = (calls: { type: string }[][]) =>
            calls.map(([event]) => event).filter((event) => event?.type === "stale");
        expect(stale(handlers.onEvent.mock.calls)).toEqual([
            { type: "stale", stale: true, orderIds: [2n] },
            { type: "stale", stale: true },
        ]);
        expect(stale(late.handlers.onEvent.mock.calls)).toEqual([
            { type: "stale", stale: true, orderIds: [2n] },
            { type: "stale", stale: true },
        ]);
    });

    it("marks the whole view stale for non-ORDER_UNAVAILABLE reasons even if orderIds are present, keeps stale before ready for late consumers, and persists stale across resync snapshots", async () => {
        const { stream, handlers } = setup();
        const ws = await confirm("s1");
        snapshot(ws, "s1", "c1", [order(1n), order(2n)]);
        ws.receive("s1", 4n, {
            case: "unavailable",
            value: { reason: UnavailableReason.FAILOVER, orderIds: [2n] },
        });
        ws.receive("s1", 5n, { case: "ready", value: {} });

        expect(handlers.onEvent.mock.calls.map(([event]) => event)).toEqual([
            { type: "snapshot", orders: [order(1n), order(2n)] },
            { type: "stale", stale: true },
            { type: "ready" },
        ]);

        const late = subscriber(stream);
        await flush();
        expect(late.handlers.onEvent.mock.calls.map(([event]) => event)).toEqual([
            { type: "snapshot", orders: [order(1n), order(2n)] },
            { type: "stale", stale: true },
            { type: "ready" },
        ]);

        // A resync snapshot does not clear staleness; only Available does.
        ws.receive("s1", 6n, { case: "snapshotBegin", value: { epoch: 2n } });
        ws.receive("s1", 7n, { case: "snapshotPage", value: { orders: [order(1n)] } });
        ws.receive("s1", 8n, { case: "snapshotEnd", value: { cursor: "c2", count: 1 } });

        const lateAfterResync = subscriber(stream);
        await flush();
        expect(lateAfterResync.handlers.onEvent.mock.calls.map(([event]) => event)).toEqual([
            { type: "snapshot", orders: [order(1n)] },
            { type: "stale", stale: true },
            { type: "ready" },
        ]);

        ws.receive("s1", 9n, { case: "available", value: {} });
        const lateAfterAvailable = subscriber(stream);
        await flush();
        expect(lateAfterAvailable.handlers.onEvent.mock.calls.map(([event]) => event)).toEqual([
            { type: "snapshot", orders: [order(1n)] },
            { type: "ready" },
        ]);
    });

    it("keeps a shared subscription until its last consumer leaves", async () => {
        const { stream, unsubscribe } = setup();
        const ws = await confirm("s1");
        const other = subscriber(stream);
        await flush();

        unsubscribe();
        await flush();
        expect(ws.ops("unsubscribe")).toEqual([]);

        other.unsubscribe();
        await flush();
        expect(ws.ops("unsubscribe")).toEqual([expect.objectContaining({ sub: "s1" })]);
        expect(ws.closed).toMatchObject({ code: 1000 });
    });

    it("resubscribes at once again after a resumed subscription reports ready", async () => {
        setup();
        const ws = await confirm("s1");
        snapshot(ws, "s1", "c1");
        ws.receive("s1", 5n, { case: "unit", value: { nextCursor: "c2" } });
        await flush();
        expect(ws.ops("subscribe")).toHaveLength(2);

        await confirm("s2");
        ws.receive("s2", 1n, { case: "ready", value: {} });
        ws.receive("s2", 3n, { case: "unit", value: { nextCursor: "c3" } });
        await flush();

        expect(ws.ops("subscribe")).toHaveLength(3);
    });

    it("delivers ready once per server subscription and replays it to a late consumer", async () => {
        const types = (handlers: { onEvent: ReturnType<typeof vi.fn> }) =>
            handlers.onEvent.mock.calls.map(([event]) => event.type);
        const { stream, handlers } = setup();
        const ws = await confirm("s1");
        snapshot(ws, "s1", "c1");
        ws.receive("s1", 4n, { case: "ready", value: {} });
        expect(types(handlers)).toEqual(["snapshot", "ready"]);

        const late = subscriber(stream);
        await flush();
        expect(types(late.handlers)).toEqual(["snapshot", "ready"]);

        // A gap replaces the server subscription; its replacement has not sent Ready yet.
        ws.receive("s1", 9n, { case: "unit", value: { nextCursor: "c2" } });
        const during = subscriber(stream);
        await flush();
        expect(types(during.handlers)).toEqual(["snapshot"]);
        await confirm("s2");
        ws.receive("s2", 1n, { case: "ready", value: {} });
        expect(types(handlers)).toEqual(["snapshot", "ready", "ready"]);
        expect(types(during.handlers)).toEqual(["snapshot", "ready"]);

        // So has the subscription of a new connection.
        ws.serverClose(1001);
        const reconnecting = subscriber(stream);
        await flush();
        expect(types(reconnecting.handlers)).toEqual(["snapshot"]);
        await vi.advanceTimersByTimeAsync(1_000);
        const next = await confirm("s3");
        next.receive("s3", 1n, { case: "ready", value: {} });
        expect(types(handlers)).toEqual(["snapshot", "ready", "ready", "ready"]);
        expect(types(reconnecting.handlers)).toEqual(["snapshot", "ready"]);
    });

    /** Advances `seconds` seconds, with a heartbeat at the end of each. */
    async function heartbeats(ws: FakeWebSocket, seconds: number): Promise<void> {
        for (let i = 0; i < seconds; i++) {
            await vi.advanceTimersByTimeAsync(1_000);
            ws.receive("", 0n, { case: "heartbeat", value: { serverTsNs: 1n } });
        }
    }

    it("ends a subscribe the server never confirms while heartbeats keep the connection", async () => {
        const { handlers } = setup();
        await openAll();
        const ws = FakeWebSocket.instances[0]!;
        // An error answering no request this client sent leaves the subscribe's deadline running.
        ws.receive("", 0n, {
            case: "error",
            value: { id: "", code: RequestError_Code.INVALID_REQUEST },
        });
        expect(handlers.onError).toHaveBeenCalledWith(expect.objectContaining({ type: "request" }));

        await heartbeats(ws, 29);
        expect(handlers.onError).toHaveBeenCalledOnce();
        expect(ws.closed).toBeUndefined();

        await heartbeats(ws, 1);
        expect(handlers.onError).toHaveBeenLastCalledWith(
            expect.objectContaining({
                type: "subscribe",
                error: expect.objectContaining({
                    message: "Private order subscribe acknowledgement timed out",
                    retryable: true,
                }),
            }),
        );
        expect(handlers.onDisconnected).toHaveBeenCalledOnce();
        expect(handlers.onConnected).not.toHaveBeenCalled();
        expect(ws.closed).toMatchObject({ code: 1000 });
    });

    it("reports and retries an unanswered resubscribe and unsubscribes its late confirmation", async () => {
        vi.spyOn(Math, "random").mockReturnValue(0);
        const { handlers } = setup();
        const ws = await confirm("s1");
        snapshot(ws, "s1", "c1");
        ws.receive("s1", 9n, { case: "unit", value: { nextCursor: "c2" } });
        await flush();
        const expired = ws.ops("subscribe").at(-1) as { id: string };
        expect(ws.ops("subscribe")).toHaveLength(2);

        await heartbeats(ws, 30);
        expect(handlers.onError).toHaveBeenCalledOnce();
        expect(handlers.onError).toHaveBeenCalledWith(
            expect.objectContaining({ type: "subscribe", error: expect.any(RealtimeError) }),
        );
        expect(handlers.onDisconnected).toHaveBeenCalledOnce();
        await heartbeats(ws, 1);
        expect(ws.ops("subscribe")).toHaveLength(3);
        expect(ws.ops("subscribe").at(-1)).toMatchObject({ cursor: "c1" });

        ws.receive("s2", 0n, { case: "subscribed", value: { id: expired.id, account: 42n } });
        expect(ws.ops("unsubscribe").at(-1)).toMatchObject({ sub: "s2" });
        expect(handlers.onConnected).toHaveBeenCalledOnce();

        await confirm("s3");
        expect(handlers.onConnected).toHaveBeenCalledTimes(2);
        expect(ws.closed).toBeUndefined();
    });

    it("does not report a departed consumer's request error to other consumers", async () => {
        const { stream, handlers } = setup();
        const ws = await confirm("s1");
        const other = subscriber(stream, OTHER_ACCOUNT);
        await flush();
        const request = ws.ops("subscribe").at(-1) as { id: string };
        other.unsubscribe();
        await flush();

        ws.receive("", 0n, {
            case: "error",
            value: { id: request.id, code: RequestError_Code.FORBIDDEN },
        });

        expect(handlers.onError).not.toHaveBeenCalled();
        expect(other.handlers.onError).not.toHaveBeenCalled();
    });

    it("closes and reopens consumers around a resubscribe on the same connection", async () => {
        const { handlers } = setup();
        const ws = await confirm("s1");
        snapshot(ws, "s1", "c1");
        ws.receive("s1", 5n, { case: "unit", value: { nextCursor: "c2" } });
        expect(handlers.onDisconnected).toHaveBeenCalledOnce();

        await confirm("s2");
        expect(handlers.onConnected).toHaveBeenCalledTimes(2);
    });

    it("reports a dropped connection through onDisconnected, not onError", async () => {
        const { handlers } = setup();
        const ws = await confirm();
        ws.serverClose(1001);
        await vi.advanceTimersByTimeAsync(1_000);
        await confirm("s2");

        expect(handlers.onDisconnected).toHaveBeenCalledOnce();
        expect(handlers.onConnected).toHaveBeenCalledTimes(2);
        expect(handlers.onError).not.toHaveBeenCalled();
    });

    it("reports the first failed WebSocket upgrade once while continuing to reconnect", async () => {
        vi.spyOn(Math, "random").mockReturnValue(0);
        const { stream, handlers } = setup();
        await flush();

        // First upgrade refused with HTTP 429 (as Bun exposes on ErrorEvent).
        const firstError = new Error(
            "WebSocket connection to 'wss://api.test/v1/ws/private' failed: Expected 101 status code: 429",
        );
        FakeWebSocket.instances[0]!.failConnect(1006, {
            message: firstError.message,
            error: firstError,
        });

        expect(handlers.onError).toHaveBeenCalledOnce();
        expect(handlers.onError).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "transport",
                error: expect.objectContaining({
                    realtimeCode: 1006,
                    status: 429,
                    retryable: true,
                }),
            }),
        );
        expect(handlers.onError.mock.calls[0]![0].error).toBeInstanceOf(RealtimeError);
        expect(handlers.onDisconnected).not.toHaveBeenCalled();

        // A consumer joining during the outage gets the outage report once.
        const late = subscriber(stream);
        await flush();
        expect(late.handlers.onError).toHaveBeenCalledOnce();
        expect(late.handlers.onError).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "transport",
                error: expect.objectContaining({ status: 429, retryable: true }),
            }),
        );

        // Subsequent failed retries in the same outage stay quiet.
        await vi.advanceTimersByTimeAsync(500);
        await flush();
        expect(FakeWebSocket.instances).toHaveLength(2);
        FakeWebSocket.instances[1]!.failConnect(1006, { message: firstError.message });

        await vi.advanceTimersByTimeAsync(1_000);
        await flush();
        expect(FakeWebSocket.instances).toHaveLength(3);
        FakeWebSocket.instances[2]!.failConnect(1006);

        expect(handlers.onError).toHaveBeenCalledOnce();
        expect(late.handlers.onError).toHaveBeenCalledOnce();

        // Once the server accepts the upgrade, the stream connects and delivers its snapshot.
        await vi.advanceTimersByTimeAsync(2_000);
        const recovered = await confirm("s1");
        snapshot(recovered, "s1", "c1", [order(7n)]);

        expect(handlers.onConnected).toHaveBeenCalledOnce();
        expect(handlers.onEvent).toHaveBeenCalledWith({ type: "snapshot", orders: [order(7n)] });
        expect(late.handlers.onConnected).toHaveBeenCalledOnce();
        expect(late.handlers.onEvent).toHaveBeenCalledWith({
            type: "snapshot",
            orders: [order(7n)],
        });

        // A later drop uses onDisconnected; if its reconnect upgrade also fails, onError fires once for the new outage.
        recovered.serverClose(1001);
        expect(handlers.onDisconnected).toHaveBeenCalledOnce();
        expect(handlers.onError).toHaveBeenCalledOnce();

        await vi.advanceTimersByTimeAsync(10_000);
        await flush();
        FakeWebSocket.instances.at(-1)!.failConnect(1006);
        expect(handlers.onError).toHaveBeenCalledTimes(2);
        expect(handlers.onError.mock.calls[1]![0]).toMatchObject({
            type: "transport",
            error: expect.objectContaining({ realtimeCode: 1006, retryable: true }),
        });
    });

    it("ends the stream when the WebSocket cannot be constructed", async () => {
        const failure = new Error("The operation is insecure.");
        vi.stubGlobal(
            "WebSocket",
            class {
                constructor() {
                    throw failure;
                }
            },
        );
        const { handlers } = setup();
        await flush();

        expect(handlers.onError).toHaveBeenCalledWith(
            expect.objectContaining({ type: "connection", error: failure }),
        );
        expect(handlers.onDisconnected).toHaveBeenCalledOnce();
    });

    it("keeps the connection and subscription when a consumer replaces itself in the same tick", async () => {
        const { stream, unsubscribe } = setup();
        const ws = await confirm("s1");
        snapshot(ws, "s1", "c1");

        unsubscribe();
        const next = subscriber(stream);
        await flush();

        expect(ws.ops("unsubscribe")).toEqual([]);
        expect(ws.closed).toBeUndefined();
        expect(FakeWebSocket.instances).toHaveLength(1);
        expect(next.handlers.onConnected).toHaveBeenCalledOnce();
        expect(next.handlers.onEvent).toHaveBeenCalledWith(
            expect.objectContaining({ type: "snapshot" }),
        );
    });

    it("resets the reconnect backoff after a connection stays up 10 seconds", async () => {
        vi.spyOn(Math, "random").mockReturnValue(0);
        setup();
        const first = await confirm();
        first.serverClose(4408);
        await vi.advanceTimersByTimeAsync(500);
        await openAll();
        const second = FakeWebSocket.instances[1]!;
        for (let i = 0; i < 10; i++) {
            await vi.advanceTimersByTimeAsync(1_000);
            second.receive("", 0n, { case: "heartbeat", value: { serverTsNs: 1n } });
        }
        second.serverClose(4408);

        await vi.advanceTimersByTimeAsync(499);
        expect(FakeWebSocket.instances).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(1);
        await flush();
        expect(FakeWebSocket.instances).toHaveLength(3);
    });

    it("keeps the connection when a connect token refresh fails transiently", async () => {
        const { handlers, fetchConnectToken } = setup();
        const ws = await confirm();
        fetchConnectToken.mockRejectedValueOnce(new NetworkError("offline"));
        ws.receive("", 0n, { case: "tokenExpiring", value: { expiresTsSec: 1n } });
        await flush();

        expect(handlers.onError).toHaveBeenCalledWith(
            expect.objectContaining({ type: "connection_token" }),
        );
        expect(handlers.onDisconnected).not.toHaveBeenCalled();
        expect(ws.closed).toBeUndefined();
    });

    it("ends the stream when a connect token refresh is refused", async () => {
        const { handlers, fetchConnectToken } = setup();
        const ws = await confirm();
        fetchConnectToken.mockRejectedValueOnce(new AuthenticationError("signed out"));
        ws.receive("", 0n, { case: "tokenExpiring", value: { expiresTsSec: 1n } });
        await flush();

        expect(handlers.onError).toHaveBeenCalledWith(
            expect.objectContaining({ type: "connection_token" }),
        );
        expect(handlers.onDisconnected).toHaveBeenCalledOnce();
        expect(ws.closed).toMatchObject({ code: 1000 });
    });

    it.each(["unsubscribe", "disconnect"] as const)(
        "opens no socket after %s while the connect token loads",
        async (stop) => {
            let resolveToken: (token: string) => void = () => {};
            const { stream, unsubscribe } = setup({
                fetchConnectToken: () => new Promise((resolve) => (resolveToken = resolve)),
            });
            if (stop === "unsubscribe") unsubscribe();
            else stream.disconnect();
            await flush();
            resolveToken("connect-token");
            await flush();

            expect(FakeWebSocket.instances).toHaveLength(0);
        },
    );

    it("ends only the subscription the server refuses for the subscription limit", async () => {
        const { stream, handlers } = setup();
        const ws = await confirm("s1");
        const other = subscriber(stream, OTHER_ACCOUNT);
        await flush();
        const request = ws.ops("subscribe").at(-1) as { id: string };

        ws.receive("", 0n, {
            case: "error",
            value: { id: request.id, code: RequestError_Code.TOO_MANY_SUBSCRIPTIONS },
        });

        expect(other.handlers.onError).toHaveBeenCalledWith(
            expect.objectContaining({ type: "subscribe" }),
        );
        expect(other.handlers.onDisconnected).toHaveBeenCalledOnce();
        expect(handlers.onError).not.toHaveBeenCalled();
        expect(ws.closed).toBeUndefined();
    });

    it("keeps a subscription its consumer opens again from onDisconnected after a terminal close", async () => {
        const { stream, handlers } = setup();
        const ws = await confirm();
        let replacement: ReturnType<typeof subscriber> | undefined;
        handlers.onDisconnected.mockImplementation(() => {
            replacement = subscriber(stream);
        });

        ws.serverClose(4403);

        expect(handlers.onDisconnected).toHaveBeenCalledOnce();
        expect(replacement?.handlers.onDisconnected).not.toHaveBeenCalled();
        expect(replacement?.handlers.onError).not.toHaveBeenCalled();
        expect(stream.activeChannels).toBe(1);
        await openAll();
        expect(FakeWebSocket.instances).toHaveLength(2);
        expect(FakeWebSocket.instances[1]!.ops("subscribe")).toHaveLength(1);
    });

    it("keeps a replacement order subscription opened from onError after a terminal close", async () => {
        const { stream, handlers } = setup();
        const ws = await confirm();
        let countsInsideOnError: { channels: number; consumers: number } | undefined;
        let replacement: ReturnType<typeof subscriber> | undefined;
        handlers.onError.mockImplementation(() => {
            countsInsideOnError = {
                channels: stream.activeChannels,
                consumers: stream.totalConsumers,
            };
            replacement = subscriber(stream);
        });

        ws.serverClose(4403, "QA terminal closure echo");

        expect(countsInsideOnError).toEqual({ channels: 0, consumers: 0 });
        expect(handlers.onError).toHaveBeenCalledOnce();
        expect(handlers.onDisconnected).toHaveBeenCalledOnce();
        expect(replacement?.handlers.onError).not.toHaveBeenCalled();
        expect(replacement?.handlers.onDisconnected).not.toHaveBeenCalled();
        expect(stream.activeChannels).toBe(1);
        expect(stream.totalConsumers).toBe(1);
        await openAll();
        expect(FakeWebSocket.instances).toHaveLength(2);
        expect(FakeWebSocket.instances[1]!.ops("subscribe")).toHaveLength(1);
        replacement?.unsubscribe();
    });

    it("keeps a replacement swap subscription opened from onError after a terminal close", async () => {
        const fetchConnectToken = vi.fn(async () => "connect-token");
        const fetchSubscribeToken = vi.fn(async () => "sub-token");
        const stream = new PrivateOrderStream({
            url: "wss://api.test/v1/ws/private",
            fetchConnectToken,
            fetchSubscribeToken,
        });
        const firstOnError = vi.fn();
        const firstOnDisconnected = vi.fn();
        const replacementOnConnected = vi.fn();
        const replacementOnError = vi.fn();
        let stopReplacement: (() => void) | undefined;

        firstOnError.mockImplementation(() => {
            expect(stream.activeChannels).toBe(0);
            expect(stream.totalConsumers).toBe(0);
            stopReplacement = stream.connectSwaps({
                accountId: ACCOUNT,
                onEvent: vi.fn(),
                onConnected: replacementOnConnected,
                onError: replacementOnError,
            });
        });

        stream.connectSwaps({
            accountId: ACCOUNT,
            onEvent: vi.fn(),
            onError: firstOnError,
            onDisconnected: firstOnDisconnected,
        });
        const ws = await confirm();
        ws.serverClose(4403, "QA terminal closure echo");

        expect(firstOnError).toHaveBeenCalledOnce();
        expect(firstOnDisconnected).toHaveBeenCalledOnce();
        expect(replacementOnError).not.toHaveBeenCalled();
        expect(stream.activeChannels).toBe(1);
        await openAll();
        expect(FakeWebSocket.instances).toHaveLength(2);
        const ws2 = FakeWebSocket.instances[1]!;
        const subOps = ws2.ops("subscribe");
        expect(subOps).toHaveLength(1);
        ws2.receive("sw-new", 0n, {
            case: "subscribed",
            value: { id: (subOps[0] as { id: string }).id, account: 42n },
        });
        expect(replacementOnConnected).toHaveBeenCalledOnce();
        stopReplacement?.();
    });

    it("skips onDisconnected when a consumer unsubscribes inside terminal onError", async () => {
        const { handlers, unsubscribe } = setup();
        const ws = await confirm();
        handlers.onError.mockImplementation(() => {
            unsubscribe();
        });

        ws.serverClose(4403);

        expect(handlers.onError).toHaveBeenCalledOnce();
        expect(handlers.onDisconnected).not.toHaveBeenCalled();
    });

    it("does not report an error to a subscription opened from onError", async () => {
        const { stream, handlers } = setup();
        const ws = await confirm();
        let other: ReturnType<typeof subscriber> | undefined;
        handlers.onError.mockImplementationOnce(() => {
            other = subscriber(stream, OTHER_ACCOUNT);
        });

        ws.onmessage?.({ data: "not binary" });

        expect(handlers.onError).toHaveBeenCalledWith(expect.objectContaining({ type: "decode" }));
        expect(other?.handlers.onError).not.toHaveBeenCalled();
    });

    it("backs off a reconnect when a consumer subscribes from onDisconnected", async () => {
        vi.spyOn(Math, "random").mockReturnValue(0);
        const { stream, handlers } = setup();
        const ws = await confirm();
        handlers.onDisconnected.mockImplementation(() => subscriber(stream, OTHER_ACCOUNT));

        ws.serverClose(1001);
        await flush();
        expect(FakeWebSocket.instances).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(500);
        expect(FakeWebSocket.instances).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(20_000);
        expect(FakeWebSocket.instances).toHaveLength(2);
    });

    it("does not report an error to a consumer that joins the account from onError", async () => {
        const { stream, handlers } = setup();
        const ws = await confirm();
        let other: ReturnType<typeof subscriber> | undefined;
        handlers.onError.mockImplementationOnce(() => {
            other = subscriber(stream);
        });

        ws.onmessage?.({ data: "not binary" });

        expect(handlers.onError).toHaveBeenCalledOnce();
        expect(other?.handlers.onError).not.toHaveBeenCalled();
    });

    it("reports a missing global WebSocket after connect returns", async () => {
        vi.stubGlobal("WebSocket", undefined);
        const { handlers } = setup();

        expect(handlers.onError).not.toHaveBeenCalled();
        expect(handlers.onDisconnected).not.toHaveBeenCalled();
        await flush();
        expect(handlers.onError).toHaveBeenCalledWith(
            expect.objectContaining({ type: "connection_token" }),
        );
        expect(handlers.onDisconnected).toHaveBeenCalledOnce();
    });

    it("signals a permanent drop separately from a reconnect", async () => {
        const { stream } = setup();
        const onDropped = vi.fn(),
            onDisconnected = vi.fn();
        stream.connect({ accountId: ACCOUNT, onEvent: vi.fn(), onDropped, onDisconnected });
        await confirm();
        stream.disconnect();
        expect(onDropped).toHaveBeenCalledOnce();
        expect(onDisconnected).not.toHaveBeenCalled();
    });

    it("delivers nothing more once a consumer disconnects the stream mid-delivery", async () => {
        const { stream, handlers } = setup();
        const ws = await confirm();
        const other = subscriber(stream);
        await flush();
        handlers.onEvent.mockImplementation(() => stream.disconnect());

        snapshot(ws, "s1", "c1");

        expect(handlers.onEvent).toHaveBeenCalledOnce();
        expect(other.handlers.onEvent).not.toHaveBeenCalled();
    });

    it("stops catching a late consumer up once it disconnects the stream", async () => {
        const { stream } = setup();
        const ws = await confirm();
        snapshot(ws, "s1", "c1");
        ws.receive("s1", 4n, { case: "unavailable", value: {} });
        const late = subscriber(stream);
        late.handlers.onConnected.mockImplementation(() => stream.disconnect());
        await flush();

        expect(late.handlers.onConnected).toHaveBeenCalledOnce();
        expect(late.handlers.onEvent).not.toHaveBeenCalled();
    });
});

describe("RealtimeClient.connectPrivateOrders", () => {
    beforeEach(() => {
        FakeWebSocket.instances = [];
        vi.stubGlobal("WebSocket", FakeWebSocket);
    });

    afterEach(() => vi.unstubAllGlobals());

    it("fetches tokens for the order channel without the retired :proto suffix", async () => {
        const fetchMock = vi.fn(async (_url: URL | string) => Response.json({ token: "token" }));
        vi.stubGlobal("fetch", fetchMock);
        const client = new RealtimeClient({
            wsUrl: "wss://api.test",
            tokenEndpoint: "https://api.test/v1/rt/token",
            subscribeEndpoint: "https://api.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.test/v1/ws/private",
            hasAuth: () => true,
        });

        // A padded ID passes the base58 check, so the channel must use the trimmed ID.
        const stop = client.connectPrivateOrders({ accountId: ` ${ACCOUNT} `, onEvent: vi.fn() });
        await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
        const ws = FakeWebSocket.instances[0]!;
        ws.open();
        await vi.waitFor(() => expect(ws.ops("subscribe")).toHaveLength(1));

        expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
            "https://api.test/v1/rt/token",
            `https://api.test/v1/rt/subscribe?channel=private%3Aspot%3Aorders%3A${ACCOUNT}`,
        ]);
        expect(ws.ops("subscribe")[0]).toMatchObject({
            channel: Channel.ORDERS,
            account: 42n,
        });
        stop();
        await Promise.resolve();
        expect(ws.closed).toMatchObject({ code: 1000 });
    });

    it("uses canonical acc_-prefixed account IDs without double-prefixing channels and decodes fixed64 account IDs", async () => {
        const fetchMock = vi.fn(async (_url: URL | string) => Response.json({ token: "token" }));
        vi.stubGlobal("fetch", fetchMock);
        const client = new RealtimeClient({
            wsUrl: "wss://api.test",
            tokenEndpoint: "https://api.test/v1/rt/token",
            subscribeEndpoint: "https://api.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.test/v1/ws/private",
            hasAuth: () => true,
        });

        expect(() => client.connectPrivateOrders({ accountId: "j", onEvent: vi.fn() })).toThrow();
        expect(() =>
            client.connectPrivateSwaps({ accountId: "ord_j", onEvent: vi.fn() }),
        ).toThrow();

        const stopOrders = client.connectPrivateOrders({
            accountId: ACCOUNT,
            onEvent: vi.fn(),
        });
        const stopSwaps = client.connectPrivateSwaps({
            accountId: ACCOUNT,
            onEvent: vi.fn(),
        });
        await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
        const ws = FakeWebSocket.instances[0]!;
        ws.open();
        await vi.waitFor(() => expect(ws.ops("subscribe")).toHaveLength(2));

        expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
            "https://api.test/v1/rt/token",
            `https://api.test/v1/rt/subscribe?channel=private%3Aspot%3Aorders%3A${ACCOUNT}`,
            `https://api.test/v1/rt/subscribe?channel=private%3Aswap%3Aswaps%3A${ACCOUNT}`,
        ]);
        expect(ws.ops("subscribe")).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ channel: Channel.ORDERS, account: 42n }),
                expect.objectContaining({ channel: Channel.SWAPS, account: 42n }),
            ]),
        );

        stopOrders();
        stopSwaps();
        await Promise.resolve();
        expect(ws.closed).toMatchObject({ code: 1000 });
    });

    it("ignores TokenFetchCancelledError in PrivateOrderStream without reporting errors or scheduling reconnects", async () => {
        vi.useFakeTimers();
        try {
            const onError = vi.fn();
            const fetchConnectToken = vi.fn(async () => {
                throw new TokenFetchCancelledError();
            });
            const stream = new PrivateOrderStream({
                url: "wss://api.test/v1/ws/private",
                fetchConnectToken,
                fetchSubscribeToken: vi.fn(async () => "sub-token"),
            });
            const stop = stream.connect({ accountId: ACCOUNT, onEvent: vi.fn(), onError });
            await Promise.resolve();
            await Promise.resolve();
            await vi.advanceTimersByTimeAsync(10_000);

            expect(fetchConnectToken).toHaveBeenCalledTimes(1);
            expect(onError).not.toHaveBeenCalled();
            expect(FakeWebSocket.instances).toHaveLength(0);
            stop();
        } finally {
            vi.useRealTimers();
        }
    });

    it("reports missing authentication without opening a socket", async () => {
        const client = new RealtimeClient({
            wsUrl: "wss://api.test",
            tokenEndpoint: "https://api.test/v1/rt/token",
            subscribeEndpoint: "https://api.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.test/v1/ws/private",
        });
        const onError = vi.fn();

        client.connectPrivateOrders({ accountId: ACCOUNT, onEvent: vi.fn(), onError });
        await Promise.resolve();

        expect(onError).toHaveBeenCalledWith(
            expect.objectContaining({ type: "auth", error: expect.any(AuthenticationError) }),
        );
        expect(() => client.connectPrivateOrders({ accountId: ACCOUNT, onEvent: vi.fn() })).toThrow(
            AuthenticationError,
        );
        expect(FakeWebSocket.instances).toHaveLength(0);
    });

    function authedClient(): RealtimeClient {
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => Response.json({ token: "token" })),
        );
        return new RealtimeClient({
            wsUrl: "wss://api.test",
            tokenEndpoint: "https://api.test/v1/rt/token",
            subscribeEndpoint: "https://api.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.test/v1/ws/private",
            hasAuth: () => true,
        });
    }

    /** Waits for the stream's socket, opens it, and confirms its subscription. */
    async function liveSocket(): Promise<FakeWebSocket> {
        await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
        const ws = FakeWebSocket.instances[0]!;
        ws.open();
        await vi.waitFor(() => expect(ws.ops("subscribe")).toHaveLength(1));
        const request = ws.ops("subscribe")[0] as { id: string };
        ws.receive("s1", 0n, { case: "subscribed", value: { id: request.id, account: 42n } });
        return ws;
    }

    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

    it("counts order streams in the connection stats", async () => {
        const client = authedClient();
        client.connectPrivateOrders({ accountId: ACCOUNT, onEvent: vi.fn() });
        await liveSocket();

        expect(client.activeChannels).toBe(1);
        expect(client.totalConsumers).toBe(1);
        client.disconnect();
        expect(client.activeChannels).toBe(0);
    });

    it("reuses a live order stream when a consumer resubscribes in the same tick", async () => {
        const client = authedClient();
        const stop = client.connectPrivateOrders({ accountId: ACCOUNT, onEvent: vi.fn() });
        const ws = await liveSocket();

        stop();
        client.connectPrivateOrders({ accountId: ACCOUNT, onEvent: vi.fn() });
        await tick();

        expect(ws.closed).toBeUndefined();
        expect(ws.ops("unsubscribe")).toEqual([]);
        expect(FakeWebSocket.instances).toHaveLength(1);
        client.disconnect();
    });

    it.each(["disconnect", "disconnectPrivate"] as const)(
        "closes a live order stream silently on %s",
        async (method) => {
            const client = authedClient();
            const onDisconnected = vi.fn();
            const onError = vi.fn();
            client.connectPrivateOrders({
                accountId: ACCOUNT,
                onEvent: vi.fn(),
                onDisconnected,
                onError,
            });
            const ws = await liveSocket();

            client[method]();

            expect(ws.closed).toMatchObject({ code: 1000 });
            expect(onDisconnected).not.toHaveBeenCalled();
            expect(onError).not.toHaveBeenCalled();
        },
    );

    it("does not connect a consumer whose stream was torn down while loading", async () => {
        const client = authedClient();
        client.connectPrivateOrders({ accountId: ACCOUNT, onEvent: vi.fn() });
        client.disconnectPrivate();
        await tick();
        await tick();

        expect(FakeWebSocket.instances).toHaveLength(0);
    });

    it("reports a stream module load failure only to consumers that were not torn down", async () => {
        vi.resetModules();
        vi.doMock("./private-orders.js", () => {
            throw new Error("chunk load failed");
        });
        const unhandled = vi.fn();
        process.on("unhandledRejection", unhandled);
        try {
            const { RealtimeClient: FreshClient } = await import("./client.js");
            const client = new FreshClient({
                wsUrl: "wss://api.test",
                tokenEndpoint: "https://api.test/v1/rt/token",
                subscribeEndpoint: "https://api.test/v1/rt/subscribe",
                privateWsUrl: "wss://api.test/v1/ws/private",
                hasAuth: () => true,
            });
            const torn = { onError: vi.fn(), onDisconnected: vi.fn() };
            client.connectPrivateOrders({ accountId: ACCOUNT, onEvent: vi.fn(), ...torn });
            client.disconnectPrivate();
            const live = { onError: vi.fn(), onDisconnected: vi.fn() };
            client.connectPrivateOrders({ accountId: ACCOUNT, onEvent: vi.fn(), ...live });
            await vi.waitFor(() =>
                expect(live.onError).toHaveBeenCalledWith(
                    expect.objectContaining({ type: "transport_load" }),
                ),
            );
            await tick();

            expect(live.onDisconnected).toHaveBeenCalledOnce();
            expect(torn.onError).not.toHaveBeenCalled();
            expect(torn.onDisconnected).not.toHaveBeenCalled();
            expect(unhandled).not.toHaveBeenCalled();
        } finally {
            process.off("unhandledRejection", unhandled);
            vi.doUnmock("./private-orders.js");
            vi.resetModules();
        }
    });
});

describe("PrivateOrderStream SWAPS channel", () => {
    beforeEach(() => {
        FakeWebSocket.instances = [];
        vi.stubGlobal("WebSocket", FakeWebSocket);
    });

    afterEach(() => vi.unstubAllGlobals());

    it("multiplexes SWAPS and ORDERS on one private WebSocket and keeps staged/installed swap maps separate", async () => {
        const fetchMock = vi.fn(async (_url: URL | string) => Response.json({ token: "token" }));
        vi.stubGlobal("fetch", fetchMock);
        const client = new RealtimeClient({
            wsUrl: "wss://api.test",
            tokenEndpoint: "https://api.test/v1/rt/token",
            subscribeEndpoint: "https://api.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.test/v1/ws/private",
            hasAuth: () => true,
        });

        const swapEvents: unknown[] = [];
        const orderEvents: unknown[] = [];
        const stopSwaps = client.connectPrivateSwaps({
            accountId: ` ${ACCOUNT} `,
            onEvent: (event) => swapEvents.push(event),
        });
        const stopOrders = client.connectPrivateOrders({
            accountId: ACCOUNT,
            onEvent: (event) => orderEvents.push(event),
        });

        await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
        const ws = FakeWebSocket.instances[0]!;
        ws.open();
        await vi.waitFor(() => expect(ws.ops("subscribe")).toHaveLength(2));

        const subRequests = ws.ops("subscribe") as Array<{ id: string; channel: Channel }>;
        const swapsSub = subRequests.find((req) => req.channel === Channel.SWAPS)!;
        const ordersSub = subRequests.find((req) => req.channel === Channel.ORDERS)!;
        expect(swapsSub).toBeDefined();
        expect(ordersSub).toBeDefined();
        expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain(
            `https://api.test/v1/rt/subscribe?channel=private%3Aswap%3Aswaps%3A${ACCOUNT}`,
        );
        expect(swapsSub).toMatchObject({ channel: Channel.SWAPS, account: 42n });
        expect(ordersSub).toMatchObject({ channel: Channel.ORDERS, account: 42n });
        expect(client.activeChannels).toBe(2);
        expect(client.totalConsumers).toBe(2);

        ws.receive("sw1", 0n, { case: "subscribed", value: { id: swapsSub.id, account: 42n } });
        const bigSwapId = (1n << 62n) + 7n;
        const bigVersion = (1n << 60n) + 2n;
        const swapV2 = create(SwapSchema, {
            swapId: bigSwapId,
            version: bigVersion,
            purpose: SwapPurpose.USER,
        });
        ws.receive("sw1", 1n, { case: "snapshotBegin", value: { epoch: 0n } });
        ws.receive("sw1", 2n, { case: "snapshotPage", value: { swaps: [swapV2] } });
        ws.receive("sw1", 3n, { case: "snapshotEnd", value: { cursor: "c1", count: 1 } });
        ws.receive("sw1", 4n, { case: "ready", value: {} });

        // During a resync, staged swaps stay separate from installed swaps until SnapshotEnd.
        const swapV3 = create(SwapSchema, {
            swapId: bigSwapId,
            version: bigVersion + 1n,
            purpose: SwapPurpose.YIELD_ROUTING,
        });
        ws.receive("sw1", 5n, { case: "resyncRequired", value: {} });
        ws.receive("sw1", 6n, { case: "snapshotBegin", value: { epoch: 0n } });
        ws.receive("sw1", 7n, { case: "snapshotPage", value: { swaps: [swapV3] } });

        // Late consumer joining mid-resync still sees the installed v2 snapshot, not staged v3.
        const lateEvents: unknown[] = [];
        const stopLate = client.connectPrivateSwaps({
            accountId: ACCOUNT,
            onEvent: (event) => lateEvents.push(event),
        });
        await Promise.resolve();
        expect(lateEvents).toEqual([{ type: "snapshot", swaps: [swapV2] }, { type: "ready" }]);

        // SnapshotEnd installs v3 atomically for all consumers.
        ws.receive("sw1", 8n, { case: "snapshotEnd", value: { cursor: "c2", count: 1 } });
        expect(swapEvents).toContainEqual({ type: "snapshot", swaps: [swapV3] });
        expect(lateEvents).toContainEqual({ type: "snapshot", swaps: [swapV3] });

        // Unit updates preserve 64-bit swapId and version and ignore stale versions in installed state.
        const staleV2 = create(SwapSchema, { swapId: bigSwapId, version: bigVersion });
        ws.receive("sw1", 9n, {
            case: "unit",
            value: { nextCursor: "c3", swaps: [staleV2], removedSwapIds: [] },
        });
        const lateAfterStale: unknown[] = [];
        const stopLate2 = client.connectPrivateSwaps({
            accountId: ACCOUNT,
            onEvent: (event) => lateAfterStale.push(event),
        });
        await Promise.resolve();
        expect(lateAfterStale[0]).toEqual({ type: "snapshot", swaps: [swapV3] });

        ws.receive("sw1", 10n, {
            case: "unavailable",
            value: { reason: UnavailableReason.NOT_READY },
        });
        ws.receive("sw1", 11n, { case: "available", value: {} });
        expect(swapEvents).toContainEqual({ type: "stale", stale: true });
        expect(swapEvents).toContainEqual({ type: "stale", stale: false });

        stopLate2();
        stopLate();
        stopSwaps();
        stopOrders();
        await Promise.resolve();
        expect(ws.closed).toMatchObject({ code: 1000 });
    });

    it("catches a late consumer up newest first, including swaps created after the snapshot", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => Response.json({ token: "token" })),
        );
        const client = new RealtimeClient({
            wsUrl: "wss://api.test",
            tokenEndpoint: "https://api.test/v1/rt/token",
            subscribeEndpoint: "https://api.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.test/v1/ws/private",
            hasAuth: () => true,
        });
        const stop = client.connectPrivateSwaps({ accountId: ACCOUNT, onEvent: () => {} });
        await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
        const ws = FakeWebSocket.instances[0]!;
        ws.open();
        await vi.waitFor(() => expect(ws.ops("subscribe")).toHaveLength(1));
        const { id } = ws.ops("subscribe")[0] as { id: string };
        const swap = (swapId: bigint, seconds: bigint, version = 1n) =>
            create(SwapSchema, { swapId, version, createdAt: { seconds } });

        ws.receive("sw1", 0n, { case: "subscribed", value: { id, account: 42n } });
        ws.receive("sw1", 1n, { case: "snapshotBegin", value: { epoch: 0n } });
        ws.receive("sw1", 2n, {
            case: "snapshotPage",
            value: { swaps: [swap(2n, 60n), swap(1n, 0n)] },
        });
        ws.receive("sw1", 3n, { case: "snapshotEnd", value: { cursor: "c1", count: 2 } });
        ws.receive("sw1", 4n, {
            case: "unit",
            value: { nextCursor: "c2", swaps: [swap(3n, 120n), swap(2n, 60n, 2n)] },
        });

        const late: Array<{ type: string; swaps?: Array<{ swapId: bigint }> }> = [];
        const stopLate = client.connectPrivateSwaps({
            accountId: ACCOUNT,
            onEvent: (event) => late.push(event),
        });
        await Promise.resolve();
        expect(late[0]?.swaps?.map((s) => s.swapId)).toEqual([3n, 2n, 1n]);

        stopLate();
        stop();
    });

    it("reports throwing onConnected and onDisconnected with subscribed_handler and unsubscribed_handler", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => Response.json({ token: "token" })),
        );
        const client = new RealtimeClient({
            wsUrl: "wss://api.test",
            tokenEndpoint: "https://api.test/v1/rt/token",
            subscribeEndpoint: "https://api.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.test/v1/ws/private",
            hasAuth: () => true,
        });
        const onError = vi.fn();
        const stop = client.connectPrivateSwaps({
            accountId: ACCOUNT,
            onEvent: () => {},
            onConnected: () => {
                throw new Error("swaps open boom");
            },
            onDisconnected: () => {
                throw new Error("swaps close boom");
            },
            onError,
        });

        await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
        const ws = FakeWebSocket.instances[0]!;
        ws.open();
        await vi.waitFor(() => expect(ws.ops("subscribe")).toHaveLength(1));
        const { id } = ws.ops("subscribe")[0] as { id: string };

        ws.receive("sw1", 0n, { case: "subscribed", value: { id, account: 42n } });
        ws.serverClose(1001);

        expect(onError.mock.calls.map(([ctx]) => [ctx.type, ctx.error.message])).toEqual([
            ["subscribed_handler", "swaps open boom"],
            ["unsubscribed_handler", "swaps close boom"],
        ]);

        stop();
    });
});
