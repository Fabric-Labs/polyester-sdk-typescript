import * as SwapPurposeProto from "../../gen/polyester/type/v1/swap_purpose_pb.js";
import * as Proto from "../../gen/swap/v1/swap_pb.js";
import type { ProtoToOutput } from "../../utils/types.js";

export const SWAP_STATUS_VALUES = [
    "executing",
    "completed",
    "partially_completed",
    "failed",
    "reconciling",
    "canceling",
    "canceled",
] as const;
/**
 * `executing` places, fills and settles orders; `reconciling` is establishing an order's outcome
 * (balances already show settled fills); `canceling` stops starting new slices or first-leg orders
 * while finishing what was already placed. `completed`, `partially_completed`, `failed` and
 * `canceled` are terminal: anything not traded stays on the account.
 */
export type SwapStatus = (typeof SWAP_STATUS_VALUES)[number];

export const SWAP_REASON_VALUES = [
    "insufficient_balance",
    "price_protection",
    "market_unavailable",
    "order_size_out_of_range",
    "rate_limited",
    "order_rejected",
    "expired",
    "minimum_not_met",
    "max_order_quantity",
    "intermediate_below_minimum",
    "user_canceled",
    "spot_trading_not_permitted",
    "price_band_violation",
] as const;
/**
 * Why a `partially_completed`, `failed` or `canceled` swap did not trade its whole amount.
 * `intermediate_below_minimum`: on a two-leg route, intermediate asset below the second market's
 * minimum order stays on the account (`intermediateRemainder`).
 * `price_band_violation`: the market's price band kept the order from trading; the band can move
 * between the quote and placement. Distinct from a depth failure (`price_protection`).
 */
export type SwapReason = (typeof SWAP_REASON_VALUES)[number];

export const SWAP_ORDER_STATUS_VALUES = [
    "placing",
    "placed",
    "refused",
    "not_placed",
    "unconfirmed",
] as const;
export type SwapOrderStatus = (typeof SWAP_ORDER_STATUS_VALUES)[number];

export const SWAP_SLICE_STATE_VALUES = [
    "planned",
    "executing",
    "traded",
    "partly_traded",
    "skipped",
    "failed",
] as const;
/**
 * `planned` and `executing` are pending; `traded` traded in full, `partly_traded` left an order
 * partly unfilled or intermediate unconverted, `skipped` and `failed` traded no input.
 */
export type SwapSliceState = (typeof SWAP_SLICE_STATE_VALUES)[number];

export const SWAP_SLICE_REASON_VALUES = [
    "slot_missed",
    "deadline_reached",
    "market_closed",
    "below_minimum",
    "above_maximum",
    "protection_not_met",
    "refused",
    "insufficient_liquidity",
    "execution_ended",
    "canceled",
] as const;
/** Why a final TWAP slice did not trade in full, or why its intermediate asset was carried. */
export type SwapSliceReason = (typeof SWAP_SLICE_REASON_VALUES)[number];

/** Swap API error code on a rejected call's `detail` (service `swap`), e.g. `QUOTE_EXPIRED`. */
export type SwapErrorCode = keyof typeof Proto.ErrorCode;

export const SWAP_PURPOSE_VALUES = ["user", "yield_routing", "emergency_fund_disposal"] as const;
/**
 * Activity that owns a swap. `user` covers swaps placed for the account, including automatic
 * withdrawal conversions; `yield_routing` and `emergency_fund_disposal` are read-only and
 * cannot be canceled. Older swaps with no purpose field decode as `"unspecified"` and represent
 * `"user"`.
 */
export type SwapPurpose = (typeof SWAP_PURPOSE_VALUES)[number];

export const SwapStatusCodec = {
    protoToOutput: {
        [Proto.SwapStatus.STATUS_UNSPECIFIED]: "unspecified",
        [Proto.SwapStatus.EXECUTING]: "executing",
        [Proto.SwapStatus.COMPLETED]: "completed",
        [Proto.SwapStatus.PARTIALLY_COMPLETED]: "partially_completed",
        [Proto.SwapStatus.FAILED]: "failed",
        [Proto.SwapStatus.RECONCILING]: "reconciling",
        [Proto.SwapStatus.CANCELING]: "canceling",
        [Proto.SwapStatus.CANCELED]: "canceled",
    } satisfies ProtoToOutput<Proto.SwapStatus, SwapStatus>,
} as const;

export const SwapReasonCodec = {
    protoToOutput: {
        [Proto.SwapReason.REASON_UNSPECIFIED]: "unspecified",
        [Proto.SwapReason.INSUFFICIENT_BALANCE]: "insufficient_balance",
        [Proto.SwapReason.PRICE_PROTECTION]: "price_protection",
        [Proto.SwapReason.MARKET_UNAVAILABLE]: "market_unavailable",
        [Proto.SwapReason.ORDER_SIZE_OUT_OF_RANGE]: "order_size_out_of_range",
        [Proto.SwapReason.RATE_LIMITED]: "rate_limited",
        [Proto.SwapReason.ORDER_REJECTED]: "order_rejected",
        [Proto.SwapReason.EXPIRED]: "expired",
        [Proto.SwapReason.MINIMUM_NOT_MET]: "minimum_not_met",
        [Proto.SwapReason.MAX_ORDER_QUANTITY]: "max_order_quantity",
        [Proto.SwapReason.INTERMEDIATE_BELOW_MINIMUM]: "intermediate_below_minimum",
        [Proto.SwapReason.USER_CANCELED]: "user_canceled",
        [Proto.SwapReason.SPOT_TRADING_NOT_PERMITTED]: "spot_trading_not_permitted",
        [Proto.SwapReason.PRICE_BAND_VIOLATION]: "price_band_violation",
    } satisfies ProtoToOutput<Proto.SwapReason, SwapReason>,
} as const;

export const SwapOrderStatusCodec = {
    protoToOutput: {
        [Proto.SwapOrderStatus.ORDER_STATUS_UNSPECIFIED]: "unspecified",
        [Proto.SwapOrderStatus.PLACING]: "placing",
        [Proto.SwapOrderStatus.PLACED]: "placed",
        [Proto.SwapOrderStatus.REFUSED]: "refused",
        [Proto.SwapOrderStatus.NOT_PLACED]: "not_placed",
        [Proto.SwapOrderStatus.UNCONFIRMED]: "unconfirmed",
    } satisfies ProtoToOutput<Proto.SwapOrderStatus, SwapOrderStatus>,
} as const;

export const SwapSliceStateCodec = {
    protoToOutput: {
        [Proto.SwapSlice_State.STATE_UNSPECIFIED]: "unspecified",
        [Proto.SwapSlice_State.PLANNED]: "planned",
        [Proto.SwapSlice_State.EXECUTING]: "executing",
        [Proto.SwapSlice_State.TRADED]: "traded",
        [Proto.SwapSlice_State.PARTLY_TRADED]: "partly_traded",
        [Proto.SwapSlice_State.SKIPPED]: "skipped",
        [Proto.SwapSlice_State.FAILED]: "failed",
    } satisfies ProtoToOutput<Proto.SwapSlice_State, SwapSliceState>,
} as const;

export const SwapSliceReasonCodec = {
    protoToOutput: {
        [Proto.SwapSlice_Reason.SLICE_REASON_UNSPECIFIED]: "unspecified",
        [Proto.SwapSlice_Reason.SLOT_MISSED]: "slot_missed",
        [Proto.SwapSlice_Reason.DEADLINE_REACHED]: "deadline_reached",
        [Proto.SwapSlice_Reason.MARKET_CLOSED]: "market_closed",
        [Proto.SwapSlice_Reason.BELOW_MINIMUM]: "below_minimum",
        [Proto.SwapSlice_Reason.ABOVE_MAXIMUM]: "above_maximum",
        [Proto.SwapSlice_Reason.PROTECTION_NOT_MET]: "protection_not_met",
        [Proto.SwapSlice_Reason.REFUSED]: "refused",
        [Proto.SwapSlice_Reason.INSUFFICIENT_LIQUIDITY]: "insufficient_liquidity",
        [Proto.SwapSlice_Reason.EXECUTION_ENDED]: "execution_ended",
        [Proto.SwapSlice_Reason.CANCELED]: "canceled",
    } satisfies ProtoToOutput<Proto.SwapSlice_Reason, SwapSliceReason>,
} as const;

export const SwapSideCodec = {
    protoToOutput: {
        [Proto.Side.SIDE_UNSPECIFIED]: "unspecified",
        [Proto.Side.BUY]: "buy",
        [Proto.Side.SELL]: "sell",
    } satisfies ProtoToOutput<Proto.Side, "buy" | "sell">,
} as const;

export const SwapPurposeCodec = {
    protoToOutput: {
        [SwapPurposeProto.SwapPurpose.UNSPECIFIED]: "unspecified",
        [SwapPurposeProto.SwapPurpose.USER]: "user",
        [SwapPurposeProto.SwapPurpose.YIELD_ROUTING]: "yield_routing",
        [SwapPurposeProto.SwapPurpose.EMERGENCY_FUND_DISPOSAL]: "emergency_fund_disposal",
    } satisfies ProtoToOutput<SwapPurposeProto.SwapPurpose, SwapPurpose>,
} as const;
