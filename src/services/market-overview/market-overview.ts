import * as Proto from "../../gen/marketoverview/v1/marketoverview_pb.js";
import { createClient, type Client } from "@connectrpc/connect";
import { parse } from "../../shared/validation.js";
import { CatalogLookupError } from "../../catalogs/types.js";
import { isDev } from "../../utils/is-dev.js";
import { safeWarn } from "../../utils/safe-warn.js";
import type { PolyesterRealtime } from "../../realtime/types.js";
import { snapshotThenStream } from "../../realtime/snapshot-then-stream.js";
import { isNewerBand } from "../market-data/market-data.schemas.js";
import type { BaseSubscribeInput } from "../../shared/types.js";
import {
    readyCallOptions,
    toConnectCallOptions,
    type PolyesterRequestOptions,
} from "../../shared/request-options.js";
import type { SdkScales } from "../../shared/decimal-surface.js";
import type { PublicApiTransports } from "../../shared/transports.js";
import {
    CurrencyConversionConfigSchema,
    CurrencyConversionRatesSchema,
    type CurrencyConversionConfig,
    type CurrencyConversionRates,
    SpotVolumeHistoryInputSchema,
    SpotVolumeHistoryResponseSchema,
    type SpotVolumeHistoryInput,
    type SpotVolumeHistoryResponse,
    ListMarketOverviewInputSchema,
    createMarketOverviewSchema,
    type SparklineIntervalName,
    type ListMarketOverviewInput,
    type MarketOverview,
} from "./market-overview.schemas.js";

interface SubscribeMarketOverviewInput extends BaseSubscribeInput<MarketOverview[]> {
    symbolIds?: number[];
    includeSparklines?: boolean;
    sparklineIntervals?: SparklineIntervalName[];
}

/**
 * Provides ticker-style per-market stats and a live merged overview stream.
 */
export class MarketOverviewService {
    #client: Client<typeof Proto.MarketOverviewService>;
    #realtime: PolyesterRealtime;
    #scales: SdkScales;
    #marketOverviewSchema: ReturnType<typeof createMarketOverviewSchema>;

    constructor(transports: PublicApiTransports, realtime: PolyesterRealtime, scales: SdkScales) {
        this.#client = createClient(Proto.MarketOverviewService, transports.publicApi);
        this.#realtime = realtime;
        this.#scales = scales;
        this.#marketOverviewSchema = createMarketOverviewSchema(scales);
    }

    /**
     * Returns market overview rows with last and index prices, rolling 1h, 4h, 24h and 7-day stats, the UTC day open, top-of-book values, listing timestamp, and optional sparklines. Supports symbol ID filtering, last price, 24h change and 24h USD volume ranges (a market must match every filter), sorting, pagination, and sparkline interval selection. Filters apply before sorting and paging; pages are cut from current values, so request one page with `limit: 2000` for a consistent list. A symbol ID that names no configured market is rejected as an invalid argument instead of returning an empty page.
     */
    async list(
        input: ListMarketOverviewInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<{ markets: MarketOverview[]; nextPageToken: string }> {
        const validatedInput = parse(ListMarketOverviewInputSchema, input);
        const callOptions = await readyCallOptions(this.#scales, options);
        const res = await this.#client.listMarketOverview(validatedInput, callOptions);
        return {
            markets: this.#decodeMarkets(res.markets),
            nextPageToken: res.nextPageToken,
        };
    }

    /**
     * Returns 97 aligned trailing-24h USD volume samples at 15-minute intervals.
     * Empty symbolIds selects all pairs. Samples overlap and must not be summed
     * as period volume. Unavailable valuations reject the request.
     */
    async getSpotVolumeHistory(
        input: SpotVolumeHistoryInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<SpotVolumeHistoryResponse> {
        const validated = parse(SpotVolumeHistoryInputSchema, input);
        const response = await this.#client.getSpotVolumeHistory(
            validated,
            toConnectCallOptions(options),
        );
        return parse(SpotVolumeHistoryResponseSchema, response);
    }

    /** Returns cacheable display metadata, even before rates have been observed. */
    async getCurrencyConversionConfig(
        options?: PolyesterRequestOptions,
    ): Promise<CurrencyConversionConfig> {
        const response = await this.#client.getCurrencyConversionConfig(
            {},
            toConnectCallOptions(options),
        );
        return parse(CurrencyConversionConfigSchema, response);
    }

    /**
     * Returns exact decimal rates with observation times and backend staleness flags.
     * Fiat is units per USD; stablecoins are USD per unit. Unobserved rates remain absent.
     * Rejects as unavailable before any observation exists.
     */
    async getCurrencyConversionRates(
        options?: PolyesterRequestOptions,
    ): Promise<CurrencyConversionRates> {
        const response = await this.#client.getCurrencyConversionRates(
            {},
            toConnectCallOptions(options),
        );
        return parse(CurrencyConversionRatesSchema, response);
    }

    /**
     * Decodes market rows, skipping any whose symbolId the catalog does not know. Disabled pairs
     * are in the catalog, so their rows are kept. Other errors propagate.
     */
    #decodeMarkets(markets: readonly Proto.MarketOverview[]): MarketOverview[] {
        const decoded: MarketOverview[] = [];
        const skipped: number[] = [];
        for (const m of markets) {
            try {
                decoded.push(parse(this.#marketOverviewSchema, m));
            } catch (error) {
                if (
                    error instanceof CatalogLookupError &&
                    error.domain === "market" &&
                    error.lookup === "symbolId"
                ) {
                    skipped.push(m.symbolId);
                    continue;
                }
                throw error;
            }
        }
        if (skipped.length > 0 && isDev()) {
            safeWarn(
                `[market-overview] skipped ${skipped.length} row(s) with unknown symbolId: ${skipped.join(", ")}`,
            );
        }
        return decoded;
    }

    /**
     * Subscribes to public:spot:market_overview:updates:proto, fetches an initial snapshot, buffers updates until ready, and emits the merged set of latest market rows. On reconnect it refetches the snapshot before resuming updates.
     */
    subscribe(input: SubscribeMarketOverviewInput): () => void {
        const channel = "public:spot:market_overview:updates:proto";
        const bySymbolId = new Map<number, MarketOverview>();
        // Copied: a reconnect must not read arrays the caller has changed since.
        const symbolIds = new Set(input.symbolIds);
        const includeSparklines = input.includeSparklines ?? true;
        const sparklineIntervals = [...(input.sparklineIntervals ?? (["24h"] as const))];
        const client = this.#client;
        const scales = this.#scales;
        const parseMarkets = this.#decodeMarkets.bind(this);
        function emit(): void {
            input.onEvent(Array.from(bySymbolId.values()));
        }

        function matchesSymbol(market: { symbolId: number }): boolean {
            return symbolIds.size === 0 || symbolIds.has(market.symbolId);
        }

        function applyMarkets(
            markets: readonly MarketOverview[],
            held: ReadonlyMap<number, MarketOverview> = bySymbolId,
        ): void {
            for (const market of markets) {
                if (!matchesSymbol(market)) continue;
                const previous = held.get(market.symbolId);
                // Keep the held row unless this one's version is greater. A held row at version 0
                // came from a server without versions: replace it.
                if (
                    previous &&
                    previous.version !== "0" &&
                    BigInt(market.version) <= BigInt(previous.version)
                ) {
                    bySymbolId.set(market.symbolId, previous);
                    continue;
                }
                let row = market;
                // The live channel carries no sparklines; keep the snapshot's.
                if (market.sparklines.length === 0 && previous?.sparklines) {
                    row = { ...row, sparklines: previous.sparklines };
                }
                // A buffered row can tie the snapshot's lastTradeTsNs yet carry an older band.
                if (
                    previous?.priceBand &&
                    market.priceBand &&
                    isNewerBand(previous.priceBand, market.priceBand)
                ) {
                    row = { ...row, priceBand: previous.priceBand };
                }
                bySymbolId.set(market.symbolId, row);
            }
        }

        async function fetchSnapshot(): Promise<Proto.MarketOverview[]> {
            const validatedInput = parse(ListMarketOverviewInputSchema, {
                symbolIds: [...symbolIds],
                includeSparklines,
                sparklineIntervals,
            });
            const callOptions = await readyCallOptions(scales);
            const result = await client.listMarketOverview(validatedInput, callOptions);
            return result.markets;
        }

        const stream = snapshotThenStream({
            realtime: this.#realtime,
            channel,
            schema: Proto.MarketOverviewBatchSchema,
            maxBufferedPublications: 2000,
            snapshotErrorLog: "Failed to fetch market overview",
            // retry transient snapshot failures (e.g. 503) so the stream recovers instead of buffering forever.
            snapshotRetry: {
                maxAttempts: Number.POSITIVE_INFINITY,
                delayMs: 1_000,
                maxDelayMs: 8_000,
            },
            fetchSnapshot,
            readPublication: (batch) => batch.markets.filter(matchesSymbol),
            bufferPublicationKey: (market) => market.symbolId,
            // Same rule as applyMarkets: rows can arrive out of order before the snapshot.
            bufferReplaces: (held, next) => held.version === 0n || next.version > held.version,
            applySnapshot: (markets, bufferedMarkets) => {
                const snapshotLastTradeTsNs = new Map<number, bigint>();
                for (const market of markets) {
                    if (!matchesSymbol(market)) continue;
                    snapshotLastTradeTsNs.set(market.symbolId, market.lastTradeTsNs ?? 0n);
                }
                // Unversioned rows (older servers) fall back to the last trade time.
                const freshBufferedMarkets = bufferedMarkets.filter((market) => {
                    const snapshotTsNs = snapshotLastTradeTsNs.get(market.symbolId);
                    return (
                        market.version !== 0n ||
                        snapshotTsNs === undefined ||
                        (market.lastTradeTsNs ?? 0n) >= snapshotTsNs
                    );
                });
                // A refreshed snapshot replaces a held row only with a greater version; markets it
                // leaves out are dropped.
                const held = new Map(bySymbolId);
                bySymbolId.clear();
                applyMarkets(parseMarkets(markets), held);
                applyMarkets(parseMarkets(freshBufferedMarkets));
                emit();
            },
            applyLivePublications: (markets) => {
                applyMarkets(parseMarkets(markets));
                emit();
            },
            onOpen: input.onOpen,
            onClose: input.onClose,
            onError: input.onError,
        });

        function dispose(): void {
            stream.unsubscribe();
        }

        return dispose;
    }
}
