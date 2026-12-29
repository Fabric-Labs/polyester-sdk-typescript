import { create, fromBinary, toBinary, type MessageInitShape } from "@bufbuild/protobuf";
import type { Order } from "../gen/orders/v1/orders_read_pb.js";
import type { Swap } from "../gen/swap/v1/swap_pb.js";
import {
    Channel,
    ClientMessageSchema,
    RequestError_Code,
    ServerMessageSchema,
    UnavailableReason,
    type Unit,
} from "../gen/privatews/v1/private_ws_pb.js";
import { ConfigurationError, PolyesterError, RealtimeError } from "../shared/errors.js";
import {
    createSdkSubscriptionErrorContext,
    notifySubscriptionError,
    type SdkSubscriptionErrorContext,
} from "../shared/subscription-errors.js";
import { requireCanonicalPublicId } from "../utils/public-id.js";
import { TokenFetchCancelledError } from "./token-fetch-cancelled.js";

export const PRIVATE_WS_SUBPROTOCOL = "polyester.v1.proto";
const HEARTBEAT_TIMEOUT_MS = 3_000;
/** Heartbeats keep the connection alive without answering a Subscribe, so it gets its own deadline. */
const SUBSCRIBE_ACK_TIMEOUT_MS = 30_000;
const BACKOFF_BASE_MS = 500;
/** WebSocket 1013 (Try Again Later) retries with jittered backoff and at least a 1 s delay. */
const TRY_AGAIN_LATER_CLOSE_CODE = 1013;
const TRY_AGAIN_LATER_BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 10_000;
/** A connection that stayed up this long resets the reconnect backoff. */
const STABLE_CONNECTION_MS = 10_000;
/** A malformed frame (4400) and a rejected connect token (4403) recur on every reconnect. */
const TERMINAL_CLOSE_CODES = new Set([4400, 4403]);
/** Larger frames are dropped undecoded with the connection; a full 256-order page is far smaller. */
export const MAX_PRIVATE_FRAME_BYTES = 4 * 1024 * 1024;
/** A snapshot staging more pages than this ends its subscription, so a snapshot never ending stays bounded. */
export const MAX_SNAPSHOT_BYTES = 64 * 1024 * 1024;
export const MAX_SNAPSHOT_ORDERS = 100_000;
export const MAX_SNAPSHOT_SWAPS = 100_000;

/** One delivery of an account's order stream. */
export type PrivateOrdersEvent =
    /** The account's full live view; replace local state with it. */
    | { type: "snapshot"; orders: Order[] }
    /** One change, applied whole. */
    | { type: "unit"; unit: Unit }
    /**
     * The account's live view is temporarily behind (`true`) or caught up (`false`).
     * `orderIds`, when set, names the only orders behind; the rest of the view is current.
     */
    | { type: "stale"; stale: boolean; orderIds?: bigint[] }
    /**
     * The stream reflects every order change acknowledged before it subscribed, including
     * every order read made before then. Any `stale` (`Unavailable`) that applies when `ready`
     * arrives comes before it on the same subscription, so a `ready` with no `stale: true`
     * outstanding means every order the view holds shows its current state. Wait for it before
     * relying on the stream. Sent once per server subscription, so again after each resubscribe
     * or reconnect.
     */
    | { type: "ready" };

/** One delivery of an account's swap stream. */
export type PrivateSwapsEvent =
    /** The account's full live swap view in `list` order; replace local state with it. */
    | { type: "snapshot"; swaps: Swap[] }
    /** One change, applied whole. */
    | { type: "unit"; unit: Unit }
    /** The account's live swap view is loading or temporarily behind (`true`) or caught up (`false`). */
    | { type: "stale"; stale: boolean }
    /**
     * The stream covers every swap published when it subscribed. A `create` that just returned
     * may still be awaiting publication and arrive after `ready`. Sent once per server
     * subscription, so again after each resubscribe or reconnect.
     */
    | { type: "ready" };

export interface ConnectPrivateOrdersParams {
    /** The account's `acc_`-prefixed public ID. */
    accountId: string;
    onEvent: (event: PrivateOrdersEvent) => void;
    /** Called when the server confirms the subscription, again after each reconnect. */
    onConnected?: () => void;
    /** Called when the connection carrying the subscription drops. */
    onDisconnected?: () => void;
    onDropped?: () => void;
    onError?: (ctx: SdkSubscriptionErrorContext) => void;
}

export interface ConnectPrivateSwapsParams {
    /** The funding account's `acc_`-prefixed public ID. */
    accountId: string;
    onEvent: (event: PrivateSwapsEvent) => void;
    /** Called when the server confirms the subscription, again after each reconnect. */
    onConnected?: () => void;
    /** Called when the connection carrying the subscription drops. */
    onDisconnected?: () => void;
    onDropped?: () => void;
    onError?: (ctx: SdkSubscriptionErrorContext) => void;
}

export interface PrivateOrderStreamConfig {
    url: string;
    fetchConnectToken: () => Promise<string>;
    fetchSubscribeToken: (channel: string) => Promise<string>;
    /** Called when the socket detaches or shuts down so pending `Retry-After` token waits wake promptly. */
    onInvalidate?: () => void;
}

type ClientOp = MessageInitShape<typeof ClientMessageSchema>["op"];

interface BaseConsumerParams {
    accountId: string;
    onConnected?: () => void;
    onDisconnected?: () => void;
    onDropped?: () => void;
    onError?: (ctx: SdkSubscriptionErrorContext) => void;
}

interface Consumer<TParams extends BaseConsumerParams = BaseConsumerParams> {
    params: TParams;
    /** False until a consumer that joined a running subscription received its current state. */
    caughtUp: boolean;
    /** Set when the consumer's unsubscribe function runs; suppresses callbacks already in flight. */
    closed?: boolean;
}

interface BaseStreamSubscription {
    channel: string;
    account: bigint;
    /** Monotonic epoch for this subscription instance; bumped on replacement or resubscribe. */
    tokenEpoch: number;
    /** Server subscription ID; empty until Subscribed. */
    sub: string;
    seq: bigint;
    /** Last applied resume position, carried across resubscribes and reconnects. */
    cursor: string;
    /** Frame bytes of the staged pages. */
    stagedBytes: number;
    /** The last connection state consumers were told about. */
    state: "pending" | "connected" | "disconnected";
    /** The current server subscription sent Ready. */
    ready: boolean;
    /** The current server subscription sent Unavailable, so its Ready cannot clear staleness. */
    unavailableSeen: boolean;
    /** Subscribe attempts since the subscription last delivered data; drives retry backoff. */
    retries: number;
    retryTimer: ReturnType<typeof setTimeout> | null;
}

interface OrdersSubscription extends BaseStreamSubscription {
    kind: "orders";
    protoChannel: Channel.ORDERS;
    consumers: Set<Consumer<ConnectPrivateOrdersParams>>;
    staged: Order[] | null;
    /** The account's live view as last applied, for consumers that join later; null before the first snapshot. */
    orders: Map<bigint, Order> | null;
    /** What consumers were last told is stale, until they are told it caught up. */
    stale: { orderIds?: bigint[] } | null;
}

interface StagedSwaps {
    items: Map<bigint, Swap>;
    count: number;
}

interface SwapsSubscription extends BaseStreamSubscription {
    kind: "swaps";
    protoChannel: Channel.SWAPS;
    consumers: Set<Consumer<ConnectPrivateSwapsParams>>;
    /** Separate from `swaps` so a resync snapshot installs atomically at SnapshotEnd. */
    staged: StagedSwaps | null;
    /** The account's installed live swap view, for consumers that join later; null before the first snapshot. */
    swaps: Map<bigint, Swap> | null;
    /** Whether consumers were last told the swap view is stale, until Available. */
    stale: boolean;
}

/** One server subscription per account and channel, shared by every consumer of that channel. */
type StreamSubscription = OrdersSubscription | SwapsSubscription;

type PendingRequest = {
    kind: "subscribe" | "refresh";
    s: StreamSubscription;
    /** Deadline for the server's answer to a Subscribe. */
    timer?: ReturnType<typeof setTimeout>;
};

/** `baseMs` doubling to 10 s, jittered over the upper half of each step (`[baseMs, 2*baseMs)` on attempt 0). */
function backoffMs(attempt: number, baseMs = BACKOFF_BASE_MS): number {
    const ceiling = Math.min(BACKOFF_MAX_MS, baseMs * 2 ** (attempt + 1));
    return ceiling / 2 + Math.random() * (ceiling / 2);
}

function createdNs(swap: Swap): bigint {
    const t = swap.createdAt;
    return t ? t.seconds * 1_000_000_000n + BigInt(t.nanos) : 0n;
}

function isTerminalTokenError(error: unknown): boolean {
    return error instanceof PolyesterError && !error.retryable;
}

interface ConnectErrorDetail {
    message?: string;
    status?: number;
    cause?: unknown;
}

function connectErrorDetail(event: Event): ConnectErrorDetail {
    const raw = event as { message?: unknown; error?: unknown };
    const cause = raw.error instanceof Error ? raw.error : undefined;
    const message =
        typeof raw.message === "string" && raw.message ? raw.message : cause?.message || undefined;
    // Runtimes that expose a refused upgrade HTTP status word it as e.g.
    // "Expected 101 status code: 429" (Bun) or "Unexpected server response: 429" (Node/ws).
    const statusMatch = message
        ? /\b(?:status code|server response)[:\s]+(\d{3})\b/iu.exec(message)
        : null;
    const status = statusMatch ? Number(statusMatch[1]) : undefined;
    return { message, status, cause };
}

/**
 * Account order streams over the private WebSocket (`/v1/ws/private`). One
 * connection carries every subscription; each resumes from its last cursor
 * after a gap, an expired token, or a reconnect.
 */
export class PrivateOrderStream {
    readonly #config: PrivateOrderStreamConfig;
    /** Keyed by channel. A subscription whose last consumer left stays until the next microtask. */
    readonly #subs = new Map<string, StreamSubscription>();
    readonly #pending = new Map<string, PendingRequest>();
    readonly #bySub = new Map<string, StreamSubscription>();
    /** IDs of Unsubscribe requests awaiting their answer. */
    readonly #unsubscribing = new Set<string>();
    #ws: WebSocket | null = null;
    /** A connect token fetch for the next socket is in flight. */
    #connecting = false;
    /** Bumped on shutdown so a token fetch that outlived it opens nothing. */
    #generation = 0;
    /** Bumped on every detach/shutdown so in-flight connection or subscribe token fetches become stale. */
    #socketEpoch = 0;
    /** Allocates monotonic per-subscription token epochs so replaced channels never revive stale token fetches. */
    #subEpochSeq = 0;
    #authSent = false;
    #authSentAt = 0;
    /** Runtime detail from `ws.onerror` for the in-flight connect attempt. */
    #connectError: ConnectErrorDetail | null = null;
    /** First failed-connect error of the current outage; cleared once a socket opens or shuts down. */
    #outageError: RealtimeError | null = null;
    #reconnectAttempt = 0;
    #reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    #heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
    #requestSeq = 0;

    constructor(config: PrivateOrderStreamConfig) {
        this.#config = config;
    }

    /** Throws ValidationError when accountId is not a canonical `acc_`-prefixed public ID. */
    connect(params: ConnectPrivateOrdersParams): () => void {
        const { id: accountId, value: account } = requireCanonicalPublicId(
            "account",
            params.accountId,
            "accountId",
        );
        const channel = `private:spot:orders:${accountId}`;
        const existing = this.#subs.get(channel);
        if (existing?.kind === "orders") {
            const consumer: Consumer<ConnectPrivateOrdersParams> = { params, caughtUp: false };
            existing.consumers.add(consumer);
            queueMicrotask(() => this.#catchUp(existing, consumer));
            return () => this.#remove(existing, consumer);
        }
        const consumer: Consumer<ConnectPrivateOrdersParams> = { params, caughtUp: true };
        const s: OrdersSubscription = {
            kind: "orders",
            protoChannel: Channel.ORDERS,
            consumers: new Set([consumer]),
            channel,
            account,
            tokenEpoch: ++this.#subEpochSeq,
            sub: "",
            seq: 0n,
            cursor: "",
            staged: null,
            stagedBytes: 0,
            orders: null,
            state: "pending",
            stale: null,
            ready: false,
            unavailableSeen: false,
            retries: 0,
            retryTimer: null,
        };
        return this.#register(s, consumer);
    }

    /** Throws ValidationError when accountId is not a canonical `acc_`-prefixed public ID. */
    connectSwaps(params: ConnectPrivateSwapsParams): () => void {
        const { id: accountId, value: account } = requireCanonicalPublicId(
            "account",
            params.accountId,
            "accountId",
        );
        const channel = `private:swap:swaps:${accountId}`;
        const existing = this.#subs.get(channel);
        if (existing?.kind === "swaps") {
            const consumer: Consumer<ConnectPrivateSwapsParams> = { params, caughtUp: false };
            existing.consumers.add(consumer);
            queueMicrotask(() => this.#catchUp(existing, consumer));
            return () => this.#remove(existing, consumer);
        }
        const consumer: Consumer<ConnectPrivateSwapsParams> = { params, caughtUp: true };
        const s: SwapsSubscription = {
            kind: "swaps",
            protoChannel: Channel.SWAPS,
            consumers: new Set([consumer]),
            channel,
            account,
            tokenEpoch: ++this.#subEpochSeq,
            sub: "",
            seq: 0n,
            cursor: "",
            staged: null,
            stagedBytes: 0,
            swaps: null,
            state: "pending",
            stale: false,
            ready: false,
            unavailableSeen: false,
            retries: 0,
            retryTimer: null,
        };
        return this.#register(s, consumer);
    }

    #register<TSub extends StreamSubscription, TParams extends BaseConsumerParams>(
        s: TSub,
        consumer: Consumer<TParams>,
    ): () => void {
        this.#subs.set(s.channel, s);
        if (this.#ws && this.#authSent) void this.#subscribe(this.#ws, s);
        else if (!this.#ws && !this.#connecting && !this.#reconnectTimer) this.#open();
        else if (this.#outageError) {
            const outage = this.#outageError;
            queueMicrotask(() => {
                if (
                    this.#outageError === outage &&
                    this.#isCurrent(s) &&
                    this.#hasConsumer(s, consumer)
                ) {
                    this.#reportConsumer(s.channel, consumer, "transport", outage);
                }
            });
        }
        return () => this.#remove(s, consumer);
    }

    #hasConsumer(s: StreamSubscription, c: Consumer): boolean {
        return (s.consumers as Set<Consumer>).has(c);
    }

    /** Explicit disposal is distinct from a close that can reconnect. */
    disconnect(): void {
        const drops: Array<() => void> = [];
        for (const s of this.#subs.values()) {
            this.#clearRetry(s);
            for (const c of s.consumers) {
                if (c.params.onDropped)
                    drops.push(() => this.#call(s.channel, c, () => c.params.onDropped?.()));
            }
            // A consumer that disconnects mid-delivery stops deliveries to the rest.
            s.consumers.clear();
        }
        this.#subs.clear();
        this.#shutdown();
        for (const drop of drops) drop();
    }

    /** Accounts with at least one consumer. */
    get activeChannels(): number {
        let count = 0;
        for (const s of this.#subs.values()) if (s.consumers.size > 0) count++;
        return count;
    }

    get totalConsumers(): number {
        let count = 0;
        for (const s of this.#subs.values()) count += s.consumers.size;
        return count;
    }

    /** Gives a consumer that joined a running subscription what the others already know. */
    #catchUp(s: OrdersSubscription, c: Consumer<ConnectPrivateOrdersParams>): void;
    #catchUp(s: SwapsSubscription, c: Consumer<ConnectPrivateSwapsParams>): void;
    #catchUp(s: StreamSubscription, c: Consumer): void {
        if (!this.#isCurrent(s) || !this.#hasConsumer(s, c)) return;
        c.caughtUp = true;
        if (s.state === "connected") {
            this.#deliverTo(s, c, () => c.params.onConnected?.(), "subscribed_handler");
        }
        if (s.kind === "orders") {
            const params = (c as Consumer<ConnectPrivateOrdersParams>).params;
            const orders = s.orders && [...s.orders.values()];
            if (orders) this.#deliverTo(s, c, () => params.onEvent({ type: "snapshot", orders }));
            const { stale } = s;
            if (stale) {
                this.#deliverTo(s, c, () =>
                    params.onEvent({ type: "stale", stale: true, ...stale }),
                );
            }
            if (s.ready) this.#deliverTo(s, c, () => params.onEvent({ type: "ready" }));
        } else {
            const params = (c as Consumer<ConnectPrivateSwapsParams>).params;
            // Units append new swaps at the end; replay in `list` order, newest first.
            const swaps =
                s.swaps &&
                [...s.swaps.values()].sort((a, b) => Number(createdNs(b) - createdNs(a)));
            if (swaps) this.#deliverTo(s, c, () => params.onEvent({ type: "snapshot", swaps }));
            if (s.stale) {
                this.#deliverTo(s, c, () => params.onEvent({ type: "stale", stale: true }));
            }
            if (s.ready) this.#deliverTo(s, c, () => params.onEvent({ type: "ready" }));
        }
        if (this.#outageError && s.state !== "connected") {
            this.#reportConsumer(s.channel, c, "transport", this.#outageError);
        }
    }

    /** Fetches the connect token first: the server closes a socket that sends no Auth within 5 seconds. */
    #open(): void {
        const WebSocketCtor = globalThis.WebSocket;
        if (!WebSocketCtor) {
            // Reported after connect() returns, like every other connection failure.
            queueMicrotask(() =>
                this.#terminateAll(
                    "connection_token",
                    new ConfigurationError("The private order stream requires a global WebSocket."),
                ),
            );
            return;
        }
        const generation = this.#generation;
        this.#connecting = true;
        this.#config.fetchConnectToken().then(
            (token) => {
                if (generation !== this.#generation) return;
                this.#connecting = false;
                let ws: WebSocket;
                try {
                    ws = new WebSocketCtor(this.#config.url, PRIVATE_WS_SUBPROTOCOL);
                } catch (error) {
                    // A bad URL or a blocked insecure socket fails the same way on every retry.
                    this.#terminateAll("connection", error);
                    return;
                }
                ws.binaryType = "arraybuffer";
                this.#ws = ws;
                this.#authSent = false;
                this.#connectError = null;
                ws.onopen = () => this.#authenticate(ws, token);
                ws.onmessage = (event: MessageEvent) => this.#onFrame(ws, event.data);
                ws.onerror = (event: Event) => {
                    if (this.#ws === ws) this.#connectError = connectErrorDetail(event);
                };
                ws.onclose = (event: CloseEvent) => this.#onClosed(ws, event.code, event.reason);
            },
            (error: unknown) => {
                if (generation !== this.#generation) return;
                this.#connecting = false;
                if (error instanceof TokenFetchCancelledError) return;
                if (isTerminalTokenError(error)) {
                    this.#terminateAll("connection_token", error);
                    return;
                }
                this.#reportAll("connection_token", error);
                this.#scheduleReconnect();
            },
        );
    }

    #authenticate(ws: WebSocket, token: string): void {
        this.#connectError = null;
        this.#outageError = null;
        this.#send(ws, { case: "auth", value: { token } });
        this.#authSent = true;
        this.#authSentAt = Date.now();
        this.#armHeartbeat(ws);
        for (const s of this.#subs.values()) void this.#subscribe(ws, s);
    }

    /** Monotonic epoch bumped whenever the socket detaches or the stream shuts down. */
    get socketEpoch(): number {
        return this.#socketEpoch;
    }

    /** Current subscription token epoch for a channel, or null if no subscription is active. */
    channelTokenEpoch(channel: string): number | null {
        return this.#subs.get(channel)?.tokenEpoch ?? null;
    }

    /** Returns true while any subscription (or the given channel) still has an active consumer. */
    hasActiveConsumer(channel?: string): boolean {
        if (channel !== undefined) {
            return (this.#subs.get(channel)?.consumers.size ?? 0) > 0;
        }
        for (const s of this.#subs.values()) {
            if (s.consumers.size > 0) return true;
        }
        return false;
    }

    async #reauthenticate(ws: WebSocket): Promise<void> {
        try {
            const token = await this.#config.fetchConnectToken();
            if (this.#ws === ws) this.#send(ws, { case: "auth", value: { token } });
        } catch (error) {
            if (this.#ws !== ws || error instanceof TokenFetchCancelledError) return;
            if (isTerminalTokenError(error)) this.#terminateAll("connection_token", error);
            else this.#reportAll("connection_token", error);
        }
    }

    #isCurrent(s: StreamSubscription): boolean {
        return this.#subs.get(s.channel) === s;
    }

    async #subscribe(ws: WebSocket, s: StreamSubscription): Promise<void> {
        if (!this.#isCurrent(s)) return;
        const id = this.#nextRequestId();
        const request: PendingRequest = { kind: "subscribe", s };
        this.#pending.set(id, request);
        let token: string;
        try {
            token = await this.#config.fetchSubscribeToken(s.channel);
        } catch (error) {
            if (this.#pending.get(id)?.s !== s) return;
            this.#pending.delete(id);
            if (error instanceof TokenFetchCancelledError) return;
            if (isTerminalTokenError(error)) {
                this.#terminate(s, "subscription_token", error);
                return;
            }
            this.#report(s, "subscription_token", error);
            this.#retrySubscribe(ws, s);
            return;
        }
        if (this.#ws !== ws || this.#pending.get(id)?.s !== s) return;
        this.#send(ws, {
            case: "subscribe",
            value: {
                id,
                channel: s.protoChannel,
                account: s.account,
                token,
                cursor: s.cursor,
            },
        });
        request.timer = setTimeout(() => this.#expireSubscribe(ws, id), SUBSCRIBE_ACK_TIMEOUT_MS);
    }

    /**
     * Ends a subscription the server never confirmed; one it confirmed before reports the
     * timeout and subscribes again. A late Subscribed for the expired request is unsubscribed.
     */
    #expireSubscribe(ws: WebSocket, id: string): void {
        const request = this.#settle(id);
        if (!request) return;
        const error = new RealtimeError("Private order subscribe acknowledgement timed out", {
            retryable: true,
        });
        if (request.s.state === "pending") {
            this.#terminate(request.s, "subscribe", error);
            return;
        }
        this.#report(request.s, "subscribe", error);
        this.#retrySubscribe(ws, request.s);
    }

    /** Forgets a request and its answer deadline. */
    #settle(id: string): PendingRequest | undefined {
        const request = this.#pending.get(id);
        clearTimeout(request?.timer);
        this.#pending.delete(id);
        return request;
    }

    /** Subscribes again after a backoff that grows until the subscription delivers data. */
    #retrySubscribe(ws: WebSocket, s: StreamSubscription): void {
        this.#clearRetry(s);
        s.retryTimer = setTimeout(
            () => {
                s.retryTimer = null;
                if (this.#ws === ws && this.#isCurrent(s) && !s.sub) void this.#subscribe(ws, s);
            },
            backoffMs(s.retries++),
        );
    }

    #clearRetry(s: StreamSubscription): void {
        if (s.retryTimer) clearTimeout(s.retryTimer);
        s.retryTimer = null;
    }

    async #refresh(ws: WebSocket, s: StreamSubscription): Promise<void> {
        const sub = s.sub;
        let token: string;
        try {
            token = await this.#config.fetchSubscribeToken(s.channel);
        } catch (error) {
            if (error instanceof TokenFetchCancelledError) return;
            // An unrefreshed subscription ends with TOKEN_EXPIRED and resubscribes.
            if (this.#ws === ws && s.sub === sub) this.#report(s, "subscription_token", error);
            return;
        }
        if (this.#ws !== ws || s.sub !== sub) return;
        const id = this.#nextRequestId();
        this.#pending.set(id, { kind: "refresh", s });
        this.#send(ws, { case: "subscribeRefresh", value: { id, sub, token } });
    }

    /**
     * Drops the server subscription and subscribes again from the last applied cursor:
     * at once the first time, then with backoff until the subscription delivers data.
     */
    #resubscribe(ws: WebSocket, s: StreamSubscription): void {
        s.tokenEpoch = ++this.#subEpochSeq;
        if (s.sub) {
            this.#bySub.delete(s.sub);
            this.#unsubscribe(ws, s.sub);
        }
        s.sub = "";
        s.seq = 0n;
        s.staged = null;
        s.stagedBytes = 0;
        s.ready = false;
        if (s.retries > 0) {
            this.#retrySubscribe(ws, s);
        } else {
            s.retries = 1;
            void this.#subscribe(ws, s);
        }
        // Consumers see the gap as a close and the replacement's Subscribed as a reopen.
        if (s.state === "connected") {
            s.state = "disconnected";
            this.#deliver(s, (p) => p.onDisconnected?.(), "unsubscribed_handler");
        }
    }

    #clearStale(s: StreamSubscription): void {
        if (s.kind === "orders") {
            s.stale = null;
            this.#deliver(s, (p) => p.onEvent({ type: "stale", stale: false }));
        } else {
            s.stale = false;
            this.#deliver(s, (p) => p.onEvent({ type: "stale", stale: false }));
        }
    }

    #unsubscribe(ws: WebSocket, sub: string): void {
        const id = this.#nextRequestId();
        this.#unsubscribing.add(id);
        this.#send(ws, { case: "unsubscribe", value: { id, sub } });
    }

    #onFrame(ws: WebSocket, data: unknown): void {
        if (this.#ws !== ws) return;
        this.#armHeartbeat(ws);
        if (!(data instanceof ArrayBuffer)) {
            this.#reportAll(
                "decode",
                new RealtimeError("Expected a binary private WebSocket frame"),
            );
            return;
        }
        if (data.byteLength > MAX_PRIVATE_FRAME_BYTES) {
            this.#reportAll(
                "decode",
                new RealtimeError(
                    `Private WebSocket frame of ${data.byteLength} bytes exceeds ${MAX_PRIVATE_FRAME_BYTES}`,
                ),
            );
            // Reconnects with backoff; dropping the socket releases every staged snapshot.
            this.#drop(ws, 1009, "frame too large");
            return;
        }
        let msg;
        try {
            msg = fromBinary(ServerMessageSchema, new Uint8Array(data));
        } catch (error) {
            this.#reportAll("decode", error);
            return;
        }
        const frame = msg.frame;

        switch (frame.case) {
            case "subscribed": {
                const request = this.#pending.get(frame.value.id);
                if (request?.kind !== "subscribe") {
                    // Its consumer left before the server confirmed it.
                    if (msg.sub) this.#unsubscribe(ws, msg.sub);
                    return;
                }
                this.#settle(frame.value.id);
                const s = request.s;
                s.sub = msg.sub;
                s.seq = 0n;
                this.#bySub.set(msg.sub, s);
                if (s.state !== "connected") {
                    s.state = "connected";
                    this.#deliver(s, (p) => p.onConnected?.(), "subscribed_handler");
                }
                // Staleness carries over until this subscription proves the view current:
                // Available, or a Ready with no Unavailable before it.
                s.unavailableSeen = false;
                return;
            }
            case "subscribeRefreshed":
                this.#pending.delete(frame.value.id);
                return;
            case "unsubscribed":
                if (this.#unsubscribing.delete(frame.value.id)) return;
                break;
            case "error":
                this.#onRequestError(ws, msg.sub, frame.value);
                return;
            case "tokenExpiring":
                void this.#reauthenticate(ws);
                return;
        }

        const s = this.#bySub.get(msg.sub);
        if (!s) return;
        if (msg.seq > 0n) {
            if (msg.seq !== s.seq + 1n) {
                this.#resubscribe(ws, s);
                return;
            }
            s.seq = msg.seq;
        }

        switch (frame.case) {
            case "snapshotBegin":
                if (s.kind === "orders") s.staged = [];
                else s.staged = { items: new Map(), count: 0 };
                s.stagedBytes = 0;
                return;
            case "snapshotPage": {
                if (!s.staged) return;
                s.stagedBytes += data.byteLength;
                if (s.kind === "orders") {
                    const count = s.staged.length + frame.value.orders.length;
                    if (s.stagedBytes > MAX_SNAPSHOT_BYTES || count > MAX_SNAPSHOT_ORDERS) {
                        s.staged = null;
                        // The same account sends the same snapshot again, so retrying cannot help.
                        this.#terminate(
                            s,
                            "snapshot",
                            new RealtimeError(
                                `Private order snapshot exceeds ${MAX_SNAPSHOT_ORDERS} orders or ${MAX_SNAPSHOT_BYTES} bytes`,
                            ),
                        );
                        return;
                    }
                    s.staged.push(...frame.value.orders);
                    return;
                }
                const count = s.staged.count + frame.value.swaps.length;
                if (s.stagedBytes > MAX_SNAPSHOT_BYTES || count > MAX_SNAPSHOT_SWAPS) {
                    s.staged = null;
                    // The same account sends the same snapshot again, so retrying cannot help.
                    this.#terminate(
                        s,
                        "snapshot",
                        new RealtimeError(
                            `Private swap snapshot exceeds ${MAX_SNAPSHOT_SWAPS} swaps or ${MAX_SNAPSHOT_BYTES} bytes`,
                        ),
                    );
                    return;
                }
                for (const swap of frame.value.swaps) {
                    const prev = s.staged.items.get(swap.swapId);
                    if (!prev || swap.version > prev.version) s.staged.items.set(swap.swapId, swap);
                }
                s.staged.count = count;
                return;
            }
            case "snapshotEnd": {
                if (s.kind === "orders") {
                    const orders = s.staged;
                    s.staged = null;
                    if (!orders || orders.length !== frame.value.count) {
                        s.cursor = "";
                        this.#resubscribe(ws, s);
                        return;
                    }
                    s.cursor = frame.value.cursor;
                    s.retries = 0;
                    s.orders = new Map(orders.map((o) => [o.orderId, o]));
                    this.#deliver(s, (p) => p.onEvent({ type: "snapshot", orders }));
                    return;
                }
                const staged = s.staged;
                s.staged = null;
                if (!staged || staged.count !== frame.value.count) {
                    s.cursor = "";
                    this.#resubscribe(ws, s);
                    return;
                }
                s.cursor = frame.value.cursor;
                s.retries = 0;
                s.swaps = staged.items;
                const swaps = [...staged.items.values()];
                this.#deliver(s, (p) => p.onEvent({ type: "snapshot", swaps }));
                return;
            }
            case "unit": {
                const unit = frame.value;
                s.cursor = unit.nextCursor;
                s.retries = 0;
                if (s.kind === "orders") {
                    for (const o of unit.orders) s.orders?.set(o.orderId, o);
                    for (const id of unit.removedOrderIds) s.orders?.delete(id);
                    this.#deliver(s, (p) => p.onEvent({ type: "unit", unit }));
                    return;
                }
                if (s.swaps) {
                    for (const swap of unit.swaps) {
                        const prev = s.swaps.get(swap.swapId);
                        if (!prev || swap.version > prev.version) s.swaps.set(swap.swapId, swap);
                    }
                    for (const id of unit.removedSwapIds) s.swaps.delete(id);
                }
                this.#deliver(s, (p) => p.onEvent({ type: "unit", unit }));
                return;
            }
            case "ready":
                // A resumed subscription on a quiet account delivers no data, only this.
                s.retries = 0;
                s.ready = true;
                if (!s.unavailableSeen && s.stale) this.#clearStale(s);
                if (s.kind === "orders") this.#deliver(s, (p) => p.onEvent({ type: "ready" }));
                else this.#deliver(s, (p) => p.onEvent({ type: "ready" }));
                return;
            case "unavailable": {
                s.unavailableSeen = true;
                if (s.kind === "orders") {
                    // A later Unavailable replaces the earlier one; only ORDER_UNAVAILABLE narrows to orderIds.
                    const { reason, orderIds } = frame.value;
                    const stale =
                        reason === UnavailableReason.ORDER_UNAVAILABLE && orderIds.length > 0
                            ? { orderIds }
                            : {};
                    s.stale = stale;
                    this.#deliver(s, (p) => p.onEvent({ type: "stale", stale: true, ...stale }));
                    return;
                }
                s.stale = true;
                this.#deliver(s, (p) => p.onEvent({ type: "stale", stale: true }));
                return;
            }
            case "available":
                this.#clearStale(s);
                return;
            case "subscribeExpiring":
                void this.#refresh(ws, s);
                return;
            case "unsubscribed":
                // The server ended it: its token expired, or for a reason this client does not know.
                this.#bySub.delete(s.sub);
                s.sub = "";
                this.#resubscribe(ws, s);
                return;
        }
    }

    #onRequestError(
        ws: WebSocket,
        sub: string,
        error: { id: string; code: RequestError_Code; message: string },
    ): void {
        if (error.id && this.#unsubscribing.delete(error.id)) return;
        const request = error.id ? this.#pending.get(error.id) : undefined;
        // The answer to a request already answered, or whose subscription has since gone.
        if (error.id && !request) return;
        if (request) this.#settle(error.id);
        const s = request?.s ?? this.#bySub.get(sub);
        const realtimeError = new RealtimeError(
            error.message ||
                `Private order stream request failed: ${RequestError_Code[error.code]}`,
            { realtimeCode: error.code },
        );
        if (!s) {
            this.#reportAll("request", realtimeError);
            return;
        }
        if (request?.kind === "subscribe") {
            if (error.code === RequestError_Code.CURSOR_INVALID) {
                s.cursor = "";
                void this.#subscribe(ws, s);
                return;
            }
            this.#terminate(s, "subscribe", realtimeError);
            return;
        }
        if (error.code === RequestError_Code.SUBSCRIPTION_UNKNOWN && s.sub === sub) {
            this.#bySub.delete(s.sub);
            s.sub = "";
            this.#resubscribe(ws, s);
            return;
        }
        this.#report(s, request?.kind ?? "request", realtimeError);
    }

    #onClosed(ws: WebSocket, code: number, reason: string): void {
        if (this.#ws !== ws) return;
        const opened = this.#authSent;
        const connectError = this.#connectError;
        const stable = opened && Date.now() - this.#authSentAt >= STABLE_CONNECTION_MS;
        this.#detach();
        if (stable) this.#reconnectAttempt = 0;
        if (this.#subs.size === 0) return;

        if (TERMINAL_CLOSE_CODES.has(code)) {
            const error = new RealtimeError(
                reason || `Private WebSocket closed with code ${code}`,
                {
                    realtimeCode: code,
                    retryable: false,
                },
            );
            this.#terminateAll("disconnected", error);
            return;
        }
        // Scheduled first, so a subscription opened from onDisconnected or onError waits for it.
        this.#scheduleReconnect(
            code === TRY_AGAIN_LATER_CLOSE_CODE ? TRY_AGAIN_LATER_BACKOFF_BASE_MS : BACKOFF_BASE_MS,
        );
        if (!opened) {
            // Report the first connect failure of an outage once; retries stay quiet until open.
            if (!this.#outageError) {
                const error = new RealtimeError(
                    connectError?.message ||
                        reason ||
                        (code
                            ? `Private WebSocket connection failed (code ${code})`
                            : "Private WebSocket connection failed"),
                    {
                        realtimeCode: code,
                        retryable: true,
                        status: connectError?.status,
                        cause: connectError?.cause,
                    },
                );
                this.#outageError = error;
                this.#reportAll("transport", error);
            }
            return;
        }
        // A close that reconnects is not an error, like a Centrifugo reconnect.
        for (const s of this.#subs.values()) {
            if (s.state === "connected") {
                s.state = "disconnected";
                this.#deliver(s, (p) => p.onDisconnected?.(), "unsubscribed_handler");
            }
        }
    }

    #scheduleReconnect(baseMs = BACKOFF_BASE_MS): void {
        this.#reconnectTimer = setTimeout(
            () => {
                this.#reconnectTimer = null;
                if (this.#subs.size > 0 && !this.#ws && !this.#connecting) this.#open();
            },
            backoffMs(this.#reconnectAttempt++, baseMs),
        );
    }

    #armHeartbeat(ws: WebSocket): void {
        if (this.#heartbeatTimer) clearTimeout(this.#heartbeatTimer);
        this.#heartbeatTimer = setTimeout(
            () => this.#drop(ws, 4000, "heartbeat timeout"),
            HEARTBEAT_TIMEOUT_MS,
        );
    }

    /** Treats the socket as closed now; a stale socket may not emit close for a long time. */
    #drop(ws: WebSocket, code: number, reason: string): void {
        if (this.#ws !== ws) return;
        try {
            ws.close(code, reason);
        } catch {
            // noop
        }
        this.#onClosed(ws, code, reason);
    }

    #detach(): void {
        const ws = this.#ws;
        this.#socketEpoch++;
        this.#config.onInvalidate?.();
        this.#ws = null;
        this.#authSent = false;
        this.#connectError = null;
        if (this.#heartbeatTimer) clearTimeout(this.#heartbeatTimer);
        this.#heartbeatTimer = null;
        for (const { timer } of this.#pending.values()) clearTimeout(timer);
        this.#pending.clear();
        this.#bySub.clear();
        this.#unsubscribing.clear();
        for (const s of this.#subs.values()) {
            this.#clearRetry(s);
            s.sub = "";
            s.seq = 0n;
            s.staged = null;
            s.stagedBytes = 0;
            s.ready = false;
        }
        if (ws) {
            ws.onopen = null;
            ws.onmessage = null;
            ws.onerror = null;
            ws.onclose = null;
        }
    }

    #shutdown(): void {
        const ws = this.#ws;
        this.#detach();
        this.#outageError = null;
        this.#generation++;
        this.#connecting = false;
        if (this.#reconnectTimer) clearTimeout(this.#reconnectTimer);
        this.#reconnectTimer = null;
        this.#reconnectAttempt = 0;
        try {
            ws?.close(1000);
        } catch {
            // noop
        }
    }

    /** Drops a consumer; the server subscription goes a microtask later unless another joined. */
    #remove(s: StreamSubscription, c: Consumer): void {
        c.closed = true;
        if (!(s.consumers as Set<Consumer>).delete(c) || s.consumers.size > 0) return;
        queueMicrotask(() => {
            if (s.consumers.size === 0) this.#teardown(s);
        });
    }

    #teardown(s: StreamSubscription): void {
        if (!this.#isCurrent(s)) return;
        this.#subs.delete(s.channel);
        s.consumers.clear();
        this.#clearRetry(s);
        const ws = this.#ws;
        if (ws && s.sub) {
            this.#bySub.delete(s.sub);
            this.#unsubscribe(ws, s.sub);
        }
        s.sub = "";
        for (const [id, request] of this.#pending) {
            if (request.s === s) this.#settle(id);
        }
        if (this.#subs.size === 0) this.#shutdown();
    }

    #terminateSubscriptions(subs: StreamSubscription[], type: string, error: unknown): void {
        const notifications = subs
            .filter((s) => this.#isCurrent(s))
            .map((s) => {
                const told = s.state === "disconnected";
                const errorConsumers = [...(s.consumers as Set<Consumer>)];
                // Tell every consumer that has not been told it is disconnected.
                const disconnectConsumers = errorConsumers.filter((c) => !c.caughtUp || !told);
                s.state = "disconnected";
                return { s, channel: s.channel, errorConsumers, disconnectConsumers };
            });

        // Finish cleanup for every affected channel before callbacks can resubscribe.
        for (const { s } of notifications) {
            this.#teardown(s);
        }

        for (const { channel, errorConsumers, disconnectConsumers } of notifications) {
            const ctx = createSdkSubscriptionErrorContext(channel, type, error);
            for (const c of errorConsumers) {
                if (c.closed) continue;
                try {
                    c.params.onError?.(ctx);
                } catch {
                    // Keep consumer error-handler failures isolated from the stream.
                }
            }
            for (const c of disconnectConsumers) {
                if (c.closed) continue;
                this.#call(channel, c, () => c.params.onDisconnected?.(), "unsubscribed_handler");
            }
        }
    }

    #terminate(s: StreamSubscription, type: string, error: unknown): void {
        this.#terminateSubscriptions([s], type, error);
    }

    /** Spares subscriptions that consumers open from its callbacks. */
    #terminateAll(type: string, error: unknown): void {
        this.#terminateSubscriptions([...this.#subs.values()], type, error);
    }

    #send(ws: WebSocket, op: ClientOp): void {
        if (ws.readyState !== 1) return;
        ws.send(toBinary(ClientMessageSchema, create(ClientMessageSchema, { op })));
    }

    #nextRequestId(): string {
        return String(++this.#requestSeq);
    }

    #reportConsumer(channel: string, c: Consumer, type: string, error: unknown): void {
        const ctx = createSdkSubscriptionErrorContext(channel, type, error);
        try {
            c.params.onError?.(ctx);
        } catch {
            // Keep consumer error-handler failures isolated from the stream.
        }
    }

    #report(s: StreamSubscription, type: string, error: unknown): void {
        const ctx = createSdkSubscriptionErrorContext(s.channel, type, error);
        // Only consumers present when the error happened, and still attached.
        for (const c of [...(s.consumers as Set<Consumer>)]) {
            if (!this.#hasConsumer(s, c)) continue;
            try {
                c.params.onError?.(ctx);
            } catch {
                // Keep consumer error-handler failures isolated from the stream.
            }
        }
    }

    #reportAll(type: string, error: unknown): void {
        for (const s of [...this.#subs.values()]) this.#report(s, type, error);
    }

    /** Delivers to each caught-up consumer still attached when its turn comes. */
    #deliver(
        s: OrdersSubscription,
        deliver: (params: ConnectPrivateOrdersParams) => void,
        errorType?: string,
    ): void;
    #deliver(
        s: SwapsSubscription,
        deliver: (params: ConnectPrivateSwapsParams) => void,
        errorType?: string,
    ): void;
    #deliver(
        s: StreamSubscription,
        deliver: (params: BaseConsumerParams) => void,
        errorType?: string,
    ): void;
    #deliver(
        s: StreamSubscription,
        deliver: (params: never) => void,
        errorType = "publication_handler",
    ): void {
        for (const c of s.consumers as Set<Consumer>) {
            if (c.caughtUp) this.#deliverTo(s, c, () => deliver(c.params as never), errorType);
        }
    }

    #deliverTo(
        s: StreamSubscription,
        c: Consumer,
        deliver: () => void,
        errorType = "publication_handler",
    ): void {
        if (this.#hasConsumer(s, c)) this.#call(s.channel, c, deliver, errorType);
    }

    #call(
        channel: string,
        c: Consumer,
        deliver: () => void,
        errorType = "publication_handler",
    ): void {
        try {
            deliver();
        } catch (error) {
            notifySubscriptionError(
                c.params.onError,
                createSdkSubscriptionErrorContext(channel, errorType, error),
            );
        }
    }
}
