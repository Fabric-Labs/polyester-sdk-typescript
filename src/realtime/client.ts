import { fromBinary, type DescMessage, type MessageShape } from "@bufbuild/protobuf";
import type {
    Centrifuge,
    ErrorContext,
    SubscriptionErrorContext,
    PublicationContext,
    Subscription,
} from "centrifuge/build/protobuf";
import type * as CentrifugeModule from "centrifuge/build/protobuf";
import {
    createSdkSubscriptionErrorContext,
    fromCentrifugeSubscriptionError,
    type SdkSubscriptionErrorContext,
} from "../shared/subscription-errors.js";
import {
    AuthenticationError,
    errorFromHttpStatus,
    InternalServerError,
    PolyesterError,
    RealtimeError,
    ServiceUnavailableError,
    TimeoutError,
} from "../shared/errors.js";
import { parseRetryAfterHeader } from "../shared/connect-error-mapping.js";
import { awaitWithSignal, makeFetch, readAtMost } from "../shared/transports.js";
import { decodeProtoFrame } from "../utils/streams.js";
import { requireCanonicalPublicId } from "../utils/public-id.js";
import { TokenFetchCancelledError } from "./token-fetch-cancelled.js";
import type {
    ConnectChannelParams,
    PolyesterRealtime,
    RealtimeConnection,
    RealtimeConnectionStatus,
    SubscribeHandlers,
} from "./types.js";
import type {
    ConnectPrivateOrdersParams,
    ConnectPrivateSwapsParams,
    PrivateOrderStream,
} from "./private-orders.js";

// ponytail: caps a bogus or huge Retry-After; a longer server window just answers 429 again with a new hint.
const MAX_RETRY_AFTER_MS = 60_000;

/** Longest a token request may take, its body included, before it fails as a retryable `TimeoutError`. */
const TOKEN_REQUEST_TIMEOUT_MS = 15_000;
/** A token response is about 1 KB. */
const MAX_TOKEN_RESPONSE_BYTES = 64 * 1024;

type CentrifugeCtor = typeof CentrifugeModule.Centrifuge;
type CentrifugeModuleLoader = () => Promise<typeof CentrifugeModule>;

const defaultCentrifugeModuleLoader: CentrifugeModuleLoader = () =>
    import("centrifuge/build/protobuf");

// Centrifuge's protobuf build embeds the protobuf.js runtime (~300 KB minified).
// Loading it lazily keeps it out of the eager module graph on both the server
// (Cloudflare isolate cold start — SSR never opens a websocket) and the client
// app shell; it is only fetched when the first subscription attaches.
let centrifugeCtorPromise: Promise<CentrifugeCtor> | null = null;
let loadedCentrifugeCtor: CentrifugeCtor | null = null;
let centrifugeModuleLoader = defaultCentrifugeModuleLoader;
export function __setRealtimeCentrifugeForTests(Centrifuge: CentrifugeCtor | null): void {
    loadedCentrifugeCtor = Centrifuge;
    centrifugeCtorPromise = Centrifuge ? Promise.resolve(Centrifuge) : null;
}

/** Replaces the lazy Centrifuge module loader for isolated transport-load tests. */
export function __setRealtimeCentrifugeLoaderForTests(loader: CentrifugeModuleLoader | null): void {
    centrifugeModuleLoader = loader ?? defaultCentrifugeModuleLoader;
    loadedCentrifugeCtor = null;
    centrifugeCtorPromise = null;
}

function loadCentrifuge(): Promise<CentrifugeCtor> {
    if (
        centrifugeModuleLoader === defaultCentrifugeModuleLoader &&
        (import.meta as { env?: { SSR?: boolean } }).env?.SSR
    ) {
        return Promise.reject(new Error("Realtime subscriptions are browser-only during SSR."));
    }

    if (!centrifugeCtorPromise) {
        const loadAttempt = Promise.resolve().then(centrifugeModuleLoader);
        const retryableLoad = loadAttempt.then(
            (mod) => {
                loadedCentrifugeCtor = mod.Centrifuge;
                return mod.Centrifuge;
            },
            (error) => {
                if (centrifugeCtorPromise === retryableLoad) centrifugeCtorPromise = null;
                throw error;
            },
        );
        centrifugeCtorPromise = retryableLoad;
    }
    return centrifugeCtorPromise;
}

export interface RealtimeAuthRequest {
    url: string | URL;
    method: string;
}

export interface RealtimeConfig {
    wsUrl: string;
    tokenEndpoint: string;
    subscribeEndpoint: string;
    /** Private WebSocket endpoint for account order streams (`/v1/ws/private`). */
    privateWsUrl: string;
    getAuthHeaders?: (request: RealtimeAuthRequest) => Promise<HeadersInit> | HeadersInit;
    hasAuth?: () => boolean;
    /**
     * Custom fetch implementation for realtime token requests. Defaults to the
     * global `fetch`, resolved on each request.
     */
    fetch?: typeof fetch;
}

type ResolvedRealtimeConfig = Pick<
    RealtimeConfig,
    "wsUrl" | "tokenEndpoint" | "subscribeEndpoint" | "privateWsUrl"
> & {
    getAuthHeaders: (request: RealtimeAuthRequest) => Promise<HeadersInit> | HeadersInit;
    hasAuth: () => boolean;
};

export type { ConnectChannelParams, PolyesterRealtime, SubscribeHandlers } from "./types.js";

type PublicationHandler<T = unknown> = (data: T) => void;
type ErrorHandler = (ctx: SdkSubscriptionErrorContext) => void;
type RealtimeClientKind = "public" | "private";

const DISCONNECTED: RealtimeConnectionStatus = { state: "disconnected", error: null };
/** Centrifuge client `error` types that mean a connect attempt failed; each retry emits one. */
/**
 * Delivers to the handlers registered when dispatch starts: one a handler adds (a resubscribe)
 * waits for the next event, and one a handler removes is skipped.
 */
function dispatch<A extends unknown[]>(handlers: Set<(...args: A) => void>, ...args: A): void {
    for (const handler of Array.from(handlers)) {
        if (handlers.has(handler)) handler(...args);
    }
}

const CONNECT_FAILURE_TYPES = new Set(["transport", "connect", "connectToken", "connectData"]);

interface SharedSubscription {
    channel: string;
    sub: Subscription | null;
    client: Centrifuge | null;
    attachmentEpoch: number;
    consumers: number;
    subscriptionEpoch: number;
    publicationHandlers: Set<PublicationHandler>;
    subscribedHandlers: Set<(epoch: number) => void>;
    dropHandlers: Set<() => void>;
    /** `interrupted`: the socket dropped and the subscription is retrying. */
    unsubscribedHandlers: Set<(interrupted?: boolean) => void>;
    errorHandlers: Set<ErrorHandler>;
}

/**
 * Shared Centrifuge realtime client that multiplexes public and private protobuf subscriptions across SDK services.
 */
export class RealtimeClient implements PolyesterRealtime {
    #publicClient: Centrifuge | null = null;
    #privateClient: Centrifuge | null = null;
    #sharedSubs = new Map<string, SharedSubscription>();
    #pendingTeardowns = new Map<string, SharedSubscription>();
    // Loaded on first use: the stream's protobuf graph (orders included) stays out of the app shell.
    #privateOrdersLoading: Promise<PrivateOrderStream> | null = null;
    #privateOrders: PrivateOrderStream | null = null;
    #privateOrdersEpoch = 0;
    #connection: RealtimeConnection = { public: DISCONNECTED, private: DISCONNECTED };
    #connectionListeners = new Set<(connection: RealtimeConnection) => void>();
    /** Outage errors already sent to channels as `"transport"`; replayed to late subscribers. */
    #transportErrors = new WeakSet<Error>();
    /** The non-retryable connection token failure that stops the private socket (code 1). */
    #privateTokenFailure: Error | null = null;
    /** Token requests wait until then after a 429 or 503 with `Retry-After`. */
    #tokenRetryAt = 0;
    /** `Retry-After` sleeps and running token requests, woken on disconnect or subscription teardown. */
    readonly #retryWaiters = new Set<() => void>();
    readonly #config: ResolvedRealtimeConfig;
    readonly #fetch: typeof fetch;

    constructor(config: RealtimeConfig) {
        this.#fetch = makeFetch(config.fetch);
        this.#config = {
            wsUrl: config.wsUrl,
            tokenEndpoint: config.tokenEndpoint,
            subscribeEndpoint: config.subscribeEndpoint,
            privateWsUrl: config.privateWsUrl,
            getAuthHeaders: config.getAuthHeaders ?? (() => ({})),
            hasAuth: config.hasAuth ?? (() => false),
        };
    }

    async #getAuthHeaders(request: RealtimeAuthRequest): Promise<HeadersInit> {
        return this.#config.getAuthHeaders(request);
    }

    #wakeRetryWaiters(): void {
        if (this.#retryWaiters.size === 0) return;
        const waiters = [...this.#retryWaiters];
        this.#retryWaiters.clear();
        for (const wake of waiters) wake();
    }

    #waitForRetryDelay(ms: number): Promise<void> {
        return new Promise((resolve) => {
            const wake = () => {
                clearTimeout(timer);
                this.#retryWaiters.delete(wake);
                resolve();
            };
            const timer = setTimeout(wake, ms);
            this.#retryWaiters.add(wake);
        });
    }

    /**
     * Every realtime token request (connection, subscription, private order stream)
     * comes through here, so one wait honors `Retry-After` for all of them; the
     * transport's own reconnect backoff still applies on top.
     */
    async #fetchToken(
        url: string | URL,
        kind: "connection" | "subscription",
        isActive?: () => boolean,
    ): Promise<string> {
        // Avoid adding microtasks on the active path; only yield once when inactive so a
        // same-turn unsubscribe's queued teardown microtask finishes before cancelling,
        // and re-check synchronously right when execution resumes (never inside `.then()`).
        if (isActive && !isActive()) {
            await Promise.resolve();
            if (!isActive()) throw new TokenFetchCancelledError();
        }
        // Recheck after each await: another request's 429 may have pushed the deadline out,
        // or the client/subscription may have been torn down while waiting or signing.
        let headers: HeadersInit;
        do {
            for (let wait; (wait = this.#tokenRetryAt - Date.now()) > 0;) {
                await this.#waitForRetryDelay(wait);
                if (isActive && !isActive()) {
                    await Promise.resolve();
                    if (!isActive()) throw new TokenFetchCancelledError();
                }
            }
            headers = await this.#getAuthHeaders({ url, method: "GET" });
            if (isActive && !isActive()) {
                await Promise.resolve();
                if (!isActive()) throw new TokenFetchCancelledError();
            }
        } while (this.#tokenRetryAt > Date.now());
        if (isActive && !isActive()) throw new TokenFetchCancelledError();

        const request = new AbortController();
        const timer = setTimeout(
            () => request.abort(new TimeoutError(`Fetching the ${kind} token timed out`)),
            TOKEN_REQUEST_TIMEOUT_MS,
        );
        // Woken on every teardown, so stay registered and abort only when this request's own
        // consumer is gone, after the same one-microtask grace as above.
        const onTeardown = () => {
            this.#retryWaiters.add(onTeardown);
            queueMicrotask(() => {
                if (isActive && !isActive()) request.abort(new TokenFetchCancelledError());
            });
        };
        this.#retryWaiters.add(onTeardown);
        try {
            return await awaitWithSignal(
                this.#requestToken(url, headers, kind, request.signal),
                request.signal,
            );
        } finally {
            clearTimeout(timer);
            this.#retryWaiters.delete(onTeardown);
        }
    }

    async #requestToken(
        url: string | URL,
        headers: HeadersInit,
        kind: "connection" | "subscription",
        signal: AbortSignal,
    ): Promise<string> {
        const res = await this.#fetch(url, { headers, signal });
        if (!res.ok) {
            const retryAfterMs = parseRetryAfterHeader(res.headers.get("retry-after"));
            if ((res.status === 429 || res.status === 503) && retryAfterMs !== undefined) {
                this.#tokenRetryAt = Math.max(
                    this.#tokenRetryAt,
                    Date.now() + Math.min(retryAfterMs, MAX_RETRY_AFTER_MS),
                );
            }
            // token endpoints return 500 on transient server faults (not auth refusal), so keep retrying them.
            if (res.status >= 500 && res.status !== 501) {
                throw new ServiceUnavailableError(`Failed to fetch ${kind} token: ${res.status}`, {
                    status: res.status,
                    retryAfterMs,
                });
            }
            throw errorFromHttpStatus(res.status, `Failed to fetch ${kind} token: ${res.status}`, {
                status: res.status,
                retryAfterMs,
            });
        }
        let json: { token?: string };
        if (res.body) {
            const body = await readAtMost(res.body, MAX_TOKEN_RESPONSE_BYTES, signal);
            if (!body) {
                throw new InternalServerError(
                    `The ${kind} token response exceeds ${MAX_TOKEN_RESPONSE_BYTES} bytes`,
                    { status: res.status },
                );
            }
            json = JSON.parse(await body.text());
        } else {
            // A fetch without streaming bodies (React Native) gives no way to count bytes.
            json = await res.json();
        }
        if (!json?.token) {
            throw new InternalServerError(
                `${kind === "connection" ? "Connection" : "Subscription"} token response had no token`,
            );
        }
        return json.token;
    }

    #fetchSubscriptionToken(channel: string, isActive?: () => boolean): Promise<string> {
        const url = new URL(this.#config.subscribeEndpoint);
        url.searchParams.set("channel", channel);
        return this.#fetchToken(url, "subscription", isActive);
    }

    /**
     * Delivers to the consumers registered when it starts: one a handler adds (a resubscribe)
     * is not part of it, and one a handler removes is skipped.
     */
    #emitErrors(recipients: SharedSubscription[], type: string, error: unknown): void {
        const deliveries = recipients.map((shared) => ({
            shared,
            ctx: createSdkSubscriptionErrorContext(shared.channel, type, error),
            handlers: Array.from(shared.errorHandlers),
        }));
        for (const { shared, ctx, handlers } of deliveries) {
            for (const handler of handlers) {
                if (shared.errorHandlers.has(handler)) handler(ctx);
            }
        }
    }

    #emitSubscriptionError(shared: SharedSubscription, type: string, error: unknown): void {
        this.#emitErrors([shared], type, error);
    }

    #emitConnectionTokenError(error: unknown): void {
        const privateSubs = [...this.#sharedSubs.values()].filter(
            (shared) => this.#channelKind(shared.channel) === "private",
        );
        this.#emitErrors(privateSubs, "connection_token", error);
    }

    #subscriptionOpts(
        Centrifuge: CentrifugeCtor,
        shared: SharedSubscription,
        attachmentEpoch: number,
    ) {
        if (this.#channelKind(shared.channel) !== "private") return undefined;
        return {
            getToken: async () => {
                const isActive = () =>
                    shared.attachmentEpoch === attachmentEpoch &&
                    this.#sharedSubs.get(shared.channel) === shared;
                try {
                    return await this.#fetchSubscriptionToken(shared.channel, isActive);
                } catch (error) {
                    if (error instanceof TokenFetchCancelledError) return "";
                    if (shared.attachmentEpoch === attachmentEpoch) {
                        this.#emitSubscriptionError(shared, "subscription_token", error);
                    }
                    if (error instanceof PolyesterError && !error.retryable) {
                        throw new Centrifuge.UnauthorizedError(error.message);
                    }
                    throw error;
                }
            },
        };
    }

    #hasAuth(): boolean {
        return this.#config.hasAuth();
    }

    #channelKind(channel: string): RealtimeClientKind {
        return channel.startsWith("private:") ? "private" : "public";
    }

    #createPublicClient(Centrifuge: CentrifugeCtor): Centrifuge {
        const client = new Centrifuge(this.#config.wsUrl);
        this.#publicClient = client;
        this.#watchClient(client, "public");
        client.connect();
        return client;
    }

    #createPrivateClient(Centrifuge: CentrifugeCtor): Centrifuge {
        let client: Centrifuge;
        const opts = {
            getToken: async () => {
                const isActive = () =>
                    this.#privateClient === client && this.#hasActiveChannelsForKind("private");
                try {
                    return await this.#fetchToken(
                        this.#config.tokenEndpoint,
                        "connection",
                        isActive,
                    );
                } catch (error) {
                    if (error instanceof TokenFetchCancelledError) {
                        if (this.#privateClient === client) this.#disconnectClientIfIdle("private");
                        // Returning undefined (not "") prevents Centrifuge._startReconnecting from
                        // opening an anonymous transport if the client were ever still connecting.
                        return undefined as unknown as string;
                    }
                    if (this.#privateClient === client) {
                        this.#emitConnectionTokenError(error);
                    }
                    if (error instanceof PolyesterError && !error.retryable) {
                        if (this.#privateClient === client) this.#privateTokenFailure = error;
                        throw new Centrifuge.UnauthorizedError(error.message);
                    }
                    throw error;
                }
            },
        };

        client = new Centrifuge(this.#config.wsUrl, opts);
        this.#privateClient = client;
        this.#privateTokenFailure = null;
        this.#watchClient(client, "private");
        client.connect();
        return client;
    }

    #currentClient(kind: RealtimeClientKind): Centrifuge | null {
        return kind === "private" ? this.#privateClient : this.#publicClient;
    }

    #setConnection(kind: RealtimeClientKind, status: RealtimeConnectionStatus): void {
        const current = this.#connection[kind];
        if (current.state === status.state && current.error === status.error) return;
        this.#connection = { ...this.#connection, [kind]: status };
        const connection = this.#connection;
        // Notify once Centrifuge has finished its transition, so a listener can disconnect or
        // subscribe safely. A newer status replaces this one, even mid-delivery.
        // Snapshot: a listener added during delivery (one replacing itself) waits for the next change.
        queueMicrotask(() => {
            for (const listener of Array.from(this.#connectionListeners)) {
                if (this.#connection !== connection) return;
                if (!this.#connectionListeners.has(listener)) continue;
                try {
                    listener(connection);
                } catch {
                    // Keep one listener from starving the others.
                }
            }
        });
    }

    #watchClient(client: Centrifuge, kind: RealtimeClientKind): void {
        this.#setConnection(kind, { state: "connecting", error: null });

        client.on("state", ({ newState, oldState }) => {
            // `disconnected` is recorded by the handlers below, which know the reason.
            if (this.#currentClient(kind) !== client || newState === "disconnected") return;
            // A restart after a terminal close starts a new outage.
            const { error } = this.#connection[kind];
            this.#setConnection(kind, {
                state: newState,
                error: newState === "connected" || oldState === "disconnected" ? null : error,
            });
        });

        // Centrifuge stays in "connecting" across failed attempts, so the `connecting`
        // event fires once; each failed attempt arrives as a client `error` instead.
        client.on("error", (ctx: ErrorContext) => {
            if (this.#currentClient(kind) !== client || !CONNECT_FAILURE_TYPES.has(ctx.type))
                return;
            const { code, message } = ctx.error as { code?: unknown; message?: unknown };
            // 109: the cached token expired; Centrifuge fetches a new one and reconnects.
            if (ctx.type === "connect" && code === 109) return;
            // Report the first failure of an outage only, not every reconnect retry. A token
            // failure only marks the status (private channels get "connection_token" from
            // getToken), so a socket failure after one is still sent to channels.
            const current = this.#connection[kind].error;
            if (current && (ctx.type === "connectToken" || this.#transportErrors.has(current)))
                return;
            const error = new RealtimeError(
                `Realtime ${kind} connection failed: ${typeof message === "string" && message ? message : ctx.type}`,
                { realtimeCode: typeof code === "number" ? code : 0, retryable: true },
            );
            this.#setConnection(kind, { state: "connecting", error });
            // Private channels already receive connection token failures as "connection_token".
            if (ctx.type === "connectToken") return;
            this.#transportErrors.add(error);
            // A consumer added by a handler gets the replay in subscribe() instead.
            const affected = [...this.#sharedSubs.values()].filter(
                (shared) => shared.client === client,
            );
            this.#emitErrors(affected, "transport", error);
        });

        client.on("disconnected", (ctx) => {
            // Code 0 (disconnectCalled) comes from our own teardown, which drops the client first.
            if (this.#currentClient(kind) !== client || ctx.code === 0) return;
            // Centrifuge reports a rejected private token as "unauthorized"; record the real failure.
            const tokenFailure =
                kind === "private" && ctx.code === 1 ? this.#privateTokenFailure : null;
            if (kind === "private") this.#privateTokenFailure = null;
            this.#setConnection(kind, {
                state: "disconnected",
                error:
                    tokenFailure ??
                    new RealtimeError(ctx.reason || "Realtime connection closed", {
                        realtimeCode: ctx.code,
                    }),
            });
            // Code 1 (unauthorized) on the private socket: channels already got the token
            // error, and an explicit subscribe() restarts this client, so keep it. The public
            // socket has no token to fix, so there it is terminal like any other close.
            if (ctx.code === 1 && kind === "private") return;
            if (kind === "private") this.#privateClient = null;
            else this.#publicClient = null;
            this.#terminateSubscriptions(
                [...this.#sharedSubs.values(), ...this.#pendingTeardowns.values()].filter(
                    (shared) => shared.client === client,
                ),
                "disconnected",
                ctx,
            );
        });
    }

    #ensurePublicClient(Centrifuge: CentrifugeCtor): Centrifuge {
        return this.#publicClient ?? this.#createPublicClient(Centrifuge);
    }

    #assertChannelAuth(channel: string): void {
        if (this.#channelKind(channel) === "private" && !this.#hasAuth()) {
            throw new AuthenticationError(
                `Cannot subscribe to private channel "${channel}" without authentication`,
            );
        }
    }

    #ensureClientForChannel(Centrifuge: CentrifugeCtor, channel: string): Centrifuge {
        if (this.#channelKind(channel) === "private") {
            return this.#privateClient ?? this.#createPrivateClient(Centrifuge);
        }

        return this.#ensurePublicClient(Centrifuge);
    }

    #attachSubscription(shared: SharedSubscription): void {
        if (shared.sub) return;

        // Auth failures must surface synchronously to subscribe() callers, as
        // they did when centrifuge was imported statically.
        this.#assertChannelAuth(shared.channel);

        const attachmentEpoch = shared.attachmentEpoch + 1;
        shared.attachmentEpoch = attachmentEpoch;

        // Once the transport module is loaded, attachment stays fully
        // synchronous — only the very first attach pays the dynamic import.
        if (loadedCentrifugeCtor) {
            try {
                this.#attachSubscriptionNow(loadedCentrifugeCtor, shared, attachmentEpoch);
                return;
            } catch {
                // e.g. a SecurityError from Centrifuge reading localStorage when site data is
                // blocked. Retry on the async path, which reports a repeat failure to onError
                // after subscribe() has registered it, instead of throwing out of subscribe().
            }
        }
        void this.#attachSubscriptionWhenLoaded(shared, attachmentEpoch);
    }

    async #attachSubscriptionWhenLoaded(
        shared: SharedSubscription,
        attachmentEpoch: number,
    ): Promise<void> {
        let Centrifuge: CentrifugeCtor;
        try {
            Centrifuge = await loadCentrifuge();
        } catch (error) {
            if (shared.attachmentEpoch !== attachmentEpoch) return;
            if (this.#sharedSubs.get(shared.channel) === shared) {
                this.#sharedSubs.delete(shared.channel);
            }
            this.#emitSubscriptionError(shared, "transport_load", error);
            return;
        }

        // The subscription may have been torn down or re-attached while the
        // transport module was loading.
        if (shared.attachmentEpoch !== attachmentEpoch || shared.sub) return;
        if (this.#sharedSubs.get(shared.channel) !== shared) return;

        try {
            this.#assertChannelAuth(shared.channel);
        } catch (error) {
            this.#sharedSubs.delete(shared.channel);
            this.#emitSubscriptionError(shared, "auth", error);
            return;
        }
        try {
            this.#attachSubscriptionNow(Centrifuge, shared, attachmentEpoch);
        } catch (error) {
            // e.g. Centrifuge's "WebSocket constructor not found" on a runtime without one.
            this.#sharedSubs.delete(shared.channel);
            this.#emitSubscriptionError(shared, "transport_load", error);
        }
    }

    #attachSubscriptionNow(
        Centrifuge: CentrifugeCtor,
        shared: SharedSubscription,
        attachmentEpoch: number,
    ): void {
        const client = this.#ensureClientForChannel(Centrifuge, shared.channel);

        const sub = client.newSubscription(
            shared.channel,
            this.#subscriptionOpts(Centrifuge, shared, attachmentEpoch),
        );
        shared.sub = sub;
        shared.client = client;

        sub.on("publication", (ctx: PublicationContext) => {
            if (shared.sub !== sub || shared.attachmentEpoch !== attachmentEpoch) return;
            dispatch(shared.publicationHandlers, ctx.data);
        });
        sub.on("subscribed", () => {
            if (shared.sub !== sub || shared.attachmentEpoch !== attachmentEpoch) return;
            const subscriptionEpoch = ++shared.subscriptionEpoch;
            dispatch(shared.subscribedHandlers, subscriptionEpoch);
        });
        // Code 0 is our own subscribe(). Any other code means a subscribed channel lost its
        // socket or the server asked it to resubscribe: consumers see the gap as a close.
        sub.on("subscribing", (ctx) => {
            if (shared.sub !== sub || shared.attachmentEpoch !== attachmentEpoch) return;
            if (ctx.code === 0) return;
            dispatch(shared.unsubscribedHandlers, true);
        });
        sub.on("unsubscribed", (ctx) => {
            if (shared.sub !== sub || shared.attachmentEpoch !== attachmentEpoch) return;
            // Codes from 100 are the server's: a refused (re)subscribe or a terminal unsubscribe
            // push. Below 100 the client ended it, and a token failure was already reported.
            if (ctx.code >= 100) {
                this.#terminateSubscriptions([shared], "unsubscribed", ctx);
                return;
            }
            dispatch(shared.unsubscribedHandlers);
        });
        sub.on("error", (ctx: SubscriptionErrorContext) => {
            if (shared.sub !== sub || shared.attachmentEpoch !== attachmentEpoch) return;
            dispatch(shared.errorHandlers, fromCentrifugeSubscriptionError(ctx));
        });

        sub.subscribe();
    }

    #getOrCreateSubscription(channel: string): SharedSubscription {
        const existing = this.#sharedSubs.get(channel);
        if (existing) return existing;

        const pending = this.#pendingTeardowns.get(channel);
        if (pending) {
            this.#pendingTeardowns.delete(channel);
            this.#sharedSubs.set(channel, pending);
            if (!pending.sub) {
                this.#attachSubscription(pending);
            } else if (pending.sub.state !== "subscribed") {
                pending.sub.subscribe();
            }
            return pending;
        }

        const shared: SharedSubscription = {
            channel,
            sub: null,
            client: null,
            attachmentEpoch: 0,
            consumers: 0,
            subscriptionEpoch: 0,
            publicationHandlers: new Set(),
            subscribedHandlers: new Set(),
            dropHandlers: new Set(),
            unsubscribedHandlers: new Set(),
            errorHandlers: new Set(),
        };

        this.#sharedSubs.set(channel, shared);
        try {
            this.#attachSubscription(shared);
        } catch (error) {
            this.#sharedSubs.delete(channel);
            throw error;
        }
        return shared;
    }

    #callErrorHandler(handler: ErrorHandler | undefined, ctx: SdkSubscriptionErrorContext): void {
        if (!handler) return;

        try {
            handler(ctx);
        } catch {
            // Keep error reporting isolated from other subscription consumers.
        }
    }

    #callConsumerHandler(
        channel: string,
        type: string,
        handler: () => void,
        onError?: ErrorHandler,
    ): void {
        try {
            handler();
        } catch (error) {
            this.#callErrorHandler(
                onError,
                createSdkSubscriptionErrorContext(channel, type, error),
            );
        }
    }

    #terminateSubscriptions(
        subscriptions: SharedSubscription[],
        type: "disconnected" | "unsubscribed",
        ctx: { code: number; reason: string },
    ): void {
        const notifications = subscriptions.map((shared) => ({
            error: createSdkSubscriptionErrorContext(shared.channel, type, {
                code: ctx.code,
                message: ctx.reason,
            }),
            errorHandlers: [...shared.errorHandlers],
            closeHandlers: [...shared.unsubscribedHandlers],
        }));

        // Finish cleanup for every affected channel before callbacks can resubscribe.
        for (const shared of subscriptions) {
            if (this.#sharedSubs.get(shared.channel) === shared) {
                this.#sharedSubs.delete(shared.channel);
            }
            if (this.#pendingTeardowns.get(shared.channel) === shared) {
                this.#pendingTeardowns.delete(shared.channel);
            }
            this.#teardownSubscription(shared);
            this.#dropConsumers(shared);
        }

        for (const { error, errorHandlers, closeHandlers } of notifications) {
            for (const handler of errorHandlers) handler(error);
            for (const handler of closeHandlers) handler();
        }
    }

    /** Forgets a dropped channel's consumers, so an error delivery in progress skips them. */
    #dropConsumers(shared: SharedSubscription, notify?: Array<() => void>): void {
        if (notify) {
            for (const drop of shared.dropHandlers) {
                notify.push(() => this.#callConsumerHandler(shared.channel, "drop_handler", drop));
            }
        }
        shared.dropHandlers.clear();
        shared.publicationHandlers.clear();
        shared.subscribedHandlers.clear();
        shared.unsubscribedHandlers.clear();
        shared.errorHandlers.clear();
    }

    #teardownSubscription(shared: SharedSubscription): void {
        const sub = shared.sub;
        const client = shared.client;
        const kind = this.#channelKind(shared.channel);
        shared.sub = null;
        shared.client = null;
        shared.attachmentEpoch++;
        if (sub) {
            try {
                if (sub.state !== "unsubscribed") {
                    sub.unsubscribe();
                }
            } catch {
                // noop
            }
            try {
                client?.removeSubscription?.(sub);
            } catch {
                // noop
            }
        }
        this.#disconnectClientIfIdle(kind);
        if (kind === "private") this.#wakeRetryWaiters();
    }

    #hasActiveChannelsForKind(kind: RealtimeClientKind): boolean {
        for (const shared of this.#sharedSubs.values()) {
            if (this.#channelKind(shared.channel) === kind) return true;
        }
        return false;
    }

    #hasChannelsForKind(kind: RealtimeClientKind): boolean {
        if (this.#hasActiveChannelsForKind(kind)) return true;
        for (const shared of this.#pendingTeardowns.values()) {
            if (this.#channelKind(shared.channel) === kind) return true;
        }
        return false;
    }

    #disconnectClientIfIdle(kind: RealtimeClientKind): void {
        if (this.#hasChannelsForKind(kind)) return;

        const client = this.#currentClient(kind);
        if (kind === "private") {
            this.#privateClient = null;
        } else {
            this.#publicClient = null;
        }
        // A terminal close already recorded its error and dropped the client.
        if (client) this.#setConnection(kind, DISCONNECTED);

        try {
            client?.disconnect();
        } catch {
            // noop
        }
    }

    /** Consumers still waiting for the stream module see the new epoch and never connect. */
    #disconnectPrivateOrders(): void {
        this.#privateOrdersEpoch++;
        this.#privateOrders?.disconnect();
        this.#wakeRetryWaiters();
    }

    #disconnect(): void {
        this.#disconnectPrivateOrders();
        this.#disconnectCentrifuge();
    }

    /** Leaves private order streams alone: they run on their own socket. */
    #disconnectCentrifuge(): void {
        const publicClient = this.#publicClient;
        const privateClient = this.#privateClient;
        const drops: Array<() => void> = [];

        for (const shared of [...this.#sharedSubs.values(), ...this.#pendingTeardowns.values()]) {
            shared.sub = null;
            shared.client = null;
            shared.attachmentEpoch++;
            this.#dropConsumers(shared, drops);
        }
        this.#pendingTeardowns.clear();
        this.#sharedSubs.clear();
        this.#publicClient = null;
        this.#privateClient = null;
        this.#wakeRetryWaiters();
        if (publicClient) this.#setConnection("public", DISCONNECTED);
        if (privateClient) this.#setConnection("private", DISCONNECTED);

        try {
            publicClient?.disconnect();
        } catch {
            // noop
        }
        try {
            privateClient?.disconnect();
        } catch {
            // noop
        }
        // The old channels must be gone before a drop observer can resubscribe.
        for (const drop of drops) drop();
    }

    #disconnectPrivate(): void {
        this.#disconnectPrivateOrders();
        const privateClient = this.#privateClient;
        const drops: Array<() => void> = [];
        this.#privateClient = null;
        if (privateClient) this.#setConnection("private", DISCONNECTED);

        for (const [channel, shared] of this.#sharedSubs) {
            if (this.#channelKind(channel) !== "private") continue;
            this.#sharedSubs.delete(channel);
            this.#teardownSubscription(shared);
            this.#dropConsumers(shared, drops);
        }
        for (const [channel, shared] of this.#pendingTeardowns) {
            if (this.#channelKind(channel) !== "private") continue;
            this.#pendingTeardowns.delete(channel);
            this.#teardownSubscription(shared);
            this.#dropConsumers(shared, drops);
        }
        this.#wakeRetryWaiters();

        try {
            privateClient?.disconnect();
        } catch {
            // noop
        }
        // The old channels must be gone before a drop observer can resubscribe.
        for (const drop of drops) drop();
    }

    /** Reports a missing-auth error on the next microtask unless the caller unsubscribes first. */
    #reportAuthErrorLater(
        channel: string,
        error: AuthenticationError,
        onError: ErrorHandler,
    ): () => void {
        let closed = false;
        const ctx = createSdkSubscriptionErrorContext(channel, "auth", error);
        queueMicrotask(() => {
            if (!closed) this.#callErrorHandler(onError, ctx);
        });
        return () => {
            closed = true;
        };
    }

    /**
     * Subscribes to a realtime channel and returns an unsubscribe function. Missing
     * authentication is reported to `onError`, or thrown synchronously when no error
     * observer is provided. Non-retryable token failures stop automatic retries;
     * calling subscribe again after correcting the failure restarts private realtime.
     */
    subscribe<T>(channel: string, handlers: SubscribeHandlers<T>): () => void {
        let shared: SharedSubscription;
        try {
            shared = this.#getOrCreateSubscription(channel);
        } catch (error) {
            if (!(error instanceof AuthenticationError)) throw error;
            if (!handlers.onError) throw error;

            return this.#reportAuthErrorLater(channel, error, handlers.onError);
        }
        shared.consumers++;

        const publicationHandler = handlers.onPublication;
        const errorHandler = handlers.onError;
        const subscribedHandler = handlers.onSubscribed;
        const unsubscribedHandler = handlers.onUnsubscribed;

        // Set by the returned unsubscribe: a delivery already under way skips this consumer.
        let closed = false;
        const onError: ErrorHandler | undefined = errorHandler
            ? (ctx) => {
                  if (!closed) this.#callErrorHandler(errorHandler, ctx);
              }
            : undefined;
        const onPub: PublicationHandler = (data) => {
            // A second synchronous publication can beat a late joiner's queued open.
            if (shared.sub?.state === "subscribed") onSubscribed?.(shared.subscriptionEpoch);
            if (closed) return;
            this.#callConsumerHandler(
                channel,
                "publication_handler",
                () => publicationHandler(data as T),
                onError,
            );
        };
        let lastSubscribedEpoch = -1;
        const onSubscribed = subscribedHandler
            ? (subscriptionEpoch: number) => {
                  if (subscriptionEpoch <= lastSubscribedEpoch) return;
                  lastSubscribedEpoch = subscriptionEpoch;
                  this.#callConsumerHandler(
                      channel,
                      "subscribed_handler",
                      subscribedHandler,
                      onError,
                  );
              }
            : undefined;
        // The epoch a dropped socket closed for this consumer, so a terminal close does not repeat it.
        let interruptedEpoch = -1;
        const onUnsubscribed = unsubscribedHandler
            ? (interrupted = false) => {
                  if (closed || interruptedEpoch === shared.subscriptionEpoch) return;
                  if (interrupted) interruptedEpoch = shared.subscriptionEpoch;
                  this.#callConsumerHandler(
                      channel,
                      "unsubscribed_handler",
                      unsubscribedHandler,
                      onError,
                  );
              }
            : undefined;

        const onDrop = () => {
            if (closed) return;
            closed = true;
            handlers.onDropped?.();
        };
        shared.dropHandlers.add(onDrop);
        shared.publicationHandlers.add(onPub);

        if (onSubscribed) shared.subscribedHandlers.add(onSubscribed);
        if (onUnsubscribed) shared.unsubscribedHandlers.add(onUnsubscribed);
        if (onError) shared.errorHandlers.add(onError);

        // Only an explicit subscribe restarts terminal private token failures.
        if (this.#channelKind(channel) === "private") {
            const reconnect = shared.client?.state === "disconnected";
            const resubscribe = shared.sub?.state === "unsubscribed";
            // hasAuth() reads the token provider, so only call it when a restart is possible.
            if ((reconnect || resubscribe) && this.#hasAuth()) {
                if (reconnect) shared.client?.connect();
                if (resubscribe) shared.sub?.subscribe();
            }
        }

        // Joining a socket that is already failing: this consumer missed the outage's one report.
        const outage = this.#connection[this.#channelKind(channel)].error;
        if (onError && outage && this.#transportErrors.has(outage)) {
            const ctx = createSdkSubscriptionErrorContext(channel, "transport", outage);
            queueMicrotask(() => {
                if (closed || this.#connection[this.#channelKind(channel)].error !== outage) return;
                onError(ctx);
            });
        }
        if (onSubscribed && shared.sub?.state === "subscribed") {
            const subscriptionEpoch = shared.subscriptionEpoch;
            queueMicrotask(() => {
                if (closed || shared.sub?.state !== "subscribed") return;
                onSubscribed(subscriptionEpoch);
            });
        }

        return () => {
            if (closed) return;
            closed = true;

            shared.dropHandlers.delete(onDrop);
            shared.publicationHandlers.delete(onPub);
            if (onSubscribed) shared.subscribedHandlers.delete(onSubscribed);
            if (onUnsubscribed) shared.unsubscribedHandlers.delete(onUnsubscribed);
            if (onError) shared.errorHandlers.delete(onError);

            shared.consumers--;
            if (shared.consumers <= 0) {
                const currentShared = this.#sharedSubs.get(channel);
                if (currentShared !== shared) return;

                this.#sharedSubs.delete(channel);
                this.#pendingTeardowns.set(channel, shared);

                queueMicrotask(() => {
                    if (this.#pendingTeardowns.get(channel) !== shared) return;
                    this.#pendingTeardowns.delete(channel);

                    this.#teardownSubscription(shared);

                    if (this.#sharedSubs.size === 0 && this.#pendingTeardowns.size === 0) {
                        this.#disconnectCentrifuge();
                    }
                });
            }
        };
    }

    /**
     * Connects to a realtime channel with a custom message decoder.
     */
    connectChannel<T extends DescMessage>(params: ConnectChannelParams<T>): () => void {
        return this.subscribe<Uint8Array>(params.channel, {
            onPublication: (data) => {
                let decoded: MessageShape<T>;
                try {
                    decoded = fromBinary(params.schema, data);
                } catch (error) {
                    this.#callErrorHandler(
                        params.onError,
                        createSdkSubscriptionErrorContext(params.channel, "decode", error),
                    );
                    return;
                }
                params.onPublication(decoded);
            },
            onSubscribed: params.onConnected,
            onUnsubscribed: params.onDisconnected,
            onDropped: params.onDropped,
            onError: params.onError,
        });
    }

    /**
     * Connects to a realtime channel that emits protobuf messages.
     */
    connectProtoChannel<T extends DescMessage>(params: ConnectChannelParams<T>): () => void {
        return this.subscribe<Uint8Array | MessageShape<T>>(params.channel, {
            onPublication: (data) => {
                let msg: MessageShape<T> | null;
                try {
                    msg = decodeProtoFrame(params.schema, data);
                } catch (error) {
                    this.#callErrorHandler(
                        params.onError,
                        createSdkSubscriptionErrorContext(params.channel, "decode", error),
                    );
                    return;
                }
                if (!msg) {
                    this.#callErrorHandler(
                        params.onError,
                        createSdkSubscriptionErrorContext(
                            params.channel,
                            "decode",
                            "Unable to decode protobuf frame",
                        ),
                    );
                    return;
                }
                params.onPublication(msg);
            },
            onSubscribed: params.onConnected,
            onUnsubscribed: params.onDisconnected,
            onDropped: params.onDropped,
            onError: params.onError,
        });
    }

    /**
     * Streams one account's orders over the private WebSocket. Missing authentication
     * is reported to `onError`, or thrown synchronously when no error observer is provided.
     * Throws ValidationError when `accountId` is not a canonical `acc_`-prefixed public ID.
     */
    connectPrivateOrders(input: ConnectPrivateOrdersParams): () => void {
        const { id: accountId } = requireCanonicalPublicId("account", input.accountId, "accountId");
        const params = { ...input, accountId };
        return this.#connectPrivateStream(`private:spot:orders:${accountId}`, params, (stream) =>
            stream.connect(params),
        );
    }

    /**
     * Streams one account's swaps over the private WebSocket. Missing authentication
     * is reported to `onError`, or thrown synchronously when no error observer is provided.
     * Throws ValidationError when `accountId` is not a canonical `acc_`-prefixed public ID.
     */
    connectPrivateSwaps(input: ConnectPrivateSwapsParams): () => void {
        const { id: accountId } = requireCanonicalPublicId("account", input.accountId, "accountId");
        const params = { ...input, accountId };
        return this.#connectPrivateStream(`private:swap:swaps:${accountId}`, params, (stream) =>
            stream.connectSwaps(params),
        );
    }

    #connectPrivateStream(
        channel: string,
        params: {
            accountId: string;
            onDisconnected?: () => void;
            onError?: (ctx: SdkSubscriptionErrorContext) => void;
        },
        attach: (stream: PrivateOrderStream) => () => void,
    ): () => void {
        if (!this.#hasAuth()) {
            const error = new AuthenticationError(
                `Cannot subscribe to private channel "${channel}" without authentication`,
            );
            if (!params.onError) throw error;
            return this.#reportAuthErrorLater(channel, error, params.onError);
        }
        const wrapStop = (stop: () => void) => () => {
            stop();
            queueMicrotask(() => this.#wakeRetryWaiters());
        };
        // Once loaded, connect at once: an unsubscribe and resubscribe in one tick keeps the stream.
        if (this.#privateOrders) return wrapStop(attach(this.#privateOrders));
        const loading = (this.#privateOrdersLoading ??= import("./private-orders.js").then(
            ({ PrivateOrderStream }) => {
                let stream: PrivateOrderStream | null = null;
                stream = new PrivateOrderStream({
                    url: this.#config.privateWsUrl,
                    onInvalidate: () => this.#wakeRetryWaiters(),
                    fetchConnectToken: () => {
                        const ordersEpoch = this.#privateOrdersEpoch;
                        const socketEpoch = stream?.socketEpoch;
                        return this.#fetchToken(
                            this.#config.tokenEndpoint,
                            "connection",
                            () =>
                                stream !== null &&
                                this.#privateOrders === stream &&
                                this.#privateOrdersEpoch === ordersEpoch &&
                                stream.socketEpoch === socketEpoch &&
                                stream.hasActiveConsumer(),
                        );
                    },
                    fetchSubscribeToken: (ch) => {
                        const ordersEpoch = this.#privateOrdersEpoch;
                        const socketEpoch = stream?.socketEpoch;
                        const channelEpoch = stream?.channelTokenEpoch(ch) ?? null;
                        return this.#fetchSubscriptionToken(
                            ch,
                            () =>
                                stream !== null &&
                                this.#privateOrders === stream &&
                                this.#privateOrdersEpoch === ordersEpoch &&
                                stream.socketEpoch === socketEpoch &&
                                channelEpoch !== null &&
                                stream.channelTokenEpoch(ch) === channelEpoch &&
                                stream.hasActiveConsumer(ch),
                        );
                    },
                });
                this.#privateOrders = stream;
                return stream;
            },
        ));
        const epoch = this.#privateOrdersEpoch;
        let closed = false;
        let stop: (() => void) | undefined;
        loading.then(
            (stream) => {
                if (!closed && epoch === this.#privateOrdersEpoch) stop = attach(stream);
            },
            (error) => {
                if (this.#privateOrdersLoading === loading) this.#privateOrdersLoading = null;
                if (closed || epoch !== this.#privateOrdersEpoch) return;
                const ctx = createSdkSubscriptionErrorContext(channel, "transport_load", error);
                this.#callErrorHandler(params.onError, ctx);
                this.#callConsumerHandler(
                    channel,
                    "unsubscribed_handler",
                    () => params.onDisconnected?.(),
                    params.onError,
                );
            },
        );
        return () => {
            closed = true;
            stop?.();
            queueMicrotask(() => this.#wakeRetryWaiters());
        };
    }

    /**
     * Disconnects the realtime client from all active channels.
     */
    disconnect(): void {
        this.#disconnect();
    }

    /**
     * Disconnects authenticated realtime state without touching public channels.
     */
    disconnectPrivate(): void {
        this.#disconnectPrivate();
    }

    /**
     * Status of the public and private sockets. A socket that cannot connect stays
     * `"connecting"` with `error` set, and every channel on it gets one `"transport"`
     * error per outage. Private order streams run on their own socket and are not included.
     */
    get connection(): RealtimeConnection {
        return this.#connection;
    }

    /** Calls `listener` with the current {@link connection} after it changes, in a microtask; a status replaced before then is skipped. Returns an unsubscribe function. */
    onConnectionChange(listener: (connection: RealtimeConnection) => void): () => void {
        const registration = (connection: RealtimeConnection) => listener(connection);
        this.#connectionListeners.add(registration);
        return () => this.#connectionListeners.delete(registration);
    }

    get activeChannels(): number {
        return this.#sharedSubs.size + (this.#privateOrders?.activeChannels ?? 0);
    }

    get totalConsumers(): number {
        let total = this.#privateOrders?.totalConsumers ?? 0;
        for (const shared of this.#sharedSubs.values()) {
            total += shared.consumers;
        }
        return total;
    }
}
