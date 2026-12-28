import {
    createSdkSubscriptionErrorContext,
    notifySubscriptionError,
    type SdkSubscriptionErrorContext,
} from "../shared/subscription-errors.js";
import type { PolyesterRealtime } from "./types.js";

export interface ConnectJsonChannelParams<T> {
    channel: string;
    /** Validates one decoded JSON publication; a throw is reported to `onError` as `decode`. */
    parse: (data: unknown) => T;
    onPublication: (value: T) => void;
    onConnected?: () => void;
    onDisconnected?: () => void;
    onError?: (ctx: SdkSubscriptionErrorContext) => void;
}

const utf8 = new TextDecoder();

/**
 * Subscribes to a JSON-only channel. The SDK's protobuf socket hands its publications over as
 * UTF-8 JSON bytes; an injected realtime implementation may pass them already parsed.
 */
export function connectJsonChannel<T>(
    realtime: PolyesterRealtime,
    params: ConnectJsonChannelParams<T>,
): () => void {
    return realtime.subscribe<unknown>(params.channel, {
        onPublication: (data) => {
            let value: T;
            try {
                value = params.parse(
                    data instanceof Uint8Array ? JSON.parse(utf8.decode(data)) : data,
                );
            } catch (error) {
                notifySubscriptionError(
                    params.onError,
                    createSdkSubscriptionErrorContext(params.channel, "decode", error),
                );
                return;
            }
            params.onPublication(value);
        },
        onSubscribed: params.onConnected,
        onUnsubscribed: params.onDisconnected,
        onError: params.onError,
    });
}
