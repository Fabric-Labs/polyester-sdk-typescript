import * as Proto from "../../gen/triggers/v1/triggers_pb.js";
import * as ProtoOrders from "../../gen/orders/v1/orders_pb.js";
import type { InputToProto, ProtoToOutput } from "../../utils/types.js";
export {
    FEE_ASSET_VALUES,
    FeeAssetCodec,
    type FeeAssetValue,
    ORDER_SIDE_VALUES as TRIGGER_SIDE_VALUES,
    ORDER_TYPE_VALUES,
    OrderSideCodec as TriggerSideCodec,
    type OrderSideValue as TriggerSideValue,
    OrderTypeCodec,
    type OrderTypeValue,
    SELF_TRADE_PREVENTION_MODE_VALUES,
    SelfTradePreventionModeCodec,
    type SelfTradePreventionModeValue,
    TIME_IN_FORCE_OUTPUT_VALUES,
    TIME_IN_FORCE_VALUES,
    TimeInForceCodec,
    type TimeInForceOutputValue,
    type TimeInForceValue,
    TRIGGER_PRICE_SOURCE_VALUES,
    TriggerPriceSourceCodec,
    type TriggerPriceSourceValue,
} from "../orders/order-enums.codecs.js";

export const TRIGGER_TYPE_VALUES = [
    "stop_loss",
    "take_profit",
    "trailing_stop",
    "twap",
    "ladder",
    "pov",
] as const;
export type TriggerTypeValue = (typeof TRIGGER_TYPE_VALUES)[number];

export const TRIGGER_TYPE_LABEL_VALUES = TRIGGER_TYPE_VALUES;
export type TriggerTypeLabelValue = (typeof TRIGGER_TYPE_LABEL_VALUES)[number];

export const TRIGGER_STATUS_FILTER_VALUES = [
    "created",
    "armed",
    "running",
    "completed",
    "canceled",
    "failed",
    "paused",
] as const;
export type TriggerStatusFilterValue = (typeof TRIGGER_STATUS_FILTER_VALUES)[number];

export const TRIGGER_STATUS_LABEL_VALUES = TRIGGER_STATUS_FILTER_VALUES;
export type TriggerStatusLabelValue = (typeof TRIGGER_STATUS_LABEL_VALUES)[number];

export const TRIGGER_EVENT_TYPE_VALUES = [
    "fired",
    "canceled",
    "updated",
    "failed",
    "activated",
    "armed",
    "fire_refused",
    "exit_modified",
] as const;
export type TriggerEventTypeValue = (typeof TRIGGER_EVENT_TYPE_VALUES)[number];

export const TRIGGER_EVENT_TYPE_LABEL_VALUES = TRIGGER_EVENT_TYPE_VALUES;
export type TriggerEventTypeLabelValue = (typeof TRIGGER_EVENT_TYPE_LABEL_VALUES)[number];

export const TRIGGER_CANCEL_REASON_LABEL_VALUES = [
    "user_request",
    "oco",
    "parent_canceled_no_fill",
    "self_trade_prevention",
    "account_repair",
    "pair_drain_trigger",
    "pair_drain_twap",
    "pair_drain_ladder",
    "pair_drain_attached_leg",
    "expired",
    "pair_drain_pov",
    "market_halted",
    "cancel_all",
    "liquidation",
    "missing_reason_code",
    "internal_error",
] as const;
export type TriggerCancelReasonLabelValue = (typeof TRIGGER_CANCEL_REASON_LABEL_VALUES)[number];

export const TRIGGER_FAILURE_REASON_LABEL_VALUES = [
    "insufficient_funds",
    "unknown_symbol",
    "bad_price",
    "bad_qty",
    "min_notional",
    "qty_step_size",
    "conflict_duplicate_client_order_id",
    "unavailable",
    "fee_asset_not_allowed",
    "pair_disabled",
    "order_unknown",
    "internal_error",
    "policy_market_deny",
    "policy_max_notional",
    "policy_trading_halted",
    "policy_spot_trade_deny",
    "price_tick_size",
    "min_qty",
    "policy_max_open_orders",
    "modification_requires_replace",
    "conflict_idempotency_key_reuse",
    "market_price_unavailable",
    "trigger_price_invalid",
    "trigger_price_source_unsupported",
    "trailing_distance_invalid",
    "max_slippage_invalid",
    "pair_cancel_only",
    "pair_post_only",
    "pair_reduce_only",
    "risk_limit",
    "market_halted",
    "account_unknown",
    "post_only_cross",
    "reduce_only_blocked",
    "price_band_violation",
    "market_cap_violation",
    "empty_book",
    "fok_insufficient_liquidity",
    "order_already_terminal",
    "stale_quote",
    "quote_size_too_small",
    "rate_limit_exceeded",
    "max_qty",
    "max_notional",
    "invalid_order_id",
    "child_qty_raise_not_allowed",
    "settlement_backlogged",
    "attached_legs_exceeded",
    "fee_asset_invalid",
    "fee_ceiling_invalid",
    "unsupported_field_set",
    "trigger_fire_limit_reached",
    "condition_flags_invalid",
    "condition_parameter_set",
    "twap_capacity_reached",
    "child_order_inconsistent",
    "index_price_unavailable",
    "trigger_stopping",
    "price_level_quantity_limit",
    "market_quote_stale",
    "market_quote_unhealthy",
    "invalid_time_in_force",
    "duplicate_order_id",
    "max_open_orders_total",
    "stp_mode_not_allowed",
    "pair_backlogged",
    "price_levels_exhausted",
    "client_order_ids_exhausted",
    "order_id_conflict",
    "invalid_side",
    "invalid_order_type",
    "invalid_stp_mode",
    "invalid_order_flags",
    "order_sequence_exhausted",
    "fee_schedule_unavailable",
    "policy_unavailable",
    "new_account_capacity_reached",
    "trigger_type_not_supported",
    "trigger_direction_invalid",
    "trigger_qty_invalid",
    "account_routing_invalid",
    "client_trigger_id_invalid",
    "slippage_ticks_invalid",
    "slippage_bps_invalid",
    "trigger_capacity_reached",
    "limit_child_slippage_set",
    "slippage_bounds_conflict",
    "twap_interval_invalid",
    "ladder_range_too_narrow",
    "ladder_levels_invalid",
    "order_limits_unavailable",
    "order_type_not_allowed_in_auction",
    "post_only_not_allowed_in_auction",
    "account_repairing",
    "trigger_would_trigger_immediately",
    "max_open_orders_per_pair",
    "self_trade_prevented",
    "pov_rate_invalid",
    "pov_duration_invalid",
    "leg_child_limit",
    "cell_book_full",
    "twap_size_variance_invalid",
    "insufficient_margin",
    "index_price_stale",
    "lending_pool_unavailable",
    "account_liquidating",
    "capital_view_unavailable",
    "exit_price_out_of_bounds",
    "exit_margin_insufficient",
] as const;
export type TriggerFailureReasonLabelValue = (typeof TRIGGER_FAILURE_REASON_LABEL_VALUES)[number];

export const TRIGGER_DIRECTION_VALUES = ["above", "below"] as const;
export type TriggerDirectionValue = (typeof TRIGGER_DIRECTION_VALUES)[number];

export const LADDER_DISTRIBUTION_VALUES = [
    "even",
    "linear_increasing",
    "linear_decreasing",
    "exponential",
    "custom",
] as const;
/** How a ladder splits its quantity over its levels, in ascending price order. */
export type LadderDistributionValue = (typeof LADDER_DISTRIBUTION_VALUES)[number];

export const LADDER_OUTCOME_VALUES = [
    "all_admitted",
    "mixed_rejections",
    "all_children_rejected",
] as const;
/** How an ended ladder's child orders were placed. */
export type LadderOutcomeValue = (typeof LADDER_OUTCOME_VALUES)[number];

export const TriggerTypeCodec = {
    inputToProto: {
        stop_loss: Proto.TriggerType.STOP_LOSS,
        take_profit: Proto.TriggerType.TAKE_PROFIT,
        trailing_stop: Proto.TriggerType.TRAILING_STOP,
        twap: Proto.TriggerType.TWAP,
        ladder: Proto.TriggerType.LADDER,
        pov: Proto.TriggerType.POV,
    } satisfies InputToProto<TriggerTypeValue, Proto.TriggerType>,
    protoToOutput: {
        [Proto.TriggerType.TRIGGER_TYPE_UNSPECIFIED]: "unspecified",
        [Proto.TriggerType.STOP_LOSS]: "stop_loss",
        [Proto.TriggerType.TAKE_PROFIT]: "take_profit",
        [Proto.TriggerType.TRAILING_STOP]: "trailing_stop",
        [Proto.TriggerType.TWAP]: "twap",
        [Proto.TriggerType.LADDER]: "ladder",
        [Proto.TriggerType.POV]: "pov",
    } satisfies ProtoToOutput<Proto.TriggerType, TriggerTypeLabelValue>,
} as const;

export const TriggerStatusCodec = {
    inputToProto: {
        created: Proto.TriggerStatus.STATUS_CREATED,
        armed: Proto.TriggerStatus.STATUS_ARMED,
        running: Proto.TriggerStatus.STATUS_RUNNING,
        completed: Proto.TriggerStatus.STATUS_COMPLETED,
        canceled: Proto.TriggerStatus.STATUS_CANCELED,
        failed: Proto.TriggerStatus.STATUS_FAILED,
        paused: Proto.TriggerStatus.STATUS_PAUSED,
    } satisfies InputToProto<TriggerStatusFilterValue, Proto.TriggerStatus>,
    protoToOutput: {
        [Proto.TriggerStatus.STATUS_UNSPECIFIED]: "unspecified",
        [Proto.TriggerStatus.STATUS_CREATED]: "created",
        [Proto.TriggerStatus.STATUS_ARMED]: "armed",
        [Proto.TriggerStatus.STATUS_RUNNING]: "running",
        [Proto.TriggerStatus.STATUS_COMPLETED]: "completed",
        [Proto.TriggerStatus.STATUS_CANCELED]: "canceled",
        [Proto.TriggerStatus.STATUS_FAILED]: "failed",
        [Proto.TriggerStatus.STATUS_PAUSED]: "paused",
    } satisfies ProtoToOutput<Proto.TriggerStatus, TriggerStatusLabelValue>,
} as const;

export const TriggerEventTypeCodec = {
    inputToProto: {
        fired: Proto.TriggerEventType.EVENT_FIRED,
        canceled: Proto.TriggerEventType.EVENT_CANCELED,
        updated: Proto.TriggerEventType.EVENT_UPDATED,
        failed: Proto.TriggerEventType.EVENT_FAILED,
        activated: Proto.TriggerEventType.EVENT_ACTIVATED,
        armed: Proto.TriggerEventType.EVENT_ARMED,
        fire_refused: Proto.TriggerEventType.EVENT_FIRE_REFUSED,
        exit_modified: Proto.TriggerEventType.EVENT_EXIT_MODIFIED,
    } satisfies InputToProto<TriggerEventTypeValue, Proto.TriggerEventType>,
    protoToOutput: {
        [Proto.TriggerEventType.EVENT_UNSPECIFIED]: "unspecified",
        [Proto.TriggerEventType.EVENT_FIRED]: "fired",
        [Proto.TriggerEventType.EVENT_CANCELED]: "canceled",
        [Proto.TriggerEventType.EVENT_UPDATED]: "updated",
        [Proto.TriggerEventType.EVENT_FAILED]: "failed",
        [Proto.TriggerEventType.EVENT_ACTIVATED]: "activated",
        [Proto.TriggerEventType.EVENT_ARMED]: "armed",
        [Proto.TriggerEventType.EVENT_FIRE_REFUSED]: "fire_refused",
        [Proto.TriggerEventType.EVENT_EXIT_MODIFIED]: "exit_modified",
    } satisfies ProtoToOutput<Proto.TriggerEventType, TriggerEventTypeLabelValue>,
} as const;

export const TriggerCancelReasonCodec = {
    protoToOutput: {
        [Proto.TriggerCancelReason.UNSPECIFIED]: "unspecified",
        [Proto.TriggerCancelReason.USER_REQUEST]: "user_request",
        [Proto.TriggerCancelReason.OCO]: "oco",
        [Proto.TriggerCancelReason.PARENT_CANCELED_NO_FILL]: "parent_canceled_no_fill",
        [Proto.TriggerCancelReason.SELF_TRADE_PREVENTION]: "self_trade_prevention",
        [Proto.TriggerCancelReason.ACCOUNT_REPAIR]: "account_repair",
        [Proto.TriggerCancelReason.PAIR_DRAIN_TRIGGER]: "pair_drain_trigger",
        [Proto.TriggerCancelReason.PAIR_DRAIN_TWAP]: "pair_drain_twap",
        [Proto.TriggerCancelReason.PAIR_DRAIN_LADDER]: "pair_drain_ladder",
        [Proto.TriggerCancelReason.PAIR_DRAIN_ATTACHED_LEG]: "pair_drain_attached_leg",
        [Proto.TriggerCancelReason.EXPIRED]: "expired",
        [Proto.TriggerCancelReason.PAIR_DRAIN_POV]: "pair_drain_pov",
        [Proto.TriggerCancelReason.MARKET_HALTED]: "market_halted",
        [Proto.TriggerCancelReason.CANCEL_ALL]: "cancel_all",
        [Proto.TriggerCancelReason.LIQUIDATION]: "liquidation",
        [Proto.TriggerCancelReason.MISSING_REASON_CODE]: "missing_reason_code",
        [Proto.TriggerCancelReason.INTERNAL_ERROR]: "internal_error",
    } satisfies ProtoToOutput<Proto.TriggerCancelReason, TriggerCancelReasonLabelValue>,
} as const;

export const TriggerFailureReasonCodec = {
    protoToOutput: {
        [Proto.TriggerFailureReason.UNSPECIFIED]: "unspecified",
        [Proto.TriggerFailureReason.INSUFFICIENT_FUNDS]: "insufficient_funds",
        [Proto.TriggerFailureReason.UNKNOWN_SYMBOL]: "unknown_symbol",
        [Proto.TriggerFailureReason.BAD_PRICE]: "bad_price",
        [Proto.TriggerFailureReason.BAD_QTY]: "bad_qty",
        [Proto.TriggerFailureReason.MIN_NOTIONAL]: "min_notional",
        [Proto.TriggerFailureReason.QTY_STEP_SIZE]: "qty_step_size",
        [Proto.TriggerFailureReason.CONFLICT_DUPLICATE_CLIENT_ORDER_ID]:
            "conflict_duplicate_client_order_id",
        [Proto.TriggerFailureReason.UNAVAILABLE]: "unavailable",
        [Proto.TriggerFailureReason.FEE_ASSET_NOT_ALLOWED]: "fee_asset_not_allowed",
        [Proto.TriggerFailureReason.PAIR_DISABLED]: "pair_disabled",
        [Proto.TriggerFailureReason.ORDER_UNKNOWN]: "order_unknown",
        [Proto.TriggerFailureReason.INTERNAL_ERROR]: "internal_error",
        [Proto.TriggerFailureReason.POLICY_MARKET_DENY]: "policy_market_deny",
        [Proto.TriggerFailureReason.POLICY_MAX_NOTIONAL]: "policy_max_notional",
        [Proto.TriggerFailureReason.POLICY_TRADING_HALTED]: "policy_trading_halted",
        [Proto.TriggerFailureReason.POLICY_SPOT_TRADE_DENY]: "policy_spot_trade_deny",
        [Proto.TriggerFailureReason.PRICE_TICK_SIZE]: "price_tick_size",
        [Proto.TriggerFailureReason.MIN_QTY]: "min_qty",
        [Proto.TriggerFailureReason.POLICY_MAX_OPEN_ORDERS]: "policy_max_open_orders",
        [Proto.TriggerFailureReason.MODIFICATION_REQUIRES_REPLACE]: "modification_requires_replace",
        [Proto.TriggerFailureReason.CONFLICT_IDEMPOTENCY_KEY_REUSE]:
            "conflict_idempotency_key_reuse",
        [Proto.TriggerFailureReason.MARKET_PRICE_UNAVAILABLE]: "market_price_unavailable",
        [Proto.TriggerFailureReason.TRIGGER_PRICE_INVALID]: "trigger_price_invalid",
        [Proto.TriggerFailureReason.TRIGGER_PRICE_SOURCE_UNSUPPORTED]:
            "trigger_price_source_unsupported",
        [Proto.TriggerFailureReason.TRAILING_DISTANCE_INVALID]: "trailing_distance_invalid",
        [Proto.TriggerFailureReason.MAX_SLIPPAGE_INVALID]: "max_slippage_invalid",
        [Proto.TriggerFailureReason.PAIR_CANCEL_ONLY]: "pair_cancel_only",
        [Proto.TriggerFailureReason.PAIR_POST_ONLY]: "pair_post_only",
        [Proto.TriggerFailureReason.PAIR_REDUCE_ONLY]: "pair_reduce_only",
        [Proto.TriggerFailureReason.RISK_LIMIT]: "risk_limit",
        [Proto.TriggerFailureReason.MARKET_HALTED]: "market_halted",
        [Proto.TriggerFailureReason.ACCOUNT_UNKNOWN]: "account_unknown",
        [Proto.TriggerFailureReason.POST_ONLY_CROSS]: "post_only_cross",
        [Proto.TriggerFailureReason.REDUCE_ONLY_BLOCKED]: "reduce_only_blocked",
        [Proto.TriggerFailureReason.PRICE_BAND_VIOLATION]: "price_band_violation",
        [Proto.TriggerFailureReason.MARKET_CAP_VIOLATION]: "market_cap_violation",
        [Proto.TriggerFailureReason.EMPTY_BOOK]: "empty_book",
        [Proto.TriggerFailureReason.FOK_INSUFFICIENT_LIQUIDITY]: "fok_insufficient_liquidity",
        [Proto.TriggerFailureReason.ORDER_ALREADY_TERMINAL]: "order_already_terminal",
        [Proto.TriggerFailureReason.STALE_QUOTE]: "stale_quote",
        [Proto.TriggerFailureReason.QUOTE_SIZE_TOO_SMALL]: "quote_size_too_small",
        [Proto.TriggerFailureReason.RATE_LIMIT_EXCEEDED]: "rate_limit_exceeded",
        [Proto.TriggerFailureReason.MAX_QTY]: "max_qty",
        [Proto.TriggerFailureReason.MAX_NOTIONAL]: "max_notional",
        [Proto.TriggerFailureReason.INVALID_ORDER_ID]: "invalid_order_id",
        [Proto.TriggerFailureReason.CHILD_QTY_RAISE_NOT_ALLOWED]: "child_qty_raise_not_allowed",
        [Proto.TriggerFailureReason.SETTLEMENT_BACKLOGGED]: "settlement_backlogged",
        [Proto.TriggerFailureReason.ATTACHED_LEGS_EXCEEDED]: "attached_legs_exceeded",
        [Proto.TriggerFailureReason.FEE_ASSET_INVALID]: "fee_asset_invalid",
        [Proto.TriggerFailureReason.FEE_CEILING_INVALID]: "fee_ceiling_invalid",
        [Proto.TriggerFailureReason.UNSUPPORTED_FIELD_SET]: "unsupported_field_set",
        [Proto.TriggerFailureReason.TRIGGER_FIRE_LIMIT_REACHED]: "trigger_fire_limit_reached",
        [Proto.TriggerFailureReason.CONDITION_FLAGS_INVALID]: "condition_flags_invalid",
        [Proto.TriggerFailureReason.CONDITION_PARAMETER_SET]: "condition_parameter_set",
        [Proto.TriggerFailureReason.TWAP_CAPACITY_REACHED]: "twap_capacity_reached",
        [Proto.TriggerFailureReason.CHILD_ORDER_INCONSISTENT]: "child_order_inconsistent",
        [Proto.TriggerFailureReason.INDEX_PRICE_UNAVAILABLE]: "index_price_unavailable",
        [Proto.TriggerFailureReason.TRIGGER_STOPPING]: "trigger_stopping",
        [Proto.TriggerFailureReason.PRICE_LEVEL_QUANTITY_LIMIT]: "price_level_quantity_limit",
        [Proto.TriggerFailureReason.MARKET_QUOTE_STALE]: "market_quote_stale",
        [Proto.TriggerFailureReason.MARKET_QUOTE_UNHEALTHY]: "market_quote_unhealthy",
        [Proto.TriggerFailureReason.INVALID_TIME_IN_FORCE]: "invalid_time_in_force",
        [Proto.TriggerFailureReason.DUPLICATE_ORDER_ID]: "duplicate_order_id",
        [Proto.TriggerFailureReason.MAX_OPEN_ORDERS_TOTAL]: "max_open_orders_total",
        [Proto.TriggerFailureReason.STP_MODE_NOT_ALLOWED]: "stp_mode_not_allowed",
        [Proto.TriggerFailureReason.PAIR_BACKLOGGED]: "pair_backlogged",
        [Proto.TriggerFailureReason.PRICE_LEVELS_EXHAUSTED]: "price_levels_exhausted",
        [Proto.TriggerFailureReason.CLIENT_ORDER_IDS_EXHAUSTED]: "client_order_ids_exhausted",
        [Proto.TriggerFailureReason.ORDER_ID_CONFLICT]: "order_id_conflict",
        [Proto.TriggerFailureReason.INVALID_SIDE]: "invalid_side",
        [Proto.TriggerFailureReason.INVALID_ORDER_TYPE]: "invalid_order_type",
        [Proto.TriggerFailureReason.INVALID_STP_MODE]: "invalid_stp_mode",
        [Proto.TriggerFailureReason.INVALID_ORDER_FLAGS]: "invalid_order_flags",
        [Proto.TriggerFailureReason.ORDER_SEQUENCE_EXHAUSTED]: "order_sequence_exhausted",
        [Proto.TriggerFailureReason.FEE_SCHEDULE_UNAVAILABLE]: "fee_schedule_unavailable",
        [Proto.TriggerFailureReason.POLICY_UNAVAILABLE]: "policy_unavailable",
        [Proto.TriggerFailureReason.NEW_ACCOUNT_CAPACITY_REACHED]: "new_account_capacity_reached",
        [Proto.TriggerFailureReason.TRIGGER_TYPE_NOT_SUPPORTED]: "trigger_type_not_supported",
        [Proto.TriggerFailureReason.TRIGGER_DIRECTION_INVALID]: "trigger_direction_invalid",
        [Proto.TriggerFailureReason.TRIGGER_QTY_INVALID]: "trigger_qty_invalid",
        [Proto.TriggerFailureReason.ACCOUNT_ROUTING_INVALID]: "account_routing_invalid",
        [Proto.TriggerFailureReason.CLIENT_TRIGGER_ID_INVALID]: "client_trigger_id_invalid",
        [Proto.TriggerFailureReason.SLIPPAGE_TICKS_INVALID]: "slippage_ticks_invalid",
        [Proto.TriggerFailureReason.SLIPPAGE_BPS_INVALID]: "slippage_bps_invalid",
        [Proto.TriggerFailureReason.TRIGGER_CAPACITY_REACHED]: "trigger_capacity_reached",
        [Proto.TriggerFailureReason.LIMIT_CHILD_SLIPPAGE_SET]: "limit_child_slippage_set",
        [Proto.TriggerFailureReason.SLIPPAGE_BOUNDS_CONFLICT]: "slippage_bounds_conflict",
        [Proto.TriggerFailureReason.TWAP_INTERVAL_INVALID]: "twap_interval_invalid",
        [Proto.TriggerFailureReason.LADDER_RANGE_TOO_NARROW]: "ladder_range_too_narrow",
        [Proto.TriggerFailureReason.LADDER_LEVELS_INVALID]: "ladder_levels_invalid",
        [Proto.TriggerFailureReason.ORDER_LIMITS_UNAVAILABLE]: "order_limits_unavailable",
        [Proto.TriggerFailureReason.ORDER_TYPE_NOT_ALLOWED_IN_AUCTION]:
            "order_type_not_allowed_in_auction",
        [Proto.TriggerFailureReason.POST_ONLY_NOT_ALLOWED_IN_AUCTION]:
            "post_only_not_allowed_in_auction",
        [Proto.TriggerFailureReason.ACCOUNT_REPAIRING]: "account_repairing",
        [Proto.TriggerFailureReason.TRIGGER_WOULD_TRIGGER_IMMEDIATELY]:
            "trigger_would_trigger_immediately",
        [Proto.TriggerFailureReason.MAX_OPEN_ORDERS_PER_PAIR]: "max_open_orders_per_pair",
        [Proto.TriggerFailureReason.SELF_TRADE_PREVENTED]: "self_trade_prevented",
        [Proto.TriggerFailureReason.POV_RATE_INVALID]: "pov_rate_invalid",
        [Proto.TriggerFailureReason.POV_DURATION_INVALID]: "pov_duration_invalid",
        [Proto.TriggerFailureReason.LEG_CHILD_LIMIT]: "leg_child_limit",
        [Proto.TriggerFailureReason.CELL_BOOK_FULL]: "cell_book_full",
        [Proto.TriggerFailureReason.TWAP_SIZE_VARIANCE_INVALID]: "twap_size_variance_invalid",
        [Proto.TriggerFailureReason.INSUFFICIENT_MARGIN]: "insufficient_margin",
        [Proto.TriggerFailureReason.INDEX_PRICE_STALE]: "index_price_stale",
        [Proto.TriggerFailureReason.LENDING_POOL_UNAVAILABLE]: "lending_pool_unavailable",
        [Proto.TriggerFailureReason.ACCOUNT_LIQUIDATING]: "account_liquidating",
        [Proto.TriggerFailureReason.CAPITAL_VIEW_UNAVAILABLE]: "capital_view_unavailable",
        [Proto.TriggerFailureReason.EXIT_PRICE_OUT_OF_BOUNDS]: "exit_price_out_of_bounds",
        [Proto.TriggerFailureReason.EXIT_MARGIN_INSUFFICIENT]: "exit_margin_insufficient",
    } satisfies ProtoToOutput<Proto.TriggerFailureReason, TriggerFailureReasonLabelValue>,
} as const;

export const BatchCancelTriggerStatusCodec = {
    protoToOutput: {
        [Proto.BatchCancelTriggersResultItem_Status.STATUS_UNSPECIFIED]: "unspecified",
        [Proto.BatchCancelTriggersResultItem_Status.ACCEPTED]: "accepted",
        [Proto.BatchCancelTriggersResultItem_Status.REJECTED]: "rejected",
    } satisfies ProtoToOutput<Proto.BatchCancelTriggersResultItem_Status, "accepted" | "rejected">,
} as const;

export const CancelAllTriggersStatusCodec = {
    protoToOutput: {
        [Proto.CancelAllTriggersResponse_Status.STATUS_UNSPECIFIED]: "unspecified",
        [Proto.CancelAllTriggersResponse_Status.SUBMITTED]: "submitted",
        [Proto.CancelAllTriggersResponse_Status.DRY_RUN]: "dry_run",
    } satisfies ProtoToOutput<Proto.CancelAllTriggersResponse_Status, "submitted" | "dry_run">,
} as const;

export const TriggerDirectionCodec = {
    inputToProto: {
        above: ProtoOrders.TriggerDirection.ABOVE,
        below: ProtoOrders.TriggerDirection.BELOW,
    } satisfies InputToProto<TriggerDirectionValue, ProtoOrders.TriggerDirection>,
    protoToOutput: {
        [ProtoOrders.TriggerDirection.TRIGGER_DIRECTION_UNSPECIFIED]: "unspecified",
        [ProtoOrders.TriggerDirection.ABOVE]: "above",
        [ProtoOrders.TriggerDirection.BELOW]: "below",
    } satisfies ProtoToOutput<ProtoOrders.TriggerDirection, TriggerDirectionValue>,
} as const;

export const LadderDistributionCodec = {
    inputToProto: {
        even: Proto.LadderDistribution.EVEN,
        linear_increasing: Proto.LadderDistribution.LINEAR_INCREASING,
        linear_decreasing: Proto.LadderDistribution.LINEAR_DECREASING,
        exponential: Proto.LadderDistribution.EXPONENTIAL,
        custom: Proto.LadderDistribution.CUSTOM,
    } satisfies InputToProto<LadderDistributionValue, Proto.LadderDistribution>,
    protoToOutput: {
        [Proto.LadderDistribution.LADDER_DISTRIBUTION_UNSPECIFIED]: "unspecified",
        [Proto.LadderDistribution.EVEN]: "even",
        [Proto.LadderDistribution.LINEAR_INCREASING]: "linear_increasing",
        [Proto.LadderDistribution.LINEAR_DECREASING]: "linear_decreasing",
        [Proto.LadderDistribution.EXPONENTIAL]: "exponential",
        [Proto.LadderDistribution.CUSTOM]: "custom",
    } satisfies ProtoToOutput<Proto.LadderDistribution, LadderDistributionValue>,
} as const;

export const LadderOutcomeCodec = {
    protoToOutput: {
        [Proto.LadderOutcome.LADDER_OUTCOME_UNSPECIFIED]: "unspecified",
        [Proto.LadderOutcome.ALL_ADMITTED]: "all_admitted",
        [Proto.LadderOutcome.MIXED_REJECTIONS]: "mixed_rejections",
        [Proto.LadderOutcome.ALL_CHILDREN_REJECTED]: "all_children_rejected",
    } satisfies ProtoToOutput<Proto.LadderOutcome, LadderOutcomeValue>,
} as const;
