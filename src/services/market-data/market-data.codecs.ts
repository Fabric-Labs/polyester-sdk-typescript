import { AssetDataSource } from "../../gen/marketdata/v1/asset_info_pb.js";
import * as Proto from "../../gen/marketdata/v1/marketdata_pb.js";
import type { ProtoToOutput } from "../../utils/types.js";

export const SIDE_FILTER_VALUES = ["buy", "sell"] as const;
export type SideFilterValue = (typeof SIDE_FILTER_VALUES)[number];

export const SideFilterCodec = {
    inputToProto: {
        buy: Proto.SideFilter.BUY,
        sell: Proto.SideFilter.SELL,
    } satisfies Record<SideFilterValue, Proto.SideFilter>,
} as const;

export const ASSET_DATA_SOURCE_VALUES = ["coinmarketcap", "polyester"] as const;
/** Who supplied a market value; show "Source: CoinMarketCap" with a `coinmarketcap` one. */
export type AssetDataSourceValue = (typeof ASSET_DATA_SOURCE_VALUES)[number];

export const AssetDataSourceCodec = {
    protoToOutput: {
        [AssetDataSource.SOURCE_UNSPECIFIED]: "unspecified",
        [AssetDataSource.COINMARKETCAP]: "coinmarketcap",
        [AssetDataSource.POLYESTER]: "polyester",
    } satisfies ProtoToOutput<AssetDataSource, AssetDataSourceValue>,
} as const;

export const PairStatusCodec = {
    protoToOutput: {
        [Proto.PairStatus.UNSPECIFIED]: "unknown",
        [Proto.PairStatus.ENABLED]: "enabled",
        [Proto.PairStatus.DISABLED]: "disabled",
        [Proto.PairStatus.CANCEL_ONLY]: "cancel_only",
        [Proto.PairStatus.POST_ONLY]: "post_only",
        [Proto.PairStatus.REDUCE_ONLY]: "reduce_only",
        [Proto.PairStatus.HALTED]: "halted",
    },
} as const;

export const PRICE_BAND_STATE_VALUES = ["active", "off", "empty", "unknown"] as const;
/**
 * `active`: limits apply. `off`: the pair has no band. `empty`: no price lies inside the band, so
 * every order that adds exposure is rejected until it moves. `unknown`: no current band.
 */
export type PriceBandStateValue = (typeof PRICE_BAND_STATE_VALUES)[number];

export const PriceBandStateCodec = {
    protoToOutput: {
        [Proto.PriceBandState.BAND_STATE_UNSPECIFIED]: "unspecified",
        [Proto.PriceBandState.ACTIVE]: "active",
        [Proto.PriceBandState.OFF]: "off",
        [Proto.PriceBandState.EMPTY]: "empty",
        [Proto.PriceBandState.UNKNOWN]: "unknown",
    } satisfies ProtoToOutput<Proto.PriceBandState, PriceBandStateValue>,
} as const;

export const PRICE_BAND_REFERENCE_SOURCE_VALUES = [
    "last_trade",
    "listing_reference",
    "index_price",
] as const;
export type PriceBandReferenceSourceValue = (typeof PRICE_BAND_REFERENCE_SOURCE_VALUES)[number];

export const PriceBandReferenceSourceCodec = {
    protoToOutput: {
        [Proto.PriceBandReferenceSource.REFERENCE_SOURCE_UNSPECIFIED]: "unspecified",
        [Proto.PriceBandReferenceSource.LAST_TRADE]: "last_trade",
        [Proto.PriceBandReferenceSource.LISTING_REFERENCE]: "listing_reference",
        [Proto.PriceBandReferenceSource.INDEX_PRICE]: "index_price",
    } satisfies ProtoToOutput<Proto.PriceBandReferenceSource, PriceBandReferenceSourceValue>,
} as const;

export const AGGRESSOR_SIDE_VALUES = ["buy", "sell", "none"] as const;
/** The side that took liquidity; `none` for an auction print, where neither side did. */
export type AggressorSideValue = (typeof AGGRESSOR_SIDE_VALUES)[number];

export const AggressorSideCodec = {
    protoToOutput: {
        [Proto.MarketTrade_AggressorSide.AGGRESSOR_SIDE_UNSPECIFIED]: "unspecified",
        [Proto.MarketTrade_AggressorSide.BUY]: "buy",
        [Proto.MarketTrade_AggressorSide.SELL]: "sell",
        [Proto.MarketTrade_AggressorSide.NONE]: "none",
    } satisfies ProtoToOutput<Proto.MarketTrade_AggressorSide, AggressorSideValue>,
} as const;

export const MARKET_TRADE_TYPE_VALUES = ["continuous", "auction"] as const;
export type MarketTradeTypeValue = (typeof MARKET_TRADE_TYPE_VALUES)[number];

export const MarketTradeTypeCodec = {
    protoToOutput: {
        [Proto.MarketTrade_TradeType.TRADE_TYPE_UNSPECIFIED]: "unspecified",
        [Proto.MarketTrade_TradeType.CONTINUOUS]: "continuous",
        [Proto.MarketTrade_TradeType.AUCTION]: "auction",
    } satisfies ProtoToOutput<Proto.MarketTrade_TradeType, MarketTradeTypeValue>,
} as const;

export const AUCTION_PHASE_VALUES = ["collecting", "extended", "closed", "unknown"] as const;
/**
 * `collecting`/`extended`: a call auction is collecting orders until `closeTsNs`. `closed`: none
 * is in progress. `unknown`: the state lapsed; never read it as `closed`.
 */
export type AuctionPhaseValue = (typeof AUCTION_PHASE_VALUES)[number];

export const AuctionPhaseCodec = {
    protoToOutput: {
        [Proto.LiveAuction_Phase.PHASE_UNSPECIFIED]: "unspecified",
        [Proto.LiveAuction_Phase.COLLECTING]: "collecting",
        [Proto.LiveAuction_Phase.EXTENDED]: "extended",
        [Proto.LiveAuction_Phase.CLOSED]: "closed",
        [Proto.LiveAuction_Phase.UNKNOWN]: "unknown",
    } satisfies ProtoToOutput<Proto.LiveAuction_Phase, AuctionPhaseValue>,
} as const;

export const AUCTION_IMBALANCE_SIDE_VALUES = ["buy", "sell", "none"] as const;
export type AuctionImbalanceSideValue = (typeof AUCTION_IMBALANCE_SIDE_VALUES)[number];

export const AuctionImbalanceSideCodec = {
    protoToOutput: {
        [Proto.LiveAuction_ImbalanceSide.IMBALANCE_SIDE_UNSPECIFIED]: "unspecified",
        [Proto.LiveAuction_ImbalanceSide.BUY]: "buy",
        [Proto.LiveAuction_ImbalanceSide.SELL]: "sell",
        [Proto.LiveAuction_ImbalanceSide.NONE]: "none",
    } satisfies ProtoToOutput<Proto.LiveAuction_ImbalanceSide, AuctionImbalanceSideValue>,
} as const;
