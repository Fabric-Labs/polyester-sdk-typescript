import * as Proto from "../../gen/ai/v1/assistant_pb.js";
import type { InputToProto, ProtoToOutput } from "../../utils/types.js";

export const ASSISTANT_MESSAGE_ROLE_VALUES = ["user", "assistant"] as const;
export type AssistantMessageRole = (typeof ASSISTANT_MESSAGE_ROLE_VALUES)[number];

export const ASSISTANT_FAILURE_CATEGORY_VALUES = [
    "canceled",
    "budget_exceeded",
    "permission_denied",
    "model_unavailable",
    "unexpected_error",
    "model_key_refused",
    "daily_limit_reached",
    "assistant_paused",
] as const;
export type AssistantFailureCategory = (typeof ASSISTANT_FAILURE_CATEGORY_VALUES)[number];

export const ASSISTANT_APPROVAL_DECISION_VALUES = ["approve", "reject"] as const;
export type AssistantApprovalDecision = (typeof ASSISTANT_APPROVAL_DECISION_VALUES)[number];

export const ASSISTANT_APPROVAL_STATUS_VALUES = [
    "pending",
    "approved",
    "rejected",
    "expired",
    "cancelled",
] as const;
export type AssistantApprovalStatus = (typeof ASSISTANT_APPROVAL_STATUS_VALUES)[number];

export const ASSISTANT_MEMORY_KIND_VALUES = ["fact", "planning_figure", "profile"] as const;
export type AssistantMemoryKind = (typeof ASSISTANT_MEMORY_KIND_VALUES)[number];

export const ASSISTANT_KEY_STATE_VALUES = ["active", "disabled"] as const;
export type AssistantKeyState = (typeof ASSISTANT_KEY_STATE_VALUES)[number];

export const ASSISTANT_BALANCE_SIDE_VALUES = ["funding", "trading"] as const;
export type AssistantBalanceSide = (typeof ASSISTANT_BALANCE_SIDE_VALUES)[number];

/**
 * Display preferences a client lets the assistant change: `appearance` (`light`, `dark`,
 * `system`), `language` (`en`, `fr`, `zh-CN`), `currency` (a fiat code such as `EUR`),
 * `date_format` (a pattern such as `yyyy-MM-dd`), `time_format` (`12h`, `24h`), `number_format`
 * (`US`, `EU`, `SPACE`, `CH`, `IN`, `NONE`), `week_start` (`0` Sunday to `6` Saturday) and
 * `sounds` (`on`, `off`).
 */
export const ASSISTANT_DISPLAY_SETTING_VALUES = [
    "appearance",
    "language",
    "currency",
    "date_format",
    "time_format",
    "number_format",
    "week_start",
    "sounds",
] as const;
export type AssistantDisplaySetting = (typeof ASSISTANT_DISPLAY_SETTING_VALUES)[number];

export const ASSISTANT_MODEL_KEY_CHECK_VALUES = [
    "valid",
    "rejected",
    "no_quota",
    "model_unavailable",
] as const;
export type AssistantModelKeyCheck = (typeof ASSISTANT_MODEL_KEY_CHECK_VALUES)[number];

export const ASSISTANT_FUNDING_MODE_VALUES = ["credits", "own_key", "sponsored"] as const;
/**
 * What pays: free daily `credits`, the caller's `own_key`, or `sponsored` (Polyester pays; only a
 * subagent's work, never a message).
 */
export type AssistantFundingMode = (typeof ASSISTANT_FUNDING_MODE_VALUES)[number];

export const ASSISTANT_ACCOUNT_SELECTION_VALUES = ["none"] as const;
/** `"none"`: the run reads no account and answers about the markets and Polyester only. */
export type AssistantAccountSelection = (typeof ASSISTANT_ACCOUNT_SELECTION_VALUES)[number];

export const AccountSelectionCodec = {
    inputToProto: {
        none: Proto.AccountSelection.NONE,
    } satisfies InputToProto<AssistantAccountSelection, Proto.AccountSelection>,
} as const;

export const ASSISTANT_KEY_VIEW_VALUES = ["full"] as const;
/** `"full"` adds each key's account name (`label`). */
export type AssistantKeyView = (typeof ASSISTANT_KEY_VIEW_VALUES)[number];

export const ASSISTANT_UI_TOOL_VALUES = ["snapshot", "query", "open_destination", "act"] as const;
/** Kind of UI tool a browser tab can run on the user's open page during a run. */
export type AssistantUiTool = (typeof ASSISTANT_UI_TOOL_VALUES)[number];

export const ASSISTANT_UI_TOOL_SUBMIT_OUTCOME_VALUES = [
    "done",
    "failed",
    "declined",
    "interrupted",
] as const;
/** Terminal outcome a browser tab submits to `submitUiToolResult`. */
export type AssistantUiToolSubmitOutcome = (typeof ASSISTANT_UI_TOOL_SUBMIT_OUTCOME_VALUES)[number];

export const ASSISTANT_UI_TOOL_STATUS_VALUES = [
    ...ASSISTANT_UI_TOOL_SUBMIT_OUTCOME_VALUES,
    "timed_out",
    "cancelled",
] as const;
/** Where a UI tool call ended. */
export type AssistantUiToolStatus = (typeof ASSISTANT_UI_TOOL_STATUS_VALUES)[number];

export const AssistantKeyViewCodec = {
    inputToProto: {
        full: Proto.AssistantKeyView.FULL,
    } satisfies InputToProto<AssistantKeyView, Proto.AssistantKeyView>,
} as const;

export const DisplaySettingCodec = {
    inputToProto: {
        appearance: Proto.DisplaySetting.APPEARANCE,
        language: Proto.DisplaySetting.LANGUAGE,
        currency: Proto.DisplaySetting.CURRENCY,
        date_format: Proto.DisplaySetting.DATE_FORMAT,
        time_format: Proto.DisplaySetting.TIME_FORMAT,
        number_format: Proto.DisplaySetting.NUMBER_FORMAT,
        week_start: Proto.DisplaySetting.WEEK_START,
        sounds: Proto.DisplaySetting.SOUNDS,
    } satisfies InputToProto<AssistantDisplaySetting, Proto.DisplaySetting>,
    protoToOutput: {
        [Proto.DisplaySetting.SETTING_UNSPECIFIED]: "unspecified",
        [Proto.DisplaySetting.APPEARANCE]: "appearance",
        [Proto.DisplaySetting.LANGUAGE]: "language",
        [Proto.DisplaySetting.CURRENCY]: "currency",
        [Proto.DisplaySetting.DATE_FORMAT]: "date_format",
        [Proto.DisplaySetting.TIME_FORMAT]: "time_format",
        [Proto.DisplaySetting.NUMBER_FORMAT]: "number_format",
        [Proto.DisplaySetting.WEEK_START]: "week_start",
        [Proto.DisplaySetting.SOUNDS]: "sounds",
    } satisfies ProtoToOutput<Proto.DisplaySetting, AssistantDisplaySetting>,
} as const;

export type AssistantReferencePriceSource = "best_bid" | "best_ask" | "last_price" | "index_price";
export type AssistantTriggerDirection = "at_or_above" | "at_or_below";
export type AssistantOrderPriceField =
    | "limit_price"
    | "trigger_price"
    | "activation_price"
    | "ladder_low_price"
    | "ladder_high_price"
    | "take_profit_trigger_price"
    | "take_profit_limit_price"
    | "stop_loss_trigger_price"
    | "stop_loss_limit_price"
    | "trailing_stop_activation_price"
    | "trailing_stop_limit_price";
export type AssistantPriceOffsetDirection = "above" | "below";
export type AssistantPriceRounding = "down" | "up";
export type AssistantUnfilledSlicePolicy = "cancel_before_next";
export type AssistantTriggerChangeAction = "modify" | "pause" | "resume";

export const MessageRoleCodec = {
    protoToOutput: {
        [Proto.MessageRole.ROLE_UNSPECIFIED]: "unspecified",
        [Proto.MessageRole.USER]: "user",
        [Proto.MessageRole.ASSISTANT]: "assistant",
    } satisfies ProtoToOutput<Proto.MessageRole, AssistantMessageRole>,
} as const;

export const FailureCategoryCodec = {
    protoToOutput: {
        [Proto.FailureCategory.FAILURE_UNSPECIFIED]: "unspecified",
        [Proto.FailureCategory.CANCELLED]: "canceled",
        [Proto.FailureCategory.BUDGET_EXCEEDED]: "budget_exceeded",
        [Proto.FailureCategory.PERMISSION_DENIED]: "permission_denied",
        [Proto.FailureCategory.MODEL_UNAVAILABLE]: "model_unavailable",
        [Proto.FailureCategory.UNEXPECTED_ERROR]: "unexpected_error",
        [Proto.FailureCategory.MODEL_KEY_REFUSED]: "model_key_refused",
        [Proto.FailureCategory.DAILY_LIMIT_REACHED]: "daily_limit_reached",
        [Proto.FailureCategory.ASSISTANT_PAUSED]: "assistant_paused",
    } satisfies ProtoToOutput<Proto.FailureCategory, AssistantFailureCategory>,
} as const;

export const ModelKeyCheckCodec = {
    protoToOutput: {
        [Proto.ModelKeyCheck.KEY_CHECK_UNSPECIFIED]: "unspecified",
        [Proto.ModelKeyCheck.KEY_VALID]: "valid",
        [Proto.ModelKeyCheck.KEY_REJECTED]: "rejected",
        [Proto.ModelKeyCheck.KEY_NO_QUOTA]: "no_quota",
        [Proto.ModelKeyCheck.KEY_MODEL_UNAVAILABLE]: "model_unavailable",
    } satisfies ProtoToOutput<Proto.ModelKeyCheck, AssistantModelKeyCheck>,
} as const;

/** The contract says to read a mode this build does not know as `credits`. */
export const FundingModeCodec = {
    protoToOutput: {
        [Proto.FundingMode.FUNDING_UNSPECIFIED]: "credits",
        [Proto.FundingMode.CREDITS]: "credits",
        [Proto.FundingMode.OWN_KEY]: "own_key",
        [Proto.FundingMode.SPONSORED]: "sponsored",
    } satisfies ProtoToOutput<Proto.FundingMode, AssistantFundingMode>,
} as const;

/** A subagent's funding: `"unspecified"` when the server did not say or sent a mode this build does not know. */
export const SubagentFundingCodec = {
    protoToOutput: {
        [Proto.FundingMode.FUNDING_UNSPECIFIED]: "unspecified",
        [Proto.FundingMode.CREDITS]: "credits",
        [Proto.FundingMode.OWN_KEY]: "own_key",
        [Proto.FundingMode.SPONSORED]: "sponsored",
    } satisfies ProtoToOutput<Proto.FundingMode, AssistantFundingMode>,
} as const;

export const BalanceSideCodec = {
    protoToOutput: {
        [Proto.BalanceSide.SIDE_UNSPECIFIED]: "unspecified",
        [Proto.BalanceSide.FUNDING]: "funding",
        [Proto.BalanceSide.TRADING]: "trading",
    } satisfies ProtoToOutput<Proto.BalanceSide, AssistantBalanceSide>,
} as const;

export const ApprovalDecisionCodec = {
    inputToProto: {
        approve: Proto.ApprovalDecision.APPROVE,
        reject: Proto.ApprovalDecision.REJECT,
    } satisfies InputToProto<AssistantApprovalDecision, Proto.ApprovalDecision>,
} as const;

export const ApprovalStatusCodec = {
    protoToOutput: {
        [Proto.ApprovalStatus.APPROVAL_UNSPECIFIED]: "unspecified",
        [Proto.ApprovalStatus.PENDING]: "pending",
        [Proto.ApprovalStatus.APPROVED]: "approved",
        [Proto.ApprovalStatus.REJECTED]: "rejected",
        [Proto.ApprovalStatus.EXPIRED]: "expired",
        [Proto.ApprovalStatus.APPROVAL_CANCELLED]: "cancelled",
    } satisfies ProtoToOutput<Proto.ApprovalStatus, AssistantApprovalStatus>,
} as const;

export const MemoryKindCodec = {
    protoToOutput: {
        [Proto.MemoryKind.KIND_UNSPECIFIED]: "unspecified",
        [Proto.MemoryKind.FACT]: "fact",
        [Proto.MemoryKind.PLANNING_FIGURE]: "planning_figure",
        [Proto.MemoryKind.PROFILE]: "profile",
    } satisfies ProtoToOutput<Proto.MemoryKind, AssistantMemoryKind>,
} as const;

export const AssistantKeyStateCodec = {
    protoToOutput: {
        [Proto.AssistantKeyState.KEY_STATE_UNSPECIFIED]: "unspecified",
        [Proto.AssistantKeyState.ACTIVE]: "active",
        [Proto.AssistantKeyState.DISABLED]: "disabled",
    } satisfies ProtoToOutput<Proto.AssistantKeyState, AssistantKeyState>,
} as const;

export const ReferencePriceSourceCodec = {
    protoToOutput: {
        [Proto.ReferencePriceSource.PRICE_SOURCE_UNSPECIFIED]: "unspecified",
        [Proto.ReferencePriceSource.BEST_BID]: "best_bid",
        [Proto.ReferencePriceSource.BEST_ASK]: "best_ask",
        [Proto.ReferencePriceSource.LAST_PRICE]: "last_price",
        [Proto.ReferencePriceSource.INDEX_PRICE]: "index_price",
    } satisfies ProtoToOutput<Proto.ReferencePriceSource, AssistantReferencePriceSource>,
} as const;

export const TriggerDirectionCodec = {
    protoToOutput: {
        [Proto.TriggerDirection.DIRECTION_UNSPECIFIED]: "unspecified",
        [Proto.TriggerDirection.AT_OR_ABOVE]: "at_or_above",
        [Proto.TriggerDirection.AT_OR_BELOW]: "at_or_below",
    } satisfies ProtoToOutput<Proto.TriggerDirection, AssistantTriggerDirection>,
} as const;

export const OrderPriceFieldCodec = {
    protoToOutput: {
        [Proto.OrderPriceField.PRICE_FIELD_UNSPECIFIED]: "unspecified",
        [Proto.OrderPriceField.LIMIT_PRICE]: "limit_price",
        [Proto.OrderPriceField.TRIGGER_PRICE]: "trigger_price",
        [Proto.OrderPriceField.ACTIVATION_PRICE]: "activation_price",
        [Proto.OrderPriceField.LADDER_LOW_PRICE]: "ladder_low_price",
        [Proto.OrderPriceField.LADDER_HIGH_PRICE]: "ladder_high_price",
        [Proto.OrderPriceField.TAKE_PROFIT_TRIGGER_PRICE]: "take_profit_trigger_price",
        [Proto.OrderPriceField.TAKE_PROFIT_LIMIT_PRICE]: "take_profit_limit_price",
        [Proto.OrderPriceField.STOP_LOSS_TRIGGER_PRICE]: "stop_loss_trigger_price",
        [Proto.OrderPriceField.STOP_LOSS_LIMIT_PRICE]: "stop_loss_limit_price",
        [Proto.OrderPriceField.TRAILING_STOP_ACTIVATION_PRICE]: "trailing_stop_activation_price",
        [Proto.OrderPriceField.TRAILING_STOP_LIMIT_PRICE]: "trailing_stop_limit_price",
    } satisfies ProtoToOutput<Proto.OrderPriceField, AssistantOrderPriceField>,
} as const;

export const PriceOffsetDirectionCodec = {
    protoToOutput: {
        [Proto.PriceOffsetDirection.OFFSET_DIRECTION_UNSPECIFIED]: "unspecified",
        [Proto.PriceOffsetDirection.ABOVE]: "above",
        [Proto.PriceOffsetDirection.BELOW]: "below",
    } satisfies ProtoToOutput<Proto.PriceOffsetDirection, AssistantPriceOffsetDirection>,
} as const;

export const PriceRoundingCodec = {
    protoToOutput: {
        [Proto.PriceRounding.ROUNDING_UNSPECIFIED]: "unspecified",
        [Proto.PriceRounding.DOWN]: "down",
        [Proto.PriceRounding.UP]: "up",
    } satisfies ProtoToOutput<Proto.PriceRounding, AssistantPriceRounding>,
} as const;

export const UnfilledSlicePolicyCodec = {
    protoToOutput: {
        [Proto.UnfilledSlicePolicy.UNFILLED_SLICE_UNSPECIFIED]: "unspecified",
        [Proto.UnfilledSlicePolicy.CANCEL_BEFORE_NEXT]: "cancel_before_next",
    } satisfies ProtoToOutput<Proto.UnfilledSlicePolicy, AssistantUnfilledSlicePolicy>,
} as const;

export const TriggerChangeActionCodec = {
    protoToOutput: {
        [Proto.TriggerChangeAction.TRIGGER_CHANGE_UNSPECIFIED]: "unspecified",
        [Proto.TriggerChangeAction.MODIFY]: "modify",
        [Proto.TriggerChangeAction.PAUSE]: "pause",
        [Proto.TriggerChangeAction.RESUME]: "resume",
    } satisfies ProtoToOutput<Proto.TriggerChangeAction, AssistantTriggerChangeAction>,
} as const;

export const UiToolCodec = {
    inputToProto: {
        snapshot: Proto.UiTool.UI_SNAPSHOT,
        query: Proto.UiTool.UI_QUERY,
        open_destination: Proto.UiTool.UI_OPEN_DESTINATION,
        act: Proto.UiTool.UI_ACT,
    } satisfies InputToProto<AssistantUiTool, Proto.UiTool>,
    protoToOutput: {
        [Proto.UiTool.UI_TOOL_UNSPECIFIED]: "unspecified",
        [Proto.UiTool.UI_SNAPSHOT]: "snapshot",
        [Proto.UiTool.UI_QUERY]: "query",
        [Proto.UiTool.UI_OPEN_DESTINATION]: "open_destination",
        [Proto.UiTool.UI_ACT]: "act",
    } satisfies ProtoToOutput<Proto.UiTool, AssistantUiTool>,
} as const;

export const UiToolStatusCodec = {
    inputToProto: {
        done: Proto.UiToolStatus.TOOL_DONE,
        failed: Proto.UiToolStatus.TOOL_FAILED,
        declined: Proto.UiToolStatus.TOOL_DECLINED,
        interrupted: Proto.UiToolStatus.TOOL_INTERRUPTED,
    } satisfies InputToProto<AssistantUiToolSubmitOutcome, Proto.UiToolStatus>,
    protoToOutput: {
        [Proto.UiToolStatus.UI_TOOL_STATUS_UNSPECIFIED]: "unspecified",
        [Proto.UiToolStatus.TOOL_DONE]: "done",
        [Proto.UiToolStatus.TOOL_FAILED]: "failed",
        [Proto.UiToolStatus.TOOL_DECLINED]: "declined",
        [Proto.UiToolStatus.TOOL_INTERRUPTED]: "interrupted",
        [Proto.UiToolStatus.TOOL_TIMED_OUT]: "timed_out",
        [Proto.UiToolStatus.TOOL_CANCELLED]: "cancelled",
    } satisfies ProtoToOutput<Proto.UiToolStatus, AssistantUiToolStatus>,
} as const;
