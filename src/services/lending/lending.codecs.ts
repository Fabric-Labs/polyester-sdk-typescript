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

export const FUND_OWNER_VALUES = ["fund", "treasury"] as const;
export type FundOwner = (typeof FUND_OWNER_VALUES)[number];
export type FundOwnerOutput = DecodedEnum<FundOwner>;

export const FundOwnerCodec = {
    inputToProto: {
        fund: LendingExplorerProto.FundOwner.FUND,
        treasury: LendingExplorerProto.FundOwner.TREASURY,
    } satisfies InputToProto<FundOwner, LendingExplorerProto.FundOwner>,
    protoToOutput: {
        [LendingExplorerProto.FundOwner.OWNER_UNSPECIFIED]: "unspecified",
        [LendingExplorerProto.FundOwner.FUND]: "fund",
        [LendingExplorerProto.FundOwner.TREASURY]: "treasury",
    } satisfies ProtoToOutput<LendingExplorerProto.FundOwner, FundOwner>,
} as const;

export const FUND_ENTRY_KIND_VALUES = [
    "spread_in",
    "penalty_in",
    "cover_out",
    "purchase_out",
    "disposal_proceeds_in",
    "funding_in",
    "release_out",
] as const;
export type FundEntryKind = (typeof FUND_ENTRY_KIND_VALUES)[number];
export type FundEntryKindOutput = DecodedEnum<FundEntryKind>;

export const FundEntryKindCodec = {
    inputToProto: {
        spread_in: LendingExplorerProto.FundEntryKind.SPREAD_IN,
        penalty_in: LendingExplorerProto.FundEntryKind.PENALTY_IN,
        cover_out: LendingExplorerProto.FundEntryKind.COVER_OUT,
        purchase_out: LendingExplorerProto.FundEntryKind.PURCHASE_OUT,
        disposal_proceeds_in: LendingExplorerProto.FundEntryKind.DISPOSAL_PROCEEDS_IN,
        funding_in: LendingExplorerProto.FundEntryKind.FUNDING_IN,
        release_out: LendingExplorerProto.FundEntryKind.RELEASE_OUT,
    } satisfies InputToProto<FundEntryKind, LendingExplorerProto.FundEntryKind>,
    protoToOutput: {
        [LendingExplorerProto.FundEntryKind.ENTRY_KIND_UNSPECIFIED]: "unspecified",
        [LendingExplorerProto.FundEntryKind.SPREAD_IN]: "spread_in",
        [LendingExplorerProto.FundEntryKind.PENALTY_IN]: "penalty_in",
        [LendingExplorerProto.FundEntryKind.COVER_OUT]: "cover_out",
        [LendingExplorerProto.FundEntryKind.PURCHASE_OUT]: "purchase_out",
        [LendingExplorerProto.FundEntryKind.DISPOSAL_PROCEEDS_IN]: "disposal_proceeds_in",
        [LendingExplorerProto.FundEntryKind.FUNDING_IN]: "funding_in",
        [LendingExplorerProto.FundEntryKind.RELEASE_OUT]: "release_out",
    } satisfies ProtoToOutput<LendingExplorerProto.FundEntryKind, FundEntryKind>,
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

export const LOT_STATE_VALUES = ["held", "disposing", "closed"] as const;
export type LotState = (typeof LOT_STATE_VALUES)[number];
export type LotStateOutput = DecodedEnum<LotState>;

export const LotStateCodec = {
    inputToProto: {
        held: LendingExplorerProto.LotState.HELD,
        disposing: LendingExplorerProto.LotState.DISPOSING,
        closed: LendingExplorerProto.LotState.CLOSED,
    } satisfies InputToProto<LotState, LendingExplorerProto.LotState>,
    protoToOutput: {
        [LendingExplorerProto.LotState.LOT_STATE_UNSPECIFIED]: "unspecified",
        [LendingExplorerProto.LotState.HELD]: "held",
        [LendingExplorerProto.LotState.DISPOSING]: "disposing",
        [LendingExplorerProto.LotState.CLOSED]: "closed",
    } satisfies ProtoToOutput<LendingExplorerProto.LotState, LotState>,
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

export const FILL_SIDE_VALUES = ["buy", "sell"] as const;
export type FillSide = (typeof FILL_SIDE_VALUES)[number];
export type FillSideOutput = DecodedEnum<FillSide>;

export const FillSideCodec = {
    protoToOutput: {
        [LendingExplorerProto.FillSide.FILL_SIDE_UNSPECIFIED]: "unspecified",
        [LendingExplorerProto.FillSide.BUY]: "buy",
        [LendingExplorerProto.FillSide.SELL]: "sell",
    } satisfies ProtoToOutput<LendingExplorerProto.FillSide, FillSide>,
} as const;
