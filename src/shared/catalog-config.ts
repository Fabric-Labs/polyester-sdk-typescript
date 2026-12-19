export type PairMarketDataConfig = {
    orderbookPriceBuckets: number[];
};

export type PairStatus =
    | "enabled"
    | "disabled"
    | "cancel_only"
    | "post_only"
    | "reduce_only"
    | "halted"
    | "unknown";

export const PAIR_STATUSES = [
    "enabled",
    "disabled",
    "cancel_only",
    "post_only",
    "reduce_only",
    "halted",
] as const satisfies readonly PairStatus[];

export interface AssetConfig {
    symbol: string;
    ledgerId: number;
    name: string;
    quantityDisplayDecimals: number;
    quantityScale: number;
    /** Scale for public candle and market-overview base volume. Absent on older snapshots. */
    marketDataVolumeScale?: number;
    /**
     * Whether balances of this asset count toward total equity; `false` still reports them but
     * values them at nothing. Absent means unknown (older servers or snapshots), never `false`.
     */
    includedInEquity?: boolean;
}

export interface PairConfig {
    symbolId: number;
    symbol: string;
    baseAsset: string;
    quoteAsset: string;
    tickSize: string;
    stepSize: string;
    minNotionalQuote: string;
    minQtyBase: string;
    /** Largest limit order quantity in base units; absent when the pair has no maximum. */
    maxLimitQtyBase?: string;
    /** Largest market order quantity in base units; absent when the pair has no maximum. */
    maxMarketQtyBase?: string;
    /** Largest order notional in quote units; absent when the pair has no maximum. */
    maxOrderNotionalQuote?: string;
    /** Largest market order notional in quote units; absent when the pair has no maximum. */
    maxMarketNotionalQuote?: string;
    /** Default resting-order limit for a typical account on this pair. Absent on older snapshots. */
    maxOpenOrdersPerPair?: number;
    /** Price band in basis points around the reference price; absent when the pair has none. */
    priceBand?: { lowerBps: number; upperBps: number; referenceWindowMs: number };
    allowBuyFeeFromBase: boolean;
    defaultMarketSlippagePctBuy: number;
    defaultMarketSlippagePctSell: number;
    maxClientRefDriftPct: number;
    marketdata?: PairMarketDataConfig;
    baseQuantityScale: number;
    quoteQuantityScale: number;
    /** Scale for composite reference candle prices. Absent on older snapshots. */
    referencePriceScale?: number;
    listingAt?: number | null;
    delistingAt?: number | null;
    status: PairStatus;
}

export interface SpotConfig {
    assets: AssetConfig[];
    pairs: PairConfig[];
    /** Default resting-order limit for a typical account across all pairs. Absent on older snapshots. */
    maxOpenOrdersTotal?: number;
    /** Unix seconds when the server built this config. */
    tsSec: number;
}

/**
 * Memo or destination-tag rule for withdrawal destinations and QuickSwap destination, return
 * and refund targets on a network. It does not describe deposit instructions. Treat
 * `"unspecified"` (or an absent value) as unknown: never assume the memo can be omitted.
 */
export type ZipperMemoRequirement = "unspecified" | "required" | "optional" | "not_supported";

export const ZIPPER_MEMO_REQUIREMENTS = [
    "unspecified",
    "required",
    "optional",
    "not_supported",
] as const satisfies readonly ZipperMemoRequirement[];

/**
 * Whether a chain route accepts new deposits or new withdrawals. Requests created before a
 * suspension continue to process. Treat `"unspecified"` (or an absent value) as not available.
 */
export type ZipperRouteStatus = "unspecified" | "normal" | "suspended";

export const ZIPPER_ROUTE_STATUSES = [
    "unspecified",
    "normal",
    "suspended",
] as const satisfies readonly ZipperRouteStatus[];

/**
 * Whether a route's zToken supply is known and current. Only `"available"` and `"stale"` routes
 * carry a `supply`; a `"stale"` one is the last value read and may be out of date, so do not size
 * a withdrawal against it. Treat `"missing"` and `"unspecified"` as unknown, never as zero.
 */
export type ZipperSupplyStatus = "unspecified" | "available" | "stale" | "missing";

export interface ZipperChainConfig {
    chainId: number;
    code: string;
    name: string;
    nativeChainId: string;
    nativeCurrencySymbol: string;
    explorerUrl: string;
    icon: string;
    requiredConfirmations: number;
    confirmationTimeSeconds: number;
    isCaseSensitive: boolean;
    minAddressLength: number;
    maxAddressLength: number;
    /** Memo rule for payout targets on this network. Absent on older snapshots. */
    memoRequirement?: ZipperMemoRequirement;
    /** Display label, such as "Destination tag" or "Memo"; empty when unsupported. Absent on older snapshots. */
    memoLabel?: string;
    /** Display-only format guidance; do not parse it. Empty when none applies. Absent on older snapshots. */
    memoFormatHint?: string;
}

export interface ZipperTokenConfig {
    address: string;
    decimals: number;
}

export interface ZipperAssetChainVariant {
    zippedAssetId: number;
    chainId: number;
    isNativeAsset: boolean;
    networkFee: string;
    networkFeeTsSec: number;
    depositMinAmount: string;
    withdrawMinAmount: string;
    /**
     * zToken supply, set only while `supplyStatus` is `"available"` or `"stale"`. Absent means
     * unknown, never zero.
     */
    supply?: string;
    /** Whether `supply` is known and current. Absent on older snapshots. */
    supplyStatus?: ZipperSupplyStatus;
    /** Epoch ms when `supply` was read; set with it. */
    supplyObservedAt?: number;
    /**
     * Whether the route accepts new deposits. Funds sent while deposits are suspended are
     * delayed, not lost. Absent on older snapshots.
     */
    depositStatus?: ZipperRouteStatus;
    /** Whether the route accepts new withdrawals. Absent on older snapshots. */
    withdrawalStatus?: ZipperRouteStatus;
    sourceToken: ZipperTokenConfig;
    zToken: ZipperTokenConfig;
    /**
     * Zipped asset group of this route, for `chainAnalytics.getZippedAssetSupplyGroup`. Several
     * routes can share a group, and a group ID can change when listings change: read it from
     * here rather than storing it. Absent on older snapshots.
     */
    groupId?: string;
}

export interface ZipperAssetConfig {
    asset: string;
    ledgerId: number;
    name: string;
    icon: string;
    quantityScale: number;
    quantityDisplayDecimals: number;
    variants: ZipperAssetChainVariant[];
    uAssetId: string;
}

export interface ZipperChainContractConfig {
    name: string;
    address: string;
    type: string;
    description: string;
    version: number;
}

export interface DepositWithdrawConfig {
    chains: ZipperChainConfig[];
    assets: ZipperAssetConfig[];
    contracts: ZipperChainContractConfig[];
    tsMs: number;
}
