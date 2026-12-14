import * as Proto from "../../gen/chain/withdraw/v1/auto_withdraw_pb.js";
import type { InputToProto, ProtoToOutput } from "../../utils/types.js";

export const AUTO_WITHDRAW_CADENCE_VALUES = [
    "hourly",
    "daily",
    "weekly",
    "biweekly",
    "monthly",
] as const;
export type AutoWithdrawCadence = (typeof AUTO_WITHDRAW_CADENCE_VALUES)[number];

export const AUTO_WITHDRAW_WEEKDAY_VALUES = [
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
] as const;
export type AutoWithdrawWeekday = (typeof AUTO_WITHDRAW_WEEKDAY_VALUES)[number];

export const AUTO_WITHDRAW_RUN_STATE_VALUES = [
    "planned",
    "paying",
    "completed",
    "partially_failed",
    "failed",
    "skipped",
    "converting",
] as const;
/** `converting`: the run's conversions into the payout asset are executing; show it in progress. */
export type AutoWithdrawRunState = (typeof AUTO_WITHDRAW_RUN_STATE_VALUES)[number];

export const AUTO_WITHDRAW_STEP_STATE_VALUES = [
    "pending",
    "submitting",
    "submitted",
    "completed",
    "failed",
    "skipped",
] as const;
export type AutoWithdrawStepState = (typeof AUTO_WITHDRAW_STEP_STATE_VALUES)[number];

export const AUTO_WITHDRAW_CONVERSION_WAIT_REASON_VALUES = ["open_swap_limit"] as const;
/**
 * Why a conversion is waiting to place its swap; cleared once it progresses. Distinct from a
 * terminal `skipReason`.
 */
export type AutoWithdrawConversionWaitReason =
    (typeof AUTO_WITHDRAW_CONVERSION_WAIT_REASON_VALUES)[number];

export const AUTO_WITHDRAW_PREVIEW_STATUS_VALUES = [
    "will_pay",
    "rolls_over",
    "no_destination",
    "paused",
] as const;
export type AutoWithdrawPreviewStatus = (typeof AUTO_WITHDRAW_PREVIEW_STATUS_VALUES)[number];

export const AUTO_WITHDRAW_CHECK_OUTCOME_VALUES = [
    "no_payout",
    "run_started",
    "deferred",
    "missed",
] as const;
/**
 * What happened at a scheduled check: nothing payable (`no_payout`), a run started
 * (`run_started`), an earlier run was still open (`deferred`, which can acquire its decision
 * later), or the slot passed without a check (`missed`).
 */
export type AutoWithdrawCheckOutcome = (typeof AUTO_WITHDRAW_CHECK_OUTCOME_VALUES)[number];

export const AutoWithdrawCheckOutcomeCodec = {
    inputToProto: {
        no_payout: Proto.AutoWithdrawCheckOutcome.NO_PAYOUT,
        run_started: Proto.AutoWithdrawCheckOutcome.RUN_STARTED,
        deferred: Proto.AutoWithdrawCheckOutcome.DEFERRED,
        missed: Proto.AutoWithdrawCheckOutcome.MISSED,
    } satisfies InputToProto<AutoWithdrawCheckOutcome, Proto.AutoWithdrawCheckOutcome>,
    protoToOutput: {
        [Proto.AutoWithdrawCheckOutcome.CHECK_OUTCOME_UNSPECIFIED]: "unspecified",
        [Proto.AutoWithdrawCheckOutcome.NO_PAYOUT]: "no_payout",
        [Proto.AutoWithdrawCheckOutcome.RUN_STARTED]: "run_started",
        [Proto.AutoWithdrawCheckOutcome.DEFERRED]: "deferred",
        [Proto.AutoWithdrawCheckOutcome.MISSED]: "missed",
    } satisfies ProtoToOutput<Proto.AutoWithdrawCheckOutcome, AutoWithdrawCheckOutcome>,
} as const;

export const AutoWithdrawCadenceCodec = {
    inputToProto: {
        hourly: Proto.AutoWithdrawCadence.HOURLY,
        daily: Proto.AutoWithdrawCadence.DAILY,
        weekly: Proto.AutoWithdrawCadence.WEEKLY,
        biweekly: Proto.AutoWithdrawCadence.BIWEEKLY,
        monthly: Proto.AutoWithdrawCadence.MONTHLY,
    } satisfies InputToProto<AutoWithdrawCadence, Proto.AutoWithdrawCadence>,
} as const;

export const AutoWithdrawWeekdayCodec = {
    inputToProto: {
        monday: Proto.AutoWithdrawWeekday.MONDAY,
        tuesday: Proto.AutoWithdrawWeekday.TUESDAY,
        wednesday: Proto.AutoWithdrawWeekday.WEDNESDAY,
        thursday: Proto.AutoWithdrawWeekday.THURSDAY,
        friday: Proto.AutoWithdrawWeekday.FRIDAY,
        saturday: Proto.AutoWithdrawWeekday.SATURDAY,
        sunday: Proto.AutoWithdrawWeekday.SUNDAY,
    } satisfies InputToProto<AutoWithdrawWeekday, Proto.AutoWithdrawWeekday>,
    protoToOutput: {
        [Proto.AutoWithdrawWeekday.WEEKDAY_UNSPECIFIED]: "unspecified",
        [Proto.AutoWithdrawWeekday.MONDAY]: "monday",
        [Proto.AutoWithdrawWeekday.TUESDAY]: "tuesday",
        [Proto.AutoWithdrawWeekday.WEDNESDAY]: "wednesday",
        [Proto.AutoWithdrawWeekday.THURSDAY]: "thursday",
        [Proto.AutoWithdrawWeekday.FRIDAY]: "friday",
        [Proto.AutoWithdrawWeekday.SATURDAY]: "saturday",
        [Proto.AutoWithdrawWeekday.SUNDAY]: "sunday",
    } satisfies ProtoToOutput<Proto.AutoWithdrawWeekday, AutoWithdrawWeekday>,
} as const;

export const AutoWithdrawRunStateCodec = {
    protoToOutput: {
        [Proto.AutoWithdrawRunState.RUN_STATE_UNSPECIFIED]: "unspecified",
        [Proto.AutoWithdrawRunState.RUN_PLANNED]: "planned",
        [Proto.AutoWithdrawRunState.RUN_PAYING]: "paying",
        [Proto.AutoWithdrawRunState.RUN_COMPLETED]: "completed",
        [Proto.AutoWithdrawRunState.RUN_PARTIALLY_FAILED]: "partially_failed",
        [Proto.AutoWithdrawRunState.RUN_FAILED]: "failed",
        [Proto.AutoWithdrawRunState.RUN_SKIPPED]: "skipped",
        [Proto.AutoWithdrawRunState.RUN_CONVERTING]: "converting",
    } satisfies ProtoToOutput<Proto.AutoWithdrawRunState, AutoWithdrawRunState>,
} as const;

export const AutoWithdrawStepStateCodec = {
    protoToOutput: {
        [Proto.AutoWithdrawStepState.STEP_STATE_UNSPECIFIED]: "unspecified",
        [Proto.AutoWithdrawStepState.STEP_PENDING]: "pending",
        [Proto.AutoWithdrawStepState.STEP_SUBMITTING]: "submitting",
        [Proto.AutoWithdrawStepState.STEP_SUBMITTED]: "submitted",
        [Proto.AutoWithdrawStepState.STEP_COMPLETED]: "completed",
        [Proto.AutoWithdrawStepState.STEP_FAILED]: "failed",
        [Proto.AutoWithdrawStepState.STEP_SKIPPED]: "skipped",
    } satisfies ProtoToOutput<Proto.AutoWithdrawStepState, AutoWithdrawStepState>,
} as const;

export const AutoWithdrawConversionWaitReasonCodec = {
    protoToOutput: {
        [Proto.AutoWithdrawConversionWaitReason.WAIT_REASON_UNSPECIFIED]: "unspecified",
        [Proto.AutoWithdrawConversionWaitReason.OPEN_SWAP_LIMIT]: "open_swap_limit",
    } satisfies ProtoToOutput<
        Proto.AutoWithdrawConversionWaitReason,
        AutoWithdrawConversionWaitReason
    >,
} as const;

export const AutoWithdrawPreviewStatusCodec = {
    protoToOutput: {
        [Proto.AutoWithdrawPreviewStatus.PREVIEW_STATUS_UNSPECIFIED]: "unspecified",
        [Proto.AutoWithdrawPreviewStatus.WILL_PAY]: "will_pay",
        [Proto.AutoWithdrawPreviewStatus.ROLLS_OVER]: "rolls_over",
        [Proto.AutoWithdrawPreviewStatus.NO_DESTINATION]: "no_destination",
        [Proto.AutoWithdrawPreviewStatus.PAUSED]: "paused",
    } satisfies ProtoToOutput<Proto.AutoWithdrawPreviewStatus, AutoWithdrawPreviewStatus>,
} as const;

/** Why a rule paused itself. Unknown future reasons pass through as strings. */
export type AutoWithdrawPauseReason =
    | "destination_not_whitelisted"
    | "destination_invalid"
    | "authority_revoked"
    | (string & {});

/** Why a run was skipped or failed without paying. Unknown future reasons pass through as strings. */
export type AutoWithdrawRunReason =
    | "nothing_to_pay"
    | "price_unavailable"
    | "rule_superseded"
    | "conversion_failed"
    /** Settled conversions yielded less than the minimum. */
    | "converted_below_minimum"
    /** The available balance fell below a payable amount. */
    | "balance_no_longer_available"
    /** The balance read had yet to include all credits. */
    | "conversion_credit_pending"
    | (string & {});

/** Why a step was skipped or failed. Open string vocabulary; unknown future reasons pass through as strings. */
export type AutoWithdrawStepReason =
    | "below_minimum"
    /** Available balance was not above the destination's `keepAtLeast` when the payout was calculated. */
    | "below_reserve"
    /** Less was available when the payout was made than when it was calculated, so nothing was paid. */
    | "insufficient_balance"
    /** The account was being liquidated when the payout was made, so nothing was paid; the rule keeps running. */
    | "account_liquidating"
    | "price_unavailable"
    | "rule_superseded"
    | "destination_not_whitelisted"
    | "destination_cooling_down"
    /** Withdrawals of the asset to the destination network are suspended; the funds stay for a later run. */
    | "route_suspended"
    /** The destination route's Zipper `supplyStatus` is `missing` or `stale`; the funds stay for a later run. */
    | "supply_unavailable"
    | "authority_revoked"
    | "gateway_capacity_insufficient"
    /** The environment does not allow withdrawals; the funds stay on the account. */
    | "withdrawals_disabled"
    /** The rule was authorized in an earlier rule format; nothing was paid. */
    | "mandate_format_outdated"
    | "converted_below_minimum"
    | "balance_no_longer_available"
    | "conversion_credit_pending"
    | "withdrawal_released"
    | "withdrawal_failed"
    | (string & {});

/**
 * Why an asset a conversion rule lists was not, or would not be, converted; its balance stays
 * on the account. A run can also report `conversion_refused`, `rule_superseded` or
 * `policy_denied` (the rule's author lost the swap permission). Open string vocabulary; unknown
 * future reasons pass through as strings.
 */
export type AutoWithdrawConversionSkipReason =
    | "route_unsupported"
    | "below_minimum"
    | "above_maximum"
    | "source_below_reserve"
    | "source_cap_zero"
    | "dust"
    | "conversion_unavailable"
    | "price_unavailable"
    | "conversion_not_planned"
    | "source_cap_exceeded"
    | "reserve_input_mismatch"
    | "conversion_refused"
    | "rule_superseded"
    | "policy_denied"
    | (string & {});

/**
 * Why part or all of an asset's balance would stay on the account in a previewed run. On a
 * rule with a conversion, `converts` means the asset is converted instead (see `conversion`), and a
 * conversion skip reason means it would stay unconverted. Open string vocabulary; unknown future
 * reasons pass through as strings.
 */
export type AutoWithdrawHoldReason =
    | "below_reserve"
    | "below_minimum"
    | "price_unavailable"
    | "no_destination"
    | "destination_cooling_down"
    | "above_max"
    | "keep_at_least"
    | "dust"
    | "converts"
    | "supply_missing"
    | "supply_stale"
    | "amount_exceeds_supply"
    | AutoWithdrawConversionSkipReason;

/**
 * A check's reason: the hold reason its destinations share (`mixed` when they differ), or why a
 * slot was missed. Open string vocabulary; unknown future reasons pass through as strings.
 */
export type AutoWithdrawCheckReason = AutoWithdrawHoldReason | "mixed";
