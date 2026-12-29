import type { DescMessage } from "@bufbuild/protobuf";
import { createReadyGate } from "../shared/decimal-surface.js";
import {
    createSdkSubscriptionErrorContext,
    notifySubscriptionError,
} from "../shared/subscription-errors.js";
import type { ConnectChannelParams, PolyesterRealtime } from "./types.js";

type ReadyGatedProtoChannelParams<TSchema extends DescMessage> = ConnectChannelParams<TSchema> & {
    ready: () => Promise<void>;
};

type ReadyGatedParams<T> = {
    channel: string;
    ready: () => Promise<void>;
    onPublication: (data: T) => void;
    onConnected?: () => void;
    onDisconnected?: () => void;
    onDropped?: () => void;
    onError?: ConnectChannelParams<DescMessage>["onError"];
};

type GatedHandlers<T> = Required<
    Pick<ReadyGatedParams<T>, "onPublication" | "onConnected" | "onDisconnected" | "onDropped">
> &
    Pick<ReadyGatedParams<T>, "onError">;

/**
 * Connects a transition feed whose publications require asynchronous catalog
 * readiness. If readiness fails or its bounded pre-ready queue overflows, the
 * consumer is unsubscribed after receiving one error and one close callback;
 * continuing after a dropped transition would expose incomplete state.
 */
export function connectReadyGatedProtoChannel<TSchema extends DescMessage>(
    realtime: PolyesterRealtime,
    params: ReadyGatedProtoChannelParams<TSchema>,
): () => void {
    return connectReadyGated(params, (handlers) =>
        realtime.connectProtoChannel({
            channel: params.channel,
            schema: params.schema,
            ...handlers,
        }),
    );
}

/** {@link connectReadyGatedProtoChannel} over any subscription the caller opens. */
export function connectReadyGated<T>(
    params: ReadyGatedParams<T>,
    connect: (handlers: GatedHandlers<T>) => () => void,
): () => void {
    let unsubscribeRealtime: (() => void) | undefined;
    let unsubscribeAfterConnect = false;
    let state: "active" | "terminal" | "disposed" = "active";
    let terminalCloseNotified = false;

    function reportHandlerError(type: string, error: unknown): void {
        notifySubscriptionError(
            params.onError,
            createSdkSubscriptionErrorContext(params.channel, type, error),
        );
    }

    function runHandler(type: string, handler: () => void): void {
        try {
            handler();
        } catch (error) {
            reportHandlerError(type, error);
        }
    }

    function notifyTerminalClose(): void {
        if (terminalCloseNotified) return;
        terminalCloseNotified = true;
        runHandler("unsubscribed_handler", () => params.onDisconnected?.());
    }

    function terminate(error: unknown): void {
        if (state !== "active") return;
        state = "terminal";
        reportHandlerError("publication_handler", error);

        if (unsubscribeRealtime) unsubscribeRealtime();
        else unsubscribeAfterConnect = true;
        notifyTerminalClose();
    }

    const gate = createReadyGate(params.ready, {
        onDeliveryError: (error) => reportHandlerError("publication_handler", error),
        onTerminalError: terminate,
    });

    try {
        unsubscribeRealtime = connect({
            onPublication: (data) =>
                gate.run(() => runHandler("publication_handler", () => params.onPublication(data))),
            onConnected: () => {
                gate.run(() => runHandler("subscribed_handler", () => params.onConnected?.()));
            },
            onDisconnected: () => {
                if (state === "terminal") notifyTerminalClose();
                else if (state === "active") {
                    gate.run(() =>
                        runHandler("unsubscribed_handler", () => params.onDisconnected?.()),
                    );
                }
            },
            onDropped: () => {
                state = "disposed";
                gate.close();
                params.onDropped?.();
            },
            onError: params.onError,
        });
    } catch (error) {
        gate.close();
        throw error;
    }

    if (unsubscribeAfterConnect) unsubscribeRealtime();

    return () => {
        if (state !== "active") return;
        state = "disposed";
        gate.close();
        unsubscribeRealtime?.();
    };
}
