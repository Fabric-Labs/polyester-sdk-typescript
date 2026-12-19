import * as v from "valibot";
import { ValidationError } from "../shared/errors.js";
import {
    PAIR_STATUSES,
    ZIPPER_MEMO_REQUIREMENTS,
    ZIPPER_ROUTE_STATUSES,
} from "../shared/catalog-config.js";
import type { CatalogSnapshot } from "./types.js";
import type { ZippedAssetSupplyCatalogUpdate } from "./zipper-supply.js";

const FiniteNumberSchema = v.pipe(v.number(), v.finite());
const IntegerSchema = v.pipe(FiniteNumberSchema, v.safeInteger());
/** Scales are protocol-bounded to 0..18; a larger one would hang decimal formatting. */
const ScaleSchema = v.pipe(IntegerSchema, v.minValue(0), v.maxValue(18));

const AssetConfigSchema = v.object({
    symbol: v.string(),
    ledgerId: IntegerSchema,
    name: v.string(),
    quantityDisplayDecimals: IntegerSchema,
    quantityScale: ScaleSchema,
    marketDataVolumeScale: v.optional(ScaleSchema),
    includedInEquity: v.optional(v.boolean()),
});

const PairMarketDataConfigSchema = v.object({
    orderbookPriceBuckets: v.array(FiniteNumberSchema),
});

const EnrichedPairConfigSchema = v.object({
    symbolId: IntegerSchema,
    symbol: v.string(),
    baseAsset: AssetConfigSchema,
    quoteAsset: AssetConfigSchema,
    tickSize: v.string(),
    stepSize: v.string(),
    minNotionalQuote: v.string(),
    minQtyBase: v.string(),
    maxLimitQtyBase: v.optional(v.string()),
    maxMarketQtyBase: v.optional(v.string()),
    maxOrderNotionalQuote: v.optional(v.string()),
    maxMarketNotionalQuote: v.optional(v.string()),
    maxOpenOrdersPerPair: v.optional(IntegerSchema),
    priceBand: v.optional(
        v.object({
            lowerBps: IntegerSchema,
            upperBps: IntegerSchema,
            referenceWindowMs: IntegerSchema,
        }),
    ),
    allowBuyFeeFromBase: v.boolean(),
    defaultMarketSlippagePctBuy: FiniteNumberSchema,
    defaultMarketSlippagePctSell: FiniteNumberSchema,
    maxClientRefDriftPct: FiniteNumberSchema,
    baseQuantityScale: v.optional(ScaleSchema),
    quoteQuantityScale: v.optional(ScaleSchema),
    referencePriceScale: v.optional(ScaleSchema),
    marketdata: v.optional(PairMarketDataConfigSchema),
    listingAt: v.nullable(FiniteNumberSchema),
    delistingAt: v.nullable(FiniteNumberSchema),
    status: v.picklist([...PAIR_STATUSES, "unknown"]),
});

const ZipperChainConfigSchema = v.object({
    chainId: IntegerSchema,
    code: v.string(),
    name: v.string(),
    nativeChainId: v.string(),
    nativeCurrencySymbol: v.string(),
    explorerUrl: v.string(),
    icon: v.string(),
    requiredConfirmations: IntegerSchema,
    confirmationTimeSeconds: IntegerSchema,
    isCaseSensitive: v.boolean(),
    minAddressLength: IntegerSchema,
    maxAddressLength: IntegerSchema,
    memoRequirement: v.optional(v.picklist(ZIPPER_MEMO_REQUIREMENTS)),
    memoLabel: v.optional(v.string()),
    memoFormatHint: v.optional(v.string()),
});

const ZipperTokenConfigSchema = v.object({
    address: v.string(),
    decimals: IntegerSchema,
});

const ZipperEnrichedAssetChainSchema = v.object({
    ...ZipperChainConfigSchema.entries,
    zippedAssetId: IntegerSchema,
    isNativeAsset: v.boolean(),
    networkFee: v.optional(v.string()),
    networkFeeTsSec: v.optional(FiniteNumberSchema),
    depositMinAmount: v.optional(v.string()),
    withdrawMinAmount: v.optional(v.string()),
    supply: v.optional(v.string()),
    supplyStatus: v.optional(v.picklist(["unspecified", "available", "stale", "missing"])),
    supplyObservedAt: v.optional(FiniteNumberSchema),
    depositStatus: v.optional(v.picklist(ZIPPER_ROUTE_STATUSES)),
    withdrawalStatus: v.optional(v.picklist(ZIPPER_ROUTE_STATUSES)),
    sourceToken: ZipperTokenConfigSchema,
    zToken: ZipperTokenConfigSchema,
    groupId: v.optional(v.string()),
});

const ZipperEnrichedAssetConfigSchema = v.object({
    asset: v.string(),
    ledgerId: IntegerSchema,
    name: v.string(),
    icon: v.string(),
    quantityScale: ScaleSchema,
    quantityDisplayDecimals: IntegerSchema,
    uAssetId: v.string(),
    chains: v.array(ZipperEnrichedAssetChainSchema),
});

const ZipperChainContractConfigSchema = v.object({
    name: v.string(),
    address: v.string(),
    type: v.string(),
    description: v.string(),
    version: IntegerSchema,
});

export const CatalogSnapshotShapeSchema = v.object({
    source: v.picklist(["api", "snapshot"]),
    tsMs: FiniteNumberSchema,
    version: IntegerSchema,
    market: v.object({
        assets: v.array(AssetConfigSchema),
        pairs: v.array(EnrichedPairConfigSchema),
        maxOpenOrdersTotal: v.optional(IntegerSchema),
        tsSec: v.optional(FiniteNumberSchema),
    }),
    zipper: v.object({
        chains: v.array(ZipperChainConfigSchema),
        assets: v.array(ZipperEnrichedAssetConfigSchema),
        contracts: v.array(ZipperChainContractConfigSchema),
        tsMs: v.optional(FiniteNumberSchema),
    }),
});

const ZippedAssetSupplyCatalogUpdatesSchema = v.array(
    v.object({
        zippedAssetId: IntegerSchema,
        supply: v.string(),
        status: v.optional(v.picklist(["available", "stale"])),
        observedAt: v.optional(FiniteNumberSchema),
    }),
);

const parsedSnapshots = new WeakMap<object, CatalogSnapshot>();

function hasValidRelationships(
    snapshot: v.InferOutput<typeof CatalogSnapshotShapeSchema>,
): boolean {
    const assetSymbols = new Set(snapshot.market.assets.map((asset) => asset.symbol));
    if (
        snapshot.market.pairs.some(
            (pair) =>
                !assetSymbols.has(pair.baseAsset.symbol) ||
                !assetSymbols.has(pair.quoteAsset.symbol),
        )
    ) {
        return false;
    }

    const chainIds = new Set(snapshot.zipper.chains.map((chain) => chain.chainId));
    return snapshot.zipper.assets.every((asset) =>
        asset.chains.every((chain) => chainIds.has(chain.chainId)),
    );
}

const CatalogSnapshotSchema = v.custom<CatalogSnapshot>((value) => {
    const result = v.safeParse(CatalogSnapshotShapeSchema, value);
    return result.success && hasValidRelationships(result.output);
});

/** Parses and caches untrusted SSR or JavaScript input as a catalog snapshot. */
export function parseCatalogSnapshot(value: unknown): CatalogSnapshot {
    if (typeof value !== "object" || value === null) {
        throw new ValidationError("Catalog snapshot is malformed.");
    }

    const cached = parsedSnapshots.get(value);
    if (cached) return cached;

    const result = v.safeParse(CatalogSnapshotSchema, value);
    if (!result.success) {
        throw new ValidationError("Catalog snapshot is malformed.");
    }

    const snapshot: CatalogSnapshot = result.output;
    parsedSnapshots.set(value, snapshot);
    parsedSnapshots.set(snapshot, snapshot);
    return snapshot;
}

/** Caches a snapshot built only from already-parsed parts so later parses skip validation. */
export function markCatalogSnapshotParsed(snapshot: CatalogSnapshot): CatalogSnapshot {
    parsedSnapshots.set(snapshot, snapshot);
    return snapshot;
}

/** Parses supply updates before they can advance a snapshot's version or timestamp. */
export function parseZippedAssetSupplyCatalogUpdates(
    value: unknown,
): readonly ZippedAssetSupplyCatalogUpdate[] {
    const result = v.safeParse(ZippedAssetSupplyCatalogUpdatesSchema, value);
    if (!result.success) {
        throw new ValidationError("Zipper catalog supply updates are malformed.");
    }
    return result.output;
}
