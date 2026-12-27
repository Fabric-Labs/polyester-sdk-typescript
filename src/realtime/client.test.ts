import type * as CentrifugeJsonModule from "centrifuge";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

type TokenOpts = { getToken?: () => Promise<string> };
type MockSubscriptionState = "subscribed" | "subscribing" | "unsubscribed";
type MockEventHandler = (...args: unknown[]) => void;

interface MockSubscriptionRecord {
    channel: string;
    opts?: TokenOpts;
    state: MockSubscriptionState;
    subscribeCalls: number;
    unsubscribeCalls: number;
    tokenPromise?: Promise<string>;
    handlers: Map<string, MockEventHandler[]>;
    on: (event: string, handler: MockEventHandler) => void;
    emit: (event: string, ...args: unknown[]) => void;
    subscribe: () => void;
    unsubscribe: () => void;
}

interface MockCentrifugeRecord {
    wsUrl: string;
    opts: TokenOpts;
    subscriptions: MockSubscriptionRecord[];
    removedSubscriptions: MockSubscriptionRecord[];
    connectCalls: number;
    disconnectCalls: number;
    tokenPromise?: Promise<string>;
    handlers: Map<string, MockEventHandler[]>;
    on: (event: string, handler: MockEventHandler) => void;
    emit: (event: string, ...args: unknown[]) => void;
    connect: () => void;
}

const centrifugeState = {
    instances: [] as MockCentrifugeRecord[],
};

class MockSubscription implements MockSubscriptionRecord {
    state: MockSubscriptionState = "unsubscribed";
    subscribeCalls = 0;
    unsubscribeCalls = 0;
    tokenPromise: Promise<string> | undefined;
    handlers = new Map<string, MockEventHandler[]>();

    constructor(
        readonly channel: string,
        readonly opts?: TokenOpts,
    ) {}

    on(event: string, handler: MockEventHandler): void {
        const handlers = this.handlers.get(event) ?? [];
        handlers.push(handler);
        this.handlers.set(event, handlers);
    }

    emit(event: string, ...args: unknown[]): void {
        for (const handler of this.handlers.get(event) ?? []) {
            handler(...args);
        }
    }

    subscribe(): void {
        this.subscribeCalls++;
        this.state = "subscribed";
        this.tokenPromise = this.opts?.getToken?.();
        this.tokenPromise?.catch(() => {});
    }

    unsubscribe(): void {
        this.unsubscribeCalls++;
        this.state = "unsubscribed";
    }
}

class MockUnauthorizedError extends Error {}

class MockCentrifuge implements MockCentrifugeRecord {
    static UnauthorizedError = MockUnauthorizedError;
    subscriptions: MockSubscriptionRecord[] = [];
    removedSubscriptions: MockSubscriptionRecord[] = [];
    connectCalls = 0;
    disconnectCalls = 0;
    handlers = new Map<string, MockEventHandler[]>();
    tokenPromise: Promise<string> | undefined;

    constructor(
        readonly wsUrl: string,
        readonly opts: TokenOpts = {},
    ) {
        centrifugeState.instances.push(this);
    }

    on(event: string, handler: MockEventHandler): void {
        const handlers = this.handlers.get(event) ?? [];
        handlers.push(handler);
        this.handlers.set(event, handlers);
    }

    emit(event: string, ...args: unknown[]): void {
        for (const handler of this.handlers.get(event) ?? []) {
            handler(...args);
        }
    }

    connect(): void {
        this.connectCalls++;
        this.tokenPromise = this.opts.getToken?.();
        this.tokenPromise?.catch(() => {});
    }

    newSubscription(channel: string, opts?: TokenOpts): MockSubscriptionRecord {
        const subscription = new MockSubscription(channel, opts);
        this.subscriptions.push(subscription);
        return subscription;
    }

    removeSubscription(sub: MockSubscriptionRecord): void {
        this.removedSubscriptions.push(sub);
    }

    disconnect(): void {
        this.disconnectCalls++;
    }
}

import {
    __setRealtimeCentrifugeForTests,
    __setRealtimeCentrifugeLoaderForTests,
    RealtimeClient,
} from "./client.js";
import { OrderSchema } from "../gen/orders/v1/orders_read_pb.js";
import { formatPublicId } from "../utils/public-id.js";
import {
    AuthenticationError,
    InternalServerError,
    NetworkError,
    PermissionError,
    RealtimeError,
    RequestError,
    ResourceNotFoundError,
    TimeoutError,
} from "../shared/errors.js";

class JsonReplyWebSocket {
    static instances: JsonReplyWebSocket[] = [];
    /** While set, every new socket closes before it opens, like an unreachable host. */
    static refuse = false;
    /** While set, every Subscribe is answered with this error. */
    static subscribeError: { code: number; message: string } | null = null;
    channels = new Set<string>();

    constructor() {
        JsonReplyWebSocket.instances.push(this);
    }

    binaryType = "";
    onerror: ((event: unknown) => void) | null = null;
    onclose: ((event: { code: number; reason: string }) => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    #onopen: (() => void) | null = null;

    set onopen(handler: (() => void) | null) {
        this.#onopen = handler;
        if (JsonReplyWebSocket.refuse) {
            queueMicrotask(() => this.onclose?.({ code: 1006, reason: "" }));
            return;
        }
        queueMicrotask(() => this.#onopen?.());
    }

    close(code = 1000, reason = "closed"): void {
        this.onclose?.({ code, reason });
    }

    send(data: string): void {
        for (const command of data
            .trim()
            .split("\n")
            .filter(Boolean)
            .map(
                (line) =>
                    JSON.parse(line) as {
                        id: number;
                        connect?: unknown;
                        subscribe?: { channel: string };
                    },
            )) {
            if (!command.connect && !command.subscribe) continue;
            if (command.subscribe) this.channels.add(command.subscribe.channel);
            queueMicrotask(() => {
                this.onmessage?.({
                    data: JSON.stringify(
                        command.connect
                            ? { id: command.id, connect: { client: "test" } }
                            : JsonReplyWebSocket.subscribeError
                              ? { id: command.id, error: JsonReplyWebSocket.subscribeError }
                              : { id: command.id, subscribe: {} },
                    ),
                });
            });
        }
    }
}

let realCentrifugeModule: typeof CentrifugeJsonModule | null = null;
const realCentrifugeInstances: Array<{ disconnect: () => void }> = [];

function createTrackedRealCentrifugeCtor(): typeof CentrifugeJsonModule.Centrifuge {
    if (!realCentrifugeModule) {
        throw new Error("Expected real centrifuge module to be preloaded in beforeAll");
    }
    const RealCentrifuge = realCentrifugeModule.Centrifuge;
    return class TrackedRealCentrifuge extends RealCentrifuge {
        constructor(...args: ConstructorParameters<typeof RealCentrifuge>) {
            super(...args);
            realCentrifugeInstances.push(this);
        }
    };
}

function useRealJsonCentrifuge(): void {
    const TrackedRealCentrifuge = createTrackedRealCentrifugeCtor();
    vi.spyOn(Math, "random").mockReturnValue(0);
    vi.stubGlobal("WebSocket", JsonReplyWebSocket);
    // SAFETY: JSON and protobuf builds share the token state machine and public API;
    // only their wire codecs and nominally typed private fields differ.
    __setRealtimeCentrifugeLoaderForTests(
        () =>
            Promise.resolve({
                ...realCentrifugeModule!,
                Centrifuge: TrackedRealCentrifuge,
            }) as never,
    );
}

async function waitForAsyncTokens(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

function createPublicRealtimeClient(): RealtimeClient {
    return new RealtimeClient({
        wsUrl: "wss://stream.example.test",
        tokenEndpoint: "https://api.example.test/v1/rt/token",
        subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
        privateWsUrl: "wss://api.example.test/v1/ws/private",
    });
}

function firstInstance(): MockCentrifugeRecord {
    const instance = centrifugeState.instances[0];
    if (!instance) throw new Error("Expected a realtime client instance");
    return instance;
}

function firstSubscription(instance = firstInstance()): MockSubscriptionRecord {
    const subscription = instance.subscriptions[0];
    if (!subscription) throw new Error("Expected a realtime subscription");
    return subscription;
}

describe("RealtimeClient", () => {
    beforeAll(async () => {
        realCentrifugeModule = await import("centrifuge");
        __setRealtimeCentrifugeForTests(MockCentrifuge as never);
        centrifugeState.instances.length = 0;
    });

    afterAll(() => {
        __setRealtimeCentrifugeForTests(null);
    });

    afterEach(() => {
        for (const instance of realCentrifugeInstances.splice(0)) {
            instance.disconnect();
        }
        JsonReplyWebSocket.instances.length = 0;
        JsonReplyWebSocket.refuse = false;
        JsonReplyWebSocket.subscribeError = null;
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        __setRealtimeCentrifugeLoaderForTests(null);
        __setRealtimeCentrifugeForTests(MockCentrifuge as never);
        centrifugeState.instances.length = 0;
    });

    it("rechecks authentication after the transport loads", async () => {
        let finishLoading!: () => void;
        const loaded = new Promise<void>((resolve) => {
            finishLoading = resolve;
        });
        __setRealtimeCentrifugeLoaderForTests(async () => {
            await loaded;
            return { Centrifuge: MockCentrifuge } as never;
        });
        let authenticated = true;
        const hasAuth = vi.fn(() => authenticated);
        const onError = vi.fn();
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            hasAuth,
        });
        client.subscribe("private:test", { onPublication: () => {}, onError });
        expect(hasAuth).toHaveBeenCalledOnce();
        authenticated = false;
        finishLoading();
        await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
        expect(onError.mock.calls[0]?.[0].error).toBeInstanceOf(AuthenticationError);
        expect(hasAuth).toHaveBeenCalledTimes(2);
        expect(centrifugeState.instances).toHaveLength(0);
        expect(client.activeChannels).toBe(0);
        client.disconnect();
    });

    it("retries loading the transport module after a chunk-load failure", async () => {
        const loadFailure = new Error("chunk load failed");
        const loader = vi
            .fn()
            .mockRejectedValueOnce(loadFailure)
            .mockResolvedValue({ Centrifuge: MockCentrifuge });
        __setRealtimeCentrifugeLoaderForTests(loader as never);
        const firstError = vi.fn();

        createPublicRealtimeClient().subscribe("public:first", {
            onPublication: () => {},
            onError: firstError,
        });
        await vi.waitFor(() => expect(firstError).toHaveBeenCalledOnce());
        expect(firstError.mock.calls[0]?.[0]).toMatchObject({
            type: "transport_load",
            error: loadFailure,
        });

        createPublicRealtimeClient().subscribe("public:second", {
            onPublication: () => {},
        });
        await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(2));
        await vi.waitFor(() => expect(centrifugeState.instances).toHaveLength(1));
    });

    it("reports a transport constructor failure as transport_load, not auth", async () => {
        const failure = new Error("WebSocket constructor not found");
        class ThrowingCentrifuge extends MockCentrifuge {
            constructor(wsUrl: string, opts?: TokenOpts) {
                super(wsUrl, opts);
                throw failure;
            }
        }
        __setRealtimeCentrifugeLoaderForTests((async () => ({
            Centrifuge: ThrowingCentrifuge,
        })) as never);
        const onError = vi.fn();

        createPublicRealtimeClient().subscribe("public:book", { onPublication: () => {}, onError });

        await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
        expect(onError.mock.calls[0]?.[0]).toMatchObject({
            type: "transport_load",
            error: failure,
        });
    });

    it("reports blocked localStorage through onError instead of throwing from subscribe", async () => {
        // Chrome with site data blocked throws on any localStorage read; Centrifuge reads it in its constructor.
        const denied = new DOMException("Access is denied for this document.", "SecurityError");
        Object.defineProperty(globalThis, "localStorage", {
            configurable: true,
            get() {
                throw denied;
            },
        });
        try {
            vi.stubGlobal("WebSocket", JsonReplyWebSocket);
            const Centrifuge = createTrackedRealCentrifugeCtor();
            __setRealtimeCentrifugeLoaderForTests(async () => ({ Centrifuge }) as never);
            // Already loaded, so subscribe() takes the synchronous attach path.
            __setRealtimeCentrifugeForTests(Centrifuge as never);
            const onError = vi.fn();

            expect(() =>
                createPublicRealtimeClient().subscribe("public:book", {
                    onPublication: () => {},
                    onError,
                }),
            ).not.toThrow();

            await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
            expect(onError.mock.calls[0]?.[0]).toMatchObject({
                type: "transport_load",
                error: denied,
            });
        } finally {
            delete (globalThis as { localStorage?: unknown }).localStorage;
        }
    });

    it("reports missing authentication through onError without throwing", async () => {
        const client = createPublicRealtimeClient();
        const onError = vi.fn();

        const unsubscribe = client.subscribe("private:test", {
            onPublication: () => {},
            onError,
        });

        expect(unsubscribe).toBeTypeOf("function");
        expect(onError).not.toHaveBeenCalled();

        await Promise.resolve();

        expect(onError).toHaveBeenCalledOnce();
        expect(onError.mock.calls[0]?.[0]).toMatchObject({
            channel: "private:test",
            type: "auth",
            error: {
                message:
                    'Cannot subscribe to private channel "private:test" without authentication',
            },
        });
        expect(onError.mock.calls[0]?.[0].error).toBeInstanceOf(AuthenticationError);
        expect(client.activeChannels).toBe(0);
        expect(client.totalConsumers).toBe(0);
        expect(centrifugeState.instances).toHaveLength(0);

        expect(unsubscribe()).toBeUndefined();
        expect(unsubscribe()).toBeUndefined();
    });

    it("throws missing authentication when no error observer exists", () => {
        const client = createPublicRealtimeClient();

        expect(() =>
            client.subscribe("private:test", {
                onPublication: () => {},
            }),
        ).toThrow(AuthenticationError);

        expect(client.activeChannels).toBe(0);
        expect(client.totalConsumers).toBe(0);
        expect(centrifugeState.instances).toHaveLength(0);
    });

    it("skips a missing-authentication report after its consumer unsubscribes", async () => {
        const client = createPublicRealtimeClient();
        const canceled = vi.fn();
        const canceledOrders = vi.fn();
        const kept = vi.fn();

        client.subscribe("private:test", { onPublication: () => {}, onError: canceled })();
        client.connectPrivateOrders({
            accountId: formatPublicId("account", 1n),
            onEvent: () => {},
            onError: canceledOrders,
        })();
        client.subscribe("private:test", { onPublication: () => {}, onError: kept });
        await Promise.resolve();

        expect(canceled).not.toHaveBeenCalled();
        expect(canceledOrders).not.toHaveBeenCalled();
        expect(kept).toHaveBeenCalledOnce();
    });

    it("makes unsubscribe handles idempotent", async () => {
        const client = createPublicRealtimeClient();
        const unsubscribe = client.subscribe("public:test", { onPublication: () => {} });
        const instance = firstInstance();
        const subscription = firstSubscription(instance);

        expect(client.activeChannels).toBe(1);
        expect(client.totalConsumers).toBe(1);

        unsubscribe();
        unsubscribe();

        expect(client.activeChannels).toBe(0);
        expect(client.totalConsumers).toBe(0);

        await waitForAsyncTokens();

        expect(subscription.unsubscribeCalls).toBe(1);
        expect(instance.removedSubscriptions).toEqual([subscription]);
        expect(instance.disconnectCalls).toBe(1);
    });

    it("ignores unsubscribe handles after disconnect", async () => {
        const client = createPublicRealtimeClient();
        const unsubscribe = client.subscribe("public:test", { onPublication: () => {} });
        const instance = firstInstance();
        const subscription = firstSubscription(instance);

        client.disconnect();
        unsubscribe();
        unsubscribe();

        await waitForAsyncTokens();

        expect(client.connection.public.state).toBe("disconnected");
        expect(client.activeChannels).toBe(0);
        expect(client.totalConsumers).toBe(0);
        expect(subscription.unsubscribeCalls).toBe(0);
        expect(instance.removedSubscriptions).toHaveLength(0);
        expect(instance.disconnectCalls).toBe(1);
    });

    it("keeps a re-subscribed channel alive when an old unsubscribe handle is called again before teardown", async () => {
        const client = createPublicRealtimeClient();
        const firstUnsubscribe = client.subscribe("public:test", { onPublication: () => {} });
        const instance = firstInstance();
        const subscription = firstSubscription(instance);

        firstUnsubscribe();
        const secondUnsubscribe = client.subscribe("public:test", { onPublication: () => {} });

        expect(instance.subscriptions).toHaveLength(1);
        expect(client.connection.public.state).toBe("connecting");
        expect(client.activeChannels).toBe(1);
        expect(client.totalConsumers).toBe(1);

        firstUnsubscribe();
        await waitForAsyncTokens();

        expect(subscription.unsubscribeCalls).toBe(0);
        expect(instance.removedSubscriptions).toHaveLength(0);
        expect(instance.disconnectCalls).toBe(0);
        expect(client.connection.public.state).toBe("connecting");
        expect(client.activeChannels).toBe(1);
        expect(client.totalConsumers).toBe(1);

        secondUnsubscribe();
        await waitForAsyncTokens();

        expect(subscription.unsubscribeCalls).toBe(1);
        expect(instance.removedSubscriptions).toEqual([subscription]);
        expect(instance.disconnectCalls).toBe(1);
    });

    it("does not manually reconnect when Centrifuge reports a disconnect", () => {
        const client = createPublicRealtimeClient();
        client.subscribe("public:test", { onPublication: () => {} });
        const instance = firstInstance();

        expect(instance.connectCalls).toBe(1);

        instance.emit("disconnected", { code: 4500, reason: "session revoked" });

        expect(instance.connectCalls).toBe(1);
    });

    it.each([3500, 3999, 4500, 4999])(
        "closes only the affected connection on real Centrifuge terminal disconnect %i",
        async (code) => {
            vi.useFakeTimers();
            useRealJsonCentrifuge();
            vi.spyOn(globalThis, "fetch").mockImplementation(() =>
                Promise.resolve(Response.json({ token: "fixture-token" })),
            );
            const client = new RealtimeClient({
                wsUrl: "wss://stream.example.test",
                tokenEndpoint: "https://api.example.test/token",
                subscribeEndpoint: "https://api.example.test/subscribe",
                privateWsUrl: "wss://api.example.test/v1/ws/private",
                hasAuth: () => true,
            });
            const publicError = vi.fn();
            const publicClose = vi.fn();
            client.subscribe("public:test", {
                onPublication: () => {},
                onError: publicError,
                onUnsubscribed: publicClose,
            });
            const privateErrors = [vi.fn(), vi.fn(), vi.fn()];
            const privateCloses = [vi.fn(), vi.fn(), vi.fn()];
            const handles = privateErrors.map((onError, index) =>
                client.subscribe(index === 2 ? "private:second" : "private:first", {
                    onPublication: () => {},
                    onError,
                    onUnsubscribed: privateCloses[index],
                }),
            );
            await vi.dynamicImportSettled();
            await vi.advanceTimersByTimeAsync(0);
            const socket = JsonReplyWebSocket.instances.find((ws) =>
                ws.channels.has("private:first"),
            );
            expect(socket).toBeDefined();
            socket!.close(code, "session revoked");
            await vi.advanceTimersByTimeAsync(60_000);

            for (let index = 0; index < privateErrors.length; index++) {
                expect(privateErrors[index]).toHaveBeenCalledExactlyOnceWith({
                    channel: index === 2 ? "private:second" : "private:first",
                    type: "disconnected",
                    error: expect.objectContaining({
                        realtimeCode: code,
                        message: "session revoked",
                        retryable: false,
                    }),
                });
                expect(privateCloses[index]).toHaveBeenCalledOnce();
            }
            expect(publicError).not.toHaveBeenCalled();
            expect(publicClose).not.toHaveBeenCalled();
            expect(JsonReplyWebSocket.instances).toHaveLength(2);
            expect(client.activeChannels).toBe(1);
            expect(client.totalConsumers).toBe(1);
            handles.forEach((unsubscribe) => unsubscribe());
            await vi.advanceTimersByTimeAsync(0);
            expect(client.activeChannels).toBe(1);
            client.disconnect();
        },
    );

    it.each(["disconnect", "unsubscribe"])(
        "allows immediate resubscription from a real terminal %s callback",
        async (kind) => {
            vi.useFakeTimers();
            useRealJsonCentrifuge();
            const client = createPublicRealtimeClient();
            const onClose = vi.fn();
            const replacementOpen = vi.fn();
            const onError = vi.fn(() => {
                expect(client.activeChannels).toBe(0);
                client.subscribe("public:test", {
                    onPublication: () => {},
                    onSubscribed: replacementOpen,
                });
            });
            const oldUnsubscribe = client.subscribe("public:test", {
                onPublication: () => {},
                onError,
                onUnsubscribed: onClose,
            });
            await vi.dynamicImportSettled();
            await vi.advanceTimersByTimeAsync(0);
            const socket = JsonReplyWebSocket.instances[0]!;
            if (kind === "disconnect") {
                socket.close(4500, "session revoked");
            } else {
                socket.onmessage?.({
                    data: JSON.stringify({
                        push: {
                            channel: "public:test",
                            unsubscribe: { code: 2000, reason: "permission revoked" },
                        },
                    }),
                });
            }
            await vi.advanceTimersByTimeAsync(0);
            expect(onError).toHaveBeenCalledExactlyOnceWith({
                channel: "public:test",
                type: kind === "disconnect" ? "disconnected" : "unsubscribed",
                error: expect.objectContaining(
                    kind === "disconnect"
                        ? { realtimeCode: 4500, message: "session revoked" }
                        : { realtimeCode: 2000, message: "permission revoked" },
                ),
            });
            expect(onClose).toHaveBeenCalledOnce();
            expect(replacementOpen).toHaveBeenCalledOnce();
            oldUnsubscribe();
            await vi.advanceTimersByTimeAsync(0);
            expect(client.activeChannels).toBe(1);
            expect(client.totalConsumers).toBe(1);
            client.disconnect();
        },
    );

    it("reports a refused resubscribe after a server unsubscribe instead of closing silently", async () => {
        vi.useFakeTimers();
        useRealJsonCentrifuge();
        const client = createPublicRealtimeClient();
        const onError = vi.fn();
        const onClose = vi.fn();
        client.subscribe("public:test", {
            onPublication: () => {},
            onError,
            onUnsubscribed: onClose,
        });
        await vi.dynamicImportSettled();
        await vi.advanceTimersByTimeAsync(0);
        const socket = JsonReplyWebSocket.instances[0]!;
        JsonReplyWebSocket.subscribeError = { code: 103, message: "permission denied" };
        try {
            // 2500 and above ask the client to subscribe again; access is checked on that subscribe.
            socket.onmessage?.({
                data: JSON.stringify({
                    push: {
                        channel: "public:test",
                        unsubscribe: { code: 2500, reason: "insufficient state" },
                    },
                }),
            });
            await vi.advanceTimersByTimeAsync(1_000);
        } finally {
            JsonReplyWebSocket.subscribeError = null;
        }
        expect(onError).toHaveBeenCalledExactlyOnceWith({
            channel: "public:test",
            type: "unsubscribed",
            error: expect.objectContaining({
                realtimeCode: 103,
                message: "permission denied",
                retryable: false,
            }),
        });
        expect(onClose).toHaveBeenCalledOnce();
        expect(client.activeChannels).toBe(0);
        client.disconnect();
    });

    it("keeps sibling channels live after a real terminal server unsubscribe", async () => {
        vi.useFakeTimers();
        useRealJsonCentrifuge();
        const client = createPublicRealtimeClient();
        const onError = vi.fn();
        const onClose = vi.fn();
        const siblingPublication = vi.fn();
        const siblingError = vi.fn();
        const siblingClose = vi.fn();
        client.subscribe("public:closed", {
            onPublication: () => {},
            onError,
            onUnsubscribed: onClose,
        });
        client.subscribe("public:live", {
            onPublication: siblingPublication,
            onError: siblingError,
            onUnsubscribed: siblingClose,
        });
        await vi.dynamicImportSettled();
        await vi.advanceTimersByTimeAsync(0);
        const socket = JsonReplyWebSocket.instances[0]!;
        socket.onmessage?.({
            data: JSON.stringify({
                push: {
                    channel: "public:closed",
                    unsubscribe: { code: 2000, reason: "permission revoked" },
                },
            }),
        });
        await vi.advanceTimersByTimeAsync(0);
        socket.onmessage?.({
            data: JSON.stringify({
                push: {
                    channel: "public:live",
                    pub: { data: "fresh" },
                },
            }),
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(onError).toHaveBeenCalledExactlyOnceWith({
            channel: "public:closed",
            type: "unsubscribed",
            error: expect.objectContaining({
                realtimeCode: 2000,
                message: "permission revoked",
                retryable: false,
            }),
        });
        expect(onClose).toHaveBeenCalledOnce();
        expect(siblingPublication).toHaveBeenCalledExactlyOnceWith("fresh");
        expect(siblingError).not.toHaveBeenCalled();
        expect(siblingClose).not.toHaveBeenCalled();
        expect(client.activeChannels).toBe(1);
        expect(client.totalConsumers).toBe(1);
        expect(JsonReplyWebSocket.instances).toHaveLength(1);
        client.disconnect();
    });

    it.each([2, 3])("treats client-local terminal disconnect code %i as terminal", (code) => {
        const client = createPublicRealtimeClient();
        const onError = vi.fn();
        const onClose = vi.fn();
        client.subscribe("public:test", {
            onPublication: () => {},
            onError,
            onUnsubscribed: onClose,
        });
        firstInstance().emit("disconnected", { code, reason: "bad protocol" });
        expect(onError).toHaveBeenCalledExactlyOnceWith({
            channel: "public:test",
            type: "disconnected",
            error: expect.objectContaining({ realtimeCode: code, message: "bad protocol" }),
        });
        expect(onClose).toHaveBeenCalledOnce();
        expect(client.connection.public).toEqual({
            state: "disconnected",
            error: expect.objectContaining({ realtimeCode: code, message: "bad protocol" }),
        });
        expect(client.activeChannels).toBe(0);
    });

    it("reports a socket that cannot connect once per outage and clears it on connect", async () => {
        const client = createPublicRealtimeClient();
        const changes: unknown[] = [];
        client.onConnectionChange(() => {
            throw new Error("listener failure stays isolated");
        });
        client.onConnectionChange((connection) => changes.push(connection.public));
        const onError = vi.fn();
        const onSubscribed = vi.fn();
        client.subscribe("public:test", { onPublication: () => {}, onError, onSubscribed });
        client.subscribe("public:other", { onPublication: () => {} });
        const instance = firstInstance();
        const transportClosed = {
            type: "transport",
            error: { code: 2, message: "transport closed" },
        };

        expect(client.connection.public).toEqual({ state: "connecting", error: null });
        await waitForAsyncTokens();

        instance.emit("error", transportClosed);
        instance.emit("error", transportClosed);
        instance.emit("error", { type: "refresh", error: { code: 100, message: "ignored" } });
        await waitForAsyncTokens();

        expect(onError).toHaveBeenCalledExactlyOnceWith({
            channel: "public:test",
            type: "transport",
            error: expect.objectContaining({
                message: "Realtime public connection failed: transport closed",
                realtimeCode: 2,
                retryable: true,
            }),
        });
        const failure = onError.mock.calls[0]?.[0].error;
        expect(client.connection.public).toEqual({ state: "connecting", error: failure });
        expect(client.connection.private).toEqual({ state: "disconnected", error: null });

        instance.emit("state", { newState: "connected", oldState: "connecting" });
        expect(client.connection.public).toEqual({ state: "connected", error: null });
        await waitForAsyncTokens();

        // A dropped socket is a new outage: its first failed reconnect reports again.
        instance.emit("state", { newState: "connecting", oldState: "connected" });
        await waitForAsyncTokens();
        instance.emit("error", transportClosed);
        expect(onError).toHaveBeenCalledTimes(2);
        await waitForAsyncTokens();

        expect(changes).toEqual([
            { state: "connecting", error: null },
            { state: "connecting", error: failure },
            { state: "connected", error: null },
            { state: "connecting", error: null },
            { state: "connecting", error: expect.objectContaining({ realtimeCode: 2 }) },
        ]);

        client.disconnect();
        expect(client.connection.public).toEqual({ state: "disconnected", error: null });
        await waitForAsyncTokens();
        expect(changes).toHaveLength(6);
    });

    it("stops calling a connection listener after it unsubscribes", async () => {
        const client = createPublicRealtimeClient();
        const listener = vi.fn();
        const stop = client.onConnectionChange(listener);
        client.subscribe("public:test", { onPublication: () => {} });
        await waitForAsyncTokens();
        stop();
        firstInstance().emit("state", { newState: "connected", oldState: "connecting" });
        await waitForAsyncTokens();

        expect(listener).toHaveBeenCalledOnce();
        expect(client.connection.public.state).toBe("connected");
    });

    it("reports the current outage to consumers that join a failing socket", async () => {
        const client = createPublicRealtimeClient();
        client.subscribe("public:first", { onPublication: () => {} });
        const instance = firstInstance();
        const transportClosed = { type: "transport", error: { code: 2, message: "closed" } };
        instance.emit("error", transportClosed);
        const failure = client.connection.public.error;

        const late = vi.fn();
        const sameChannel = vi.fn();
        const leftEarly = vi.fn();
        client.subscribe("public:late", { onPublication: () => {}, onError: late });
        client.subscribe("public:first", { onPublication: () => {}, onError: sameChannel });
        client.subscribe("public:gone", { onPublication: () => {}, onError: leftEarly })();
        await waitForAsyncTokens();
        instance.emit("error", transportClosed);

        const report = { type: "transport", error: failure };
        expect(late).toHaveBeenCalledExactlyOnceWith({ channel: "public:late", ...report });
        expect(sameChannel).toHaveBeenCalledExactlyOnceWith({ channel: "public:first", ...report });
        expect(leftEarly).not.toHaveBeenCalled();

        // Recovered: a new consumer has nothing to replay.
        instance.emit("state", { newState: "connected", oldState: "connecting" });
        const afterRecovery = vi.fn();
        client.subscribe("public:after", { onPublication: () => {}, onError: afterRecovery });
        await waitForAsyncTokens();
        expect(afterRecovery).not.toHaveBeenCalled();
        client.disconnect();
    });

    it("does not report an expired connection token as an outage", () => {
        const client = createPublicRealtimeClient();
        const onError = vi.fn();
        client.subscribe("public:test", { onPublication: () => {}, onError });
        firstInstance().emit("error", {
            type: "connect",
            error: { code: 109, message: "token expired" },
        });

        expect(onError).not.toHaveBeenCalled();
        expect(client.connection.public).toEqual({ state: "connecting", error: null });
        client.disconnect();
    });

    it("records a terminal close once, with its reason", async () => {
        const client = createPublicRealtimeClient();
        const changes: unknown[] = [];
        client.subscribe("public:test", { onPublication: () => {}, onError: () => {} });
        client.onConnectionChange((connection) => changes.push(connection.public));
        const instance = firstInstance();
        // Centrifuge emits `state` before `disconnected`.
        instance.emit("state", { newState: "disconnected", oldState: "connected" });
        instance.emit("disconnected", { code: 3500, reason: "go away" });
        await waitForAsyncTokens();

        expect(changes).toEqual([
            {
                state: "disconnected",
                error: expect.objectContaining({ realtimeCode: 3500, message: "go away" }),
            },
        ]);
    });

    it("keeps private subscriptions tracked on an unauthorized disconnect", () => {
        vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise(() => {}));
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            hasAuth: () => true,
        });
        const onError = vi.fn();
        client.subscribe("private:test", { onPublication: () => {}, onError });
        const instance = firstInstance();
        instance.emit("error", { type: "transport", error: { code: 2, message: "closed" } });
        onError.mockClear();
        instance.emit("state", { newState: "disconnected", oldState: "connecting" });
        instance.emit("disconnected", { code: 1, reason: "unauthorized" });
        expect(onError).not.toHaveBeenCalled();
        expect(client.activeChannels).toBe(1);
        // The status says why it stopped instead of keeping the earlier retryable failure.
        expect(client.connection.private).toEqual({
            state: "disconnected",
            error: expect.objectContaining({ realtimeCode: 1, retryable: false }),
        });

        // A restart is a new outage: its first failure reports again.
        instance.emit("state", { newState: "connecting", oldState: "disconnected" });
        expect(client.connection.private).toEqual({ state: "connecting", error: null });
        instance.emit("error", { type: "transport", error: { code: 2, message: "closed" } });
        expect(onError).toHaveBeenCalledOnce();
        client.disconnect();
    });

    it("closes public channels on an unauthorized disconnect, since nothing restarts them", () => {
        const client = createPublicRealtimeClient();
        const onError = vi.fn();
        const onClose = vi.fn();
        client.subscribe("public:test", {
            onPublication: () => {},
            onError,
            onUnsubscribed: onClose,
        });
        firstInstance().emit("disconnected", { code: 1, reason: "unauthorized" });

        expect(onError).toHaveBeenCalledWith(expect.objectContaining({ type: "disconnected" }));
        expect(onClose).toHaveBeenCalledOnce();
        expect(client.activeChannels).toBe(0);
        // The next subscriber gets a new socket instead of the dead one.
        client.subscribe("public:test", { onPublication: () => {} });
        expect(centrifugeState.instances).toHaveLength(2);
        client.disconnect();
    });

    it("sends a socket failure that follows a token failure to every private channel", async () => {
        vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise(() => {}));
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            hasAuth: () => true,
        });
        const early = vi.fn();
        client.subscribe("private:early", { onPublication: () => {}, onError: early });
        const instance = firstInstance();
        instance.emit("error", { type: "connectToken", error: { code: 5, message: "503" } });
        const late = vi.fn();
        client.subscribe("private:late", { onPublication: () => {}, onError: late });
        await waitForAsyncTokens();
        expect(late).not.toHaveBeenCalled();

        // The token request then succeeds but the socket keeps failing.
        const transportClosed = { type: "transport", error: { code: 2, message: "closed" } };
        instance.emit("error", transportClosed);
        instance.emit("error", transportClosed);
        instance.emit("error", { type: "connectToken", error: { code: 5, message: "503" } });

        for (const onError of [early, late]) {
            expect(onError).toHaveBeenCalledExactlyOnceWith(
                expect.objectContaining({
                    type: "transport",
                    error: expect.objectContaining({ realtimeCode: 2 }),
                }),
            );
        }
        expect(client.connection.private.error).toMatchObject({ realtimeCode: 2 });
        client.disconnect();
    });

    it("delivers one outage report to a consumer that resubscribes from onError", async () => {
        const client = createPublicRealtimeClient();
        const replacement = vi.fn();
        const stop = client.subscribe("public:test", {
            onPublication: () => {},
            onError: () => {
                stop();
                client.subscribe("public:test", { onPublication: () => {}, onError: replacement });
            },
        });
        firstInstance().emit("error", { type: "transport", error: { code: 2, message: "closed" } });
        await waitForAsyncTokens();

        expect(replacement).toHaveBeenCalledOnce();
        client.disconnect();
    });

    it("waits until the next status after the same listener registers again", async () => {
        const client = createPublicRealtimeClient();
        const listener = vi.fn();
        let stop: () => void;
        client.onConnectionChange(({ public: status }) => {
            if (status.state !== "connecting") return;
            stop();
            stop = client.onConnectionChange(listener);
        });
        stop = client.onConnectionChange(listener);
        client.subscribe("public:test", { onPublication: vi.fn() });
        await waitForAsyncTokens();
        expect(listener).not.toHaveBeenCalled();
        firstInstance().emit("state", { newState: "connected", oldState: "connecting" });
        await waitForAsyncTokens();
        expect(listener).toHaveBeenCalledOnce();
        client.disconnect();
    });

    it("opens a reentrant subscriber before its first subsequent publication", async () => {
        const client = createPublicRealtimeClient();
        const seen: string[] = [];
        client.subscribe<number>("public:test", {
            onPublication: (value) => {
                if (value === 1)
                    client.subscribe<number>("public:test", {
                        onSubscribed: () => seen.push("open"),
                        onPublication: (n) => seen.push(String(n)),
                        onDropped: () => seen.push("drop"),
                    });
            },
        });
        await waitForAsyncTokens();
        firstSubscription().emit("subscribed");
        firstSubscription().emit("publication", { data: 1 });
        firstSubscription().emit("publication", { data: 2 });
        await waitForAsyncTokens();
        expect(seen).toEqual(["open", "2"]);
        client.disconnect();
        expect(seen).toEqual(["open", "2", "drop"]);
    });

    it("lets a connection listener disconnect, and later listeners see only the current status", async () => {
        const client = createPublicRealtimeClient();
        client.onConnectionChange(({ public: status }) => {
            if (status.state === "connecting") client.disconnect();
        });
        const seen: string[] = [];
        client.onConnectionChange(({ public: status }) => seen.push(status.state));
        client.subscribe("public:test", { onPublication: () => {} });
        await waitForAsyncTokens();

        expect(firstInstance().disconnectCalls).toBe(1);
        expect(client.activeChannels).toBe(0);
        expect(seen).toEqual(["disconnected"]);
        expect(client.connection.public.state).toBe("disconnected");
    });

    it("gives a listener that resubscribes on a terminal close a new socket", async () => {
        const client = createPublicRealtimeClient();
        client.subscribe("public:a", { onPublication: () => {}, onError: () => {} });
        const onError = vi.fn();
        const stop = client.onConnectionChange(({ public: status }) => {
            if (status.state !== "disconnected") return;
            stop();
            client.subscribe("public:b", { onPublication: () => {}, onError });
        });
        firstInstance().emit("disconnected", { code: 3500, reason: "go away" });
        await waitForAsyncTokens();

        expect(centrifugeState.instances).toHaveLength(2);
        expect(centrifugeState.instances[1]?.connectCalls).toBe(1);
        expect(onError).not.toHaveBeenCalled();
        expect(client.activeChannels).toBe(1);
        client.disconnect();
    });

    it("skips consumers that an earlier handler unsubscribed during the delivery", () => {
        const client = createPublicRealtimeClient();
        const calls: string[] = [];
        let stopSameChannel = () => {};
        let stopOtherChannel = () => {};
        client.subscribe("public:a", {
            onPublication: () => {},
            onError: () => {
                calls.push("first");
                stopSameChannel();
                stopOtherChannel();
            },
        });
        stopSameChannel = client.subscribe("public:a", {
            onPublication: () => {},
            onError: () => calls.push("same channel"),
        });
        stopOtherChannel = client.subscribe("public:b", {
            onPublication: () => {},
            onError: () => calls.push("other channel"),
        });
        firstInstance().emit("error", { type: "transport", error: { code: 2, message: "closed" } });

        expect(calls).toEqual(["first"]);
        client.disconnect();
    });

    it("skips channels that an earlier handler disconnected during the delivery", async () => {
        vi.spyOn(globalThis, "fetch").mockImplementation(() =>
            Promise.resolve(new Response("{}", { status: 403 })),
        );
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            hasAuth: () => true,
        });
        const calls: string[] = [];
        // Logging out from the first error must not reach the second channel.
        client.subscribe("private:a", {
            onPublication: () => {},
            onError: () => {
                calls.push("a");
                client.disconnectPrivate();
            },
        });
        client.subscribe("private:b", { onPublication: () => {}, onError: () => calls.push("b") });
        await expect(firstInstance().tokenPromise).rejects.toBeInstanceOf(MockUnauthorizedError);
        expect(calls).toEqual(["a"]);

        const publicCalls: string[] = [];
        client.subscribe("public:a", {
            onPublication: () => {},
            onError: () => {
                publicCalls.push("a");
                client.disconnect();
            },
        });
        client.subscribe("public:b", {
            onPublication: () => {},
            onError: () => publicCalls.push("b"),
        });
        centrifugeState.instances.at(-1)?.emit("error", {
            type: "transport",
            error: { code: 2, message: "closed" },
        });
        expect(publicCalls).toEqual(["a"]);
    });

    it("finishes a connection status delivery when a listener replaces itself", async () => {
        const client = createPublicRealtimeClient();
        let calls = 0;
        let stop = () => {};
        const listen = () => {
            stop = client.onConnectionChange(() => {
                // Bound the probe so a regression fails instead of hanging.
                if (++calls > 5) return;
                stop();
                listen();
            });
        };
        listen();
        client.subscribe("public:test", { onPublication: () => {} });
        await waitForAsyncTokens();

        expect(calls).toBe(1);
        client.disconnect();
    });

    it("finishes a connection token delivery when a consumer replaces itself from onError", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 401 }));
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            hasAuth: () => true,
        });
        let calls = 0;
        const listen = () => {
            const stop = client.subscribe("private:orders", {
                onPublication: () => {},
                onError: (ctx) => {
                    // Bound the probe so a regression fails instead of hanging.
                    if (ctx.type !== "connection_token" || ++calls > 5) return;
                    stop();
                    listen();
                },
            });
        };
        listen();
        await expect(firstInstance().tokenPromise).rejects.toBeInstanceOf(MockUnauthorizedError);

        expect(calls).toBe(1);
        expect(client.activeChannels).toBe(1);
        client.disconnect();
    });

    it("records a rejected connection token, not 'unauthorized', when it stops the private socket", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 403 }));
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            hasAuth: () => true,
        });
        client.subscribe("private:orders", { onPublication: () => {}, onError: () => {} });
        const instance = firstInstance();
        await expect(instance.tokenPromise).rejects.toBeInstanceOf(MockUnauthorizedError);
        instance.emit("disconnected", { code: 1, reason: "unauthorized" });

        expect(client.connection.private).toEqual({
            state: "disconnected",
            error: expect.objectContaining({
                name: "PermissionError",
                message: "Failed to fetch connection token: 403",
            }),
        });
        client.disconnect();
    });

    it("delivers one outage report to a consumer added to another channel during the broadcast", async () => {
        const client = createPublicRealtimeClient();
        const late = vi.fn();
        client.subscribe("public:a", {
            onPublication: () => {},
            onError: () => client.subscribe("public:b", { onPublication: () => {}, onError: late }),
        });
        client.subscribe("public:b", { onPublication: () => {}, onError: () => {} });
        firstInstance().emit("error", { type: "transport", error: { code: 2, message: "closed" } });
        await waitForAsyncTokens();

        expect(late).toHaveBeenCalledOnce();
        client.disconnect();
    });

    it("cleans pending teardowns on a terminal disconnect without notifying disposed consumers", async () => {
        const client = createPublicRealtimeClient();
        const onError = vi.fn();
        const onClose = vi.fn();
        const unsubscribe = client.subscribe("public:test", {
            onPublication: () => {},
            onError,
            onUnsubscribed: onClose,
        });
        unsubscribe();
        firstInstance().emit("disconnected", { code: 4500, reason: "revoked" });
        client.subscribe("public:test", { onPublication: () => {} });
        await waitForAsyncTokens();
        expect(onError).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
        expect(centrifugeState.instances).toHaveLength(2);
        expect(client.activeChannels).toBe(1);
        expect(client.totalConsumers).toBe(1);
        client.disconnect();
    });

    it("reports a real socket that cannot connect once per channel, late subscribers included", async () => {
        vi.useFakeTimers();
        useRealJsonCentrifuge();
        JsonReplyWebSocket.refuse = true;
        const client = createPublicRealtimeClient();
        const early = vi.fn();
        const onOpen = vi.fn();
        client.subscribe("public:early", {
            onPublication: () => {},
            onError: early,
            onSubscribed: onOpen,
        });
        await vi.dynamicImportSettled();
        await vi.advanceTimersByTimeAsync(0);
        const late = vi.fn();
        client.subscribe("public:late", { onPublication: () => {}, onError: late });
        await vi.advanceTimersByTimeAsync(10_000);

        expect(JsonReplyWebSocket.instances.length).toBeGreaterThan(2);
        for (const onError of [early, late]) {
            expect(onError).toHaveBeenCalledExactlyOnceWith(
                expect.objectContaining({
                    type: "transport",
                    error: expect.objectContaining({ retryable: true }),
                }),
            );
        }
        expect(client.connection.public).toEqual({
            state: "connecting",
            error: expect.any(RealtimeError),
        });

        JsonReplyWebSocket.refuse = false;
        await vi.advanceTimersByTimeAsync(20_000);
        expect(onOpen).toHaveBeenCalledOnce();
        expect(client.connection.public).toEqual({ state: "connected", error: null });
        client.disconnect();
    });

    it("skips real channels that an earlier outage handler disconnected", async () => {
        vi.useFakeTimers();
        useRealJsonCentrifuge();
        JsonReplyWebSocket.refuse = true;
        const client = createPublicRealtimeClient();
        const calls: string[] = [];
        client.subscribe("public:a", {
            onPublication: () => {},
            onError: () => {
                calls.push("a");
                client.disconnect();
            },
        });
        client.subscribe("public:b", { onPublication: () => {}, onError: () => calls.push("b") });
        await vi.dynamicImportSettled();
        await vi.advanceTimersByTimeAsync(0);
        const attempts = JsonReplyWebSocket.instances.length;
        await vi.advanceTimersByTimeAsync(30_000);

        expect(calls).toEqual(["a"]);
        expect(client.connection.public).toEqual({ state: "disconnected", error: null });
        // Nothing is left retrying behind the SDK's back.
        expect(JsonReplyWebSocket.instances).toHaveLength(attempts);
    });

    it("lets real connection listeners replace themselves and disconnect once connected", async () => {
        vi.useFakeTimers();
        useRealJsonCentrifuge();
        const client = createPublicRealtimeClient();
        const states: string[] = [];
        let stop = () => {};
        const listen = () => {
            stop = client.onConnectionChange(({ public: status }) => {
                // Bound the probe so a regression fails instead of hanging.
                if (states.push(status.state) > 5) return;
                stop();
                // Disconnecting here runs inside Centrifuge's connect handling unless deferred.
                if (status.state === "connected") client.disconnect();
                else listen();
            });
        };
        listen();
        client.subscribe("public:test", { onPublication: () => {} });
        await vi.dynamicImportSettled();
        await vi.advanceTimersByTimeAsync(100);

        expect(states).toEqual(["connecting", "connected"]);
        expect(client.connection.public).toEqual({ state: "disconnected", error: null });
        expect(client.activeChannels).toBe(0);
    });

    it("reports a real reconnect as a close then an open and keeps caller teardown silent", async () => {
        vi.useFakeTimers();
        useRealJsonCentrifuge();
        const client = createPublicRealtimeClient();
        const onError = vi.fn();
        const calls: string[] = [];
        const unsubscribe = client.subscribe("public:test", {
            onPublication: () => {},
            onSubscribed: () => calls.push("open"),
            onUnsubscribed: () => calls.push("close"),
            onError,
        });
        await vi.dynamicImportSettled();
        await vi.advanceTimersByTimeAsync(0);
        JsonReplyWebSocket.instances[0]!.close(3000, "temporary interruption");
        expect(calls).toEqual(["open", "close"]);
        await vi.advanceTimersByTimeAsync(4_001);
        expect(calls).toEqual(["open", "close", "open"]);
        expect(client.activeChannels).toBe(1);
        expect(onError).not.toHaveBeenCalled();
        unsubscribe();
        await vi.advanceTimersByTimeAsync(0);
        expect(onError).not.toHaveBeenCalled();
        expect(calls).toEqual(["open", "close", "open"]);
        expect(client.activeChannels).toBe(0);
    });

    it("does not repeat a dropped socket's close when the subscription then ends", async () => {
        vi.useFakeTimers();
        useRealJsonCentrifuge();
        const client = createPublicRealtimeClient();
        const onError = vi.fn();
        const onClose = vi.fn();
        client.subscribe("public:test", {
            onPublication: () => {},
            onUnsubscribed: onClose,
            onError,
        });
        await vi.dynamicImportSettled();
        await vi.advanceTimersByTimeAsync(0);
        JsonReplyWebSocket.subscribeError = { code: 103, message: "permission denied" };
        try {
            JsonReplyWebSocket.instances[0]!.close(3000, "temporary interruption");
            await vi.advanceTimersByTimeAsync(4_001);
        } finally {
            JsonReplyWebSocket.subscribeError = null;
        }
        expect(onError).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ channel: "public:test", type: "unsubscribed" }),
        );
        expect(onClose).toHaveBeenCalledOnce();
        expect(client.activeChannels).toBe(0);
        client.disconnect();
    });

    it("tells every closed channel on a terminal close, but not consumers unsubscribed meanwhile", () => {
        const client = createPublicRealtimeClient();
        const calls: string[] = [];
        let stopB = () => {};
        client.subscribe("public:a", {
            onPublication: () => {},
            onError: () => {
                calls.push("a error");
                stopB();
                // The others really closed, so a disconnect here does not hide that from them.
                client.disconnect();
            },
        });
        stopB = client.subscribe("public:b", {
            onPublication: () => {},
            onError: () => calls.push("b error"),
            onUnsubscribed: () => calls.push("b close"),
        });
        client.subscribe("public:c", {
            onPublication: () => {},
            onError: () => calls.push("c error"),
            onUnsubscribed: () => calls.push("c close"),
        });
        firstInstance().emit("disconnected", { code: 3501, reason: "bad request" });

        expect(calls).toEqual(["a error", "c error", "c close"]);
    });

    it("finishes terminal cleanup before callbacks resubscribe to another affected channel", async () => {
        const client = createPublicRealtimeClient();
        const secondClose = vi.fn();
        const replacementPublication = vi.fn();
        const firstClose = vi.fn();
        client.subscribe("public:first", {
            onPublication: () => {},
            onError: () => {
                client.subscribe("public:second", { onPublication: replacementPublication });
                throw new Error("consumer failure");
            },
            onUnsubscribed: firstClose,
        });
        const oldUnsubscribe = client.subscribe("public:second", {
            onPublication: () => {},
            onUnsubscribed: secondClose,
        });
        const oldClient = firstInstance();
        oldClient.emit("disconnected", { code: 4500, reason: "revoked" });
        expect(firstClose).toHaveBeenCalledOnce();
        expect(secondClose).toHaveBeenCalledOnce();
        expect(client.activeChannels).toBe(1);
        expect(client.totalConsumers).toBe(1);
        oldUnsubscribe();
        oldClient.emit("disconnected", { code: 4500, reason: "stale" });
        await waitForAsyncTokens();
        expect(client.activeChannels).toBe(1);
        const replacement = centrifugeState.instances[1]!;
        firstSubscription(replacement).emit("publication", { data: "fresh" });
        expect(replacementPublication).toHaveBeenCalledExactlyOnceWith("fresh");
        expect(secondClose).toHaveBeenCalledOnce();
        client.disconnect();
    });

    it("sends token requests through the configured fetch", async () => {
        const globalFetch = vi.spyOn(globalThis, "fetch");
        const customFetch = vi.fn<typeof fetch>((input) =>
            Promise.resolve(
                new Response(JSON.stringify({ token: String(input) }), {
                    headers: { "content-type": "application/json" },
                }),
            ),
        );
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            hasAuth: () => true,
            fetch: customFetch,
        });

        client.subscribe("private:test", { onPublication: vi.fn() });
        await waitForAsyncTokens();

        expect(customFetch.mock.calls.map(([input]) => String(input))).toEqual([
            "https://api.example.test/v1/rt/token",
            "https://api.example.test/v1/rt/subscribe?channel=private%3Atest",
        ]);
        expect(globalFetch).not.toHaveBeenCalled();
        client.disconnect();
    });

    it("keeps public and private subscriptions on stable clients", async () => {
        const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
            const url = String(input);
            const token = url.includes("/subscribe") ? "subscription-token" : "connection-token";
            return Promise.resolve(
                new Response(JSON.stringify({ token }), {
                    headers: { "content-type": "application/json" },
                    status: 200,
                }),
            );
        });
        let hasAuth = false;
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            getAuthHeaders: () => ({ authorization: "Bearer upgraded-token" }),
            hasAuth: () => hasAuth,
        });
        const onPublicPublication = vi.fn();
        const onPrivatePublication = vi.fn();

        client.subscribe("public:test", { onPublication: onPublicPublication });
        const publicInstance = firstInstance();
        const publicSubscription = firstSubscription(publicInstance);

        hasAuth = true;
        client.subscribe("private:test", { onPublication: onPrivatePublication });
        await waitForAsyncTokens();

        expect(centrifugeState.instances).toHaveLength(2);
        expect(publicInstance.disconnectCalls).toBe(0);
        const authenticatedInstance = centrifugeState.instances[1];
        expect(publicInstance.subscriptions.map((sub) => sub.channel)).toEqual(["public:test"]);
        expect(authenticatedInstance?.subscriptions.map((sub) => sub.channel)).toEqual([
            "private:test",
        ]);
        expect(client.activeChannels).toBe(2);
        expect(client.totalConsumers).toBe(2);

        publicSubscription.emit("publication", { data: "still-public" });

        expect(onPublicPublication).toHaveBeenCalledTimes(1);
        expect(onPublicPublication).toHaveBeenCalledWith("still-public");
        expect(onPrivatePublication).not.toHaveBeenCalled();
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("disconnects only the idle client when mixed public and private subscriptions unsubscribe", async () => {
        vi.spyOn(globalThis, "fetch").mockImplementation(() =>
            Promise.resolve(
                new Response(JSON.stringify({ token: "rt-token" }), {
                    headers: { "content-type": "application/json" },
                    status: 200,
                }),
            ),
        );
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            getAuthHeaders: () => ({ authorization: "Bearer scoped-token" }),
            hasAuth: () => true,
        });

        const unsubscribePublic = client.subscribe("public:test", { onPublication: () => {} });
        const publicInstance = firstInstance();
        const unsubscribePrivate = client.subscribe("private:test", { onPublication: () => {} });
        const privateInstance = centrifugeState.instances[1];
        if (!privateInstance) throw new Error("Expected authenticated realtime client");

        unsubscribePublic();
        await waitForAsyncTokens();

        expect(publicInstance.disconnectCalls).toBe(1);
        expect(privateInstance.disconnectCalls).toBe(0);
        expect(client.connection.public.state).toBe("disconnected");
        expect(client.connection.private.state).toBe("connecting");
        expect(client.activeChannels).toBe(1);

        unsubscribePrivate();
        await waitForAsyncTokens();

        expect(privateInstance.disconnectCalls).toBe(1);
        expect(client.connection.private.state).toBe("disconnected");
        expect(client.activeChannels).toBe(0);
    });

    it("disconnects private realtime state without touching public subscriptions", async () => {
        vi.spyOn(globalThis, "fetch").mockImplementation(() =>
            Promise.resolve(
                new Response(JSON.stringify({ token: "rt-token" }), {
                    headers: { "content-type": "application/json" },
                    status: 200,
                }),
            ),
        );
        const onPublicPublication = vi.fn();
        const onPrivatePublication = vi.fn();
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            getAuthHeaders: () => ({ authorization: "Bearer scoped-token" }),
            hasAuth: () => true,
        });

        client.subscribe("public:test", { onPublication: onPublicPublication });
        const publicInstance = firstInstance();
        const publicSubscription = firstSubscription(publicInstance);
        client.subscribe("private:test", { onPublication: onPrivatePublication });
        const privateInstance = centrifugeState.instances[1];
        if (!privateInstance) throw new Error("Expected authenticated realtime client");
        const privateSubscription = firstSubscription(privateInstance);

        client.disconnectPrivate();

        expect(publicInstance.disconnectCalls).toBe(0);
        expect(privateInstance.disconnectCalls).toBe(1);
        expect(client.connection.public.state).toBe("connecting");
        expect(client.connection.private.state).toBe("disconnected");
        expect(client.activeChannels).toBe(1);

        publicSubscription.emit("publication", { data: "public-after-private-disconnect" });
        privateSubscription.emit("publication", { data: "private-after-disconnect" });

        expect(onPublicPublication).toHaveBeenCalledWith("public-after-private-disconnect");
        expect(onPrivatePublication).not.toHaveBeenCalled();
    });

    it("reports malformed protobuf frames through onError", () => {
        const client = createPublicRealtimeClient();
        const onPublication = vi.fn();
        const onError = vi.fn();

        client.connectProtoChannel({
            channel: "public:test:proto",
            schema: OrderSchema,
            onPublication,
            onError,
        });
        const subscription = firstSubscription();

        expect(() =>
            subscription.emit("publication", { data: new Uint8Array([0xff]) }),
        ).not.toThrow();

        expect(onPublication).not.toHaveBeenCalled();
        expect(onError).toHaveBeenCalledTimes(1);
        const errorCtx = onError.mock.calls[0]?.[0];
        expect(errorCtx).toMatchObject({
            channel: "public:test:proto",
            type: "decode",
        });
        expect(errorCtx?.error.message).toBe("premature EOF");
    });

    it("notifies consumers for the initial subscription and each recovered subscription epoch", async () => {
        const client = createPublicRealtimeClient();
        const onConnected = vi.fn();
        const onDisconnected = vi.fn();

        client.connectProtoChannel({
            channel: "public:test:proto",
            schema: OrderSchema,
            onPublication: vi.fn(),
            onConnected,
            onDisconnected,
        });
        const subscription = firstSubscription();
        await waitForAsyncTokens();

        expect(onConnected).toHaveBeenCalledOnce();

        subscription.state = "subscribing";
        subscription.state = "subscribed";
        subscription.emit("subscribed");

        expect(onConnected).toHaveBeenCalledTimes(2);
        expect(onDisconnected).not.toHaveBeenCalled();
    });

    it("wraps raw Centrifuge subscription errors as retryable RealtimeErrors", () => {
        const client = createPublicRealtimeClient();
        const onError = vi.fn();
        client.subscribe("public:test", { onPublication: vi.fn(), onError });

        firstSubscription().emit("error", {
            channel: "public:test",
            type: "subscribe",
            error: { code: 109, message: "token expired", temporary: false },
        });

        const ctx = onError.mock.calls[0]?.[0];
        expect(ctx).toMatchObject({ channel: "public:test", type: "subscribe" });
        expect(ctx.error).toBeInstanceOf(RealtimeError);
        expect(ctx.error).toMatchObject({
            message: "token expired",
            realtimeCode: 109,
            retryable: true,
        });
    });

    it("does not deliver a subscription error to a consumer registered while it is dispatched", () => {
        const client = createPublicRealtimeClient();
        const onErrorC = vi.fn();
        const onErrorA = vi.fn(() => {
            if (onErrorA.mock.calls.length === 1) {
                client.subscribe("public:test", { onPublication: vi.fn(), onError: onErrorC });
            }
        });
        const onErrorB = vi.fn();
        client.subscribe("public:test", { onPublication: vi.fn(), onError: onErrorA });
        client.subscribe("public:test", { onPublication: vi.fn(), onError: onErrorB });
        const error = {
            channel: "public:test",
            type: "subscribe",
            error: { code: 100, message: "internal", temporary: true },
        };

        firstSubscription().emit("error", error);
        expect([onErrorA, onErrorB, onErrorC].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 0]);

        firstSubscription().emit("error", error);
        expect([onErrorA, onErrorB, onErrorC].map((fn) => fn.mock.calls.length)).toEqual([2, 2, 1]);
    });

    it("does not deliver a close to a consumer registered while it is dispatched", () => {
        const client = createPublicRealtimeClient();
        const onLateClose = vi.fn();
        const onFirstClose = vi.fn(() => {
            client.connectProtoChannel({
                channel: "public:test:proto",
                schema: OrderSchema,
                onPublication: vi.fn(),
                onDisconnected: onLateClose,
            });
        });
        client.connectProtoChannel({
            channel: "public:test:proto",
            schema: OrderSchema,
            onPublication: vi.fn(),
            onDisconnected: onFirstClose,
        });

        firstSubscription().emit("unsubscribed", { code: 0, reason: "unsubscribe called" });

        expect(onFirstClose).toHaveBeenCalledOnce();
        expect(onLateClose).not.toHaveBeenCalled();
    });

    it("does not report readiness until the channel subscription is confirmed", async () => {
        const client = createPublicRealtimeClient();
        const onSubscribed = vi.fn();

        client.subscribe("public:test", {
            onPublication: vi.fn(),
            onSubscribed,
        });
        const subscription = firstSubscription();
        subscription.state = "subscribing";

        await waitForAsyncTokens();

        expect(onSubscribed).not.toHaveBeenCalled();

        subscription.state = "subscribed";
        subscription.emit("subscribed");

        expect(onSubscribed).toHaveBeenCalledOnce();
    });

    it("delivers a subscribed epoch once when a consumer adds another consumer", async () => {
        const client = createPublicRealtimeClient();
        const secondOnSubscribed = vi.fn();
        let unsubscribeSecond: (() => void) | undefined;
        const firstOnSubscribed = vi.fn(() => {
            unsubscribeSecond ??= client.subscribe("public:test", {
                onPublication: vi.fn(),
                onSubscribed: secondOnSubscribed,
            });
        });
        const unsubscribeFirst = client.subscribe("public:test", {
            onPublication: vi.fn(),
            onSubscribed: firstOnSubscribed,
        });
        const subscription = firstSubscription();

        subscription.state = "subscribing";
        subscription.state = "subscribed";
        subscription.emit("subscribed");
        await waitForAsyncTokens();

        expect(firstOnSubscribed).toHaveBeenCalledOnce();
        expect(secondOnSubscribed).toHaveBeenCalledOnce();

        unsubscribeSecond?.();
        unsubscribeFirst();
    });

    it("isolates throwing publication handlers and reports the exception", () => {
        const client = createPublicRealtimeClient();
        const handlerError = new Error("consumer failed");
        const firstOnError = vi.fn();
        const secondOnPublication = vi.fn();

        client.subscribe("public:test", {
            onPublication: () => {
                throw handlerError;
            },
            onError: firstOnError,
        });
        client.subscribe("public:test", {
            onPublication: secondOnPublication,
        });
        const subscription = firstSubscription();

        expect(() => subscription.emit("publication", { data: "payload" })).not.toThrow();

        expect(secondOnPublication).toHaveBeenCalledWith("payload");
        expect(firstOnError).toHaveBeenCalledTimes(1);
        expect(firstOnError.mock.calls[0]?.[0]).toEqual({
            channel: "public:test",
            type: "publication_handler",
            error: handlerError,
        });
    });

    it("uses configured token endpoints and headers for private subscriptions", async () => {
        const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
            Promise.resolve(
                new Response(JSON.stringify({ token: "rt-token" }), {
                    headers: { "content-type": "application/json" },
                    status: 200,
                }),
            ),
        );
        const authRequests: Array<{ url: string; method: string }> = [];
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/custom/subscribe?existing=1",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            getAuthHeaders: (request) => {
                authRequests.push({ url: String(request.url), method: request.method });
                return { authorization: "Bearer scoped-token" };
            },
            hasAuth: () => true,
        });

        const unsubscribe = client.connectProtoChannel({
            channel: "private:test:orders:proto",
            schema: undefined as never,
            onPublication: () => {},
        });
        await waitForAsyncTokens();
        unsubscribe();

        expect(centrifugeState.instances).toHaveLength(1);
        expect(centrifugeState.instances[0]?.wsUrl).toBe("wss://stream.example.test");

        const calls = fetchMock.mock.calls.map(([input, init]) => ({
            url: String(input),
            headers: Object.fromEntries(new Headers(init?.headers).entries()),
            redirect: init?.redirect,
        }));
        expect(calls[0]).toEqual({
            url: "https://api.example.test/v1/rt/token",
            headers: { authorization: "Bearer scoped-token" },
            redirect: "manual",
        });

        const subscribeCall = calls[1];
        expect(subscribeCall?.headers).toEqual({ authorization: "Bearer scoped-token" });
        expect(subscribeCall?.redirect).toBe("manual");
        const subscribeUrl = new URL(subscribeCall?.url ?? "");
        expect(subscribeUrl.origin).toBe("https://api.example.test");
        expect(subscribeUrl.pathname).toBe("/custom/subscribe");
        expect(subscribeUrl.searchParams.get("existing")).toBe("1");
        expect(subscribeUrl.searchParams.get("channel")).toBe("private:test:orders:proto");
        expect(authRequests).toEqual([
            { url: "https://api.example.test/v1/rt/token", method: "GET" },
            {
                url: "https://api.example.test/custom/subscribe?existing=1&channel=private%3Atest%3Aorders%3Aproto",
                method: "GET",
            },
        ]);
    });

    it("reports connection token failures to private subscription error handlers", async () => {
        vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
            const url = String(input);
            if (url.endsWith("/v1/rt/token")) {
                return Promise.resolve(new Response(null, { status: 500 }));
            }
            return Promise.resolve(
                new Response(JSON.stringify({ token: "subscription-token" }), {
                    headers: { "content-type": "application/json" },
                    status: 200,
                }),
            );
        });
        const onError = vi.fn();
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            getAuthHeaders: () => ({ authorization: "Bearer scoped-token" }),
            hasAuth: () => true,
        });

        client.subscribe("private:test", {
            onPublication: () => {},
            onError,
        });
        const instance = firstInstance();

        await expect(instance.tokenPromise).rejects.toThrow(
            "Failed to fetch connection token: 500",
        );
        expect(onError.mock.calls[0]?.[0]).toMatchObject({
            channel: "private:test",
            type: "connection_token",
        });
        expect(onError.mock.calls[0]?.[0].error.message).toBe(
            "Failed to fetch connection token: 500",
        );
        expect(onError.mock.calls[0]?.[0].error).toMatchObject({ status: 500 });

        // Centrifuge then emits a connectToken error: it marks the private socket as
        // failing without reporting the same failure to the channel a second time.
        instance.emit("error", {
            type: "connectToken",
            error: { code: 5, message: "Error: Failed to fetch connection token: 500" },
        });
        expect(onError).toHaveBeenCalledOnce();
        expect(client.connection.private).toEqual({
            state: "connecting",
            error: expect.objectContaining({ realtimeCode: 5, retryable: true }),
        });
        expect(client.connection.public).toEqual({ state: "disconnected", error: null });
    });

    describe.each(["connection", "subscription"] as const)("%s token response", (kind) => {
        /** Answers the `kind` token request with `respond`, and the other kind with a valid token. */
        function subscribePrivate(respond: (init?: RequestInit) => Promise<Response>) {
            const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
                String(input).includes("/subscribe") === (kind === "subscription")
                    ? respond(init)
                    : Promise.resolve(Response.json({ token: "rt-token" })),
            );
            const onError = vi.fn();
            const client = new RealtimeClient({
                wsUrl: "wss://stream.example.test",
                tokenEndpoint: "https://api.example.test/v1/rt/token",
                subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
                privateWsUrl: "wss://api.example.test/v1/ws/private",
                hasAuth: () => true,
                fetch: fetchMock as unknown as typeof fetch,
            });
            client.subscribe("private:test", { onPublication: () => {}, onError });
            const token =
                kind === "connection"
                    ? firstInstance().tokenPromise
                    : firstSubscription().tokenPromise;
            return { client, onError, token };
        }

        /** 1 KiB chunks, produced only as they are read. */
        function jsonBody(chunks: number, headers?: HeadersInit, delayMs?: number) {
            const stats = { chunks: 0, canceled: false };
            const body = new ReadableStream<Uint8Array>(
                {
                    async pull(controller) {
                        if (delayMs !== undefined) {
                            await new Promise((resolve) => setTimeout(resolve, delayMs));
                        }
                        if (stats.canceled) return;
                        if (stats.chunks === chunks) return controller.close();
                        stats.chunks++;
                        controller.enqueue(new Uint8Array(1024).fill(0x20));
                    },
                    cancel() {
                        stats.canceled = true;
                    },
                },
                { highWaterMark: 0 },
            );
            const res = new Response(body, {
                headers: { "content-type": "application/json", ...headers },
            });
            return { res, stats };
        }

        it.each([
            ["an oversized body", 1000, {}, undefined],
            ["a body with a misleading Content-Length", 1000, { "content-length": "8" }, undefined],
            ["a body that never ends", Infinity, {}, 0],
        ])("stops reading %s", async (_, chunks, headers, delayMs) => {
            const { res, stats } = jsonBody(chunks, headers, delayMs);
            const { client, onError, token } = subscribePrivate(() => Promise.resolve(res));

            await expect(token).rejects.toThrow(/exceeds 65536 bytes/u);
            expect(stats).toEqual({ chunks: 65, canceled: true });
            expect(onError.mock.calls[0]?.[0].error).toBeInstanceOf(InternalServerError);
            client.disconnect();
        });

        it("times out a request that is never answered", async () => {
            vi.useFakeTimers();
            const { client, onError, token } = subscribePrivate(() => new Promise(() => {}));
            const rejection = expect(token).rejects.toBeInstanceOf(TimeoutError);

            await vi.advanceTimersByTimeAsync(15_000);
            await rejection;
            expect(onError.mock.calls[0]?.[0].error).toMatchObject({ retryable: true });
            client.disconnect();
        });

        it("times out and cancels a body that stalls", async () => {
            vi.useFakeTimers();
            const { res, stats } = jsonBody(Infinity, {}, 1_000);
            const { client, token } = subscribePrivate(() => Promise.resolve(res));
            const rejection = expect(token).rejects.toBeInstanceOf(TimeoutError);

            await vi.advanceTimersByTimeAsync(15_000);
            await rejection;
            expect(stats.canceled).toBe(true);
            client.disconnect();
        });

        it("aborts the request and cancels its body on disconnect, without an error", async () => {
            const { res, stats } = jsonBody(Infinity, {}, 5);
            let signal: AbortSignal | null | undefined;
            const { client, onError, token } = subscribePrivate((init) => {
                signal = init?.signal;
                return Promise.resolve(res);
            });
            await vi.waitFor(() => expect(stats.chunks).toBeGreaterThan(0));

            client.disconnect();

            expect(await token).toBeFalsy();
            expect(signal?.aborted).toBe(true);
            await vi.waitFor(() => expect(stats.canceled).toBe(true));
            expect(onError).not.toHaveBeenCalled();
        });
    });

    it("waits out Retry-After on a rate-limited token before requesting another", async () => {
        vi.useFakeTimers();
        const fetchSpy = vi
            .spyOn(globalThis, "fetch")
            .mockResolvedValueOnce(
                new Response("{}", { status: 429, headers: { "retry-after": "2" } }),
            )
            .mockImplementation(() =>
                Promise.resolve(
                    new Response(JSON.stringify({ token: "rt-token" }), {
                        headers: { "content-type": "application/json" },
                        status: 200,
                    }),
                ),
            );
        const onError = vi.fn();
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            hasAuth: () => true,
        });
        client.subscribe("private:test", { onPublication: () => {}, onError });
        const instance = firstInstance();

        await expect(instance.tokenPromise).rejects.toMatchObject({
            name: "RateLimitError",
            retryAfterMs: 2000,
        });
        expect(onError.mock.calls[0]?.[0]).toMatchObject({ type: "connection_token" });

        const connectionTokenFetches = () =>
            fetchSpy.mock.calls.filter(([url]) => String(url).includes("/v1/rt/token")).length;

        // Centrifuge reconnects sooner than the server asked: the token request waits.
        instance.connect();
        await vi.advanceTimersByTimeAsync(1999);
        expect(connectionTokenFetches()).toBe(1);

        await vi.advanceTimersByTimeAsync(1);
        await expect(instance.tokenPromise).resolves.toBe("rt-token");
        expect(connectionTokenFetches()).toBe(2);
    });

    it("waits out Retry-After on a 503 token response before requesting another", async () => {
        vi.useFakeTimers();
        const fetchSpy = vi
            .spyOn(globalThis, "fetch")
            .mockResolvedValueOnce(
                new Response("{}", { status: 503, headers: { "retry-after": "3" } }),
            )
            .mockImplementation(() =>
                Promise.resolve(
                    new Response(JSON.stringify({ token: "rt-token" }), {
                        headers: { "content-type": "application/json" },
                        status: 200,
                    }),
                ),
            );
        const onError = vi.fn();
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            hasAuth: () => true,
        });
        client.subscribe("private:test", { onPublication: () => {}, onError });
        const instance = firstInstance();

        await expect(instance.tokenPromise).rejects.toMatchObject({
            name: "ServiceUnavailableError",
            status: 503,
            retryAfterMs: 3000,
        });

        const connectionTokenFetches = () =>
            fetchSpy.mock.calls.filter(([url]) => String(url).includes("/v1/rt/token")).length;

        instance.connect();
        await vi.advanceTimersByTimeAsync(2999);
        expect(connectionTokenFetches()).toBe(1);

        await vi.advanceTimersByTimeAsync(1);
        await expect(instance.tokenPromise).resolves.toBe("rt-token");
        expect(connectionTokenFetches()).toBe(2);
    });

    it("rechecks Retry-After once slow auth headers resolve", async () => {
        vi.useFakeTimers();
        let releaseHeaders: (() => void) | undefined;
        const fetches: { url: string; time: number }[] = [];
        vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
            fetches.push({ url: String(input), time: Date.now() });
            return Promise.resolve(
                String(input).includes("/v1/rt/token")
                    ? new Response("{}", { status: 429, headers: { "retry-after": "5" } })
                    : new Response(JSON.stringify({ token: "sub-token" })),
            );
        });
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            hasAuth: () => true,
            // The first subscription headers are slow; the connection token's 429 lands meanwhile.
            getAuthHeaders: ({ url }) =>
                String(url).includes("/v1/rt/subscribe") && !releaseHeaders
                    ? new Promise((resolve) => (releaseHeaders = () => resolve({})))
                    : {},
        });
        client.subscribe("private:test", { onPublication: () => {}, onError: () => {} });
        await vi.advanceTimersByTimeAsync(0);
        releaseHeaders?.();
        await vi.advanceTimersByTimeAsync(4_999);
        const subscriptionFetches = () => fetches.filter((f) => f.url.includes("/subscribe"));
        expect(subscriptionFetches()).toHaveLength(0);

        await vi.advanceTimersByTimeAsync(1);
        expect(subscriptionFetches()).toHaveLength(1);
        client.disconnect();
    });

    it("keeps a waiting token request behind a Retry-After that grows while it waits", async () => {
        vi.useFakeTimers();
        let answerConnectionToken!: (res: Response) => void;
        let subscriptionCalls = 0;
        vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
            if (String(input).includes("/v1/rt/token")) {
                return new Promise((resolve) => (answerConnectionToken = resolve));
            }
            if (subscriptionCalls++ === 0) {
                return Promise.resolve(
                    new Response("{}", { status: 429, headers: { "retry-after": "2" } }),
                );
            }
            return Promise.resolve(new Response(JSON.stringify({ token: "sub-token" })));
        });
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            hasAuth: () => true,
        });
        client.subscribe("private:test", { onPublication: () => {}, onError: () => {} });
        const subscription = firstSubscription();
        await vi.advanceTimersByTimeAsync(0);
        expect(subscriptionCalls).toBe(1);

        // Retry while the 2s window is open, then a slower 429 extends it to 11s.
        subscription.subscribe();
        await vi.advanceTimersByTimeAsync(1000);
        answerConnectionToken(
            new Response("{}", { status: 429, headers: { "retry-after": "10" } }),
        );
        await vi.advanceTimersByTimeAsync(9_999);
        expect(subscriptionCalls).toBe(1);

        await vi.advanceTimersByTimeAsync(1);
        expect(subscriptionCalls).toBe(2);
        client.disconnect();
    });

    it("holds real Centrifuge reconnects to Retry-After, then connects and clears the error", async () => {
        vi.spyOn(Math, "random").mockReturnValue(0);
        vi.stubGlobal("WebSocket", JsonReplyWebSocket);
        // Load before faking timers: a dynamic import does not settle under fake timers.
        __setRealtimeCentrifugeForTests(createTrackedRealCentrifugeCtor() as never);
        vi.useFakeTimers();
        let tokenCalls = 0;
        vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
            if (String(input).includes("/v1/rt/token") && tokenCalls++ === 0) {
                return Promise.resolve(
                    new Response("{}", { status: 429, headers: { "retry-after": "5" } }),
                );
            }
            return Promise.resolve(
                new Response(JSON.stringify({ token: "rt-token" }), {
                    headers: { "content-type": "application/json" },
                    status: 200,
                }),
            );
        });
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            hasAuth: () => true,
        });
        const onSubscribed = vi.fn();
        client.subscribe("private:test", { onPublication: () => {}, onSubscribed });

        // Centrifuge's own backoff retries within ~1s; the token request waits for 5s.
        await vi.advanceTimersByTimeAsync(4_900);
        expect(tokenCalls).toBe(1);
        expect(JsonReplyWebSocket.instances).toHaveLength(0);
        expect(client.connection.private).toEqual({
            state: "connecting",
            error: expect.objectContaining({ realtimeCode: 5, retryable: true }),
        });

        await vi.advanceTimersByTimeAsync(200);
        expect(tokenCalls).toBe(2);
        expect(client.connection.private).toEqual({ state: "connected", error: null });
        expect(onSubscribed).toHaveBeenCalledOnce();
        client.disconnect();
    });

    it("reports subscription token failures to that channel error handler", async () => {
        vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
            const url = String(input);
            if (url.includes("/v1/rt/subscribe")) {
                return Promise.resolve(new Response(null, { status: 500 }));
            }
            return Promise.resolve(
                new Response(JSON.stringify({ token: "connection-token" }), {
                    headers: { "content-type": "application/json" },
                    status: 200,
                }),
            );
        });
        const onError = vi.fn();
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            getAuthHeaders: () => ({ authorization: "Bearer scoped-token" }),
            hasAuth: () => true,
        });

        client.subscribe("private:test", {
            onPublication: () => {},
            onError,
        });
        const subscription = firstSubscription();

        await expect(subscription.tokenPromise).rejects.toThrow(
            "Failed to fetch subscription token: 500",
        );
        expect(onError.mock.calls[0]?.[0]).toMatchObject({
            channel: "private:test",
            type: "subscription_token",
        });
        expect(onError.mock.calls[0]?.[0].error.message).toBe(
            "Failed to fetch subscription token: 500",
        );
    });

    it.each([
        [400, RequestError],
        [401, AuthenticationError],
        [403, PermissionError],
        [404, ResourceNotFoundError],
    ])(
        "stops real Centrifuge connection-token retries after terminal HTTP %i",
        async (status, ErrorType) => {
            vi.useFakeTimers();
            useRealJsonCentrifuge();
            const fetchMock = vi
                .spyOn(globalThis, "fetch")
                .mockResolvedValue(new Response(null, { status }));
            const onError = vi.fn();
            const client = new RealtimeClient({
                wsUrl: "wss://stream.example.test",
                tokenEndpoint: "https://api.example.test/v1/rt/token",
                subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
                privateWsUrl: "wss://api.example.test/v1/ws/private",
                hasAuth: () => true,
            });

            const unsubscribe = client.subscribe("private:test", {
                onPublication: () => {},
                onError,
            });
            await vi.dynamicImportSettled();
            await vi.advanceTimersByTimeAsync(0);
            expect(fetchMock).toHaveBeenCalledOnce();
            await vi.advanceTimersByTimeAsync(60_000);

            expect(fetchMock).toHaveBeenCalledOnce();
            expect(onError).toHaveBeenCalledOnce();
            expect(onError.mock.calls[0]?.[0]).toMatchObject({ type: "connection_token" });
            expect(onError.mock.calls[0]?.[0].error).toBeInstanceOf(ErrorType);
            unsubscribe();
            await vi.advanceTimersByTimeAsync(0);
        },
    );

    it("reports the same terminal SDK error instance to shared consumers", async () => {
        const original = new RequestError("restricted subaccount");
        const firstOnError = vi.fn();
        const secondOnError = vi.fn();
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            getAuthHeaders: () => {
                throw original;
            },
            hasAuth: () => true,
        });

        const firstUnsubscribe = client.subscribe("private:test", {
            onPublication: () => {},
            onError: firstOnError,
        });
        const secondUnsubscribe = client.subscribe("private:test", {
            onPublication: () => {},
            onError: secondOnError,
        });
        await waitForAsyncTokens();

        expect(firstOnError.mock.calls[0]?.[0].error).toBe(original);
        expect(secondOnError.mock.calls[0]?.[0].error).toBe(original);
        firstUnsubscribe();
        secondUnsubscribe();
    });

    it.each(
        [408, 429, 500, 502, 503, 504].flatMap((status) =>
            ["connection", "subscription"].map((endpoint) => [status, endpoint] as const),
        ),
    )(
        "keeps real Centrifuge retries for retryable HTTP %i %s-token failures",
        async (status, endpoint) => {
            vi.useFakeTimers();
            useRealJsonCentrifuge();
            let failures = 0;
            const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
                const matches = String(input).includes("/subscribe")
                    ? endpoint === "subscription"
                    : endpoint === "connection";
                if (matches && failures < 2) {
                    failures++;
                    return Promise.resolve(new Response(null, { status }));
                }
                return Promise.resolve(Response.json({ token: "recovered" }));
            });
            const onError = vi.fn();
            const onSubscribed = vi.fn();
            const client = new RealtimeClient({
                wsUrl: "wss://stream.example.test",
                tokenEndpoint: "https://api.example.test/v1/rt/token",
                subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
                privateWsUrl: "wss://api.example.test/v1/ws/private",
                hasAuth: () => true,
            });

            const unsubscribe = client.subscribe("private:test", {
                onPublication: () => {},
                onError,
                onSubscribed,
            });
            await vi.dynamicImportSettled();
            await vi.advanceTimersByTimeAsync(0);
            expect(onSubscribed).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(4_001);
            await vi.advanceTimersByTimeAsync(0);

            const endpointCalls = fetchMock.mock.calls.filter(([input]) =>
                endpoint === "subscription"
                    ? String(input).includes("/subscribe")
                    : String(input).endsWith("/v1/rt/token"),
            );
            expect(endpointCalls).toHaveLength(3);
            expect(onError.mock.calls[0]?.[0]).toMatchObject({
                type: `${endpoint}_token`,
            });
            expect(onError.mock.calls[0]?.[0].error.retryable).toBe(true);
            expect(onSubscribed).toHaveBeenCalledOnce();
            unsubscribe();
            await vi.advanceTimersByTimeAsync(0);
            await vi.advanceTimersByTimeAsync(60_000);
            expect(fetchMock).toHaveBeenCalledTimes(4);
            expect(client.totalConsumers).toBe(0);
        },
    );

    it("retries network and untyped auth-provider token failures", async () => {
        vi.useFakeTimers();
        useRealJsonCentrifuge();
        const networkFailure = new Error("offline");
        const providerFailure = new Error("credential provider unavailable");
        const fetchMock = vi
            .spyOn(globalThis, "fetch")
            .mockRejectedValueOnce(networkFailure)
            .mockImplementation(() => Promise.resolve(Response.json({ token: "recovered" })));
        const getAuthHeaders = vi.fn().mockRejectedValueOnce(providerFailure).mockResolvedValue({});
        const onError = vi.fn();
        const onSubscribed = vi.fn();
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            getAuthHeaders,
            hasAuth: () => true,
        });

        const unsubscribe = client.subscribe("private:test", {
            onPublication: () => {},
            onError,
            onSubscribed,
        });
        await vi.dynamicImportSettled();
        await vi.advanceTimersByTimeAsync(0);
        expect(getAuthHeaders).toHaveBeenCalledOnce();
        await vi.advanceTimersByTimeAsync(4_000);
        await vi.advanceTimersByTimeAsync(0);

        expect(getAuthHeaders).toHaveBeenCalledTimes(4);
        expect(
            fetchMock.mock.calls.filter(([input]) => String(input).endsWith("/v1/rt/token")),
        ).toHaveLength(2);
        expect(onError.mock.calls.map(([ctx]) => ctx.type)).toEqual([
            "connection_token",
            "connection_token",
        ]);
        expect(onError.mock.calls[0]?.[0].error).toBe(providerFailure);
        expect(onError.mock.calls[1]?.[0].error).toBeInstanceOf(NetworkError);
        expect(onError.mock.calls[1]?.[0].error.cause).toBe(networkFailure);
        expect(onSubscribed).toHaveBeenCalledOnce();
        unsubscribe();
        await vi.advanceTimersByTimeAsync(0);
    });

    it.each([
        [400, RequestError],
        [401, AuthenticationError],
        [403, PermissionError],
        [404, ResourceNotFoundError],
    ])(
        "stops real Centrifuge subscription-token retries after terminal HTTP %i",
        async (status, ErrorType) => {
            vi.useFakeTimers();
            useRealJsonCentrifuge();
            const onError = vi.fn();
            const fetchMock = vi
                .spyOn(globalThis, "fetch")
                .mockImplementation((input) =>
                    Promise.resolve(
                        String(input).includes("/subscribe")
                            ? new Response(null, { status })
                            : Response.json({ token: "connection-token" }),
                    ),
                );
            const client = new RealtimeClient({
                wsUrl: "ws://stream.example.test",
                tokenEndpoint: "https://api.example.test/v1/rt/token",
                subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
                privateWsUrl: "wss://api.example.test/v1/ws/private",
                hasAuth: () => true,
            });

            const unsubscribe = client.subscribe("private:test", {
                onPublication: () => {},
                onError,
            });
            await vi.dynamicImportSettled();
            await vi.advanceTimersByTimeAsync(0);
            await vi.advanceTimersByTimeAsync(60_000);

            const subscriptionCalls = fetchMock.mock.calls.filter(([input]) =>
                String(input).includes("/subscribe"),
            );
            expect(subscriptionCalls).toHaveLength(1);
            expect(onError).toHaveBeenCalledOnce();
            expect(onError.mock.calls[0]?.[0]).toMatchObject({ type: "subscription_token" });
            expect(onError.mock.calls[0]?.[0].error).toBeInstanceOf(ErrorType);
            unsubscribe();
            await vi.advanceTimersByTimeAsync(0);
        },
    );

    it.each(
        ["connection", "subscription"].flatMap((endpoint) =>
            ["existing", "pending"].map((reuse) => [endpoint, reuse] as const),
        ),
    )(
        "recovers %s-token failures after an explicit %s shared subscription",
        async (endpoint, reuse) => {
            vi.useFakeTimers();
            useRealJsonCentrifuge();
            let failed = false;
            const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
                const matches = String(input).includes("/subscribe")
                    ? endpoint === "subscription"
                    : endpoint === "connection";
                if (matches && !failed) {
                    failed = true;
                    return Promise.resolve(new Response(null, { status: 400 }));
                }
                return Promise.resolve(Response.json({ token: "recovered" }));
            });
            const client = new RealtimeClient({
                wsUrl: "wss://stream.example.test",
                tokenEndpoint: "https://api.example.test/v1/rt/token",
                subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
                privateWsUrl: "wss://api.example.test/v1/ws/private",
                hasAuth: () => true,
            });

            const firstUnsubscribe = client.subscribe("private:test", {
                onPublication: () => {},
                onError: () => {},
            });
            await vi.dynamicImportSettled();
            await vi.advanceTimersByTimeAsync(0);
            await vi.advanceTimersByTimeAsync(60_000);
            const failedEndpointCalls = fetchMock.mock.calls.filter(([input]) =>
                endpoint === "subscription"
                    ? String(input).includes("/subscribe")
                    : String(input).endsWith("/v1/rt/token"),
            );
            expect(failedEndpointCalls).toHaveLength(1);

            if (reuse === "pending") firstUnsubscribe();
            const onSubscribed = vi.fn();
            const secondUnsubscribe = client.subscribe("private:test", {
                onPublication: () => {},
                onSubscribed,
            });
            await vi.advanceTimersByTimeAsync(0);
            await vi.advanceTimersByTimeAsync(0);

            expect(
                fetchMock.mock.calls.filter(([input]) =>
                    endpoint === "subscription"
                        ? String(input).includes("/subscribe")
                        : String(input).endsWith("/v1/rt/token"),
                ),
            ).toHaveLength(2);
            expect(onSubscribed).toHaveBeenCalledOnce();
            if (reuse === "existing") firstUnsubscribe();
            secondUnsubscribe();
            await vi.advanceTimersByTimeAsync(0);
        },
    );

    it("keeps realtime state scoped to each client instance", async () => {
        const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
            Promise.resolve(
                new Response(JSON.stringify({ token: "rt-token" }), {
                    headers: { "content-type": "application/json" },
                    status: 200,
                }),
            ),
        );
        const first = new RealtimeClient({
            wsUrl: "wss://one.example.test",
            tokenEndpoint: "https://one.example.test/v1/rt/token",
            subscribeEndpoint: "https://one.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            getAuthHeaders: () => ({ authorization: "Bearer one" }),
            hasAuth: () => true,
        });
        const second = new RealtimeClient({
            wsUrl: "wss://two.example.test",
            tokenEndpoint: "https://two.example.test/v1/rt/token",
            subscribeEndpoint: "https://two.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            getAuthHeaders: () => ({ authorization: "Bearer two" }),
            hasAuth: () => true,
        });

        const unsubscribeFirst = first.connectProtoChannel({
            channel: "private:first:proto",
            schema: undefined as never,
            onPublication: () => {},
        });
        const unsubscribeSecond = second.connectProtoChannel({
            channel: "private:second:proto",
            schema: undefined as never,
            onPublication: () => {},
        });
        await waitForAsyncTokens();
        unsubscribeFirst();
        unsubscribeSecond();

        expect(centrifugeState.instances.map((instance) => instance.wsUrl)).toEqual([
            "wss://one.example.test",
            "wss://two.example.test",
        ]);
        expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
            "https://one.example.test/v1/rt/token",
            "https://one.example.test/v1/rt/subscribe?channel=private%3Afirst%3Aproto",
            "https://two.example.test/v1/rt/token",
            "https://two.example.test/v1/rt/subscribe?channel=private%3Asecond%3Aproto",
        ]);
    });

    it("keeps private order streams open when the last Centrifugo channel unsubscribes", async () => {
        class IdleWebSocket {
            static instances: IdleWebSocket[] = [];
            readyState = 0;
            binaryType = "";
            closeCode: number | undefined;
            onopen: (() => void) | null = null;
            onmessage: ((event: unknown) => void) | null = null;
            onclose: ((event: unknown) => void) | null = null;
            constructor() {
                IdleWebSocket.instances.push(this);
            }
            send(): void {}
            close(code = 1000): void {
                this.closeCode = code;
            }
        }
        vi.stubGlobal("WebSocket", IdleWebSocket);
        vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ token: "t" }));
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            hasAuth: () => true,
        });
        const onDisconnected = vi.fn();

        const unsubscribePublic = client.subscribe("public:test", { onPublication: () => {} });
        client.connectPrivateOrders({
            accountId: formatPublicId("account", 42n),
            onEvent: vi.fn(),
            onDisconnected,
        });
        await vi.waitFor(() => expect(IdleWebSocket.instances).toHaveLength(1));
        unsubscribePublic();
        await waitForAsyncTokens();
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(firstInstance().disconnectCalls).toBe(1);
        expect(IdleWebSocket.instances[0]!.closeCode).toBeUndefined();
        expect(onDisconnected).not.toHaveBeenCalled();
    });

    it("retries private order stream token fetches after HTTP 500 instead of stopping", async () => {
        vi.useFakeTimers();
        vi.spyOn(Math, "random").mockReturnValue(0);
        class FakeOrderSocket {
            static instances: FakeOrderSocket[] = [];
            readyState = 0;
            binaryType = "";
            onopen: (() => void) | null = null;
            onmessage: ((event: unknown) => void) | null = null;
            onclose: ((event: unknown) => void) | null = null;
            constructor() {
                FakeOrderSocket.instances.push(this);
            }
            send(): void {}
            close(): void {}
        }
        vi.stubGlobal("WebSocket", FakeOrderSocket);

        let tokenCalls = 0;
        vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
            tokenCalls++;
            if (tokenCalls === 1) {
                return new Response(JSON.stringify({ error: "AUTH_INTERNAL_ERROR" }), {
                    status: 500,
                });
            }
            return Response.json({ token: "recovered-token" });
        });

        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            hasAuth: () => true,
        });
        const onDisconnected = vi.fn();

        const disconnect = client.connectPrivateOrders({
            accountId: formatPublicId("account", 42n),
            onEvent: vi.fn(),
            onDisconnected,
        });

        await vi.advanceTimersByTimeAsync(0);
        expect(tokenCalls).toBe(1);
        expect(FakeOrderSocket.instances).toHaveLength(0);

        // after reconnect backoff, the token fetch retries and opens the socket
        await vi.advanceTimersByTimeAsync(2_000);
        expect(tokenCalls).toBe(2);
        expect(FakeOrderSocket.instances).toHaveLength(1);
        expect(onDisconnected).not.toHaveBeenCalled();

        disconnect();
        client.disconnect();
    });

    it("starts no token request after same-turn unsubscribe and disconnect on real Centrifuge (POLY-12469)", async () => {
        useRealJsonCentrifuge();
        // Preload the real Centrifuge constructor so subsequent subscribes take the synchronous path.
        __setRealtimeCentrifugeForTests(createTrackedRealCentrifugeCtor() as never);
        const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(JSON.stringify({ token: "rt-token" }), {
                headers: { "content-type": "application/json" },
                status: 200,
            }),
        );

        for (const mode of ["disconnect", "disconnectPrivate", "unsubscribeOnly"] as const) {
            for (let i = 0; i < 3; i++) {
                const client = new RealtimeClient({
                    wsUrl: "wss://stream.example.test",
                    tokenEndpoint: "https://api.example.test/v1/rt/token",
                    subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
                    privateWsUrl: "wss://api.example.test/v1/ws/private",
                    getAuthHeaders: async () => ({ authorization: "Bearer signed" }),
                    hasAuth: () => true,
                });
                const onError = vi.fn();
                const unsubscribe = client.subscribe(`private:ledger:balances:acct-${i}:proto`, {
                    onPublication: () => {},
                    onError,
                });
                unsubscribe();
                if (mode === "disconnect") client.disconnect();
                else if (mode === "disconnectPrivate") client.disconnectPrivate();

                await new Promise((resolve) => setTimeout(resolve, 10));
                expect(onError).not.toHaveBeenCalled();
            }
        }

        expect(fetchMock).not.toHaveBeenCalled();
        expect(JsonReplyWebSocket.instances).toHaveLength(0);
    });

    it("cancels a pending token request when disconnected while auth headers are resolving, and keeps same-turn resubscribes working", async () => {
        useRealJsonCentrifuge();
        __setRealtimeCentrifugeForTests(createTrackedRealCentrifugeCtor() as never);
        const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
            Promise.resolve(
                new Response(JSON.stringify({ token: "rt-token" }), {
                    headers: { "content-type": "application/json" },
                    status: 200,
                }),
            ),
        );

        let resolveHeaders!: (headers: HeadersInit) => void;
        const slowClient = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            getAuthHeaders: () =>
                new Promise<HeadersInit>((resolve) => {
                    resolveHeaders = resolve;
                }),
            hasAuth: () => true,
        });
        const stopSlow = slowClient.subscribe("private:spot:trades:acct-1:proto", {
            onPublication: () => {},
        });
        stopSlow();
        slowClient.disconnect();
        resolveHeaders({ authorization: "Bearer late" });
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(fetchMock).not.toHaveBeenCalled();

        // Same-turn unsubscribe + resubscribe (remount) still connects and fetches tokens.
        const remountClient = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            getAuthHeaders: async () => ({ authorization: "Bearer active" }),
            hasAuth: () => true,
        });
        const first = remountClient.subscribe("private:spot:trades:acct-2:proto", {
            onPublication: () => {},
        });
        first();
        const second = remountClient.subscribe("private:spot:trades:acct-2:proto", {
            onPublication: () => {},
        });
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
            "https://api.example.test/v1/rt/token",
            "https://api.example.test/v1/rt/subscribe?channel=private%3Aspot%3Atrades%3Aacct-2%3Aproto",
        ]);
        second();
        remountClient.disconnect();
    });

    it("starts no private order stream token request after same-turn unsubscribe and disconnect", async () => {
        class OrderSocket {
            static instances: OrderSocket[] = [];
            readyState = 0;
            binaryType = "";
            onopen: (() => void) | null = null;
            onmessage: ((event: unknown) => void) | null = null;
            onclose: ((event: unknown) => void) | null = null;
            constructor() {
                OrderSocket.instances.push(this);
            }
            send(): void {}
            close(): void {}
        }
        vi.stubGlobal("WebSocket", OrderSocket);
        const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(JSON.stringify({ token: "rt-token" }), {
                headers: { "content-type": "application/json" },
                status: 200,
            }),
        );

        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            getAuthHeaders: async () => ({ authorization: "Bearer signed" }),
            hasAuth: () => true,
        });

        // Warm up the lazy PrivateOrderStream module, then disconnect before testing sync attach.
        const warm = client.connectPrivateOrders({
            accountId: formatPublicId("account", 42n),
            onEvent: vi.fn(),
        });
        warm();
        client.disconnect();
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(fetchMock).not.toHaveBeenCalled();

        // Second call hits the already-loaded synchronous PrivateOrderStream path.
        const onError = vi.fn();
        const stop = client.connectPrivateOrders({
            accountId: formatPublicId("account", 42n),
            onEvent: vi.fn(),
            onError,
        });
        stop();
        client.disconnect();
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(onError).not.toHaveBeenCalled();
        expect(fetchMock).not.toHaveBeenCalled();
        expect(OrderSocket.instances).toHaveLength(0);

        // Unsubscribe-only (without disconnect) also suppresses token fetches and reports no errors.
        const stopUnsubOnly = client.connectPrivateOrders({
            accountId: formatPublicId("account", 42n),
            onEvent: vi.fn(),
            onError,
        });
        stopUnsubOnly();
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(onError).not.toHaveBeenCalled();
        expect(fetchMock).not.toHaveBeenCalled();
        expect(OrderSocket.instances).toHaveLength(0);

        // Same-turn remount (unsubscribe + resubscribe synchronously) keeps the connection alive.
        const stopFirst = client.connectPrivateOrders({
            accountId: formatPublicId("account", 42n),
            onEvent: vi.fn(),
            onError,
        });
        stopFirst();
        const stopSecond = client.connectPrivateOrders({
            accountId: formatPublicId("account", 42n),
            onEvent: vi.fn(),
            onError,
        });
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(onError).not.toHaveBeenCalled();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(OrderSocket.instances).toHaveLength(1);
        stopSecond();
        client.disconnect();
    });

    it("does not let a replacement PrivateOrderStream consumer revive an obsolete connection or subscription token request", async () => {
        class OrderSocket {
            static instances: OrderSocket[] = [];
            readyState = 0;
            binaryType = "";
            onopen: (() => void) | null = null;
            onmessage: ((event: unknown) => void) | null = null;
            onclose: ((event: unknown) => void) | null = null;
            constructor() {
                OrderSocket.instances.push(this);
            }
            open(): void {
                this.readyState = 1;
                this.onopen?.();
            }
            send(): void {}
            close(): void {
                this.readyState = 3;
            }
        }
        vi.stubGlobal("WebSocket", OrderSocket);
        const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
            Promise.resolve(
                new Response(JSON.stringify({ token: "rt-token" }), {
                    headers: { "content-type": "application/json" },
                    status: 200,
                }),
            ),
        );

        const pendingHeaders: Array<{ url: string; resolve: (headers: HeadersInit) => void }> = [];
        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            getAuthHeaders: ({ url }) =>
                new Promise<HeadersInit>((resolve) => {
                    pendingHeaders.push({ url: String(url), resolve });
                }),
            hasAuth: () => true,
        });

        // 1. Connection token: hold auth headers for consumer 1, unsubscribe and let teardown finish,
        // then subscribe consumer 2 before releasing consumer 1's stale headers.
        const onError = vi.fn();
        const stop1 = client.connectPrivateOrders({
            accountId: formatPublicId("account", 42n),
            onEvent: vi.fn(),
            onError,
        });
        await vi.waitFor(() => expect(pendingHeaders).toHaveLength(1));
        stop1();
        await Promise.resolve();
        await Promise.resolve();

        const stop2 = client.connectPrivateOrders({
            accountId: formatPublicId("account", 42n),
            onEvent: vi.fn(),
            onError,
        });
        await vi.waitFor(() => expect(pendingHeaders).toHaveLength(2));

        // Release stale consumer 1 headers first, then active consumer 2 headers.
        pendingHeaders[0]!.resolve({ authorization: "Bearer stale-connect" });
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(fetchMock).not.toHaveBeenCalled();

        pendingHeaders[1]!.resolve({ authorization: "Bearer active-connect" });
        await vi.waitFor(() => expect(OrderSocket.instances).toHaveLength(1));
        expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
            "https://api.example.test/v1/rt/token",
        ]);

        // 2. Subscription token on an open socket: keep the socket alive with a swaps stream,
        // replace the orders subscriber while its subscribe auth headers are pending.
        const ws = OrderSocket.instances[0]!;
        const stopSwaps = client.connectPrivateSwaps({
            accountId: formatPublicId("account", 42n),
            onEvent: vi.fn(),
            onError,
        });
        ws.open();
        await vi.waitFor(() =>
            expect(
                pendingHeaders.filter((entry) => entry.url.includes("private%3Aspot%3Aorders")),
            ).toHaveLength(1),
        );
        const staleOrderHeader = pendingHeaders.find((entry) =>
            entry.url.includes("private%3Aspot%3Aorders"),
        )!;
        const swapHeader = pendingHeaders.find((entry) =>
            entry.url.includes("private%3Aswap%3Aswaps"),
        )!;
        swapHeader.resolve({ authorization: "Bearer swaps" });

        // Tear down orders consumer 2 while swaps keeps the socket open, then subscribe orders consumer 3.
        stop2();
        await Promise.resolve();
        await Promise.resolve();

        const stop3 = client.connectPrivateOrders({
            accountId: formatPublicId("account", 42n),
            onEvent: vi.fn(),
            onError,
        });
        await vi.waitFor(() =>
            expect(
                pendingHeaders.filter((entry) => entry.url.includes("private%3Aspot%3Aorders")),
            ).toHaveLength(2),
        );
        const activeOrderHeader = pendingHeaders
            .filter((entry) => entry.url.includes("private%3Aspot%3Aorders"))
            .at(-1)!;

        // Releasing the obsolete orders auth header must not trigger a subscribe fetch.
        staleOrderHeader.resolve({ authorization: "Bearer stale-order-sub" });
        await new Promise((resolve) => setTimeout(resolve, 10));
        const orderFetchesBefore = fetchMock.mock.calls.filter(([url]) =>
            String(url).includes("private%3Aspot%3Aorders"),
        );
        expect(orderFetchesBefore).toHaveLength(0);

        activeOrderHeader.resolve({ authorization: "Bearer active-order-sub" });
        await vi.waitFor(() =>
            expect(
                fetchMock.mock.calls.filter(([url]) =>
                    String(url).includes("private%3Aspot%3Aorders"),
                ),
            ).toHaveLength(1),
        );
        expect(onError).not.toHaveBeenCalled();

        stop3();
        stopSwaps();
        client.disconnect();
    });

    it("cancels Centrifuge subscription tokens on an open private client and keeps public channels alive across private teardown and resubscribe", async () => {
        useRealJsonCentrifuge();
        __setRealtimeCentrifugeForTests(createTrackedRealCentrifugeCtor() as never);
        const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
            Promise.resolve(
                new Response(JSON.stringify({ token: "rt-token" }), {
                    headers: { "content-type": "application/json" },
                    status: 200,
                }),
            ),
        );

        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            getAuthHeaders: async () => ({ authorization: "Bearer active" }),
            hasAuth: () => true,
        });

        const stopPublic = client.subscribe("public:spot:trades:1:proto", {
            onPublication: () => {},
        });
        const stopPrivateA = client.subscribe("private:ledger:balances:acc_a:proto", {
            onPublication: () => {},
        });
        await vi.waitFor(() =>
            expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
                "https://api.example.test/v1/rt/token",
                "https://api.example.test/v1/rt/subscribe?channel=private%3Aledger%3Abalances%3Aacc_a%3Aproto",
            ]),
        );

        // Subscribe + same-turn unsubscribe a second private channel on the already-open private client:
        // must not fetch a subscription token for channel B.
        const stopPrivateB = client.subscribe("private:spot:trades:acc_b:proto", {
            onPublication: () => {},
        });
        stopPrivateB();
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(fetchMock.mock.calls.some(([url]) => String(url).includes("acc_b"))).toBe(false);

        // Tear down private channel A while public stays alive, then resubscribe private in a later tick.
        stopPrivateA();
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(client.activeChannels).toBe(1);

        fetchMock.mockClear();
        const stopPrivateC = client.subscribe("private:ledger:balances:acc_c:proto", {
            onPublication: () => {},
        });
        await vi.waitFor(() =>
            expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
                "https://api.example.test/v1/rt/token",
                "https://api.example.test/v1/rt/subscribe?channel=private%3Aledger%3Abalances%3Aacc_c%3Aproto",
            ]),
        );

        stopPrivateC();
        stopPublic();
        client.disconnect();
    });

    it("cancels a pending Retry-After wait promptly on disconnect without starting a stale fetch", async () => {
        vi.useFakeTimers();
        try {
            useRealJsonCentrifuge();
            __setRealtimeCentrifugeForTests(createTrackedRealCentrifugeCtor() as never);
            const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
                new Response("rate limited", {
                    status: 429,
                    headers: { "retry-after": "30" },
                }),
            );

            const client = new RealtimeClient({
                wsUrl: "wss://stream.example.test",
                tokenEndpoint: "https://api.example.test/v1/rt/token",
                subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
                privateWsUrl: "wss://api.example.test/v1/ws/private",
                getAuthHeaders: async () => ({ authorization: "Bearer active" }),
                hasAuth: () => true,
            });

            const onError = vi.fn();
            const stopFirst = client.subscribe("private:ledger:balances:acc_1:proto", {
                onPublication: () => {},
                onError,
            });
            await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
            stopFirst();
            client.disconnect();
            await Promise.resolve();

            // Second subscription hits the 30s Retry-After window, then disconnects immediately.
            const stopSecond = client.subscribe("private:ledger:balances:acc_2:proto", {
                onPublication: () => {},
                onError,
            });
            await Promise.resolve();
            expect(vi.getTimerCount()).toBeGreaterThan(0);
            stopSecond();
            client.disconnect();
            await Promise.resolve();
            await Promise.resolve();
            expect(vi.getTimerCount()).toBe(0);

            // Advance well past the 30s Retry-After window: no second fetch may ever fire.
            await vi.advanceTimersByTimeAsync(60_000);
            expect(fetchMock).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it("starts no token request when disconnectPrivate runs after a microtask remount", async () => {
        useRealJsonCentrifuge();
        __setRealtimeCentrifugeForTests(createTrackedRealCentrifugeCtor() as never);
        const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(JSON.stringify({ token: "rt-token" }), {
                headers: { "content-type": "application/json" },
                status: 200,
            }),
        );

        const client = new RealtimeClient({
            wsUrl: "wss://stream.example.test",
            tokenEndpoint: "https://api.example.test/v1/rt/token",
            subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
            privateWsUrl: "wss://api.example.test/v1/ws/private",
            getAuthHeaders: async () => ({ authorization: "Bearer active" }),
            hasAuth: () => true,
        });

        const stop1 = client.subscribe("private:ledger:balances:acc_remount:proto", {
            onPublication: () => {},
        });
        stop1();
        queueMicrotask(() => {
            client.subscribe("private:ledger:balances:acc_remount:proto", {
                onPublication: () => {},
            });
            queueMicrotask(() => {
                client.disconnectPrivate();
            });
        });

        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(fetchMock).not.toHaveBeenCalled();
        expect(client.activeChannels).toBe(0);
    });

    it("clears pending Retry-After timers when PrivateOrderStream closes terminally with 4403", async () => {
        vi.useFakeTimers();
        try {
            class OrderSocket {
                static instances: OrderSocket[] = [];
                readyState = 0;
                binaryType = "";
                onopen: (() => void) | null = null;
                onmessage: ((event: unknown) => void) | null = null;
                onclose: ((event: CloseEvent) => void) | null = null;
                constructor() {
                    OrderSocket.instances.push(this);
                }
                open(): void {
                    this.readyState = 1;
                    this.onopen?.();
                }
                send(): void {}
                close(): void {
                    this.readyState = 3;
                }
                emitClose(code: number, reason = ""): void {
                    this.readyState = 3;
                    this.onclose?.({ code, reason } as CloseEvent);
                }
            }
            vi.stubGlobal("WebSocket", OrderSocket);
            let call = 0;
            const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
                call++;
                if (call === 1) {
                    return new Response(JSON.stringify({ token: "connect-token" }), {
                        headers: { "content-type": "application/json" },
                        status: 200,
                    });
                }
                // First subscribe attempt sets a 30s Retry-After window.
                return new Response("rate limited", {
                    status: 429,
                    headers: { "retry-after": "30" },
                });
            });

            const client = new RealtimeClient({
                wsUrl: "wss://stream.example.test",
                tokenEndpoint: "https://api.example.test/v1/rt/token",
                subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
                privateWsUrl: "wss://api.example.test/v1/ws/private",
                getAuthHeaders: async () => ({ authorization: "Bearer active" }),
                hasAuth: () => true,
            });

            const onError = vi.fn();
            client.connectPrivateOrders({
                accountId: formatPublicId("account", 42n),
                onEvent: vi.fn(),
                onError,
            });
            await vi.waitFor(() => expect(OrderSocket.instances).toHaveLength(1));
            const ws = OrderSocket.instances[0]!;
            ws.open();
            await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

            // Queue a second subscription on the open socket so it enters the 30s Retry-After sleep.
            client.connectPrivateSwaps({
                accountId: formatPublicId("account", 42n),
                onEvent: vi.fn(),
                onError,
            });
            await Promise.resolve();
            await Promise.resolve();

            // Server sends terminal 4403 close: all channels terminate and the 30s Retry-After timer clears immediately.
            ws.emitClose(4403, "unauthorized");
            await Promise.resolve();
            await Promise.resolve();
            expect(client.activeChannels).toBe(0);
            expect(vi.getTimerCount()).toBe(0);

            await vi.advanceTimersByTimeAsync(60_000);
            expect(fetchMock).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });
});
