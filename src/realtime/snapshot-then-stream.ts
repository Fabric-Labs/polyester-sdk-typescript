import type { DescMessage, MessageShape } from "@bufbuild/protobuf";
import {
    createSdkSubscriptionErrorContext,
    notifySubscriptionError,
    type SdkSubscriptionErrorContext,
} from "../shared/subscription-errors.js";
import type { PolyesterRealtime } from "./types.js";
import { formatConnectError } from "../utils/errors.js";
import { PolyesterError } from "../shared/errors.js";
import { isDev } from "../utils/is-dev.js";

export interface SnapshotThenStreamSubscription {
    unsubscribe: () => void;
    refreshSnapshot: () => void;
    isReady: () => boolean;
    isDisposed: () => boolean;
}

export interface SnapshotThenStreamInput<TSchema extends DescMessage, TSnapshot, TPublication> {
    realtime: PolyesterRealtime;
    channel: string;
    schema: TSchema;
    maxBufferedPublications?: number;
    retainOnReconnect?: (publication: TPublication) => boolean;
    bufferPublicationKey?: (publication: TPublication) => PropertyKey;
    /**
     * With `bufferPublicationKey`: whether `next` replaces the publication already buffered
     * for its key. Omit to keep the latest arrival.
     */
    bufferReplaces?: (held: TPublication, next: TPublication) => boolean;
    /** Exponential backoff from `delayMs`, capped at `maxDelayMs`; never retries a non-retryable PolyesterError. */
    snapshotRetry?: {
        maxAttempts: number;
        delayMs: number;
        maxDelayMs?: number;
    };
    snapshotFailureMode?: "wait" | "live" | ((error: unknown) => "wait" | "live");
    /**
     * After a failed snapshot fell back to `live`, keep delivering live while the retry is in
     * flight instead of buffering. Only for callers whose `applySnapshot` drops a snapshot older
     * than what was already delivered.
     */
    liveDuringSnapshotRetry?: boolean;
    snapshotErrorLog?: string;
    fetchSnapshot: () => Promise<TSnapshot>;
    readPublication: (message: MessageShape<TSchema>) => readonly TPublication[];
    applySnapshot: (snapshot: TSnapshot, bufferedPublications: readonly TPublication[]) => void;
    applyLivePublications: (publications: readonly TPublication[]) => void;
    onOpen?: () => void;
    onClose?: () => void;
    onDispose?: () => void;
    onError?: (ctx: SdkSubscriptionErrorContext) => void;
}

/**
 * Snapshot-then-stream for feed state. By default, the buffer caps at
 * `maxBufferedPublications` and drops the OLDEST publications, which is correct for
 * ephemeral feeds where a later publication supersedes earlier ones. Keyed state can
 * provide `bufferPublicationKey` to retain the latest value for every key without FIFO
 * loss. Entity transitions (orders, triggers, balances, trades) must NOT use this —
 * their ordering contract lives in the app-side `EntityStreamStore`, which buffers
 * unbounded and replays because dropping an event loses a row transition.
 */
export function snapshotThenStream<TSchema extends DescMessage, TSnapshot, TPublication>(
    params: SnapshotThenStreamInput<TSchema, TSnapshot, TPublication>,
): SnapshotThenStreamSubscription {
    const maxBufferedPublications = params.maxBufferedPublications ?? 200;
    let droppedPublications = 0;

    let ready = false;
    let disposed = false;
    let refreshGeneration = 0;
    let pendingPublications: TPublication[] = [];
    let retryAttempts = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    function reportSnapshotError(error: unknown): void {
        if (isDev() && params.snapshotErrorLog) {
            console.error(params.snapshotErrorLog, error);
        }
        notifySubscriptionError(
            params.onError,
            createSdkSubscriptionErrorContext(
                params.channel,
                "snapshot",
                error instanceof Error ? error : formatConnectError(error, "snapshot failed"),
            ),
        );
    }

    function takePendingPublications(): TPublication[] {
        const buffered = pendingPublications;
        pendingPublications = [];
        return buffered;
    }

    function applyBufferedAsLive(): void {
        const buffered = takePendingPublications();
        if (buffered.length === 0) return;
        applyLivePublications(buffered);
    }

    function bufferPublications(publications: readonly TPublication[]): void {
        const keyOf = params.bufferPublicationKey;
        if (keyOf) {
            const byKey = new Map<PropertyKey, TPublication>();
            for (const publication of [...pendingPublications, ...publications]) {
                const key = keyOf(publication);
                const held = byKey.get(key);
                if (held === undefined || (params.bufferReplaces?.(held, publication) ?? true)) {
                    byKey.set(key, publication);
                }
            }
            pendingPublications = Array.from(byKey.values());
            return;
        }

        const next = pendingPublications.concat(publications);
        if (next.length > maxBufferedPublications) {
            droppedPublications += next.length - maxBufferedPublications;
            if (isDev()) {
                console.warn(
                    `[snapshot-then-stream] ${params.channel}: buffer cap dropped ${droppedPublications} publication(s) while snapshot in flight`,
                );
            }
        }
        pendingPublications = next.slice(-maxBufferedPublications);
    }

    function clearRetryTimer(): void {
        if (retryTimer === null) return;
        clearTimeout(retryTimer);
        retryTimer = null;
    }

    function reportBufferedPublicationError(error: unknown): void {
        notifySubscriptionError(
            params.onError,
            createSdkSubscriptionErrorContext(params.channel, "publication_handler", error),
        );
    }

    function applyLivePublications(publications: readonly TPublication[]): void {
        try {
            params.applyLivePublications(publications);
        } catch (error) {
            reportBufferedPublicationError(error);
        }
    }

    function applySnapshot(
        snapshot: TSnapshot,
        bufferedPublications: readonly TPublication[],
    ): void {
        try {
            params.applySnapshot(snapshot, bufferedPublications);
        } catch (error) {
            reportBufferedPublicationError(error);
        }
    }

    function scheduleSnapshotRetry(error: unknown): void {
        const retry = params.snapshotRetry;
        if (!retry || retryAttempts >= retry.maxAttempts || disposed) return;
        if (error instanceof PolyesterError && !error.retryable) return;

        const delayMs = Math.min(
            retry.delayMs * 2 ** retryAttempts,
            retry.maxDelayMs ?? Number.POSITIVE_INFINITY,
        );
        retryAttempts++;
        retryTimer = setTimeout(() => {
            retryTimer = null;
            // Avoid retrying on a terminally disconnected transport.
            const kind = params.channel.startsWith("private:") ? "private" : "public";
            if (params.realtime.connection[kind].state === "disconnected") return;
            refreshSnapshot(false);
        }, delayMs);
    }

    function refreshSnapshot(resetRetries = true): void {
        if (disposed) return;
        clearRetryTimer();
        if (resetRetries) retryAttempts = 0;

        const generation = ++refreshGeneration;
        if (resetRetries || !params.liveDuringSnapshotRetry) ready = false;

        Promise.resolve()
            .then(async () => {
                if (disposed || generation !== refreshGeneration) return;
                const snapshot = await params.fetchSnapshot();
                if (disposed || generation !== refreshGeneration) return;

                const buffered = takePendingPublications();
                applySnapshot(snapshot, buffered);

                if (disposed || generation !== refreshGeneration) return;
                ready = true;
                retryAttempts = 0;
            })
            .catch((error: unknown) => {
                if (disposed || generation !== refreshGeneration) return;
                reportSnapshotError(error);
                const failureMode =
                    typeof params.snapshotFailureMode === "function"
                        ? params.snapshotFailureMode(error)
                        : params.snapshotFailureMode;
                if (failureMode === "live") {
                    ready = true;
                    applyBufferedAsLive();
                }
                scheduleSnapshotRetry(error);
            });
    }

    const unsubscribeRealtime = params.realtime.connectProtoChannel({
        channel: params.channel,
        schema: params.schema,
        onPublication: (message) => {
            if (disposed) return;
            const publications = params.readPublication(message);
            if (publications.length === 0) return;

            if (!ready) {
                bufferPublications(publications);
                return;
            }

            applyLivePublications(publications);
        },
        onConnected: () => {
            if (disposed) return;
            pendingPublications = params.retainOnReconnect
                ? pendingPublications.filter(params.retainOnReconnect)
                : [];
            refreshSnapshot();
            params.onOpen?.();
        },
        onDisconnected: () => {
            if (disposed) return;
            clearRetryTimer();
            refreshGeneration++;
            ready = false;
            if (!params.retainOnReconnect) pendingPublications = [];
            params.onClose?.();
        },
        onDropped: dispose,
        onError: params.onError,
    });

    function dispose(): void {
        if (disposed) return;
        disposed = true;
        ready = false;
        clearRetryTimer();
        refreshGeneration++;
        pendingPublications = [];
        params.onDispose?.();
    }

    function unsubscribe(): void {
        dispose();
        try {
            unsubscribeRealtime();
        } catch {
            // noop
        }
    }

    return {
        unsubscribe,
        refreshSnapshot,
        isReady: () => ready,
        isDisposed: () => disposed,
    };
}
