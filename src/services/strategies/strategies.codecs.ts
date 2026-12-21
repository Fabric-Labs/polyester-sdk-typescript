import * as Proto from "../../gen/strategies/v1/strategies_pb.js";
import type { InputToProto, ProtoToOutput } from "../../utils/types.js";

export const STRATEGY_BACKTEST_STATUS_VALUES = [
    "queued",
    "running",
    "done",
    "failed",
    "not_backtestable",
] as const;
/** `done`, `failed` and `not_backtestable` are final. */
export type StrategyBacktestStatus = (typeof STRATEGY_BACKTEST_STATUS_VALUES)[number];

export const BacktestStatusCodec = {
    protoToOutput: {
        [Proto.Backtest_Status.STATUS_UNSPECIFIED]: "unspecified",
        [Proto.Backtest_Status.QUEUED]: "queued",
        [Proto.Backtest_Status.RUNNING]: "running",
        [Proto.Backtest_Status.DONE]: "done",
        [Proto.Backtest_Status.FAILED]: "failed",
        [Proto.Backtest_Status.NOT_BACKTESTABLE]: "not_backtestable",
    } satisfies ProtoToOutput<Proto.Backtest_Status, StrategyBacktestStatus>,
} as const;

export const STRATEGY_SCENARIO_OUTCOME_VALUES = ["not_run", "passed", "failed"] as const;
export type StrategyScenarioOutcome = (typeof STRATEGY_SCENARIO_OUTCOME_VALUES)[number];

export const ScenarioOutcomeCodec = {
    protoToOutput: {
        [Proto.ScenarioSummary_Outcome.OUTCOME_UNSPECIFIED]: "unspecified",
        [Proto.ScenarioSummary_Outcome.NOT_RUN]: "not_run",
        [Proto.ScenarioSummary_Outcome.PASSED]: "passed",
        [Proto.ScenarioSummary_Outcome.FAILED]: "failed",
    } satisfies ProtoToOutput<Proto.ScenarioSummary_Outcome, StrategyScenarioOutcome>,
} as const;

export const STRATEGY_DEPLOY_STATE_VALUES = [
    "proposed",
    "validating",
    "creating_subaccount",
    "setting_access",
    "funding",
    "deploying",
    "live",
    "failed",
    "expired",
] as const;
/** `live`, `failed` and `expired` are final. */
export type StrategyDeployState = (typeof STRATEGY_DEPLOY_STATE_VALUES)[number];

export const DeployStateCodec = {
    protoToOutput: {
        [Proto.DeployStatus_State.STATE_UNSPECIFIED]: "unspecified",
        [Proto.DeployStatus_State.PROPOSED]: "proposed",
        [Proto.DeployStatus_State.VALIDATING]: "validating",
        [Proto.DeployStatus_State.CREATING_SUBACCOUNT]: "creating_subaccount",
        [Proto.DeployStatus_State.SETTING_ACCESS]: "setting_access",
        [Proto.DeployStatus_State.FUNDING]: "funding",
        [Proto.DeployStatus_State.DEPLOYING]: "deploying",
        [Proto.DeployStatus_State.LIVE]: "live",
        [Proto.DeployStatus_State.FAILED]: "failed",
        [Proto.DeployStatus_State.EXPIRED]: "expired",
    } satisfies ProtoToOutput<Proto.DeployStatus_State, StrategyDeployState>,
} as const;

export const STRATEGY_BOT_STATUS_VALUES = [
    "deploying",
    "running",
    "stopping",
    "stopped",
    "paused",
] as const;
export type StrategyBotStatus = (typeof STRATEGY_BOT_STATUS_VALUES)[number];

export const BotStatusCodec = {
    protoToOutput: {
        [Proto.Bot_Status.STATUS_UNSPECIFIED]: "unspecified",
        [Proto.Bot_Status.DEPLOYING]: "deploying",
        [Proto.Bot_Status.RUNNING]: "running",
        [Proto.Bot_Status.STOPPING]: "stopping",
        [Proto.Bot_Status.STOPPED]: "stopped",
        [Proto.Bot_Status.PAUSED]: "paused",
    } satisfies ProtoToOutput<Proto.Bot_Status, StrategyBotStatus>,
} as const;

export const STRATEGY_BOT_PAUSE_REASON_VALUES = [
    "bot_decided",
    "environment_reset",
    "unrecorded_order",
    "unconfirmed_trigger",
    "replaced_order_untracked",
    "order_update_unreadable",
    "start_failed",
    "missing_exit_order",
    "market_closed",
] as const;
export type StrategyBotPauseReason = (typeof STRATEGY_BOT_PAUSE_REASON_VALUES)[number];

export const BotPauseReasonCodec = {
    protoToOutput: {
        [Proto.Bot_PauseReason.PAUSE_REASON_UNSPECIFIED]: "unspecified",
        [Proto.Bot_PauseReason.BOT_DECIDED]: "bot_decided",
        [Proto.Bot_PauseReason.ENVIRONMENT_RESET]: "environment_reset",
        [Proto.Bot_PauseReason.UNRECORDED_ORDER]: "unrecorded_order",
        [Proto.Bot_PauseReason.UNCONFIRMED_TRIGGER]: "unconfirmed_trigger",
        [Proto.Bot_PauseReason.REPLACED_ORDER_UNTRACKED]: "replaced_order_untracked",
        [Proto.Bot_PauseReason.ORDER_UPDATE_UNREADABLE]: "order_update_unreadable",
        [Proto.Bot_PauseReason.START_FAILED]: "start_failed",
        [Proto.Bot_PauseReason.MISSING_EXIT_ORDER]: "missing_exit_order",
        [Proto.Bot_PauseReason.MARKET_CLOSED]: "market_closed",
    } satisfies ProtoToOutput<Proto.Bot_PauseReason, StrategyBotPauseReason>,
} as const;

export const STRATEGY_BOT_STOP_MODE_VALUES = ["keep_orders", "cancel_orders"] as const;
/** `keep_orders` hands the bot's open orders to its subaccount; `cancel_orders` cancels them. */
export type StrategyBotStopMode = (typeof STRATEGY_BOT_STOP_MODE_VALUES)[number];

export const StopModeCodec = {
    inputToProto: {
        keep_orders: Proto.StopMode.KEEP_ORDERS,
        cancel_orders: Proto.StopMode.CANCEL_ORDERS,
    } satisfies InputToProto<StrategyBotStopMode, Proto.StopMode>,
    protoToOutput: {
        [Proto.StopMode.STOP_UNSPECIFIED]: "unspecified",
        [Proto.StopMode.KEEP_ORDERS]: "keep_orders",
        [Proto.StopMode.CANCEL_ORDERS]: "cancel_orders",
    } satisfies ProtoToOutput<Proto.StopMode, StrategyBotStopMode>,
} as const;

export const STRATEGY_FLOW_NODE_KIND_VALUES = ["trigger", "condition", "action"] as const;
export type StrategyFlowNodeKind = (typeof STRATEGY_FLOW_NODE_KIND_VALUES)[number];

export const FlowNodeKindCodec = {
    protoToOutput: {
        [Proto.FlowNode_Kind.KIND_UNSPECIFIED]: "unspecified",
        [Proto.FlowNode_Kind.TRIGGER]: "trigger",
        [Proto.FlowNode_Kind.CONDITION]: "condition",
        [Proto.FlowNode_Kind.ACTION]: "action",
    } satisfies ProtoToOutput<Proto.FlowNode_Kind, StrategyFlowNodeKind>,
} as const;

export const STRATEGY_REVISION_SAVED_BY_VALUES = ["session", "api_key", "connected_app"] as const;
/** How the caller that saved a draft signed in. */
export type StrategyRevisionSavedBy = (typeof STRATEGY_REVISION_SAVED_BY_VALUES)[number];

export const RevisionSavedByCodec = {
    protoToOutput: {
        [Proto.StrategyRevision_SavedBy.SAVED_BY_UNSPECIFIED]: "unspecified",
        [Proto.StrategyRevision_SavedBy.SESSION]: "session",
        [Proto.StrategyRevision_SavedBy.API_KEY]: "api_key",
        [Proto.StrategyRevision_SavedBy.CONNECTED_APP]: "connected_app",
    } satisfies ProtoToOutput<Proto.StrategyRevision_SavedBy, StrategyRevisionSavedBy>,
} as const;

export const STRATEGY_BOT_LOG_KIND_VALUES = ["log", "decision", "error"] as const;
export type StrategyBotLogKind = (typeof STRATEGY_BOT_LOG_KIND_VALUES)[number];

export const BotLogKindCodec = {
    protoToOutput: {
        [Proto.BotLogEntry_Kind.KIND_UNSPECIFIED]: "unspecified",
        [Proto.BotLogEntry_Kind.LOG]: "log",
        [Proto.BotLogEntry_Kind.DECISION]: "decision",
        [Proto.BotLogEntry_Kind.ERROR]: "error",
    } satisfies ProtoToOutput<Proto.BotLogEntry_Kind, StrategyBotLogKind>,
} as const;

export const STRATEGY_BOT_ORDER_DECISION_STATE_VALUES = [
    "found",
    "pending",
    "unavailable",
    "archived",
] as const;
/**
 * Whether the decision behind a bot's order can be read: `found`; `pending` (retry shortly);
 * `unavailable` (lost in a recovery, read the order from the exchange); `archived`.
 */
export type StrategyBotOrderDecisionState =
    (typeof STRATEGY_BOT_ORDER_DECISION_STATE_VALUES)[number];

export const BotOrderDecisionStateCodec = {
    protoToOutput: {
        [Proto.BotOrderDecisionState.DECISION_STATE_UNSPECIFIED]: "unspecified",
        [Proto.BotOrderDecisionState.DECISION_FOUND]: "found",
        [Proto.BotOrderDecisionState.DECISION_PENDING]: "pending",
        [Proto.BotOrderDecisionState.DECISION_UNAVAILABLE]: "unavailable",
        [Proto.BotOrderDecisionState.DECISION_ARCHIVED]: "archived",
    } satisfies ProtoToOutput<Proto.BotOrderDecisionState, StrategyBotOrderDecisionState>,
} as const;

export const STRATEGY_EVIDENCE_GRADE_VALUES = ["not_enough", "low", "medium", "high"] as const;
/** How much a backtest's result can be trusted, from `not_enough` to `high`. */
export type StrategyEvidenceGrade = (typeof STRATEGY_EVIDENCE_GRADE_VALUES)[number];

export const EvidenceGradeCodec = {
    protoToOutput: {
        [Proto.EvidenceGrade.EVIDENCE_GRADE_UNSPECIFIED]: "unspecified",
        [Proto.EvidenceGrade.NOT_ENOUGH]: "not_enough",
        [Proto.EvidenceGrade.LOW]: "low",
        [Proto.EvidenceGrade.MEDIUM]: "medium",
        [Proto.EvidenceGrade.HIGH]: "high",
    } satisfies ProtoToOutput<Proto.EvidenceGrade, StrategyEvidenceGrade>,
} as const;

export const STRATEGY_NOT_BACKTESTABLE_REASON_VALUES = [
    "reacts_to_trades_or_quotes",
    "reads_social_signals",
    "mixed_quote_assets",
    "no_reference_candles",
    "reads_volume",
] as const;
/** Why a bot cannot be backtested on candles; it can still be proposed and deployed without one. */
export type StrategyNotBacktestableReason =
    (typeof STRATEGY_NOT_BACKTESTABLE_REASON_VALUES)[number];

export const NotBacktestableReasonCodec = {
    protoToOutput: {
        [Proto.NotBacktestableReason.NOT_BACKTESTABLE_REASON_UNSPECIFIED]: "unspecified",
        [Proto.NotBacktestableReason.REACTS_TO_TRADES_OR_QUOTES]: "reacts_to_trades_or_quotes",
        [Proto.NotBacktestableReason.READS_SOCIAL_SIGNALS]: "reads_social_signals",
        [Proto.NotBacktestableReason.MIXED_QUOTE_ASSETS]: "mixed_quote_assets",
        [Proto.NotBacktestableReason.NO_REFERENCE_CANDLES]: "no_reference_candles",
        [Proto.NotBacktestableReason.READS_VOLUME]: "reads_volume",
    } satisfies ProtoToOutput<Proto.NotBacktestableReason, StrategyNotBacktestableReason>,
} as const;

export const STRATEGY_SETTING_SPEND_VALUES = ["per_order", "total"] as const;
/**
 * Whether a quote setting is an amount the bot spends: `per_order` (spent per order) or `total`
 * (total budget while it runs).
 */
export type StrategySettingSpend = (typeof STRATEGY_SETTING_SPEND_VALUES)[number];

export const SettingFieldSpendCodec = {
    protoToOutput: {
        [Proto.SettingField_Spend.SPEND_UNSPECIFIED]: "unspecified",
        [Proto.SettingField_Spend.PER_ORDER]: "per_order",
        [Proto.SettingField_Spend.TOTAL]: "total",
    } satisfies ProtoToOutput<Proto.SettingField_Spend, StrategySettingSpend>,
} as const;

export const StrategyOrderSideCodec = {
    protoToOutput: {
        [Proto.OrderSide.SIDE_UNSPECIFIED]: "unspecified",
        [Proto.OrderSide.BUY]: "buy",
        [Proto.OrderSide.SELL]: "sell",
    } satisfies ProtoToOutput<Proto.OrderSide, "buy" | "sell">,
} as const;

export const STRATEGY_DEPLOY_WAIT_REASON_VALUES = ["whitelist_required"] as const;
/**
 * What a running deploy waits for from the user: `whitelist_required` means adding the bot
 * subaccount's `address` to the funding account's internal whitelist, then calling `deployBot`
 * again.
 */
export type StrategyDeployWaitReason = (typeof STRATEGY_DEPLOY_WAIT_REASON_VALUES)[number];

export const DeployWaitReasonCodec = {
    protoToOutput: {
        [Proto.DeployWait_Reason.REASON_UNSPECIFIED]: "unspecified",
        [Proto.DeployWait_Reason.WHITELIST_REQUIRED]: "whitelist_required",
    } satisfies ProtoToOutput<Proto.DeployWait_Reason, StrategyDeployWaitReason>,
} as const;

export const STRATEGY_LISTING_STATE_VALUES = ["public", "hidden", "held"] as const;
/**
 * `public` is listed and readable by everyone; `hidden` was unpublished by its author; `held` is
 * held by moderation (see `holdReason`): out of the list, and it can't be published, unpublished
 * or its strategy deleted (`LISTING_HELD`) until moderation releases it.
 */
export type StrategyListingState = (typeof STRATEGY_LISTING_STATE_VALUES)[number];

export const ListingStateCodec = {
    protoToOutput: {
        [Proto.StrategyListing_State.LISTING_STATE_UNSPECIFIED]: "unspecified",
        [Proto.StrategyListing_State.PUBLIC]: "public",
        [Proto.StrategyListing_State.HIDDEN]: "hidden",
        [Proto.StrategyListing_State.HELD]: "held",
    } satisfies ProtoToOutput<Proto.StrategyListing_State, StrategyListingState>,
} as const;

export const STRATEGY_TAG_VALUES = [
    "trend",
    "mean_reversion",
    "grid",
    "dca",
    "market_making",
    "arbitrage",
    "signals",
] as const;
/** A community strategy's type, from a fixed list; markets are never tags. */
export type StrategyTag = (typeof STRATEGY_TAG_VALUES)[number];

export const StrategyTagCodec = {
    inputToProto: {
        trend: Proto.StrategyTag.TREND,
        mean_reversion: Proto.StrategyTag.MEAN_REVERSION,
        grid: Proto.StrategyTag.GRID,
        dca: Proto.StrategyTag.DCA,
        market_making: Proto.StrategyTag.MARKET_MAKING,
        arbitrage: Proto.StrategyTag.ARBITRAGE,
        signals: Proto.StrategyTag.SIGNALS,
    } satisfies InputToProto<StrategyTag, Proto.StrategyTag>,
    protoToOutput: {
        [Proto.StrategyTag.TAG_UNSPECIFIED]: "unspecified",
        [Proto.StrategyTag.TREND]: "trend",
        [Proto.StrategyTag.MEAN_REVERSION]: "mean_reversion",
        [Proto.StrategyTag.GRID]: "grid",
        [Proto.StrategyTag.DCA]: "dca",
        [Proto.StrategyTag.MARKET_MAKING]: "market_making",
        [Proto.StrategyTag.ARBITRAGE]: "arbitrage",
        [Proto.StrategyTag.SIGNALS]: "signals",
    } satisfies ProtoToOutput<Proto.StrategyTag, StrategyTag>,
} as const;

export const STRATEGY_BOT_FUNDS_RETURN_STATUS_VALUES = [
    "processing",
    "completed",
    "nothing_moved",
] as const;
/**
 * `processing` is under way and completes on its own, staying so while open orders still hold
 * amounts (`held`); `completed` credited every asset to the main account; `nothing_moved` ended
 * with nothing left to return.
 */
export type StrategyBotFundsReturnStatus = (typeof STRATEGY_BOT_FUNDS_RETURN_STATUS_VALUES)[number];

export const BotFundsReturnStatusCodec = {
    protoToOutput: {
        [Proto.BotFundsReturnStatus.BOT_FUNDS_RETURN_STATUS_UNSPECIFIED]: "unspecified",
        [Proto.BotFundsReturnStatus.RETURN_PROCESSING]: "processing",
        [Proto.BotFundsReturnStatus.RETURN_COMPLETED]: "completed",
        [Proto.BotFundsReturnStatus.RETURN_NOTHING_MOVED]: "nothing_moved",
    } satisfies ProtoToOutput<Proto.BotFundsReturnStatus, StrategyBotFundsReturnStatus>,
} as const;

export const STRATEGY_REPORT_REASON_VALUES = [
    "misleading_results",
    "harmful_code",
    "spam",
    "copied_without_credit",
    "other",
] as const;
/** Why a community listing is reported; `other` needs a `note`. */
export type StrategyReportReason = (typeof STRATEGY_REPORT_REASON_VALUES)[number];

export const ReportReasonCodec = {
    inputToProto: {
        misleading_results: Proto.ReportReason.MISLEADING_RESULTS,
        harmful_code: Proto.ReportReason.HARMFUL_CODE,
        spam: Proto.ReportReason.SPAM,
        copied_without_credit: Proto.ReportReason.COPIED_WITHOUT_CREDIT,
        other: Proto.ReportReason.OTHER,
    } satisfies InputToProto<StrategyReportReason, Proto.ReportReason>,
} as const;

export const STRATEGY_SCENARIO_TALLY_STATE_VALUES = ["not_run", "running", "done"] as const;
/** Whether a version's behaviour examples have a result. */
export type StrategyScenarioTallyState = (typeof STRATEGY_SCENARIO_TALLY_STATE_VALUES)[number];

export const ScenarioTallyStateCodec = {
    protoToOutput: {
        [Proto.ScenarioTally_State.STATE_UNSPECIFIED]: "unspecified",
        [Proto.ScenarioTally_State.NOT_RUN]: "not_run",
        [Proto.ScenarioTally_State.RUNNING]: "running",
        [Proto.ScenarioTally_State.DONE]: "done",
    } satisfies ProtoToOutput<Proto.ScenarioTally_State, StrategyScenarioTallyState>,
} as const;

export const STRATEGY_BOT_FUNDING_CHANGE_STATUS_VALUES = [
    "processing",
    "completed",
    "refused",
] as const;
export type StrategyBotFundingChangeStatus =
    (typeof STRATEGY_BOT_FUNDING_CHANGE_STATUS_VALUES)[number];

export const BotFundingChangeStatusCodec = {
    protoToOutput: {
        [Proto.BotFundingChange_Status.STATUS_UNSPECIFIED]: "unspecified",
        [Proto.BotFundingChange_Status.FUNDING_CHANGE_PROCESSING]: "processing",
        [Proto.BotFundingChange_Status.FUNDING_CHANGE_COMPLETED]: "completed",
        [Proto.BotFundingChange_Status.FUNDING_CHANGE_REFUSED]: "refused",
    } satisfies ProtoToOutput<Proto.BotFundingChange_Status, StrategyBotFundingChangeStatus>,
} as const;

export const STRATEGY_BOT_FUNDING_CHANGE_REFUSAL_VALUES = [
    "source_insufficient_funds",
    "transfer_not_sent",
    "transfer_not_ready",
    "environment_reset",
    "transfer_refused",
] as const;
export type StrategyBotFundingChangeRefusal =
    (typeof STRATEGY_BOT_FUNDING_CHANGE_REFUSAL_VALUES)[number];

export const BotFundingChangeRefusalCodec = {
    protoToOutput: {
        [Proto.BotFundingChange_Refusal.REFUSAL_UNSPECIFIED]: "unspecified",
        [Proto.BotFundingChange_Refusal.SOURCE_INSUFFICIENT_FUNDS]: "source_insufficient_funds",
        [Proto.BotFundingChange_Refusal.TRANSFER_NOT_SENT]: "transfer_not_sent",
        [Proto.BotFundingChange_Refusal.TRANSFER_NOT_READY]: "transfer_not_ready",
        [Proto.BotFundingChange_Refusal.ENVIRONMENT_RESET]: "environment_reset",
        [Proto.BotFundingChange_Refusal.TRANSFER_REFUSED]: "transfer_refused",
    } satisfies ProtoToOutput<Proto.BotFundingChange_Refusal, StrategyBotFundingChangeRefusal>,
} as const;

export const STRATEGY_BOT_FUNDING_CHANGE_DELIVERY_VALUES = [
    "pending",
    "delivered",
    "not_delivered",
] as const;
export type StrategyBotFundingChangeDelivery =
    (typeof STRATEGY_BOT_FUNDING_CHANGE_DELIVERY_VALUES)[number];

export const BotFundingChangeDeliveryCodec = {
    protoToOutput: {
        [Proto.BotFundingChange_Delivery.DELIVERY_UNSPECIFIED]: "unspecified",
        [Proto.BotFundingChange_Delivery.DELIVERY_PENDING]: "pending",
        [Proto.BotFundingChange_Delivery.DELIVERED]: "delivered",
        [Proto.BotFundingChange_Delivery.NOT_DELIVERED]: "not_delivered",
    } satisfies ProtoToOutput<Proto.BotFundingChange_Delivery, StrategyBotFundingChangeDelivery>,
} as const;

export const STRATEGY_BOT_REFUSAL_CODE_VALUES = [
    "not_sent_expired",
    "not_sent_service_busy",
    "not_sent_bot_starting",
    "not_sent_bot_not_started",
    "not_sent_bot_recovering",
    "not_sent_bot_handed_over",
    "not_sent_limits_not_loaded",
    "not_sent_trading_key_unavailable",
    "not_sent",
    "not_placed",
    "not_placed_platform_restarted",
    "max_open_orders",
    "max_order_size",
    "base_cap_needs_base_size",
    "price_unknown",
    "invalid_order",
    "unreadable_request",
    "exits_unavailable",
    "unavailable",
    "resting_child_unavailable",
    "pov_unavailable",
    "settlement_backlog",
    "settlement_refused",
    "position_unknown",
    "bot_limit_size",
    "bot_limit_market",
    "bot_limit_account",
    "bot_key_missing",
    "bot_signing_failed",
    "bot_oco_not_bound",
    "bot_trigger_not_bound",
    "exchange_refused",
    "exchange_rejected",
    "auth_temporarily_unavailable",
    "auth_timestamp_skew",
    "auth_missing_headers",
    "auth_key_expired",
    "auth_key_disabled",
    "auth_ip_not_allowed",
    "auth_recv_window_invalid",
    "auth_replay_capacity_exhausted",
    "auth_refused",
    "gateway_rate_limited",
    "not_sent_not_enabled",
    "share_basis_unknown",
    "share_too_small",
    "quantity_below_step",
    "dry_run_unavailable",
] as const;
/** Why one of a bot's orders was refused or not sent. */
export type StrategyBotRefusalCode = (typeof STRATEGY_BOT_REFUSAL_CODE_VALUES)[number];

export const BotRefusalCodeCodec = {
    protoToOutput: {
        [Proto.BotRefusalCode.REFUSAL_CODE_UNSPECIFIED]: "unspecified",
        [Proto.BotRefusalCode.NOT_SENT_EXPIRED]: "not_sent_expired",
        [Proto.BotRefusalCode.NOT_SENT_SERVICE_BUSY]: "not_sent_service_busy",
        [Proto.BotRefusalCode.NOT_SENT_BOT_STARTING]: "not_sent_bot_starting",
        [Proto.BotRefusalCode.NOT_SENT_BOT_NOT_STARTED]: "not_sent_bot_not_started",
        [Proto.BotRefusalCode.NOT_SENT_BOT_RECOVERING]: "not_sent_bot_recovering",
        [Proto.BotRefusalCode.NOT_SENT_BOT_HANDED_OVER]: "not_sent_bot_handed_over",
        [Proto.BotRefusalCode.NOT_SENT_LIMITS_NOT_LOADED]: "not_sent_limits_not_loaded",
        [Proto.BotRefusalCode.NOT_SENT_TRADING_KEY_UNAVAILABLE]: "not_sent_trading_key_unavailable",
        [Proto.BotRefusalCode.NOT_SENT]: "not_sent",
        [Proto.BotRefusalCode.NOT_PLACED]: "not_placed",
        [Proto.BotRefusalCode.NOT_PLACED_PLATFORM_RESTARTED]: "not_placed_platform_restarted",
        [Proto.BotRefusalCode.MAX_OPEN_ORDERS]: "max_open_orders",
        [Proto.BotRefusalCode.MAX_ORDER_SIZE]: "max_order_size",
        [Proto.BotRefusalCode.BASE_CAP_NEEDS_BASE_SIZE]: "base_cap_needs_base_size",
        [Proto.BotRefusalCode.PRICE_UNKNOWN]: "price_unknown",
        [Proto.BotRefusalCode.INVALID_ORDER]: "invalid_order",
        [Proto.BotRefusalCode.UNREADABLE_REQUEST]: "unreadable_request",
        [Proto.BotRefusalCode.EXITS_UNAVAILABLE]: "exits_unavailable",
        [Proto.BotRefusalCode.UNAVAILABLE]: "unavailable",
        [Proto.BotRefusalCode.RESTING_CHILD_UNAVAILABLE]: "resting_child_unavailable",
        [Proto.BotRefusalCode.POV_UNAVAILABLE]: "pov_unavailable",
        [Proto.BotRefusalCode.SETTLEMENT_BACKLOG]: "settlement_backlog",
        [Proto.BotRefusalCode.SETTLEMENT_REFUSED]: "settlement_refused",
        [Proto.BotRefusalCode.POSITION_UNKNOWN]: "position_unknown",
        [Proto.BotRefusalCode.BOT_LIMIT_SIZE]: "bot_limit_size",
        [Proto.BotRefusalCode.BOT_LIMIT_MARKET]: "bot_limit_market",
        [Proto.BotRefusalCode.BOT_LIMIT_ACCOUNT]: "bot_limit_account",
        [Proto.BotRefusalCode.BOT_KEY_MISSING]: "bot_key_missing",
        [Proto.BotRefusalCode.BOT_SIGNING_FAILED]: "bot_signing_failed",
        [Proto.BotRefusalCode.BOT_OCO_NOT_BOUND]: "bot_oco_not_bound",
        [Proto.BotRefusalCode.BOT_TRIGGER_NOT_BOUND]: "bot_trigger_not_bound",
        [Proto.BotRefusalCode.EXCHANGE_REFUSED]: "exchange_refused",
        [Proto.BotRefusalCode.EXCHANGE_REJECTED]: "exchange_rejected",
        [Proto.BotRefusalCode.AUTH_TEMPORARILY_UNAVAILABLE]: "auth_temporarily_unavailable",
        [Proto.BotRefusalCode.AUTH_TIMESTAMP_SKEW]: "auth_timestamp_skew",
        [Proto.BotRefusalCode.AUTH_MISSING_HEADERS]: "auth_missing_headers",
        [Proto.BotRefusalCode.AUTH_KEY_EXPIRED]: "auth_key_expired",
        [Proto.BotRefusalCode.AUTH_KEY_DISABLED]: "auth_key_disabled",
        [Proto.BotRefusalCode.AUTH_IP_NOT_ALLOWED]: "auth_ip_not_allowed",
        [Proto.BotRefusalCode.AUTH_RECV_WINDOW_INVALID]: "auth_recv_window_invalid",
        [Proto.BotRefusalCode.AUTH_REPLAY_CAPACITY_EXHAUSTED]: "auth_replay_capacity_exhausted",
        [Proto.BotRefusalCode.AUTH_REFUSED]: "auth_refused",
        [Proto.BotRefusalCode.GATEWAY_RATE_LIMITED]: "gateway_rate_limited",
        [Proto.BotRefusalCode.NOT_SENT_NOT_ENABLED]: "not_sent_not_enabled",
        [Proto.BotRefusalCode.SHARE_BASIS_UNKNOWN]: "share_basis_unknown",
        [Proto.BotRefusalCode.SHARE_TOO_SMALL]: "share_too_small",
        [Proto.BotRefusalCode.QUANTITY_BELOW_STEP]: "quantity_below_step",
        [Proto.BotRefusalCode.DRY_RUN_UNAVAILABLE]: "dry_run_unavailable",
    } satisfies ProtoToOutput<Proto.BotRefusalCode, StrategyBotRefusalCode>,
} as const;

export const STRATEGY_WEEKDAY_VALUES = [
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
] as const;
export type StrategyWeekday = (typeof STRATEGY_WEEKDAY_VALUES)[number];

export const StrategyWeekdayCodec = {
    protoToOutput: {
        [Proto.Weekday.WEEKDAY_UNSPECIFIED]: "unspecified",
        [Proto.Weekday.MONDAY]: "monday",
        [Proto.Weekday.TUESDAY]: "tuesday",
        [Proto.Weekday.WEDNESDAY]: "wednesday",
        [Proto.Weekday.THURSDAY]: "thursday",
        [Proto.Weekday.FRIDAY]: "friday",
        [Proto.Weekday.SATURDAY]: "saturday",
        [Proto.Weekday.SUNDAY]: "sunday",
    } satisfies ProtoToOutput<Proto.Weekday, StrategyWeekday>,
} as const;

export const STRATEGY_CROSS_DIRECTION_VALUES = ["above", "below"] as const;
export type StrategyCrossDirection = (typeof STRATEGY_CROSS_DIRECTION_VALUES)[number];

export const StrategyCrossDirectionCodec = {
    protoToOutput: {
        [Proto.CrossDirection.CROSS_DIRECTION_UNSPECIFIED]: "unspecified",
        [Proto.CrossDirection.ABOVE]: "above",
        [Proto.CrossDirection.BELOW]: "below",
    } satisfies ProtoToOutput<Proto.CrossDirection, StrategyCrossDirection>,
} as const;
