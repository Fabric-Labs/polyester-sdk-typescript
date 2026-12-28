import { createClient, type Client } from "@connectrpc/connect";
import * as Proto from "../../gen/swap/v1/swap_pb.js";
import type { PrivateSwapsEvent } from "../../realtime/private-orders.js";
import type { PolyesterRealtime } from "../../realtime/types.js";
import { ConfigurationError } from "../../shared/errors.js";
import {
    toConnectCallOptions,
    type PolyesterRequestOptions,
} from "../../shared/request-options.js";
import { deliverBatch } from "../../shared/subscription-errors.js";
import type { AuthApiTransports } from "../../shared/transports.js";
import type { BaseSubscribeInput } from "../../shared/types.js";
import { parse } from "../../shared/validation.js";
import { formatPublicIdOrEmpty, requireCanonicalPublicId } from "../../utils/public-id.js";
import { removeUndefined } from "../../utils/remove-undefined.js";
import { resolveAccountScopedInput, type SubaccountResolver } from "../subaccount-resolver.js";
import {
    CancelSwapInputSchema,
    CreateSwapInputSchema,
    GetSwapInputSchema,
    ListSwapOrdersInputSchema,
    ListSwapOrdersResultSchema,
    ListSwapsInputSchema,
    ListSwapsResultSchema,
    QuoteSwapInputSchema,
    SwapQuoteSchema,
    SwapSchema,
    type CancelSwapInput,
    type CreateSwapInput,
    type GetSwapInput,
    type ListSwapOrdersInput,
    type ListSwapOrdersResult,
    type ListSwapsInput,
    type ListSwapsResult,
    type QuoteSwapInput,
    type Swap,
    type SwapQuote,
} from "./swap.schemas.js";

export interface SubscribeSwapsInput extends BaseSubscribeInput<Swap> {
    /** The funding account's canonical `acc_`-prefixed public ID, the root account's or a sub-account's. */
    accountId: string;
    /**
     * The account's full live swap view in `list` order (newest first). Sent when the subscription
     * starts and whenever the server replaces its state; replace local swap state with it. When
     * omitted, each snapshot swap goes to `onEvent` instead.
     */
    onSnapshot?: (swaps: Swap[]) => void;
    /**
     * Swaps that left the live view after their final state was sent (the view retains up to 50
     * ended swaps for about five minutes); `list` retains their history. Without `onSnapshot`,
     * also the swaps a resync snapshot no longer contains.
     */
    onRemoved?: (swapIds: string[]) => void;
    /** `true` while the account's live swap view is loading or behind; `false` once it caught up. */
    onStale?: (stale: boolean) => void;
    /**
     * The stream covers every swap published when it subscribed. A `create` that just returned may
     * still be awaiting publication and arrive after `onReady`. Called again after each resubscribe
     * or reconnect.
     */
    onReady?: () => void;
}

/**
 * Converts one asset of an account's Trading balance into another with immediate-or-cancel spot
 * orders on that account, at its spot taker fee on each market and no other fee. The route is the
 * direct market, or two markets through USDT or USDC; `execution` trades at market or as a TWAP
 * over up to 24 hours. Every part that trades nets at least the accepted `minAmountOut` rate;
 * anything that cannot stays on the account. Only an order the exchange accepts late, under
 * severe delay, can pay a later scheduled fee and net less; the swap then ends `failed` with
 * reason `minimum_not_met`, and its amounts show what actually traded. Sized by source amount only. Flow: `quote`, then
 * `create` with the same terms and the quote's `minAmountOut` and `expiresAt`, then `get` until
 * `isTerminal`; a market swap usually finishes within seconds, a TWAP by its deadline. `cancel`
 * stops a swap that has not ended, and `list` finds an account's swaps newest first.
 *
 * Needs a session or a signed API key with the `swap` policy action; subaccount members need the
 * `swap` permission. The swap's orders also follow the subaccount's spot trading policy.
 * Rejection codes are on the error's `detail` (service `swap`). Available on devnet only.
 */
export class SwapService {
    #client: Client<typeof Proto.SwapService>;
    #resolver?: SubaccountResolver;
    #realtime?: PolyesterRealtime;

    constructor(
        transports: AuthApiTransports,
        resolver?: SubaccountResolver,
        realtime?: PolyesterRealtime,
    ) {
        this.#client = createClient(Proto.SwapService, transports.authApi);
        this.#resolver = resolver;
        this.#realtime = realtime;
    }

    /**
     * Prices a swap against current order-book depth and the account's taker fee. Reserves
     * nothing. `AMOUNT_OUT_OF_RANGE` throws `ValidationError` with the current `minAmount` (for a
     * TWAP, the least amount that quotes for its schedule) and `maxAmount` on its `detail` when
     * known; `SLICE_COUNT_EXCEEDS_DEPTH` throws `ValidationError` with the `maxSlices` to quote
     * again with (below 2, quote a market swap); `ROUTE_UNSUPPORTED`, `DIRECTION_UNSUPPORTED` and
     * `PROTECTION_UNACHIEVABLE` throw `PreconditionFailedError`; `QUOTE_UNAVAILABLE` throws
     * `ServiceUnavailableError` (retry later).
     */
    async quote(input: QuoteSwapInput, options?: PolyesterRequestOptions): Promise<SwapQuote> {
        const request = parse(
            QuoteSwapInputSchema,
            resolveAccountScopedInput(input, this.#resolver),
        );
        const response = await this.#client.quoteSwap(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return parse(SwapQuoteSchema, response.quote);
    }

    /**
     * Creates the swap for `idempotencyKey` and starts executing it, after re-pricing: it is
     * created only while the quote is unexpired and `minAmountOut` is achievable. The result is
     * usually still `executing`; follow it with `get`. Keys starting `aw:` are refused
     * (`ValidationError` with `IDEMPOTENCY_KEY_RESERVED`): they are reserved for auto-withdraw
     * conversions.
     *
     * Idempotent per caller and key: an unknown outcome (`TimeoutError`, `ServiceUnavailableError`,
     * `RequestDeadlineExceededError`, `NetworkError`, all `retryable`) is settled by calling `create` again with the same input,
     * which returns the same swap, or by `get({ idempotencyKey })`. The `execution` is part of the
     * idempotent terms. Pass `account` explicitly
     * (e.g. from the quote's `subaccountId`) so a retry after the active subaccount changes sends
     * the same request. Reusing the key with
     * different input throws `AlreadyExistsError` (`IDEMPOTENCY_CONFLICT`, with the original
     * `swapId` on `detail`). `QUOTE_EXPIRED` and `PROTECTION_UNACHIEVABLE` throw
     * `PreconditionFailedError` and create nothing: quote again with a new key.
     * `OPEN_SWAP_LIMIT` throws a non-retryable `PreconditionFailedError` (with `maxOpenSwaps` on
     * `detail`): retry once an open swap ends, refreshing an expired quote.
     */
    async create(input: CreateSwapInput, options?: PolyesterRequestOptions): Promise<Swap> {
        const request = parse(
            CreateSwapInputSchema,
            resolveAccountScopedInput(input, this.#resolver),
        );
        const response = await this.#client.createSwap(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return parse(SwapSchema, response.swap);
    }

    /**
     * Reads one of the caller's swaps by `swapId` (any `purpose`) or by the `idempotencyKey` it
     * was created with (`user` purpose only). An unknown one throws `ResourceNotFoundError`
     * (`SWAP_NOT_FOUND`).
     */
    async get(input: GetSwapInput, options?: PolyesterRequestOptions): Promise<Swap> {
        const request = parse(GetSwapInputSchema, input);
        const response = await this.#client.getSwap(request, toConnectCallOptions(options));
        return parse(SwapSchema, response.swap);
    }

    /**
     * Cancels one of the caller's swaps that has not ended. No new slice or first-leg order starts;
     * what was already placed finishes, and nothing that traded is undone. The swap stays
     * `canceling` (or `reconciling` while confirming an order) until terminal (`canceled` with
     * reason `user_canceled`, or the outcome it would have had if nothing was left to stop); keep
     * polling `get` until `isTerminal`.
     *
     * A first cancel after `progress.deadline` changes nothing: a swap that has not ended comes back
     * unchanged, without `cancelRequestedAt`, so check that field to confirm the cancel was recorded.
     *
     * Idempotent once recorded: repeating the request returns the swap with its original
     * `cancelRequestedAt`, so an unknown outcome (`TimeoutError`, `ServiceUnavailableError`,
     * `NetworkError`) is resolved by retrying. Throws `PreconditionFailedError` with
     * `SWAP_ALREADY_FINAL` (with `swapId` on `detail`) when the swap ended without a cancel, or
     * `SWAP_NOT_CANCELABLE` for a conversion managed by automatic withdrawal, yield routing or
     * emergency fund disposal; `ResourceNotFoundError` (`SWAP_NOT_FOUND`) when unknown.
     */
    async cancel(input: CancelSwapInput, options?: PolyesterRequestOptions): Promise<Swap> {
        const request = parse(CancelSwapInputSchema, input);
        const response = await this.#client.cancelSwap(request, toConnectCallOptions(options));
        return parse(SwapSchema, response.swap);
    }

    /**
     * Lists the caller's swaps funded by the resolved account, newest first. Pass `openOnly: true`
     * to list only swaps that have not ended (`isTerminal` false). Inactive subaccounts can still
     * be listed so their open swaps can be found and canceled. Pass the returned `nextPageToken`
     * as `pageToken` with the same account and `openOnly` to continue; an empty `nextPageToken`
     * means no more swaps.
     */
    async list(
        input: ListSwapsInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<ListSwapsResult> {
        const request = parse(
            ListSwapsInputSchema,
            resolveAccountScopedInput(input, this.#resolver),
        );
        const response = await this.#client.listSwaps(request, toConnectCallOptions(options));
        return parse(ListSwapsResultSchema, response);
    }

    /**
     * Lists every spot order of one of the caller's swaps, newest first, in pages: `Swap.orders`
     * holds only the 50 most recent (`ordersTruncated` is true when there are more). Pass the
     * returned `nextPageToken` as `pageToken` with the same `swapId` to continue; an empty
     * `nextPageToken` means no more orders.
     */
    async listOrders(
        input: ListSwapOrdersInput,
        options?: PolyesterRequestOptions,
    ): Promise<ListSwapOrdersResult> {
        const request = parse(ListSwapOrdersInputSchema, input);
        const response = await this.#client.listSwapOrders(request, toConnectCallOptions(options));
        return parse(ListSwapOrdersResultSchema, response);
    }

    /**
     * Streams a funding account's swaps over the private WebSocket (`SWAPS` channel) until the
     * returned unsubscribe function is called. Each changed swap arrives complete through `onEvent`
     * when its `version` is higher than the version currently held. Gaps, expired tokens, and
     * reconnects resume from the last applied position automatically.
     * Throws ValidationError when `accountId` is not a canonical `acc_`-prefixed public ID.
     */
    subscribe(input: SubscribeSwapsInput): () => void {
        if (!this.#realtime?.connectPrivateSwaps) {
            throw new ConfigurationError(
                "SwapService.subscribe requires a realtime client with connectPrivateSwaps.",
            );
        }
        const { id: accountId } = requireCanonicalPublicId("account", input.accountId, "accountId");
        const channel = `private:swap:swaps:${accountId}`;
        const onError = input.onError;
        let open = true;
        const isOpen = () => open;
        const deliver = (swaps: readonly Proto.Swap[]) =>
            deliverBatch(
                channel,
                swaps,
                (s) => input.onEvent(parse(SwapSchema, s)),
                onError,
                isOpen,
            );
        // Tracks swapId -> version in the live view so stale unit updates are ignored and a
        // resync snapshot can report removals when `onSnapshot` is omitted.
        const live = new Map<bigint, bigint>();

        const stop = this.#realtime.connectPrivateSwaps({
            accountId,
            onEvent: handle,
            onConnected: input.onOpen,
            onDisconnected: input.onClose,
            onDropped: () => {
                open = false;
            },
            onError,
        });
        return () => {
            open = false;
            stop();
        };

        function handle(event: PrivateSwapsEvent): void {
            if (event.type === "ready") {
                input.onReady?.();
                return;
            }
            if (event.type === "stale") {
                input.onStale?.(event.stale);
                return;
            }
            if (event.type === "snapshot") {
                const next = new Map<bigint, bigint>();
                for (const s of event.swaps) next.set(s.swapId, s.version);
                const removed = [...live.keys()].filter((id) => !next.has(id));
                live.clear();
                for (const [id, version] of next) live.set(id, version);
                if (input.onSnapshot) {
                    const swaps: Swap[] = [];
                    deliverBatch(
                        channel,
                        event.swaps,
                        (s) => swaps.push(parse(SwapSchema, s)),
                        onError,
                        isOpen,
                    );
                    input.onSnapshot(swaps);
                    return;
                }
                deliver(event.swaps);
                // The consumer may unsubscribe from inside onEvent.
                if (open && removed.length > 0) {
                    input.onRemoved?.(removed.map((id) => formatPublicIdOrEmpty("swap", id)));
                }
                return;
            }
            const { unit } = event;
            const changed: Proto.Swap[] = [];
            for (const s of unit.swaps) {
                const prev = live.get(s.swapId);
                if (prev === undefined || s.version > prev) {
                    live.set(s.swapId, s.version);
                    changed.push(s);
                }
            }
            for (const id of unit.removedSwapIds) live.delete(id);
            if (changed.length > 0) deliver(changed);
            if (open && unit.removedSwapIds.length > 0) {
                input.onRemoved?.(
                    unit.removedSwapIds.map((id) => formatPublicIdOrEmpty("swap", id)),
                );
            }
        }
    }
}
