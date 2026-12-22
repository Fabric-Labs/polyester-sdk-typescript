import type { MessageInitShape } from "@bufbuild/protobuf";
import type { Transport } from "@connectrpc/connect";
import { vi } from "vitest";
import type { RealtimeClient, SubscribeHandlers } from "../realtime/client.js";
import type { SubaccountResolver } from "../services/subaccount-resolver.js";

type UnaryResponseMessage = Record<string, unknown>;
type UnaryArgs = Parameters<Transport["unary"]>;

export interface CapturedUnaryCall {
    method: UnaryArgs[0];
    signal: AbortSignal | undefined;
    timeoutMs: number | undefined;
    headers: HeadersInit | undefined;
    message: MessageInitShape<UnaryArgs[0]["input"]>;
}

type UnaryTransportHarness = {
    transport: Transport;
    unary: ReturnType<typeof vi.fn>;
    calls: CapturedUnaryCall[];
    lastCall: () => CapturedUnaryCall | undefined;
};

function unaryResponse(message: UnaryResponseMessage) {
    return {
        message,
        header: new Headers(),
        trailer: new Headers(),
        stream: false,
        service: undefined,
        method: undefined,
    };
}

/**
 * Runs the unary transport helper.
 */
export function unaryTransport(
    response:
        | UnaryResponseMessage
        | ((
              call: CapturedUnaryCall,
              index: number,
          ) => UnaryResponseMessage | Promise<UnaryResponseMessage>),
): UnaryTransportHarness {
    const calls: CapturedUnaryCall[] = [];
    const unary = vi.fn(async (...args: UnaryArgs) => {
        const call: CapturedUnaryCall = {
            method: args[0],
            signal: args[1],
            timeoutMs: args[2],
            headers: args[3],
            message: args[4],
        };
        calls.push(call);
        const message =
            typeof response === "function" ? await response(call, calls.length - 1) : response;
        return unaryResponse(message);
    });

    return {
        transport: {
            unary,
            stream: vi.fn(),
        } as unknown as Transport,
        unary,
        calls,
        lastCall: () => calls.at(-1),
    };
}

/**
 * Runs the unary transport helper with ordered response messages.
 */
export function unaryTransportSequence(responses: UnaryResponseMessage[]): UnaryTransportHarness {
    return unaryTransport((_call, index) => responses[index] ?? {});
}

/**
 * Runs the unary transport helper with responses keyed by RPC method localName.
 */
export function unaryTransportByMethod(
    responses: Record<string, UnaryResponseMessage>,
): UnaryTransportHarness {
    return unaryTransport((call) => responses[call.method.localName] ?? {});
}

/**
 * Runs the rejecting unary transport helper.
 */
export function rejectingUnaryTransport(error: unknown): Transport {
    return {
        unary: vi.fn(async () => {
            throw error;
        }),
        stream: vi.fn(),
    } as unknown as Transport;
}

/**
 * Runs the realtime client stub helper.
 */
export function realtimeClientStub(): {
    realtime: RealtimeClient;
    connectProtoChannel: ReturnType<typeof vi.fn>;
    params: Parameters<RealtimeClient["connectProtoChannel"]>[0] | undefined;
    /** The channel and handlers of the last plain `subscribe` (JSON channels). */
    subscribeParams: { channel: string; handlers: SubscribeHandlers<unknown> } | undefined;
    privateOrdersParams: Parameters<RealtimeClient["connectPrivateOrders"]>[0] | undefined;
    privateSwapsParams: Parameters<RealtimeClient["connectPrivateSwaps"]>[0] | undefined;
    unsubscribe: ReturnType<typeof vi.fn>;
    /** Sets the private socket state; `notify: false` changes it without telling listeners yet. */
    setPrivateState: (state: "connected" | "connecting" | "disconnected", notify?: boolean) => void;
    readonly connectionListenerCount: number;
} {
    let params: Parameters<RealtimeClient["connectProtoChannel"]>[0] | undefined;
    let privateOrdersParams: Parameters<RealtimeClient["connectPrivateOrders"]>[0] | undefined;
    let privateSwapsParams: Parameters<RealtimeClient["connectPrivateSwaps"]>[0] | undefined;
    let subscribeParams: { channel: string; handlers: SubscribeHandlers<unknown> } | undefined;
    const unsubscribe = vi.fn();
    const subscribe = vi.fn((channel: string, handlers: SubscribeHandlers<unknown>) => {
        subscribeParams = { channel, handlers };
        return unsubscribe;
    });
    const connectProtoChannel = vi.fn(
        (nextParams: Parameters<RealtimeClient["connectProtoChannel"]>[0]) => {
            params = nextParams;
            return unsubscribe;
        },
    );
    const connectPrivateOrders = vi.fn(
        (nextParams: Parameters<RealtimeClient["connectPrivateOrders"]>[0]) => {
            privateOrdersParams = nextParams;
            return unsubscribe;
        },
    );
    const connectPrivateSwaps = vi.fn(
        (nextParams: Parameters<RealtimeClient["connectPrivateSwaps"]>[0]) => {
            privateSwapsParams = nextParams;
            return unsubscribe;
        },
    );

    const connection = {
        public: { state: "connected", error: null },
        private: { state: "connected", error: null },
    } as {
        public: RealtimeClient["connection"]["public"];
        private: RealtimeClient["connection"]["private"];
    };
    const connectionListeners = new Set<Parameters<RealtimeClient["onConnectionChange"]>[0]>();
    const onConnectionChange = vi.fn(
        (listener: Parameters<RealtimeClient["onConnectionChange"]>[0]) => {
            connectionListeners.add(listener);
            return () => connectionListeners.delete(listener);
        },
    );

    return {
        realtime: {
            subscribe,
            connectProtoChannel,
            connectPrivateOrders,
            connectPrivateSwaps,
            onConnectionChange,
            connection,
        } as unknown as RealtimeClient,
        connectProtoChannel,
        get params() {
            return params;
        },
        get subscribeParams() {
            return subscribeParams;
        },
        get privateOrdersParams() {
            return privateOrdersParams;
        },
        get privateSwapsParams() {
            return privateSwapsParams;
        },
        setPrivateState(state: "connected" | "connecting" | "disconnected", notify = true) {
            connection.private = { state, error: null };
            if (!notify) return;
            for (const listener of [...connectionListeners]) listener(connection);
        },
        get connectionListenerCount() {
            return connectionListeners.size;
        },
        unsubscribe,
    };
}

/**
 * Runs the subaccount resolver stub helper.
 */
export function subaccountResolverStub(defaultSubaccountId: string | null): SubaccountResolver {
    return {
        getDefaultSubaccountId: vi.fn(() => defaultSubaccountId),
    };
}
