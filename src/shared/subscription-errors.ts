import type { SubscriptionErrorContext as CentrifugeSubscriptionErrorContext } from "centrifuge/build/protobuf";
import { RealtimeError } from "./errors.js";

export type SdkSubscriptionErrorContext = {
    channel: string;
    type: string;
    /**
     * Always an `Error`. Server and websocket failures arrive as {@link RealtimeError};
     * skip reporting when `retryable` is true, the realtime client is already retrying.
     * A `"transport"` error is retryable too, but the channel gets no data until the socket
     * recovers, so show it rather than ignore it.
     */
    error: Error;
};

function toRealtimeError(error: unknown, retryable: boolean): Error {
    if (error instanceof Error) return error;
    if (typeof error === "string") return new RealtimeError(error, { retryable });
    if (typeof error === "object" && error !== null) {
        const { code, message } = error as { code?: unknown; message?: unknown };
        return new RealtimeError(
            typeof message === "string" && message
                ? message
                : "Unknown realtime subscription error",
            { realtimeCode: typeof code === "number" ? code : 0, retryable },
        );
    }
    return new RealtimeError("Unknown realtime subscription error", { retryable });
}

export function createSdkSubscriptionErrorContext(
    channel: string,
    type: string,
    error: unknown,
): SdkSubscriptionErrorContext {
    return { channel, type, error: toRealtimeError(error, false) };
}

export function publicationHandlerErrorContext(
    channel: string,
    error: unknown,
): SdkSubscriptionErrorContext {
    return createSdkSubscriptionErrorContext(channel, "publication_handler", error);
}

/**
 * Invokes a subscription `onError` callback while isolating any synchronous throw
 * so a failing error observer cannot disrupt the stream or leave an unhandled rejection.
 */
export function notifySubscriptionError(
    onError: ((ctx: SdkSubscriptionErrorContext) => void) | undefined,
    ctx: SdkSubscriptionErrorContext,
): void {
    if (!onError) return;
    try {
        onError(ctx);
    } catch {
        // Keep consumer error-handler failures isolated from the stream.
    }
}

/**
 * Delivers every event of one batch publication in order. A failing event is
 * reported on its own, so it does not drop the rest of the batch. Once `isOpen`
 * turns false (the consumer unsubscribed mid-batch, even from its own handler),
 * nothing more of the batch is delivered or reported.
 */
export function deliverBatch<T>(
    channel: string,
    events: readonly T[],
    deliver: (event: T) => void,
    onError: ((error: SdkSubscriptionErrorContext) => void) | undefined,
    isOpen: () => boolean = () => true,
): void {
    for (const event of events) {
        if (!isOpen()) return;
        try {
            deliver(event);
        } catch (error) {
            if (!isOpen()) return;
            notifySubscriptionError(onError, publicationHandlerErrorContext(channel, error));
        }
    }
}

/**
 * Centrifuge emits plain `{ code, message, temporary }` objects despite its types, and
 * only emits subscription `error` events for failures it retries itself; fatal ones
 * arrive as `unsubscribed`.
 */
export function fromCentrifugeSubscriptionError(
    ctx: CentrifugeSubscriptionErrorContext,
): SdkSubscriptionErrorContext {
    return { channel: ctx.channel, type: ctx.type, error: toRealtimeError(ctx.error, true) };
}
