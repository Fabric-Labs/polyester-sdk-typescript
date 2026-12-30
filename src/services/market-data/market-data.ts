import * as Proto from "../../gen/marketdata/v1/marketdata_pb.js";
import { SymbolIdInputSchema } from "../shared.js";
import type { PolyesterRealtime } from "../../realtime/types.js";
import { create } from "@bufbuild/protobuf";
import { createClient, type Client } from "@connectrpc/connect";
import {
    deliverBatch,
    notifySubscriptionError,
    publicationHandlerErrorContext,
    type SdkSubscriptionErrorContext,
} from "../../shared/subscription-errors.js";
import { parse } from "../../shared/validation.js";
import type { BaseSubscribeInput } from "../../shared/types.js";
import { connectReadyGatedProtoChannel } from "../../realtime/ready-gated-subscription.js";
import { snapshotThenStream } from "../../realtime/snapshot-then-stream.js";
import { ServiceUnavailableError } from "../../shared/errors.js";
import { tsNsToMs } from "../../utils/time.js";
import {
    readyCallOptions,
    toConnectCallOptions,
    type PolyesterRequestOptions,
} from "../../shared/request-options.js";
import type { SdkScales } from "../../shared/decimal-surface.js";
import type { PublicApiTransports } from "../../shared/transports.js";
import * as v from "valibot";
import {
    AssetInfoSchema,
    GetMarketTradesInputSchema,
    GetPriceBandInputSchema,
    GetAuctionInputSchema,
    formatLiveAuction,
    isAuctionReset,
    isNewerAuction,
    type GetAuctionInput,
    type LiveAuction,
    formatLivePriceBand,
    isNewerBand,
    type GetPriceBandInput,
    type LivePriceBand,
    ListAssetInfoInputSchema,
    type AssetInfo,
    type ListAssetInfoInput,
    formatMarketTrade,
    type GetMarketTradesInput,
    type SpotConfig,
    SpotConfigSchema,
    type MarketTrade,
    TradeBackfillSchema,
    type TradeBackfill,
} from "./market-data.schemas.js";
import { isDev } from "../../utils/is-dev.js";

interface SubscribeTradesInput extends BaseSubscribeInput<MarketTrade> {
    symbolId: number;
}

interface SubscribePriceBandInput extends BaseSubscribeInput<LivePriceBand> {
    symbolId: number;
}

interface SubscribeAuctionInput extends BaseSubscribeInput<LiveAuction> {
    symbolId: number;
}

/**
 * How long a band or auction state stays current once it arrives: the server's `valid_until` less
 * its `as_of`, so a wrong device clock does not change it. A fresh one arrives about every 2 s.
 */
function validForMs(update: LivePriceBand | LiveAuction): number {
    return update.validUntilMs - tsNsToMs(BigInt(update.asOfTsNs));
}

/** True for `getPriceBand`'s or `getAuction`'s refusal of a state not confirmed in the last 5 seconds. */
function isUnconfirmedError(error: unknown): boolean {
    const detail = error instanceof ServiceUnavailableError ? error.detail : undefined;
    return (
        detail?.service === "market_data" &&
        /^(PRICE_BAND|AUCTION)_(STALE|UNKNOWN)$/.test(detail.code)
    );
}

/**
 * Exposes public spot trades, spot configuration, and live trade streams.
 */
export class MarketDataService {
    #client: Client<typeof Proto.MarketDataService>;
    #realtime: PolyesterRealtime;
    #scales: SdkScales;

    constructor(transports: PublicApiTransports, realtime: PolyesterRealtime, scales: SdkScales) {
        this.#client = createClient(Proto.MarketDataService, transports.publicApi);
        this.#realtime = realtime;
        this.#scales = scales;
    }

    /**
     * Returns recent public trades for one spot market, ordered newest-first by execution timestamp with `lastTradeId` as a tie-breaker. Supports limit, time bounds, side filtering, and page tokens.
     *
     * With `afterTradeId`, it instead walks the symbol's trades by `lastTradeId`, oldest first and
     * gap-free, to backfill trades missed on a live stream, and the result carries `backfill`.
     * Start from `"0"`, then pass `backfill.nextAfterTradeId`; when it equals the `afterTradeId`
     * sent, nothing newer is available yet, so retry later with backoff. `afterTradeId` cannot
     * be combined with `side`, `startTsNs`, `endTsNs` or `pageToken`.
     *
     * With `throughTradeId`, it reads back from a known trade: the newest trades whose
     * `firstTradeId` is at or below it, newest first and gap-free. Page older with `pageToken`
     * and the same `throughTradeId`. One newer than the trades available yet throws
     * `ServiceUnavailableError`; retry with backoff.
     */
    async listTrades(
        input: GetMarketTradesInput,
        options?: PolyesterRequestOptions,
    ): Promise<{ trades: MarketTrade[]; nextPageToken: string; backfill?: TradeBackfill }> {
        const validatedInput = parse(GetMarketTradesInputSchema, input);
        const callOptions = await readyCallOptions(this.#scales, options);
        const res = await this.#client.getTrades(validatedInput, callOptions);
        const trades = res.trades.map((trade) => formatMarketTrade(this.#scales, trade));
        if (validatedInput.afterTradeId === undefined) {
            return { trades, nextPageToken: res.nextPageToken };
        }
        return {
            trades,
            nextPageToken: res.nextPageToken,
            backfill: parse(TradeBackfillSchema, res),
        };
    }

    /**
     * Returns the cacheable spot reference-data snapshot, including asset metadata, pair trading constraints, display scales, statuses, and market slippage defaults.
     *
     * This is the catalog's own data source, so it must never wait on catalog
     * readiness (that would deadlock the initial catalog refresh) and carries
     * no decimal conversion.
     */
    async getSpotConfig(options?: PolyesterRequestOptions): Promise<SpotConfig> {
        const res = await this.#client.getSpotConfig({}, toConnectCallOptions(options));
        return parse(SpotConfigSchema, res);
    }

    /**
     * Returns team-maintained asset information (description, official links, launch date and
     * price) and market statistics (supplies, market caps and rank) for the requested ledger
     * asset IDs, or for every asset with either, ordered by `assetId`. Assets with neither are
     * omitted. Public and cacheable; no pagination.
     */
    async listAssetInfo(
        input: ListAssetInfoInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<AssetInfo[]> {
        const request = parse(ListAssetInfoInputSchema, input);
        const res = await this.#client.listAssetInfo(request, toConnectCallOptions(options));
        return parse(v.array(AssetInfoSchema), res.assetInfo);
    }

    /**
     * Returns a spot pair's live price band: its reference price and the limit prices the pair
     * admits now. Advisory: the pair checks each order against its own band on arrival. Never
     * cached. A band not confirmed in the last 5 seconds throws `ServiceUnavailableError`
     * (`PRICE_BAND_STALE` or `PRICE_BAND_UNKNOWN`); retry after a second. An unknown `symbolId`
     * throws `ResourceNotFoundError`.
     */
    async getPriceBand(
        input: GetPriceBandInput,
        options?: PolyesterRequestOptions,
    ): Promise<LivePriceBand> {
        const request = parse(GetPriceBandInputSchema, input);
        const res = await this.#client.getPriceBand(request, toConnectCallOptions(options));
        if (!res.band) throw new Error("GetPriceBand response is missing its band");
        return formatLivePriceBand(this.#scales, res.band);
    }

    /**
     * Returns a spot pair's live call auction state: its phase, when it closes, and the
     * indicative price and quantities it would match at now. Never cached. A state not confirmed
     * in the last 5 seconds throws `ServiceUnavailableError` (`AUCTION_STALE` or
     * `AUCTION_UNKNOWN`); never read either as `closed`, and retry after a second. An unknown
     * `symbolId` throws `ResourceNotFoundError`.
     */
    async getAuction(
        input: GetAuctionInput,
        options?: PolyesterRequestOptions,
    ): Promise<LiveAuction> {
        const request = parse(GetAuctionInputSchema, input);
        const callOptions = await readyCallOptions(this.#scales, options);
        const res = await this.#client.getAuction(request, callOptions);
        if (!res.auction) throw new Error("GetAuction response is missing its auction");
        return formatLiveAuction(this.#scales, res.auction);
    }

    /**
     * Streams one pair's live price band from public:spot:market:price_band:{symbolId}:proto,
     * emitting the same `LivePriceBand` as `getPriceBand`. Each connection is seeded with
     * `getPriceBand`; the stream sends a changed band at once and re-sends a current one about
     * every 2 seconds.
     *
     * Only a newer band is emitted (greater `epoch`, then `updateId`, then `asOfTsNs`); repeated,
     * late and replayed messages, and a seed the stream already passed, are dropped.
     *
     * Unknown bands arrive as `state: "unknown"` with null prices, never as `onError`: when the
     * seed is refused `PRICE_BAND_STALE` / `PRICE_BAND_UNKNOWN`, when the stream says so, and
     * when no newer message arrives within the band's validity (`asOfTsNs` to `validUntilMs`,
     * about 5 seconds), timed from its arrival so a wrong device clock does not matter. An
     * emitted band other than `unknown` is current until the next emission: never check
     * `validUntilMs` yourself. A seed that fails otherwise (network, unknown
     * `symbolId`) goes to `onError` as `type: "snapshot"`, and the stream still delivers.
     */
    subscribePriceBand(input: SubscribePriceBandInput): () => void {
        const symbolId = parse(SymbolIdInputSchema, input.symbolId);
        const channel = `public:spot:market:price_band:${symbolId}:proto`;
        const scales = this.#scales;
        let current: LivePriceBand | undefined;
        let lapseTimer: ReturnType<typeof setTimeout> | undefined;
        const clearLapseTimer = (): void => {
            clearTimeout(lapseTimer);
            lapseTimer = undefined;
        };

        // Shaped like the stream's UNKNOWN: the confirmation it replaces, 0 when none.
        const unknownBand = (from?: LivePriceBand): LivePriceBand => {
            const asOfTsNs = BigInt(from?.asOfTsNs ?? 0);
            return formatLivePriceBand(
                scales,
                create(Proto.LivePriceBandSchema, {
                    symbolId,
                    state: Proto.PriceBandState.UNKNOWN,
                    epoch: BigInt(from?.epoch ?? 0),
                    updateId: BigInt(from?.updateId ?? 0),
                    asOfTsNs,
                    updatedTsNs: asOfTsNs,
                    validUntilTsNs: asOfTsNs,
                }),
            );
        };

        // Emits only the newest of `bands`, and only when it is newer than the current band.
        const apply = (...bands: LivePriceBand[]): void => {
            const band = bands.reduce((a, b) => (isNewerBand(b, a) ? b : a));
            if (current && !isNewerBand(band, current)) return;
            clearLapseTimer();
            current = band;
            if (current.state !== "unknown") {
                const live = current;
                lapseTimer = setTimeout(() => {
                    lapseTimer = undefined;
                    // disconnect() disposes the stream without the caller's unsubscribe.
                    if (stream.isDisposed()) return;
                    try {
                        apply(unknownBand(live));
                    } catch (error) {
                        notifySubscriptionError(
                            input.onError,
                            publicationHandlerErrorContext(channel, error),
                        );
                    }
                }, validForMs(live));
            }
            input.onEvent(current);
        };

        const stream = snapshotThenStream({
            realtime: this.#realtime,
            channel,
            schema: Proto.GetPriceBandResponseSchema,
            snapshotErrorLog: "Failed to fetch price band",
            snapshotFailureMode: "live",
            fetchSnapshot: () =>
                this.getPriceBand({ symbolId }).catch((error: unknown) => {
                    // After a reconnect, a refusal must unseat the band already emitted.
                    if (isUnconfirmedError(error)) return unknownBand(current);
                    throw error;
                }),
            readPublication: (res) => (res.band ? [res.band] : []),
            applySnapshot: (seed, buffered) =>
                apply(seed, ...buffered.map((band) => formatLivePriceBand(scales, band))),
            applyLivePublications: (bands) =>
                apply(...bands.map((band) => formatLivePriceBand(scales, band))),
            onOpen: input.onOpen,
            onClose: input.onClose,
            onDispose: clearLapseTimer,
            onError: input.onError,
        });

        return () => stream.unsubscribe();
    }

    /**
     * Streams one pair's live call auction state from public:spot:market:auction:{symbolId}:proto,
     * emitting the same `LiveAuction` as `getAuction`. Each connection is seeded with
     * `getAuction`; the stream sends a changed state at once and re-sends a current one about
     * every 2 seconds. Show the pair as in an auction while `phase` is `collecting` or `extended`.
     *
     * Only a newer state is emitted: greater `epoch`, then `updateId`, then `asOfTsNs`. Two states
     * with the same `epoch` and `updateId` can differ; the later `asOfTsNs` wins. A state whose
     * `epoch` and `updateId` are both `"0"` is a reset (the pair has no call auction on record): it
     * replaces any state confirmed before its `asOfTsNs`, and ordering resumes from it. Repeated,
     * late and replayed messages, and a seed the stream already passed, are dropped.
     *
     * `unknown` is its own phase: never read it as `closed`. It has no close time or price, zero
     * quantities, and the `epoch`, `updateId` and `asOfTsNs` of the state it replaces. It arrives
     * when the seed is refused `AUCTION_STALE` / `AUCTION_UNKNOWN`, when the stream says so, and
     * when no newer message arrives within the state's validity (`asOfTsNs` to `validUntilMs`,
     * about 5 seconds), timed from its arrival so a wrong device clock does not matter; never as
     * `onError`. An emitted state other than `unknown` is current until the next emission: never
     * check `validUntilMs` yourself. A seed that fails otherwise (network, unknown
     * `symbolId`) goes to `onError` as `type: "snapshot"`, and the stream still delivers.
     */
    subscribeAuction(input: SubscribeAuctionInput): () => void {
        const symbolId = parse(SymbolIdInputSchema, input.symbolId);
        const channel = `public:spot:market:auction:${symbolId}:proto`;
        const scales = this.#scales;
        let current: LiveAuction | undefined;
        /** When the last reset was confirmed: a state confirmed before it is late, whatever its `epoch`. */
        let resetAsOfTsNs = 0n;
        let lapseTimer: ReturnType<typeof setTimeout> | undefined;
        const clearLapseTimer = (): void => {
            clearTimeout(lapseTimer);
            lapseTimer = undefined;
        };

        // Shaped like the stream's UNKNOWN: the confirmation it replaces, 0 when none.
        const unknownAuction = (from?: LiveAuction): LiveAuction => {
            const asOfTsNs = BigInt(from?.asOfTsNs ?? 0);
            return formatLiveAuction(
                scales,
                create(Proto.LiveAuctionSchema, {
                    symbolId,
                    phase: Proto.LiveAuction_Phase.UNKNOWN,
                    imbalanceSide: Proto.LiveAuction_ImbalanceSide.NONE,
                    epoch: BigInt(from?.epoch ?? 0),
                    updateId: BigInt(from?.updateId ?? 0),
                    asOfTsNs,
                    validUntilTsNs: asOfTsNs,
                }),
            );
        };

        // Applies `states` in arrival order and emits the result when it is newer than the current state.
        const apply = (...states: LiveAuction[]): void => {
            let next = current;
            for (const state of states) {
                if (BigInt(state.asOfTsNs) < resetAsOfTsNs) continue;
                if (next && !isNewerAuction(state, next)) continue;
                next = state;
                if (isAuctionReset(state)) resetAsOfTsNs = BigInt(state.asOfTsNs);
            }
            if (!next || next === current) return;
            clearLapseTimer();
            current = next;
            if (current.phase !== "unknown") {
                const live = current;
                lapseTimer = setTimeout(() => {
                    lapseTimer = undefined;
                    // disconnect() disposes the stream without the caller's unsubscribe.
                    if (stream.isDisposed()) return;
                    try {
                        apply(unknownAuction(live));
                    } catch (error) {
                        notifySubscriptionError(
                            input.onError,
                            publicationHandlerErrorContext(channel, error),
                        );
                    }
                }, validForMs(live));
            }
            input.onEvent(current);
        };

        const stream = snapshotThenStream({
            realtime: this.#realtime,
            channel,
            schema: Proto.GetAuctionResponseSchema,
            snapshotErrorLog: "Failed to fetch auction",
            snapshotFailureMode: "live",
            fetchSnapshot: () =>
                this.getAuction({ symbolId }).catch((error: unknown) => {
                    // After a reconnect, a refusal must unseat the state already emitted.
                    if (isUnconfirmedError(error)) return unknownAuction(current);
                    throw error;
                }),
            readPublication: (res) => (res.auction ? [res.auction] : []),
            applySnapshot: (seed, buffered) =>
                apply(seed, ...buffered.map((auction) => formatLiveAuction(scales, auction))),
            applyLivePublications: (states) =>
                apply(...states.map((auction) => formatLiveAuction(scales, auction))),
            onOpen: input.onOpen,
            onClose: input.onClose,
            onDispose: clearLapseTimer,
            onError: input.onError,
        });

        return () => stream.unsubscribe();
    }

    /**
     * Subscribes to public trade prints on public:spot:market:trades:{symbolId}:proto for the requested symbol and emits parsed market trades.
     * Each publication batches trades, emitted one at a time in execution order; a trade
     * whose `lastTradeId` was already emitted replaces the earlier copy.
     */
    subscribeTrades(input: SubscribeTradesInput): () => void {
        const symbolId = parse(SymbolIdInputSchema, input.symbolId);
        const channel = `public:spot:market:trades:${symbolId}:proto`;
        const notifyError = (error: SdkSubscriptionErrorContext) => {
            if (isDev()) {
                console.error("Market trades subscription error", error);
            }
            notifySubscriptionError(input.onError, error);
        };
        let open = true;
        const stop = connectReadyGatedProtoChannel(this.#realtime, {
            channel,
            schema: Proto.MarketTradeBatchSchema,
            ready: () => this.#scales.ready(),
            onPublication: (batch) =>
                deliverBatch(
                    channel,
                    batch.events,
                    (trade) => input.onEvent(formatMarketTrade(this.#scales, trade)),
                    notifyError,
                    () => open,
                ),
            onConnected: () => input.onOpen?.(),
            onDisconnected: () => input.onClose?.(),
            onDropped: () => {
                open = false;
            },
            onError: notifyError,
        });
        return () => {
            open = false;
            stop();
        };
    }
}
