import * as v from "valibot";
import { SideSchema, SymbolIdInputSchema } from "../shared.js";
import {
    PAIR_STATUSES,
    type AssetConfig,
    type PairConfig,
    type PairMarketDataConfig,
    type PairStatus,
    type SpotConfig,
} from "../../shared/catalog-config.js";
import { parse } from "../../shared/validation.js";
import { tsNsToMs } from "../../utils/time.js";
import { timestampToMs, tsNsToTimestamp } from "../../utils/timestamp.js";
import {
    OptionalTimestampMsSchema,
    TimestampMsSchema,
    optionalUint64DecimalFilterSchema,
} from "../../shared/schemas.js";
import { scaledToDecimalOutput, type SdkScales } from "../../shared/decimal-surface.js";
import { PROTOBUF_UINT32_MAX } from "../../shared/wire-bounds.js";
import { fromU128 } from "../../utils/u128.js";
import { AssetDataSource } from "../../gen/marketdata/v1/asset_info_pb.js";
import type * as Proto from "../../gen/marketdata/v1/marketdata_pb.js";
import { enumLabel } from "../../shared/proto-enum-codec.js";
import {
    AggressorSideCodec,
    AssetDataSourceCodec,
    AuctionImbalanceSideCodec,
    AuctionPhaseCodec,
    MarketTradeTypeCodec,
    PairStatusCodec,
    PriceBandReferenceSourceCodec,
    PriceBandStateCodec,
    SideFilterCodec,
} from "./market-data.codecs.js";

export type { AssetConfig, PairConfig, PairMarketDataConfig, PairStatus, SpotConfig };
export { PAIR_STATUSES };

const MarketTradeFieldsSchema = v.object({
    symbolId: v.number(),
    firstTradeId: v.bigint(),
    lastTradeId: v.bigint(),
    aggressorSide: v.number(),
    tradeType: v.number(),
    priceTicks: v.bigint(),
    qtyScaled: v.bigint(),
    tsNs: v.optional(v.bigint(), 0n),
});

/** Formats a market trade; protobuf-decoded trades can be passed directly, they need no re-validation. */
export function formatMarketTrade(
    scales: SdkScales,
    t: v.InferOutput<typeof MarketTradeFieldsSchema>,
) {
    return {
        symbolId: t.symbolId,
        /** First match ID the print covers, inclusive; equals `lastTradeId` for a single match. */
        firstTradeId: t.firstTradeId.toString(),
        /** Last match ID the print covers, inclusive; identifies the print within its symbol. */
        lastTradeId: t.lastTradeId.toString(),
        /** `none` for an auction print. */
        aggressorSide: enumLabel(AggressorSideCodec.protoToOutput, t.aggressorSide),
        /** `auction` for a call auction's single aggregated print. */
        tradeType: enumLabel(MarketTradeTypeCodec.protoToOutput, t.tradeType),
        qty: scaledToDecimalOutput(t.qtyScaled, scales.baseQty(t.symbolId)),
        price: scaledToDecimalOutput(t.priceTicks, scales.price()),
        tsNs: t.tsNs.toString(),
        tsMs: tsNsToMs(t.tsNs),
    };
}

export function createMarketTradeSchema(scales: SdkScales) {
    return v.pipe(
        MarketTradeFieldsSchema,
        v.transform((t) => formatMarketTrade(scales, t)),
    );
}

export type MarketTrade = v.InferOutput<ReturnType<typeof createMarketTradeSchema>>;

export const GetMarketTradesInputSchema = v.pipe(
    v.strictObject({
        symbolId: SymbolIdInputSchema,
        side: v.optional(SideSchema),
        startTsNs: optionalUint64DecimalFilterSchema("startTsNs"),
        endTsNs: optionalUint64DecimalFilterSchema("endTsNs"),
        limit: v.optional(v.pipe(v.number(), v.integer(), v.gtValue(0), v.maxValue(1_000))),
        pageToken: v.optional(v.pipe(v.string(), v.trim()), ""),
        afterTradeId: optionalUint64DecimalFilterSchema("afterTradeId"),
        throughTradeId: optionalUint64DecimalFilterSchema("throughTradeId"),
    }),
    v.check(
        (input) =>
            input.afterTradeId === undefined ||
            (input.side === undefined &&
                input.startTsNs === undefined &&
                input.endTsNs === undefined &&
                input.pageToken === ""),
        "afterTradeId cannot be combined with side, startTsNs, endTsNs or pageToken",
    ),
    v.transform((input) => ({
        symbolId: input.symbolId,
        side: input.side ? SideFilterCodec.inputToProto[input.side] : undefined,
        startTime: tsNsToTimestamp(input.startTsNs),
        endTime: tsNsToTimestamp(input.endTsNs),
        limit: input.limit,
        pageToken: input.pageToken,
        afterTradeId: input.afterTradeId,
        throughTradeId: input.throughTradeId,
    })),
);

/** Cursor fields of a gap-free `afterTradeId` backfill page. */
export const TradeBackfillSchema = v.object({
    completeThroughTradeId: v.pipe(
        v.bigint(),
        v.transform((value) => value.toString()),
    ),
    nextAfterTradeId: v.pipe(
        v.bigint(),
        v.transform((value) => value.toString()),
    ),
    epochEnds: v.array(
        v.pipe(
            v.object({ epoch: v.bigint(), lastTradeId: v.bigint() }),
            v.transform(({ epoch, lastTradeId }) => ({
                epoch: epoch.toString(),
                lastTradeId: lastTradeId.toString(),
            })),
        ),
    ),
});

export type TradeBackfill = v.InferOutput<typeof TradeBackfillSchema>;

export function createGetMarketTradesInputSchema() {
    return GetMarketTradesInputSchema;
}

export type GetMarketTradesInput = v.InferInput<
    ReturnType<typeof createGetMarketTradesInputSchema>
>;
export type GetMarketTradesRequest = v.InferOutput<
    ReturnType<typeof createGetMarketTradesInputSchema>
>;

/** Integer wire scales are protocol-bounded to 0..18 decimal places. */
const WireScaleSchema = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(18));
const OptionalDecimalLimitSchema = v.optional(v.pipe(v.string(), v.regex(/^\d+(\.\d+)?$/)));
const Uint32Schema = v.pipe(
    v.number(),
    v.integer(),
    v.minValue(0),
    v.maxValue(PROTOBUF_UINT32_MAX),
);

const PriceBandParametersSchema = v.object({
    lowerBps: Uint32Schema,
    upperBps: Uint32Schema,
    referenceWindowMs: Uint32Schema,
});

const OpenOrdersLimitSchema = v.optional(Uint32Schema, 0);

export const AssetConfigSchema = v.pipe(
    v.object({
        /**
         * Asset identifier/symbol, e.g. 'USDT', 'BTC'.
         */
        asset: v.string(),
        /**
         * Internal ledger identifier for settlement systems.
         */
        ledgerId: v.number(),
        /**
         * The friendly display name for the asset (e.g. 'Bitcoin').
         */
        name: v.string(),
        /**
         * UI-only display precision for asset amounts/balances.
         */
        quantityDisplayDecimals: v.number(),
        /**
         * Fixed integer scaling for quantities/amounts in this asset (0..18).
         */
        quantityScale: v.number(),
        /**
         * Integer scale for public candle and market-overview base volume (0..18).
         */
        marketDataVolumeScale: v.optional(WireScaleSchema, 0),
        /**
         * Whether the asset counts toward total equity; absent means unknown, never false.
         */
        includedInEquity: v.optional(v.boolean()),
    }),
    v.transform((a) => ({
        symbol: a.asset,
        ledgerId: a.ledgerId,
        name: a.name,
        quantityDisplayDecimals: a.quantityDisplayDecimals,
        quantityScale: a.quantityScale,
        marketDataVolumeScale: a.marketDataVolumeScale,
        ...(a.includedInEquity === undefined ? {} : { includedInEquity: a.includedInEquity }),
    })),
);

export const PairMarketDataConfigSchema = v.optional(
    v.object({
        /**
         * Available price grouping sizes for the orderbook in quote units.
         * Allows viewing orders bucketed by larger increments (e.g., [0.01, 0.1, 1, 10]).
         */
        orderbookPriceBuckets: v.array(v.number()),
    }),
    {
        orderbookPriceBuckets: [] as number[],
    },
);

function bpsToPercent(bps: number): number {
    return bps / 100;
}

export const PairConfigSchema = v.pipe(
    v.object({
        /**
         * Internal engine symbol id for the pair.
         */
        symbolId: v.number(),
        /**
         * Pair symbol string, e.g. 'BTC-USDT'
         */
        symbol: v.string(),
        /**
         * Base asset symbol, e.g. 'BTC'
         */
        baseAsset: v.string(),
        /**
         * Quote asset symbol, e.g. 'USDT'
         */
        quoteAsset: v.string(),
        /**
         * (e.g., "0.01") - The smallest price increment allowed. If tick size is 0.01, you can price at $100.00, $100.01, $100.02... but NOT $100.005.
         */
        tickSize: v.string(),
        /**
         * (e.g., "0.0001") - The smallest quantity increment allowed. If step size is 0.0001, you can order 100.0000, 100.0001, 100.0002... but NOT 100.00005.
         */
        stepSize: v.string(),
        /**
         * (e.g., "1") - Minimum order value in quote currency. If it's "1" and quote is USD, your order must be worth at least $1. So you can't buy $0.50 worth of something.
         */
        minNotionalQuote: v.string(),
        /**
         * Minimum quantity you can order in base currency terms. If it's "0.001" for BTC, smallest order is 0.001 BTC.
         */
        minQtyBase: v.string(),
        /**
         * Largest quantity of one limit order in base units. A replace is checked on its
         * new total less the filled quantity. Absent when the pair has no maximum.
         */
        maxLimitQtyBase: OptionalDecimalLimitSchema,
        /**
         * Largest quantity of one market order in base units, after converting a
         * quote-sized order to base. Absent when the pair has no maximum.
         */
        maxMarketQtyBase: OptionalDecimalLimitSchema,
        /**
         * Largest notional of one order in quote units: quantity times limit price, or
         * times protection price for a market order. Absent when the pair has no maximum.
         */
        maxOrderNotionalQuote: OptionalDecimalLimitSchema,
        /**
         * Largest notional of one market order in quote units, compared exactly with no
         * rounding. A buy is valued at its protection price and a sell at its reference
         * price (the touch or the client's reference price), before slippage. An order
         * above it is rejected with `MAX_NOTIONAL`. Absent when the pair has no maximum.
         */
        maxMarketNotionalQuote: OptionalDecimalLimitSchema,
        /**
         * Default resting-order limit (GTC and GTD) for a typical account on this pair.
         * An account may have a lower limit of its own.
         */
        maxOpenOrdersPerPair: OpenOrdersLimitSchema,
        /**
         * How far from the reference price (the last trade, or the index when they diverge
         * by more than the band) an order may be priced or trade, in basis points. A buy limit
         * above `reference × (1 + upperBps / 10000)` rounded down to the tick, or a sell limit
         * below `reference × (1 − lowerBps / 10000)` rounded up, is rejected with
         * `PRICE_BAND_VIOLATION`; a market order trades up to the limit and its remainder is
         * canceled with `price_band`. The reference stays fixed for `referenceWindowMs` (zero
         * moves it with every order). Absent when the pair has no band.
         */
        priceBand: v.optional(PriceBandParametersSchema),

        /**
         * Controls whether trading fee can be deducted from what you receive when buying.
         * Example
         * - You buy 1 ETH, fee is 0.1%
         * - if `true`, you receive 0.999 ETH (fee taken from ETH you're getting)
         * - if `false`, you receive 1 ETH, but you pay the fee separately in the quote currency (e.g., extra USDT)
         */
        allowBuyFeeFromBase: v.boolean(),
        /**
         * Default market slippage for buy orders in basis points from proto.
         */
        defaultMarketSlippageBpsBuy: v.optional(v.number(), 0),
        /**
         * Default market slippage for sell orders in basis points from proto.
         */
        defaultMarketSlippageBpsSell: v.optional(v.number(), 0),
        /**
         * Maximum server/client reference-price drift in basis points from proto.
         */
        maxClientRefDriftBps: v.optional(v.number(), 0),

        /**
         * Market-data configuration for this pair (orderbook bucket sizes, depths).
         */
        marketdata: v.optional(PairMarketDataConfigSchema),
        /**
         * Base asset quantity scale copied from AssetConfig.quantityScale.
         */
        baseQuantityScale: v.number(),
        /**
         * Quote asset quantity scale copied from AssetConfig.quantityScale.
         */
        quoteQuantityScale: v.number(),
        /**
         * Integer scale for composite reference prices in candle responses (0..18).
         * Primary market and execution prices use the fixed scale 9.
         */
        referencePriceScale: v.optional(WireScaleSchema, 0),
        /**
         * Optional scheduled listing timestamp (UTC).
         */
        listingAt: v.pipe(v.optional(v.unknown()), v.transform(timestampToMs)),
        /**
         * Optional scheduled delisting timestamp (UTC).
         */
        delistingAt: v.pipe(v.optional(v.unknown()), v.transform(timestampToMs)),
        /**
         * Operational status of the pair.
         */
        status: v.pipe(
            v.number(),
            v.transform(
                (status): PairStatus =>
                    PairStatusCodec.protoToOutput[
                        status as keyof typeof PairStatusCodec.protoToOutput
                    ] ?? "unknown",
            ),
        ),
    }),
    v.transform(
        ({
            defaultMarketSlippageBpsBuy,
            defaultMarketSlippageBpsSell,
            maxClientRefDriftBps,
            ...pair
        }) => ({
            ...pair,
            defaultMarketSlippagePctBuy: bpsToPercent(defaultMarketSlippageBpsBuy),
            defaultMarketSlippagePctSell: bpsToPercent(defaultMarketSlippageBpsSell),
            maxClientRefDriftPct: bpsToPercent(maxClientRefDriftBps),
        }),
    ),
);

export const SpotConfigSchema = v.object({
    assets: v.array(AssetConfigSchema),
    pairs: v.array(PairConfigSchema),
    /**
     * Default resting-order limit (GTC and GTD) for a typical account across all pairs.
     * An account may have a lower limit of its own.
     */
    maxOpenOrdersTotal: OpenOrdersLimitSchema,
    /** Unix seconds when the server built this config. */
    tsSec: v.pipe(
        v.bigint(),
        v.transform((v) => Number(v)),
    ),
});

export const ListAssetInfoInputSchema = v.strictObject({
    /** Ledger asset IDs to read, at most 1000; omit or empty for every asset with saved info. */
    assetIds: v.optional(
        v.pipe(
            v.array(
                v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(PROTOBUF_UINT32_MAX)),
            ),
            v.maxLength(1000, "At most 1000 asset IDs are allowed."),
        ),
        [],
    ),
});

export type ListAssetInfoInput = v.InferInput<typeof ListAssetInfoInputSchema>;

const AssetEditorialInfoSchema = v.pipe(
    v.optional(
        v.object({
            description: v.optional(v.string(), ""),
            websiteUrl: v.optional(v.string(), ""),
            whitepaperUrl: v.optional(v.string(), ""),
            explorerUrls: v.optional(v.array(v.string()), []),
            xUrl: v.optional(v.string(), ""),
            telegramUrl: v.optional(v.string(), ""),
            discordUrl: v.optional(v.string(), ""),
            githubUrl: v.optional(v.string(), ""),
            issueDate: v.optional(v.string(), ""),
            issuePrice: v.optional(v.object({ amount: v.string(), currency: v.string() })),
        }),
        {},
    ),
    v.transform(({ issueDate, issuePrice, ...editorial }) => ({
        ...editorial,
        /** Launch calendar date as `YYYY-MM-DD`; null when unknown. */
        issueDate: issueDate || null,
        /** Launch price as a decimal string in US dollars, zero included; null when unknown. */
        issuePrice: issuePrice
            ? { amount: issuePrice.amount, currency: issuePrice.currency }
            : null,
    })),
);

const AssetDataSourceSchema = v.pipe(
    v.number(),
    v.integer(),
    v.check(
        (source) => source !== AssetDataSource.SOURCE_UNSPECIFIED,
        "Asset market stat source must be specified",
    ),
    v.transform((source) => enumLabel(AssetDataSourceCodec.protoToOutput, source)),
);

const AssetMarketDecimalSchema = v.pipe(
    v.string(),
    v.maxLength(64, "Asset market stat value must be at most 64 characters"),
    v.regex(/^\d+(\.\d+)?$/, "Asset market stat value must be a nonnegative decimal string"),
);

const AssetMarketRankValueSchema = v.pipe(
    v.string(),
    v.maxLength(64, "Asset market rank must be at most 64 characters"),
    v.regex(/^[1-9]\d*$/, "Asset market rank must be a positive integer string"),
);

/** A market value as a nonnegative decimal string; keep it exact, not a float. */
const AssetMarketValueSchema = v.object({
    value: AssetMarketDecimalSchema,
    source: AssetDataSourceSchema,
    /** Epoch ms the source last observed or set the value; show it with the value. */
    asOf: TimestampMsSchema,
});

const AssetMarketRankSchema = v.object({
    value: AssetMarketRankValueSchema,
    source: AssetDataSourceSchema,
    /** Epoch ms the source last observed or set the value; show it with the value. */
    asOf: TimestampMsSchema,
});

const AssetMarketFlagSchema = v.object({
    source: AssetDataSourceSchema,
    /** Epoch ms the source last observed the fact. */
    asOf: TimestampMsSchema,
});

/** Market datapoints; each is null when unknown. */
const AssetMarketStatsSchema = v.pipe(
    v.object({
        circulatingSupply: v.optional(AssetMarketValueSchema),
        totalSupply: v.optional(AssetMarketValueSchema),
        maxSupply: v.optional(AssetMarketValueSchema),
        maxSupplyUnlimited: v.optional(AssetMarketFlagSchema),
        marketCapUsd: v.optional(AssetMarketValueSchema),
        fullyDilutedMarketCapUsd: v.optional(AssetMarketValueSchema),
        rank: v.optional(AssetMarketRankSchema),
    }),
    v.transform((stats) => ({
        /** Coins circulating in public hands, in asset units. */
        circulatingSupply: stats.circulatingSupply ?? null,
        /** Coins in existence, minus any verifiably burned, in asset units. */
        totalSupply: stats.totalSupply ?? null,
        /** Most coins that will ever exist; null when unknown or `maxSupplyUnlimited` is set. */
        maxSupply: stats.maxSupply ?? null,
        /** Set when the source reports no maximum supply. */
        maxSupplyUnlimited: stats.maxSupplyUnlimited ?? null,
        /** Price times circulating supply, in US dollars. */
        marketCapUsd: stats.marketCapUsd ?? null,
        /** Price times maximum supply (total supply when none), in US dollars. */
        fullyDilutedMarketCapUsd: stats.fullyDilutedMarketCapUsd ?? null,
        /** Market cap rank as a positive integer string; 1 is the largest. */
        rank: stats.rank ?? null,
    })),
);

/**
 * Information about one asset. Text is plain text and links are HTTPS; an empty string or list
 * means unknown and can be hidden.
 */
export const AssetInfoSchema = v.pipe(
    v.object({
        assetId: v.number(),
        editorial: AssetEditorialInfoSchema,
        editorialUpdatedAt: OptionalTimestampMsSchema,
        marketStats: v.optional(AssetMarketStatsSchema),
    }),
    v.transform(({ editorialUpdatedAt, marketStats, ...info }) => ({
        ...info,
        /** Epoch milliseconds of the last editorial change; null when never edited. */
        editorialUpdatedAt: editorialUpdatedAt ?? null,
        /** Market datapoints; null when the asset has none. */
        marketStats: marketStats ?? null,
    })),
);

export type AssetInfo = v.InferOutput<typeof AssetInfoSchema>;
export type AssetEditorialInfo = AssetInfo["editorial"];
export type AssetMarketStats = NonNullable<AssetInfo["marketStats"]>;
export type AssetMarketValue = NonNullable<AssetMarketStats["marketCapUsd"]>;

export const GetPriceBandInputSchema = v.strictObject({ symbolId: SymbolIdInputSchema });
export type GetPriceBandInput = v.InferInput<typeof GetPriceBandInputSchema>;

/** Newer by `epoch`, then `updateId`, then `asOfTsNs`; at an equal one, `unknown` replaces a band. */
export function isNewerBand(band: LivePriceBand, than: LivePriceBand): boolean {
    for (const key of ["epoch", "updateId", "asOfTsNs"] as const) {
        const d = BigInt(band[key]) - BigInt(than[key]);
        if (d !== 0n) return d > 0n;
    }
    return band.state === "unknown" && than.state !== "unknown";
}

/** Formats a live price band; prices are decimal strings and absent ones `null`, never `"0"`. */
export function formatLivePriceBand(scales: SdkScales, b: Proto.LivePriceBand) {
    const price = (ticks: bigint | undefined) =>
        ticks === undefined ? null : scaledToDecimalOutput(ticks, scales.price());
    return {
        symbolId: b.symbolId,
        state: enumLabel(PriceBandStateCodec.protoToOutput, b.state),
        /** Present when `state` is `active` or `empty`. */
        referencePrice: price(b.referencePriceTicks),
        referenceSource: enumLabel(PriceBandReferenceSourceCodec.protoToOutput, b.referenceSource),
        /** Highest buy limit price admitted, inclusive; present only when `active`. */
        maxBuyPrice: price(b.maxBuyPriceTicks),
        /** Lowest sell limit price admitted, inclusive; present only when `active`. */
        minSellPrice: price(b.minSellPriceTicks),
        /** Lowest buy limit price admitted; null when any buy below `maxBuyPrice` is. */
        minBuyPrice: price(b.minBuyPriceTicks),
        /** Highest sell limit price admitted; null when any sell above `minSellPrice` is. */
        maxSellPrice: price(b.maxSellPriceTicks),
        updatedAtMs: tsNsToMs(b.updatedTsNs),
        /** From then on, the next order operation on the pair may move the reference price. */
        reanchorEligibleAtMs:
            b.reanchorEligibleTsNs === undefined ? null : tsNsToMs(b.reanchorEligibleTsNs),
        /** A trade newer than the reference is waiting to become the reference. */
        reanchorPending: b.reanchorPending,
        /** The band's settings, as in `getSpotConfig`; the limits above are authoritative. */
        parameters: b.parameters ? parse(PriceBandParametersSchema, b.parameters) : null,
        /** Newest band wins: compare `epoch`, then `updateId` within one epoch, then `asOfTsNs`. */
        epoch: b.epoch.toString(),
        updateId: b.updateId.toString(),
        asOfTsNs: b.asOfTsNs.toString(),
        /**
         * Treat the band as unknown after this and read it again. It is the server's time: a
         * device clock that runs ahead makes every band look expired, and `subscribePriceBand`
         * expires bands without it.
         */
        validUntilMs: tsNsToMs(b.validUntilTsNs),
    };
}

export type LivePriceBand = ReturnType<typeof formatLivePriceBand>;

export const GetAuctionInputSchema = v.strictObject({ symbolId: SymbolIdInputSchema });
export type GetAuctionInput = v.InferInput<typeof GetAuctionInputSchema>;

export function formatLiveAuction(scales: SdkScales, a: Proto.LiveAuction) {
    const qty = (u: Proto.LiveAuction["executableQtyScaled"]) =>
        scaledToDecimalOutput(fromU128(u), scales.baseQty(a.symbolId));
    return {
        symbolId: a.symbolId,
        phase: enumLabel(AuctionPhaseCodec.protoToOutput, a.phase),
        /** When the auction closes and matches; moves later when it is extended. Set only while `collecting` or `extended`. */
        closeAtMs: a.closeTsNs === undefined ? null : tsNsToMs(a.closeTsNs),
        /** Advisory price the auction would match at now; null when no price clears. */
        indicativePrice:
            a.indicativePriceTicks === undefined
                ? null
                : scaledToDecimalOutput(a.indicativePriceTicks, scales.price()),
        /** Base quantity that would match at `indicativePrice`. */
        executableQty: qty(a.executableQtyScaled),
        /** Base quantity on `imbalanceSide` that would stay unmatched. */
        imbalanceQty: qty(a.imbalanceQtyScaled),
        imbalanceSide: enumLabel(AuctionImbalanceSideCodec.protoToOutput, a.imbalanceSide),
        /** Newest state wins: compare `epoch`, then `updateId` within one epoch, then `asOfTsNs`. */
        epoch: a.epoch.toString(),
        updateId: a.updateId.toString(),
        asOfTsNs: a.asOfTsNs.toString(),
        /**
         * Treat the state as unknown, not `closed`, after this and read it again. It is the
         * server's time: a device clock that runs ahead makes every state look expired, and
         * `subscribeAuction` expires states without it.
         */
        validUntilMs: tsNsToMs(a.validUntilTsNs),
    };
}

export type LiveAuction = ReturnType<typeof formatLiveAuction>;

/** Whether a state is a reset: the pair has no call auction on record. */
export function isAuctionReset(auction: LiveAuction): boolean {
    return auction.epoch === "0" && auction.updateId === "0";
}

/**
 * Newer by `epoch`, then `updateId`, then `asOfTsNs`; at an equal one, `unknown` replaces a state.
 * A reset (`epoch` and `updateId` both 0) is newer than any state confirmed before its
 * `asOfTsNs`, and every other state is newer than a reset. `epoch` can restart at a reset, so
 * drop states confirmed before the last one first.
 */
export function isNewerAuction(auction: LiveAuction, than: LiveAuction): boolean {
    const keys = isAuctionReset(auction)
        ? (["asOfTsNs"] as const)
        : (["epoch", "updateId", "asOfTsNs"] as const);
    for (const key of keys) {
        const d = BigInt(auction[key]) - BigInt(than[key]);
        if (d !== 0n) return d > 0n;
    }
    return auction.phase === "unknown" && than.phase !== "unknown";
}
