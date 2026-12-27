import * as LendingProto from "../../gen/lending/v1/lending_pb.js";
import * as LendingReadProto from "../../gen/lending/v1/lending_read_pb.js";
import * as LendingSettingsProto from "../../gen/lending/v1/lending_settings_pb.js";
import * as LendingExplorerProto from "../../gen/lending/v1/lending_explorer_pb.js";
import type { DecodedEnum, InputToProto, ProtoToOutput } from "../../utils/types.js";

export const POOL_KIND_VALUES = ["regular"] as const;
export type PoolKind = (typeof POOL_KIND_VALUES)[number];
export type PoolKindOutput = DecodedEnum<PoolKind>;

export const PoolKindCodec = {
    inputToProto: {
        regular: LendingProto.PoolKind.REGULAR,
    } satisfies InputToProto<PoolKind, LendingProto.PoolKind>,
    protoToOutput: {
        [LendingProto.PoolKind.POOL_KIND_UNSPECIFIED]: "unspecified",
        [LendingProto.PoolKind.REGULAR]: "regular",
    } satisfies ProtoToOutput<LendingProto.PoolKind, PoolKind>,
} as const;

export const POOL_STATUS_VALUES = ["enabled", "disabled"] as const;
export type PoolStatus = (typeof POOL_STATUS_VALUES)[number];
export type PoolStatusOutput = DecodedEnum<PoolStatus>;

export const PoolStatusCodec = {
    protoToOutput: {
        [LendingReadProto.PoolStatus.POOL_STATUS_UNSPECIFIED]: "unspecified",
        [LendingReadProto.PoolStatus.ENABLED]: "enabled",
        [LendingReadProto.PoolStatus.DISABLED]: "disabled",
    } satisfies ProtoToOutput<LendingReadProto.PoolStatus, PoolStatus>,
} as const;

export const RATE_INTERVAL_VALUES = ["one_minute", "one_hour"] as const;
export type RateInterval = (typeof RATE_INTERVAL_VALUES)[number];
export type RateIntervalOutput = DecodedEnum<RateInterval>;

export const RateIntervalCodec = {
    inputToProto: {
        one_minute: LendingReadProto.RateInterval.ONE_MINUTE,
        one_hour: LendingReadProto.RateInterval.ONE_HOUR,
    } satisfies InputToProto<RateInterval, LendingReadProto.RateInterval>,
    protoToOutput: {
        [LendingReadProto.RateInterval.INTERVAL_UNSPECIFIED]: "unspecified",
        [LendingReadProto.RateInterval.ONE_MINUTE]: "one_minute",
        [LendingReadProto.RateInterval.ONE_HOUR]: "one_hour",
    } satisfies ProtoToOutput<LendingReadProto.RateInterval, RateInterval>,
} as const;

export const OPEN_ORDER_PRIORITY_VALUES = ["cancel_orders_first", "keep_quotes"] as const;
export type OpenOrderPriority = (typeof OPEN_ORDER_PRIORITY_VALUES)[number];
export type OpenOrderPriorityOutput = DecodedEnum<OpenOrderPriority>;

export const OpenOrderPriorityCodec = {
    inputToProto: {
        cancel_orders_first: LendingSettingsProto.OpenOrderPriority.CANCEL_ORDERS_FIRST,
        keep_quotes: LendingSettingsProto.OpenOrderPriority.KEEP_QUOTES,
    } satisfies InputToProto<OpenOrderPriority, LendingSettingsProto.OpenOrderPriority>,
    protoToOutput: {
        [LendingSettingsProto.OpenOrderPriority.PRIORITY_UNSPECIFIED]: "unspecified",
        [LendingSettingsProto.OpenOrderPriority.CANCEL_ORDERS_FIRST]: "cancel_orders_first",
        [LendingSettingsProto.OpenOrderPriority.KEEP_QUOTES]: "keep_quotes",
    } satisfies ProtoToOutput<LendingSettingsProto.OpenOrderPriority, OpenOrderPriority>,
} as const;

export const LOSS_BEARER_VALUES = [
    "pool_spread",
    "emergency_fund",
    "treasury_backstop",
    "lenders",
] as const;
export type LossBearer = (typeof LOSS_BEARER_VALUES)[number];
export type LossBearerOutput = DecodedEnum<LossBearer>;

export const LossBearerCodec = {
    protoToOutput: {
        [LendingExplorerProto.LossBearer.BEARER_UNSPECIFIED]: "unspecified",
        [LendingExplorerProto.LossBearer.POOL_SPREAD]: "pool_spread",
        [LendingExplorerProto.LossBearer.EMERGENCY_FUND]: "emergency_fund",
        [LendingExplorerProto.LossBearer.TREASURY_BACKSTOP]: "treasury_backstop",
        [LendingExplorerProto.LossBearer.LENDERS]: "lenders",
    } satisfies ProtoToOutput<LendingExplorerProto.LossBearer, LossBearer>,
} as const;

export const LOSS_STATUS_VALUES = ["covering", "paid", "cut"] as const;
export type LossStatus = (typeof LOSS_STATUS_VALUES)[number];
export type LossStatusOutput = DecodedEnum<LossStatus>;

export const LossStatusCodec = {
    protoToOutput: {
        [LendingExplorerProto.LossStatus.LOSS_STATUS_UNSPECIFIED]: "unspecified",
        [LendingExplorerProto.LossStatus.COVERING]: "covering",
        [LendingExplorerProto.LossStatus.PAID]: "paid",
        [LendingExplorerProto.LossStatus.CUT]: "cut",
    } satisfies ProtoToOutput<LendingExplorerProto.LossStatus, LossStatus>,
} as const;

export const CUT_KIND_VALUES = ["window_end", "dust"] as const;
export type CutKind = (typeof CUT_KIND_VALUES)[number];
export type CutKindOutput = DecodedEnum<CutKind>;

export const CutKindCodec = {
    protoToOutput: {
        [LendingExplorerProto.CutKind.CUT_KIND_UNSPECIFIED]: "unspecified",
        [LendingExplorerProto.CutKind.WINDOW_END]: "window_end",
        [LendingExplorerProto.CutKind.DUST]: "dust",
    } satisfies ProtoToOutput<LendingExplorerProto.CutKind, CutKind>,
} as const;

export const LIQUIDATION_END_REASON_VALUES = [
    "target_met",
    "restored_by_user",
    "backstop_takeover",
    "reevaluated",
] as const;
export type LiquidationEndReason = (typeof LIQUIDATION_END_REASON_VALUES)[number];
export type LiquidationEndReasonOutput = DecodedEnum<LiquidationEndReason>;

export const LiquidationEndReasonCodec = {
    protoToOutput: {
        [LendingExplorerProto.LiquidationEndReason.END_REASON_UNSPECIFIED]: "unspecified",
        [LendingExplorerProto.LiquidationEndReason.TARGET_MET]: "target_met",
        [LendingExplorerProto.LiquidationEndReason.RESTORED_BY_USER]: "restored_by_user",
        [LendingExplorerProto.LiquidationEndReason.BACKSTOP_TAKEOVER]: "backstop_takeover",
        [LendingExplorerProto.LiquidationEndReason.REEVALUATED]: "reevaluated",
    } satisfies ProtoToOutput<LendingExplorerProto.LiquidationEndReason, LiquidationEndReason>,
} as const;

export const LIQUIDATION_STEP_KIND_VALUES = [
    "cancel_orders",
    "sale",
    "collateral_pull",
    "withdrawal_cancel",
    "claim_sale",
    "takeover",
    "repay",
] as const;
export type LiquidationStepKind = (typeof LIQUIDATION_STEP_KIND_VALUES)[number];
export type LiquidationStepKindOutput = DecodedEnum<LiquidationStepKind>;

export const LiquidationStepKindCodec = {
    protoToOutput: {
        [LendingExplorerProto.LiquidationStepKind.STEP_KIND_UNSPECIFIED]: "unspecified",
        [LendingExplorerProto.LiquidationStepKind.CANCEL_ORDERS]: "cancel_orders",
        [LendingExplorerProto.LiquidationStepKind.SALE]: "sale",
        [LendingExplorerProto.LiquidationStepKind.COLLATERAL_PULL]: "collateral_pull",
        [LendingExplorerProto.LiquidationStepKind.WITHDRAWAL_CANCEL]: "withdrawal_cancel",
        [LendingExplorerProto.LiquidationStepKind.CLAIM_SALE]: "claim_sale",
        [LendingExplorerProto.LiquidationStepKind.TAKEOVER]: "takeover",
        [LendingExplorerProto.LiquidationStepKind.REPAY]: "repay",
    } satisfies ProtoToOutput<LendingExplorerProto.LiquidationStepKind, LiquidationStepKind>,
} as const;

export const LIQUIDATION_STEP_OUTCOME_VALUES = [
    "completed",
    "partial",
    "incomplete",
    "unfilled",
    "refused",
    "already_served",
] as const;
export type LiquidationStepOutcome = (typeof LIQUIDATION_STEP_OUTCOME_VALUES)[number];
export type LiquidationStepOutcomeOutput = DecodedEnum<LiquidationStepOutcome>;

export const LiquidationStepOutcomeCodec = {
    protoToOutput: {
        [LendingExplorerProto.LiquidationStepOutcome.OUTCOME_UNSPECIFIED]: "unspecified",
        [LendingExplorerProto.LiquidationStepOutcome.COMPLETED]: "completed",
        [LendingExplorerProto.LiquidationStepOutcome.PARTIAL]: "partial",
        [LendingExplorerProto.LiquidationStepOutcome.INCOMPLETE]: "incomplete",
        [LendingExplorerProto.LiquidationStepOutcome.UNFILLED]: "unfilled",
        [LendingExplorerProto.LiquidationStepOutcome.REFUSED]: "refused",
        [LendingExplorerProto.LiquidationStepOutcome.ALREADY_SERVED]: "already_served",
    } satisfies ProtoToOutput<LendingExplorerProto.LiquidationStepOutcome, LiquidationStepOutcome>,
} as const;

export const FUND_OWNER_VALUES = ["fund", "treasury"] as const;
export type FundOwner = (typeof FUND_OWNER_VALUES)[number];
export type FundOwnerOutput = DecodedEnum<FundOwner>;

export const FundOwnerCodec = {
    protoToOutput: {
        [LendingExplorerProto.FundOwner.OWNER_UNSPECIFIED]: "unspecified",
        [LendingExplorerProto.FundOwner.FUND]: "fund",
        [LendingExplorerProto.FundOwner.TREASURY]: "treasury",
    } satisfies ProtoToOutput<LendingExplorerProto.FundOwner, FundOwner>,
} as const;

export const LIQUIDATION_SIDE_VALUES = ["buy", "sell"] as const;
export type LiquidationSide = (typeof LIQUIDATION_SIDE_VALUES)[number];
export type LiquidationSideOutput = DecodedEnum<LiquidationSide>;

export const LiquidationSideCodec = {
    protoToOutput: {
        [LendingExplorerProto.FillSide.FILL_SIDE_UNSPECIFIED]: "unspecified",
        [LendingExplorerProto.FillSide.BUY]: "buy",
        [LendingExplorerProto.FillSide.SELL]: "sell",
    } satisfies ProtoToOutput<LendingExplorerProto.FillSide, LiquidationSide>,
} as const;

export const LENDING_HEALTH_STATUS_VALUES = [
    "valued",
    "no_debt",
    "price_unavailable",
    "health_unavailable",
] as const;
export type LendingHealthStatus = (typeof LENDING_HEALTH_STATUS_VALUES)[number];
export type LendingHealthStatusOutput = DecodedEnum<LendingHealthStatus>;

export const LendingHealthStatusCodec = {
    protoToOutput: {
        [LendingReadProto.HealthStatus.HEALTH_STATUS_UNSPECIFIED]: "unspecified",
        [LendingReadProto.HealthStatus.VALUED]: "valued",
        [LendingReadProto.HealthStatus.NO_DEBT]: "no_debt",
        [LendingReadProto.HealthStatus.PRICE_UNAVAILABLE]: "price_unavailable",
        [LendingReadProto.HealthStatus.HEALTH_UNAVAILABLE]: "health_unavailable",
    } satisfies ProtoToOutput<LendingReadProto.HealthStatus, LendingHealthStatus>,
} as const;

export const LIQUIDATION_STATUS_VALUES = [
    "liquidating",
    "not_liquidating",
    "liquidation_unavailable",
] as const;
export type LiquidationStatus = (typeof LIQUIDATION_STATUS_VALUES)[number];
export type LiquidationStatusOutput = DecodedEnum<LiquidationStatus>;

export const LiquidationStatusCodec = {
    protoToOutput: {
        [LendingReadProto.LiquidationStatus.LIQUIDATION_STATUS_UNSPECIFIED]: "unspecified",
        [LendingReadProto.LiquidationStatus.LIQUIDATING]: "liquidating",
        [LendingReadProto.LiquidationStatus.NOT_LIQUIDATING]: "not_liquidating",
        [LendingReadProto.LiquidationStatus.LIQUIDATION_UNAVAILABLE]: "liquidation_unavailable",
    } satisfies ProtoToOutput<LendingReadProto.LiquidationStatus, LiquidationStatus>,
} as const;

export const LENDING_COMMAND_VALUES = ["supply", "withdraw", "repay_debt"] as const;
export type LendingCommand = (typeof LENDING_COMMAND_VALUES)[number];
export type LendingCommandOutput = DecodedEnum<LendingCommand>;

export const LendingCommandCodec = {
    inputToProto: {
        supply: LendingReadProto.LendingCommand.SUPPLY,
        withdraw: LendingReadProto.LendingCommand.WITHDRAW,
        repay_debt: LendingReadProto.LendingCommand.REPAY_DEBT,
    } satisfies InputToProto<LendingCommand, LendingReadProto.LendingCommand>,
    protoToOutput: {
        [LendingReadProto.LendingCommand.COMMAND_UNSPECIFIED]: "unspecified",
        [LendingReadProto.LendingCommand.SUPPLY]: "supply",
        [LendingReadProto.LendingCommand.WITHDRAW]: "withdraw",
        [LendingReadProto.LendingCommand.REPAY_DEBT]: "repay_debt",
    } satisfies ProtoToOutput<LendingReadProto.LendingCommand, LendingCommand>,
} as const;

export const LENDING_REQUEST_ANSWER_VALUES = ["admitted", "no_effect", "unresolved"] as const;
export type LendingRequestAnswer = (typeof LENDING_REQUEST_ANSWER_VALUES)[number];
export type LendingRequestAnswerOutput = DecodedEnum<LendingRequestAnswer>;

export const LendingRequestAnswerCodec = {
    protoToOutput: {
        [LendingReadProto.LendingRequestAnswer.ANSWER_UNSPECIFIED]: "unspecified",
        [LendingReadProto.LendingRequestAnswer.ADMITTED]: "admitted",
        [LendingReadProto.LendingRequestAnswer.NO_EFFECT]: "no_effect",
        [LendingReadProto.LendingRequestAnswer.UNRESOLVED]: "unresolved",
    } satisfies ProtoToOutput<LendingReadProto.LendingRequestAnswer, LendingRequestAnswer>,
} as const;

export const LENDING_UNRESOLVED_REASON_VALUES = [
    "deadline_not_passed",
    "terms_required",
    "confirmation_pending",
    "confirmation_blocked",
    "request_id_reused",
] as const;
export type LendingUnresolvedReason = (typeof LENDING_UNRESOLVED_REASON_VALUES)[number];
export type LendingUnresolvedReasonOutput = DecodedEnum<LendingUnresolvedReason>;

export const LendingUnresolvedReasonCodec = {
    protoToOutput: {
        [LendingReadProto.UnresolvedReason.UNRESOLVED_REASON_UNSPECIFIED]: "unspecified",
        [LendingReadProto.UnresolvedReason.DEADLINE_NOT_PASSED]: "deadline_not_passed",
        [LendingReadProto.UnresolvedReason.TERMS_REQUIRED]: "terms_required",
        [LendingReadProto.UnresolvedReason.CONFIRMATION_PENDING]: "confirmation_pending",
        [LendingReadProto.UnresolvedReason.CONFIRMATION_BLOCKED]: "confirmation_blocked",
        [LendingReadProto.UnresolvedReason.REQUEST_ID_REUSED]: "request_id_reused",
    } satisfies ProtoToOutput<LendingReadProto.UnresolvedReason, LendingUnresolvedReason>,
} as const;

export const LENDING_REQUEST_RESULT_VALUES = [
    "pending",
    "queued",
    "done",
    "cancelled",
    "pool_refused",
] as const;
export type LendingRequestResult = (typeof LENDING_REQUEST_RESULT_VALUES)[number];
export type LendingRequestResultOutput = DecodedEnum<LendingRequestResult>;

export const LendingRequestResultCodec = {
    protoToOutput: {
        [LendingReadProto.LendingRequestResult.RESULT_UNSPECIFIED]: "unspecified",
        [LendingReadProto.LendingRequestResult.PENDING]: "pending",
        [LendingReadProto.LendingRequestResult.QUEUED]: "queued",
        [LendingReadProto.LendingRequestResult.DONE]: "done",
        [LendingReadProto.LendingRequestResult.CANCELLED]: "cancelled",
        [LendingReadProto.LendingRequestResult.POOL_REFUSED]: "pool_refused",
    } satisfies ProtoToOutput<LendingReadProto.LendingRequestResult, LendingRequestResult>,
} as const;

export const POOL_REFUSAL_VALUES = [
    "supply_cap_reached",
    "pool_covering",
    "pool_not_enabled",
    "amount_below_minimum",
    "rounding_cost_too_high",
    "pool_interval_budget_spent",
    "supply_shares_limit",
    "pool_busy",
    "share_price_unavailable",
    "supply_not_settled",
    "withdrawal_pays_nothing",
    "pool_changed",
    "position_outdated",
    "not_processed",
    "pool_queue_full",
    "withdrawal_resupplied",
    "nothing_owed",
    "repay_all_not_covered",
] as const;
export type PoolRefusal = (typeof POOL_REFUSAL_VALUES)[number];
export type PoolRefusalOutput = DecodedEnum<PoolRefusal>;

export const PoolRefusalCodec = {
    protoToOutput: {
        [LendingReadProto.PoolRefusal.POOL_REFUSAL_UNSPECIFIED]: "unspecified",
        [LendingReadProto.PoolRefusal.SUPPLY_CAP_REACHED]: "supply_cap_reached",
        [LendingReadProto.PoolRefusal.POOL_COVERING]: "pool_covering",
        [LendingReadProto.PoolRefusal.POOL_NOT_ENABLED]: "pool_not_enabled",
        [LendingReadProto.PoolRefusal.AMOUNT_BELOW_MINIMUM]: "amount_below_minimum",
        [LendingReadProto.PoolRefusal.ROUNDING_COST_TOO_HIGH]: "rounding_cost_too_high",
        [LendingReadProto.PoolRefusal.POOL_INTERVAL_BUDGET_SPENT]: "pool_interval_budget_spent",
        [LendingReadProto.PoolRefusal.SUPPLY_SHARES_LIMIT]: "supply_shares_limit",
        [LendingReadProto.PoolRefusal.POOL_BUSY]: "pool_busy",
        [LendingReadProto.PoolRefusal.SHARE_PRICE_UNAVAILABLE]: "share_price_unavailable",
        [LendingReadProto.PoolRefusal.SUPPLY_NOT_SETTLED]: "supply_not_settled",
        [LendingReadProto.PoolRefusal.WITHDRAWAL_PAYS_NOTHING]: "withdrawal_pays_nothing",
        [LendingReadProto.PoolRefusal.POOL_CHANGED]: "pool_changed",
        [LendingReadProto.PoolRefusal.POSITION_OUTDATED]: "position_outdated",
        [LendingReadProto.PoolRefusal.NOT_PROCESSED]: "not_processed",
        [LendingReadProto.PoolRefusal.POOL_QUEUE_FULL]: "pool_queue_full",
        [LendingReadProto.PoolRefusal.WITHDRAWAL_RESUPPLIED]: "withdrawal_resupplied",
        [LendingReadProto.PoolRefusal.NOTHING_OWED]: "nothing_owed",
        [LendingReadProto.PoolRefusal.REPAY_ALL_NOT_COVERED]: "repay_all_not_covered",
    } satisfies ProtoToOutput<LendingReadProto.PoolRefusal, PoolRefusal>,
} as const;
