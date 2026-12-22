import * as v from "valibot";
import * as Proto from "../../gen/chain/withdraw/v1/auto_withdraw_pb.js";
import {
    AccountScopeInputEntries,
    accountScopeToSubaccountId,
} from "../../shared/account-scope.js";
import {
    decimalInputToE18,
    E18_SCALE,
    scaledToDecimalOutput,
} from "../../shared/decimal-surface.js";
import { ValidationError } from "../../shared/errors.js";
import { enumLabel, enumLabelSchema } from "../../shared/proto-enum-codec.js";
import {
    BigIntStringSchema,
    optionalPublicIdInputSchema,
    OptionalTimestampMsSchema,
    publicIdInputSchema,
    publicIdOrEmptySchema,
    TimestampMsSchema,
    U128Schema,
} from "../../shared/schemas.js";
import { PROTOBUF_UINT32_MAX } from "../../shared/wire-bounds.js";
import { msToTimestamp } from "../../utils/timestamp.js";
import { formatNullablePublicId } from "../../utils/public-id.js";
import { removeUndefined } from "../../utils/remove-undefined.js";
import type { DecodedEnum } from "../../utils/types.js";
import { fromU128, toU128 } from "../../utils/u128.js";
import { AutoWithdrawFundsLocationCodec } from "../notifications/notifications.codecs.js";
import { PositiveUint32InputSchema } from "../shared.js";
import { SwapReasonCodec, SwapStatusCodec } from "../swap/swap.codecs.js";
import { SwapExecutionSchema, SwapLegSchema } from "../swap/swap.schemas.js";
import { AUTO_WITHDRAW_CONVERSION_TWAP_DEFAULT_DURATION_MS } from "./auto-withdraw.constants.js";
import {
    AUTO_WITHDRAW_CHECK_OUTCOME_VALUES,
    AUTO_WITHDRAW_WEEKDAY_VALUES,
    AutoWithdrawCadenceCodec,
    AutoWithdrawCheckOutcomeCodec,
    AutoWithdrawConversionWaitReasonCodec,
    AutoWithdrawPreviewStatusCodec,
    AutoWithdrawRunStateCodec,
    AutoWithdrawStepStateCodec,
    AutoWithdrawWeekdayCodec,
    type AutoWithdrawConversionSkipReason,
    type AutoWithdrawHoldReason,
    type AutoWithdrawCheckReason,
    type AutoWithdrawPauseReason,
    type AutoWithdrawRunReason,
    type AutoWithdrawStepReason,
    type AutoWithdrawWeekday,
} from "./auto-withdraw.codecs.js";

function e18ToDecimal(value: v.InferOutput<typeof U128Schema> | undefined): string {
    return scaledToDecimalOutput(fromU128(value), E18_SCALE);
}

/** Unset means unknown or omitted, never zero. */
function optionalE18ToDecimal(value: v.InferOutput<typeof U128Schema> | undefined): string | null {
    return value ? e18ToDecimal(value) : null;
}

const AccountScopedInputSchema = v.strictObject({ ...AccountScopeInputEntries });

export type AutoWithdrawScopedInput = v.InferInput<typeof AccountScopedInputSchema>;

export const AutoWithdrawScopedInputSchema = v.pipe(
    AccountScopedInputSchema,
    v.transform(({ account }) => ({ subaccountId: accountScopeToSubaccountId(account) })),
);

const RuleIdInputSchema = publicIdInputSchema("autoWithdrawRule", "ruleId");

const Uint32InputSchema = v.pipe(
    v.number(),
    v.integer(),
    v.minValue(0),
    v.maxValue(PROTOBUF_UINT32_MAX),
);
const MinuteOfDaySchema = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(1439));
const MinuteOfHourSchema = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(59));
const DayOfMonthSchema = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(31));
const WeekdaySchema = v.picklist(AUTO_WITHDRAW_WEEKDAY_VALUES);
const AnchorDateSchema = v.pipe(
    v.string(),
    v.trim(),
    v.isoDate("anchorDate must be a UTC date, YYYY-MM-DD"),
    v.check((date) => {
        const parsed = new Date(`${date}T00:00:00Z`);
        return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date);
    }, "anchorDate must be a real calendar date"),
);

const RuleNameInputSchema = v.pipe(
    v.string(),
    v.check((value) => [...value].length <= 64, "name must be at most 64 characters"),
    v.check((value) => !/\p{Cc}/u.test(value), "name must contain only printable characters"),
);

/**
 * A rule's UTC run slot. Each cadence takes only its own fields; any other field is rejected.
 * `minuteOfDay` is minutes after 00:00 UTC (0–1439), `minuteOfHour` 0–59, `dayOfMonth` 1–31
 * (a shorter month runs on its last day), and `anchorDate` is a UTC date in a week a biweekly
 * rule runs.
 */
export const AutoWithdrawScheduleInputSchema = v.pipe(
    v.variant("cadence", [
        v.strictObject({ cadence: v.literal("hourly"), minuteOfHour: MinuteOfHourSchema }),
        v.strictObject({ cadence: v.literal("daily"), minuteOfDay: MinuteOfDaySchema }),
        v.strictObject({
            cadence: v.literal("weekly"),
            weekday: WeekdaySchema,
            minuteOfDay: MinuteOfDaySchema,
        }),
        v.strictObject({
            cadence: v.literal("biweekly"),
            weekday: WeekdaySchema,
            minuteOfDay: MinuteOfDaySchema,
            anchorDate: AnchorDateSchema,
        }),
        v.strictObject({
            cadence: v.literal("monthly"),
            dayOfMonth: DayOfMonthSchema,
            minuteOfDay: MinuteOfDaySchema,
        }),
    ]),
    v.transform((schedule) => ({
        cadence: AutoWithdrawCadenceCodec.inputToProto[schedule.cadence],
        weekday:
            "weekday" in schedule
                ? AutoWithdrawWeekdayCodec.inputToProto[schedule.weekday]
                : undefined,
        minuteOfDay: "minuteOfDay" in schedule ? schedule.minuteOfDay : undefined,
        minuteOfHour: "minuteOfHour" in schedule ? schedule.minuteOfHour : undefined,
        dayOfMonth: "dayOfMonth" in schedule ? schedule.dayOfMonth : undefined,
        anchorDate: "anchorDate" in schedule ? schedule.anchorDate : undefined,
    })),
);

export type AutoWithdrawScheduleInput = v.InferInput<typeof AutoWithdrawScheduleInputSchema>;

/** Where one destination of a rule pays: one asset, in kind, to one whitelisted external-chain address. */
const AutoWithdrawTargetInputSchema = v.pipe(
    v.strictObject({
        assetId: PositiveUint32InputSchema,
        /** Polyester chain ID of the network: a Zipper chain's `chainId`, not its `nativeChainId`. */
        destinationChainId: v.pipe(
            v.number(),
            v.integer(),
            v.gtValue(0),
            v.maxValue(Number.MAX_SAFE_INTEGER),
        ),
        destinationAddress: v.pipe(v.string(), v.trim(), v.minLength(1)),
    }),
    v.transform(({ destinationChainId, ...target }) => ({
        ...target,
        destinationChainId: BigInt(destinationChainId),
    })),
);

export type AutoWithdrawTargetInput = v.InferInput<typeof AutoWithdrawTargetInputSchema>;

/**
 * Pays the balance of one asset above what is kept when the payout is calculated, between
 * `minAmount` and `maxAmount` per run. Amounts are decimal asset strings (up to 18 decimals).
 */
const AutoWithdrawSweepDestinationInputSchema = v.strictObject({
    target: AutoWithdrawTargetInputSchema,
    minAmount: v.string(),
    maxAmount: v.string(),
    /**
     * Amount kept when the payout is calculated: auto-withdraw sends only what is above this
     * amount; omit or null to keep nothing. Other activity on the account between calculation
     * and payout can leave less on the account.
     */
    keepAtLeast: v.optional(v.nullable(v.string())),
});

// Amounts are encoded with their array index, so an error names the item it is about.
function encodeSweepDestination(
    {
        target,
        minAmount,
        maxAmount,
        keepAtLeast,
    }: v.InferOutput<typeof AutoWithdrawSweepDestinationInputSchema>,
    index: number,
) {
    const path = `payout.destinations.${index}`;
    const min = decimalInputToE18(`${path}.minAmount`, minAmount);
    const max = decimalInputToE18(`${path}.maxAmount`, maxAmount);
    if (max === 0n || max < min) {
        throw new ValidationError(
            `${path}.maxAmount must be greater than 0 and at least minAmount: ${maxAmount}`,
        );
    }
    return removeUndefined({
        target,
        minAmountE18: toU128(min),
        maxAmountE18: toU128(max),
        keepAtLeastE18:
            keepAtLeast == null
                ? undefined
                : toU128(decimalInputToE18(`${path}.keepAtLeast`, keepAtLeast)),
    });
}

export type AutoWithdrawSweepDestinationInput = v.InferInput<
    typeof AutoWithdrawSweepDestinationInputSchema
>;

const AutoWithdrawSweepPayoutInputSchema = v.pipe(
    v.strictObject({
        type: v.literal("sweep"),
        destinations: v.pipe(
            v.array(AutoWithdrawSweepDestinationInputSchema),
            v.minLength(1, "At least one destination is required."),
            v.maxLength(32, "At most 32 destinations are allowed."),
            v.check(
                (destinations) =>
                    new Set(destinations.map((d) => d.target.assetId)).size === destinations.length,
                "At most one destination per asset is allowed.",
            ),
        ),
        /** Least USD value one payout pays, as a decimal; omit or null for no USD minimum. */
        minUsdValue: v.optional(v.nullable(v.string())),
    }),
    v.transform(({ destinations, minUsdValue }) => ({
        case: "sweep" as const,
        value: removeUndefined({
            destinations: destinations.map(encodeSweepDestination),
            minUsdValueE18:
                minUsdValue == null
                    ? undefined
                    : toU128(decimalInputToE18("minUsdValue", minUsdValue)),
        }),
    })),
);

/**
 * Pays the destination `amount` of its asset (a positive decimal), never less; the account pays
 * the network fee on top. If the fee falls between signing and execution, the recipient can
 * receive up to one network fee more.
 */
const AutoWithdrawFixedDestinationInputSchema = v.strictObject({
    target: AutoWithdrawTargetInputSchema,
    amount: v.string(),
});

function encodeFixedDestination(
    { target, amount }: v.InferOutput<typeof AutoWithdrawFixedDestinationInputSchema>,
    index: number,
) {
    const field = `payout.destinations.${index}.amount`;
    const amountE18 = decimalInputToE18(field, amount);
    if (amountE18 === 0n) throw new ValidationError(`${field} must be greater than 0: ${amount}`);
    return { target, amountE18: toU128(amountE18) };
}

export type AutoWithdrawFixedDestinationInput = v.InferInput<
    typeof AutoWithdrawFixedDestinationInputSchema
>;

const AutoWithdrawFixedPayoutInputSchema = v.pipe(
    v.strictObject({
        type: v.literal("fixed"),
        destinations: v.pipe(
            v.array(AutoWithdrawFixedDestinationInputSchema),
            v.minLength(1, "At least one destination is required."),
            v.maxLength(32, "At most 32 destinations are allowed."),
            v.check(
                (destinations) =>
                    new Set(destinations.map((d) => d.target.assetId)).size === destinations.length,
                "At most one destination per asset is allowed.",
            ),
        ),
    }),
    v.transform(({ destinations }) => ({
        case: "fixed" as const,
        value: { destinations: destinations.map(encodeFixedDestination) },
    })),
);

/**
 * How the rule's payouts are sized: `"sweep"` pays the balance above what is kept, `"fixed"` pays
 * each destination a fixed amount in kind (a fixed rule takes no `conversion`).
 */
export const AutoWithdrawPayoutInputSchema = v.variant("type", [
    AutoWithdrawSweepPayoutInputSchema,
    AutoWithdrawFixedPayoutInputSchema,
]);

export type AutoWithdrawPayoutInput = v.InferInput<typeof AutoWithdrawPayoutInputSchema>;

/**
 * Sets how much of one source asset a run may sell into the conversion's payout asset.
 * Both `keepAtLeast` and `maxPerRun` preserve presence on the wire: omitting `maxPerRun` (or
 * passing `null`) means no cap, whereas `"0"` explicitly caps the sale at zero (sells nothing).
 */
const AutoWithdrawConversionSourceInputSchema = v.strictObject({
    assetId: PositiveUint32InputSchema,
    /**
     * Amount kept when the run is sized: only the balance above this amount can be sold.
     * Omit or null to keep nothing.
     */
    keepAtLeast: v.optional(v.nullable(v.string())),
    /**
     * Maximum sold when the run is sized. Omit or null for no cap; `"0"` sells nothing.
     */
    maxPerRun: v.optional(v.nullable(v.string())),
});

function encodeConversionSource(
    {
        assetId,
        keepAtLeast,
        maxPerRun,
    }: v.InferOutput<typeof AutoWithdrawConversionSourceInputSchema>,
    index: number,
) {
    const path = `conversion.sources.${index}`;
    return removeUndefined({
        assetId,
        keepAtLeastE18:
            keepAtLeast == null
                ? undefined
                : toU128(decimalInputToE18(`${path}.keepAtLeast`, keepAtLeast)),
        maxPerRunE18:
            maxPerRun == null
                ? undefined
                : toU128(decimalInputToE18(`${path}.maxPerRun`, maxPerRun)),
    });
}

export type AutoWithdrawConversionSourceInput = v.InferInput<
    typeof AutoWithdrawConversionSourceInputSchema
>;

/**
 * Converts the listed source assets into `payoutAssetId` through swaps from the account before
 * each run pays. Only a sweep rule converts, and its single destination must pay `payoutAssetId`.
 * Creating or resuming a rule with a conversion also needs the `swap` permission on the account,
 * and on a subaccount a policy that includes `trade-spot`: a swap's orders are spot orders.
 */
const AutoWithdrawRuleConversionInputSchema = v.pipe(
    v.strictObject({
        payoutAssetId: PositiveUint32InputSchema,
        sources: v.pipe(
            v.array(AutoWithdrawConversionSourceInputSchema),
            v.minLength(1, "At least one conversion source is required."),
            v.maxLength(32, "At most 32 conversion sources are allowed."),
            v.check(
                (sources) => new Set(sources.map((s) => s.assetId)).size === sources.length,
                "At most one conversion source per asset is allowed.",
            ),
        ),
        /**
         * Duration of a conversion that runs as TWAP, in milliseconds (60000 to 3600000); omit or
         * null for 300000. A conversion runs as TWAP when worth over 10,000 USD or its quoted
         * price impact exceeds 0.5%, otherwise at market.
         */
        twapDurationMs: v.optional(v.nullable(v.pipe(v.number(), v.safeInteger(), v.gtValue(0)))),
    }),
    v.check(
        ({ payoutAssetId, sources }) => sources.every((s) => s.assetId !== payoutAssetId),
        "Conversion sources cannot include payoutAssetId.",
    ),
    v.transform(({ payoutAssetId, sources, twapDurationMs }) =>
        removeUndefined({
            payoutAssetId,
            sources: sources.map(encodeConversionSource),
            twapDurationMs: twapDurationMs == null ? undefined : BigInt(twapDurationMs),
        }),
    ),
);

export type AutoWithdrawRuleConversionInput = v.InferInput<
    typeof AutoWithdrawRuleConversionInputSchema
>;

export const SetAutoWithdrawRuleInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        /** Public rule ID (`awrl_…`) of the rule replaced; omit to create a rule. */
        ruleId: optionalPublicIdInputSchema("autoWithdrawRule", "ruleId"),
        /** The version this change replaces: 0 to create a rule, or the rule's latest version when `ruleId` is set. */
        expectedVersion: Uint32InputSchema,
        /** The rule's label, at most 64 printable characters; omit or empty for none. */
        name: v.optional(RuleNameInputSchema),
        schedule: AutoWithdrawScheduleInputSchema,
        payout: AutoWithdrawPayoutInputSchema,
        /**
         * Converts the listed source assets into one payout asset through swaps from the account
         * before each run pays; omit or null to pay every asset in kind.
         */
        conversion: v.optional(v.nullable(AutoWithdrawRuleConversionInputSchema)),
    }),
    v.transform(({ account, conversion, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account),
        conversion: conversion ?? undefined,
    })),
);

export type SetAutoWithdrawRuleInput = v.InferInput<typeof SetAutoWithdrawRuleInputSchema>;

export const GetAutoWithdrawRuleInputSchema = v.strictObject({
    /** Public rule ID (`awrl_…`). */
    ruleId: RuleIdInputSchema,
});

export type GetAutoWithdrawRuleInput = v.InferInput<typeof GetAutoWithdrawRuleInputSchema>;

export const SetAutoWithdrawRuleEnabledInputSchema = v.strictObject({
    /** Public rule ID (`awrl_…`). */
    ruleId: RuleIdInputSchema,
    /** The rule's latest version. */
    expectedVersion: Uint32InputSchema,
    /** `false` pauses the rule; `true` resumes it. */
    enabled: v.boolean(),
});

export type SetAutoWithdrawRuleEnabledInput = v.InferInput<
    typeof SetAutoWithdrawRuleEnabledInputSchema
>;

export const DeleteAutoWithdrawRuleInputSchema = v.strictObject({
    /** Public rule ID (`awrl_…`). */
    ruleId: RuleIdInputSchema,
    /** The rule's latest version. */
    expectedVersion: Uint32InputSchema,
});

export type DeleteAutoWithdrawRuleInput = v.InferInput<typeof DeleteAutoWithdrawRuleInputSchema>;

/** `limit` is 0 through 100; 0 or omitted uses the server default of 20. */
export const ListAutoWithdrawRunsInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        /** Public rule ID (`awrl_…`): only that rule's runs (including deleted rules); omit for every rule's runs. */
        ruleId: optionalPublicIdInputSchema("autoWithdrawRule", "ruleId"),
        limit: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100)), 0),
        pageToken: v.optional(v.pipe(v.string(), v.trim()), ""),
    }),
    v.transform(({ account, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account),
    })),
);

export type ListAutoWithdrawRunsInput = v.InferInput<typeof ListAutoWithdrawRunsInputSchema>;

export const GetAutoWithdrawRunInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        /** Public run ID (`awr_…`). */
        runId: publicIdInputSchema("autoWithdrawRun", "runId"),
    }),
    v.transform(({ account, runId }) => ({
        subaccountId: accountScopeToSubaccountId(account),
        runId,
    })),
);

export type GetAutoWithdrawRunInput = v.InferInput<typeof GetAutoWithdrawRunInputSchema>;

const CheckTimeInputSchema = v.pipe(
    v.number(),
    v.integer(),
    v.minValue(0),
    v.maxValue(Number.MAX_SAFE_INTEGER),
    v.transform(msToTimestamp),
);

/** `limit` is 0 through 100; 0 or omitted uses the server default of 20. */
export const ListAutoWithdrawChecksInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        /** Public rule ID (`awrl_…`), including a deleted rule; omit for every rule. */
        ruleId: optionalPublicIdInputSchema("autoWithdrawRule", "ruleId"),
        /** Only checks of rule versions that pay or convert this asset. */
        assetId: v.optional(PositiveUint32InputSchema),
        /** Only these outcomes; omit for every outcome. */
        outcomes: v.optional(
            v.pipe(
                v.array(v.picklist(AUTO_WITHDRAW_CHECK_OUTCOME_VALUES)),
                v.transform((outcomes) =>
                    outcomes.map((outcome) => AutoWithdrawCheckOutcomeCodec.inputToProto[outcome]),
                ),
            ),
        ),
        /** Inclusive slot bound, epoch ms; defaults to the start of coverage. */
        startTime: v.optional(CheckTimeInputSchema),
        /** Exclusive slot bound, epoch ms; defaults to now. */
        endTime: v.optional(CheckTimeInputSchema),
        limit: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100)), 0),
        /** Previous `nextPageToken`; keep the scope, filters and time bounds across pages. */
        pageToken: v.optional(v.pipe(v.string(), v.trim()), ""),
    }),
    v.transform(({ account, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account) ?? 0n,
    })),
);

export type ListAutoWithdrawChecksInput = v.InferInput<typeof ListAutoWithdrawChecksInputSchema>;

type ScheduleShape<Weekday> =
    | { cadence: "hourly"; minuteOfHour: number }
    | { cadence: "daily"; minuteOfDay: number }
    | { cadence: "weekly"; weekday: Weekday; minuteOfDay: number }
    | { cadence: "biweekly"; weekday: Weekday; minuteOfDay: number; anchorDate: string }
    | { cadence: "monthly"; dayOfMonth: number; minuteOfDay: number };

/** A decoded schedule. A cadence this SDK build does not know decodes as `"unspecified"`. */
export type AutoWithdrawSchedule =
    | ScheduleShape<DecodedEnum<AutoWithdrawWeekday>>
    | { cadence: "unspecified" };

const AutoWithdrawScheduleSchema = v.pipe(
    v.object({
        cadence: v.optional(v.number(), 0),
        weekday: v.optional(v.number(), 0),
        minuteOfDay: v.optional(v.number(), 0),
        minuteOfHour: v.optional(v.number(), 0),
        dayOfMonth: v.optional(v.number(), 0),
        anchorDate: v.optional(v.string(), ""),
    }),
    v.transform((s): AutoWithdrawSchedule => {
        const weekday = enumLabel(AutoWithdrawWeekdayCodec.protoToOutput, s.weekday);
        const { minuteOfDay } = s;
        switch (s.cadence) {
            case Proto.AutoWithdrawCadence.HOURLY:
                return { cadence: "hourly", minuteOfHour: s.minuteOfHour };
            case Proto.AutoWithdrawCadence.DAILY:
                return { cadence: "daily", minuteOfDay };
            case Proto.AutoWithdrawCadence.WEEKLY:
                return { cadence: "weekly", weekday, minuteOfDay };
            case Proto.AutoWithdrawCadence.BIWEEKLY:
                return { cadence: "biweekly", weekday, minuteOfDay, anchorDate: s.anchorDate };
            case Proto.AutoWithdrawCadence.MONTHLY:
                return { cadence: "monthly", dayOfMonth: s.dayOfMonth, minuteOfDay };
            default:
                return { cadence: "unspecified" };
        }
    }),
);

function reasonSchema<TReason extends string>() {
    return v.pipe(
        v.optional(v.string(), ""),
        v.transform((reason) => (reason ? (reason as TReason) : null)),
    );
}

const AutoWithdrawTargetSchema = v.pipe(
    v.object({
        assetId: v.number(),
        destinationChainId: v.bigint(),
        destinationAddress: v.string(),
    }),
    v.transform(({ destinationChainId, ...target }) => ({
        ...target,
        destinationChainId: Number(destinationChainId),
    })),
);

/** Where one destination of a rule pays. */
export type AutoWithdrawTarget = v.InferOutput<typeof AutoWithdrawTargetSchema>;

const AutoWithdrawSweepDestinationSchema = v.pipe(
    v.object({
        target: AutoWithdrawTargetSchema,
        minAmountE18: v.optional(U128Schema),
        maxAmountE18: v.optional(U128Schema),
        keepAtLeastE18: v.optional(U128Schema),
        minFloorE18: v.optional(U128Schema),
    }),
    v.transform(({ target, minAmountE18, maxAmountE18, keepAtLeastE18, minFloorE18 }) => ({
        target,
        minAmount: e18ToDecimal(minAmountE18),
        maxAmount: e18ToDecimal(maxAmountE18),
        /**
         * Amount kept when the payout is calculated; null when unset (keeps nothing). Other
         * account activity between calculation and payout can leave less on the account.
         */
        keepAtLeast: optionalE18ToDecimal(keepAtLeastE18),
        minFloor: optionalE18ToDecimal(minFloorE18),
    })),
);

/**
 * One sweep destination of a rule. `minFloor` is the least one payout to the destination can pay
 * now (the route's withdrawal minimum, above its current network fee); a new rule's `minAmount`
 * must be at least this floor. It follows the network fee, and is null when the route or fee is
 * unknown: show no floor then, not zero.
 */
export type AutoWithdrawSweepDestination = v.InferOutput<typeof AutoWithdrawSweepDestinationSchema>;

const AutoWithdrawSweepPayoutSchema = v.pipe(
    v.object({
        destinations: v.optional(v.array(AutoWithdrawSweepDestinationSchema), []),
        minUsdValueE18: v.optional(U128Schema),
    }),
    v.transform(({ destinations, minUsdValueE18 }) => ({
        type: "sweep" as const,
        destinations,
        /** Least USD value one payout pays, as a decimal; null when there is no USD minimum. */
        minUsdValue: fromU128(minUsdValueE18) === 0n ? null : e18ToDecimal(minUsdValueE18),
    })),
);

export type AutoWithdrawSweepPayout = v.InferOutput<typeof AutoWithdrawSweepPayoutSchema>;

const AutoWithdrawFixedDestinationSchema = v.pipe(
    v.object({
        target: AutoWithdrawTargetSchema,
        amountE18: v.optional(U128Schema),
        networkFeeE18: v.optional(U128Schema),
    }),
    v.transform(({ target, amountE18, networkFeeE18 }) => ({
        target,
        /** Net amount the destination receives, as a decimal string: never less, at most one network fee more. */
        amount: e18ToDecimal(amountE18),
        /** Current network fee the account pays on top; null when unavailable. */
        networkFee: optionalE18ToDecimal(networkFeeE18),
    })),
);

/** One fixed destination of a rule: it receives `amount`, and the account pays `networkFee` on top. */
export type AutoWithdrawFixedDestination = v.InferOutput<typeof AutoWithdrawFixedDestinationSchema>;

const AutoWithdrawFixedPayoutSchema = v.pipe(
    v.object({
        destinations: v.optional(v.array(AutoWithdrawFixedDestinationSchema), []),
    }),
    v.transform(({ destinations }) => ({ type: "fixed" as const, destinations })),
);

export type AutoWithdrawFixedPayout = v.InferOutput<typeof AutoWithdrawFixedPayoutSchema>;

/**
 * How a rule's payouts are sized. Treat this union as open: a payout mode added in a future
 * release decodes as `{ type: "unspecified" }`.
 */
export type AutoWithdrawPayout =
    | AutoWithdrawSweepPayout
    | AutoWithdrawFixedPayout
    | { type: "unspecified" };

const AutoWithdrawPayoutSchema = v.pipe(
    v.object({
        case: v.optional(v.string()),
        value: v.optional(v.unknown()),
    }),
    v.transform((payout): AutoWithdrawPayout => {
        if (payout.case === "sweep" && payout.value !== undefined) {
            return v.parse(AutoWithdrawSweepPayoutSchema, payout.value);
        }
        if (payout.case === "fixed" && payout.value !== undefined) {
            return v.parse(AutoWithdrawFixedPayoutSchema, payout.value);
        }
        return { type: "unspecified" };
    }),
);

const AutoWithdrawConversionSourceSchema = v.pipe(
    v.object({
        assetId: v.number(),
        keepAtLeastE18: v.optional(U128Schema),
        maxPerRunE18: v.optional(U128Schema),
    }),
    v.transform(({ assetId, keepAtLeastE18, maxPerRunE18 }) => ({
        assetId,
        /** Amount kept when the run is sized; null when unset (keeps nothing). */
        keepAtLeast: optionalE18ToDecimal(keepAtLeastE18),
        /** Maximum sold when the run is sized; null when unset (no cap), `"0"` sells nothing. */
        maxPerRun: optionalE18ToDecimal(maxPerRunE18),
    })),
);

export type AutoWithdrawConversionSource = v.InferOutput<typeof AutoWithdrawConversionSourceSchema>;

const AutoWithdrawRuleConversionSchema = v.pipe(
    v.object({
        payoutAssetId: v.number(),
        sources: v.optional(v.array(AutoWithdrawConversionSourceSchema), []),
        twapDurationMs: v.optional(v.bigint(), 0n),
    }),
    v.transform(({ payoutAssetId, sources, twapDurationMs }) => ({
        payoutAssetId,
        sources,
        /** TWAP duration in milliseconds (300000 when the rule left it at the default). */
        twapDurationMs:
            twapDurationMs === 0n
                ? AUTO_WITHDRAW_CONVERSION_TWAP_DEFAULT_DURATION_MS
                : Number(twapDurationMs),
    })),
);

export type AutoWithdrawRuleConversion = v.InferOutput<typeof AutoWithdrawRuleConversionSchema>;

const AutoWithdrawPauseSchema = v.object({
    assetId: v.number(),
    reason: v.pipe(
        v.string(),
        v.transform((reason) => reason as AutoWithdrawPauseReason),
    ),
    pausedAt: TimestampMsSchema,
});

export type AutoWithdrawPause = v.InferOutput<typeof AutoWithdrawPauseSchema>;

export const AutoWithdrawRuleSchema = v.pipe(
    v.object({
        ruleId: v.optional(publicIdOrEmptySchema("autoWithdrawRule"), 0n),
        subaccountId: v.optional(publicIdOrEmptySchema("account"), 0n),
        version: v.number(),
        name: v.optional(v.string(), ""),
        enabled: v.boolean(),
        schedule: v.optional(AutoWithdrawScheduleSchema),
        payout: v.optional(AutoWithdrawPayoutSchema),
        conversion: v.optional(AutoWithdrawRuleConversionSchema),
        pause: v.optional(AutoWithdrawPauseSchema),
        createdAt: TimestampMsSchema,
        updatedAt: OptionalTimestampMsSchema,
        createdByAccountId: v.optional(publicIdOrEmptySchema("account"), 0n),
    }),
    v.transform(({ schedule, payout, conversion, pause, createdAt, updatedAt, ...rule }) => ({
        ...rule,
        createdAt,
        updatedAt: updatedAt ?? createdAt,
        schedule: schedule ?? ({ cadence: "unspecified" } as AutoWithdrawSchedule),
        payout: payout ?? ({ type: "unspecified" } as AutoWithdrawPayout),
        conversion: conversion ?? null,
        pause: pause ?? null,
    })),
);

/**
 * One version of an account's auto-withdraw rule. `ruleId` is the public rule ID (`awrl_…`);
 * `subaccountId` is the public subaccount ID, `""` for the root account; `createdByAccountId` is
 * the public account ID of whoever created the version. Times are epoch milliseconds: `createdAt`
 * is when the rule was first created (the same on every version) and `updatedAt` when the current
 * version was created. A paused
 * version (`enabled: false`) keeps its schedule and destinations. `pause` is set when the rule
 * paused itself; resuming it or setting a new version clears it. The rule runs only while
 * `enabled` is true and `pause` is null. `conversion` is null on a rule that pays in kind.
 */
export type AutoWithdrawRule = v.InferOutput<typeof AutoWithdrawRuleSchema>;

export const ListAutoWithdrawRulesResultSchema = v.object({
    rules: v.optional(v.array(AutoWithdrawRuleSchema), []),
});

const AutoWithdrawStepSchema = v.pipe(
    v.object({
        assetId: v.number(),
        destinationChainId: v.bigint(),
        destinationAddress: v.string(),
        availableE18: v.optional(U128Schema),
        amountE18: v.optional(U128Schema),
        valueUsdE18: v.optional(U128Schema),
        networkFeeE18: v.optional(U128Schema),
        state: enumLabelSchema(AutoWithdrawStepStateCodec.protoToOutput),
        reason: reasonSchema<AutoWithdrawStepReason>(),
        intentId: v.optional(v.string(), ""),
        txHash: v.optional(v.string(), ""),
        fixedAmountE18: v.optional(U128Schema),
        fundsLocation: v.optional(v.number(), 0),
    }),
    v.transform(
        ({
            availableE18,
            amountE18,
            valueUsdE18,
            networkFeeE18,
            destinationChainId,
            intentId,
            txHash,
            fixedAmountE18,
            fundsLocation,
            ...step
        }) => ({
            ...step,
            destinationChainId: Number(destinationChainId),
            available: e18ToDecimal(availableE18),
            amount: e18ToDecimal(amountE18),
            /**
             * USD value of the payable amount when the run started, checked against the rule's
             * `minUsdValue`; null when the rule has no USD minimum or no current price was
             * available.
             */
            valueUsd: valueUsdE18 ? e18ToDecimal(valueUsdE18) : null,
            networkFee: optionalE18ToDecimal(networkFeeE18),
            intentId: intentId || null,
            txHash: txHash || null,
            /** Requested net amount of a fixed step, as a decimal string; null for a sweep. */
            fixedAmount: optionalE18ToDecimal(fixedAmountE18),
            /** Where a failed step's funds are; null unless `state` is `"failed"`. */
            fundsLocation:
                fundsLocation === 0
                    ? null
                    : enumLabel(AutoWithdrawFundsLocationCodec.protoToOutput, fundsLocation),
        }),
    ),
);

/**
 * One asset's payout in a run. `available`, `amount` and `valueUsd` are decimal strings;
 * `amount` is the gross debit (for a fixed step, `fixedAmount` plus its fee);
 * `valueUsd` is the USD value of the payable amount when the run started (checked against the
 * rule's `minUsdValue`), or null when the rule has no USD minimum or no price was available.
 * `networkFee` is the fee charged on the withdrawal: once completed it was taken out of `amount`;
 * once rejected or failed it is the fee kept, not refunded. It is null until the step is final,
 * when the step never reached the withdrawal, or when the fee was not reported.
 */
export type AutoWithdrawStep = v.InferOutput<typeof AutoWithdrawStepSchema>;

const AutoWithdrawConversionSchema = v.pipe(
    v.object({
        sourceAssetId: v.number(),
        payoutAssetId: v.optional(v.number(), 0),
        amountE18: v.optional(U128Schema),
        swapId: v.optional(v.bigint(), 0n),
        execution: SwapExecutionSchema,
        status: v.optional(v.number(), 0),
        reason: v.optional(v.number(), 0),
        isTerminal: v.boolean(),
        executedAmountE18: v.optional(U128Schema),
        unspentAmountE18: v.optional(U128Schema),
        receivedAmountE18: v.optional(U128Schema),
        legs: v.optional(v.array(SwapLegSchema), []),
        skipReason: reasonSchema<AutoWithdrawConversionSkipReason>(),
        waitReason: v.optional(v.number(), 0),
    }),
    v.transform((c) => ({
        sourceAssetId: c.sourceAssetId,
        /** Asset the conversion converts into, which `receivedAmount` is in. */
        payoutAssetId: c.payoutAssetId,
        amount: e18ToDecimal(c.amountE18),
        swapId: formatNullablePublicId("swap", c.swapId),
        execution: c.execution ?? null,
        status: c.status === 0 ? null : enumLabel(SwapStatusCodec.protoToOutput, c.status),
        reason: c.reason === 0 ? null : enumLabel(SwapReasonCodec.protoToOutput, c.reason),
        isTerminal: c.isTerminal,
        executedAmount: e18ToDecimal(c.executedAmountE18),
        unspentAmount: e18ToDecimal(c.unspentAmountE18),
        receivedAmount: e18ToDecimal(c.receivedAmountE18),
        legs: c.legs,
        skipReason: c.skipReason,
        /** Why the conversion is waiting to place its swap; null when not waiting. Distinct from terminal `skipReason`. */
        waitReason:
            c.waitReason === 0
                ? null
                : enumLabel(AutoWithdrawConversionWaitReasonCodec.protoToOutput, c.waitReason),
    })),
);

/**
 * One asset a run converts into its rule's payout asset through a swap from the account, before
 * it pays. `swapId` reads the swap with `client.swap.get`. A skipped conversion (`skipReason`
 * set) is terminal, spends nothing, and has null `swapId`, `execution`, `status` and `reason`;
 * `reason` is also null for a swap that traded its whole amount. `executedAmount` is source spent,
 * `unspentAmount` stays on the account and `receivedAmount` is payout asset after fees.
 */
export type AutoWithdrawConversion = v.InferOutput<typeof AutoWithdrawConversionSchema>;

const AutoWithdrawRunSchema = v.pipe(
    v.object({
        runId: v.optional(publicIdOrEmptySchema("autoWithdrawRun"), 0n),
        ruleId: v.optional(publicIdOrEmptySchema("autoWithdrawRule"), 0n),
        runSeq: BigIntStringSchema,
        ruleVersion: v.number(),
        ruleName: v.optional(v.string(), ""),
        scheduledFor: TimestampMsSchema,
        state: enumLabelSchema(AutoWithdrawRunStateCodec.protoToOutput),
        reason: reasonSchema<AutoWithdrawRunReason>(),
        steps: v.array(AutoWithdrawStepSchema),
        createdAt: TimestampMsSchema,
        finishedAt: OptionalTimestampMsSchema,
        conversions: v.optional(v.array(AutoWithdrawConversionSchema), []),
    }),
    v.transform(({ finishedAt, ...run }) => ({ ...run, finishedAt: finishedAt ?? null })),
);

/**
 * One scheduled run. `runId` (`awr_…`) identifies the run and `ruleId` (`awrl_…`) identifies its
 * rule (even after deletion); `ruleName` is the rule's label on `ruleVersion` (empty for none), which a
 * later rename or deletion never changes. Times are epoch milliseconds; `finishedAt` is null while in
 * progress. `conversions` lists a conversion rule's conversions by `sourceAssetId`; empty in kind.
 */
export type AutoWithdrawRun = v.InferOutput<typeof AutoWithdrawRunSchema>;

export const ListAutoWithdrawRunsResultSchema = v.object({
    runs: v.array(AutoWithdrawRunSchema),
    nextPageToken: v.optional(v.string(), ""),
});

/** One page of runs, newest first. An empty `nextPageToken` means no more runs. */
export type ListAutoWithdrawRunsResult = v.InferOutput<typeof ListAutoWithdrawRunsResultSchema>;

const AutoWithdrawPreviewConversionSchema = v.pipe(
    v.object({
        payoutAssetId: v.number(),
        sellAmountE18: v.optional(U128Schema),
        expectedAmountOutE18: v.optional(U128Schema),
        minAmountOutE18: v.optional(U128Schema),
        priceImpactBps: v.number(),
        execution: SwapExecutionSchema,
        skipReason: reasonSchema<AutoWithdrawConversionSkipReason>(),
    }),
    v.transform(
        ({ sellAmountE18, expectedAmountOutE18, minAmountOutE18, execution, ...conversion }) => ({
            payoutAssetId: conversion.payoutAssetId,
            /** Source amount the run would sell, as a decimal string (`"0"` when skipped). */
            sellAmount: e18ToDecimal(sellAmountE18),
            expectedAmountOut: e18ToDecimal(expectedAmountOutE18),
            minAmountOut: e18ToDecimal(minAmountOutE18),
            priceImpactBps: conversion.priceImpactBps,
            execution: execution ?? null,
            skipReason: conversion.skipReason,
        }),
    ),
);

/**
 * The current quote for converting an asset's sized sell amount into the payout asset.
 * `expectedAmountOut` is after every leg's fee at current depth, `minAmountOut` that less the 1%
 * slippage protection; a TWAP's slices execute at their own time's prices. `execution` is how the
 * run would trade it; `skipReason` says why it would not convert now (null when it would).
 */
export type AutoWithdrawPreviewConversion = v.InferOutput<
    typeof AutoWithdrawPreviewConversionSchema
>;

const AutoWithdrawPreviewAssetSchema = v.pipe(
    v.object({
        assetId: v.number(),
        destinationChainId: v.optional(v.bigint(), 0n),
        destinationAddress: v.optional(v.string(), ""),
        availableE18: v.optional(U128Schema),
        payableE18: v.optional(U128Schema),
        heldBackE18: v.optional(U128Schema),
        holdReason: reasonSchema<AutoWithdrawHoldReason>(),
        minimumE18: v.optional(U128Schema),
        valueUsdE18: v.optional(U128Schema),
        pricedAt: OptionalTimestampMsSchema,
        networkFeeE18: v.optional(U128Schema),
        networkFeeSampledAt: OptionalTimestampMsSchema,
        payableFrom: OptionalTimestampMsSchema,
        conversion: v.optional(AutoWithdrawPreviewConversionSchema),
    }),
    v.transform((asset) => ({
        assetId: asset.assetId,
        destinationChainId:
            asset.destinationChainId === 0n ? null : Number(asset.destinationChainId),
        destinationAddress: asset.destinationAddress || null,
        available: e18ToDecimal(asset.availableE18),
        payable: e18ToDecimal(asset.payableE18),
        heldBack: e18ToDecimal(asset.heldBackE18),
        holdReason: asset.holdReason,
        minimum: optionalE18ToDecimal(asset.minimumE18),
        /**
         * USD value of what the asset would pay before its minimums (the available balance up to
         * `maxAmount`, rounded down to whole on-chain units) at the price as of `pricedAt`. A rule
         * with a USD minimum compares this value against `minUsdValue`, so it can be positive while
         * `payable` is `"0"` (unlike `AutoWithdrawStep.valueUsd`, which values the step's payable
         * amount when the run started). Null when no current price is available or the rule has no
         * destination for the asset, never zero.
         */
        valueUsd: optionalE18ToDecimal(asset.valueUsdE18),
        pricedAt: asset.pricedAt ?? null,
        networkFee: optionalE18ToDecimal(asset.networkFeeE18),
        networkFeeSampledAt: asset.networkFeeSampledAt ?? null,
        payableFrom: asset.payableFrom ?? null,
        conversion: asset.conversion ?? null,
    })),
);

/**
 * What the next run would do with one asset, sized from the balance now. Amounts are decimal
 * strings; `heldBack` is `available` minus the sale for a conversion source or minus `payable`
 * for a payout, and `holdReason` says why it stays (null when the whole balance pays).
 * `destinationChainId` and `destinationAddress` are null for an asset the rule pays nowhere.
 * `valueUsd` is the USD value of what the asset would pay before its minimums (the figure compared
 * with `minUsdValue`), so it can be positive while `payable` is `"0"`, unlike
 * `AutoWithdrawStep.valueUsd` (which values the step's payable amount when the run started).
 * `minimum`, `valueUsd`, `networkFee` and their times are null when unknown, never zero.
 * `payableFrom` is set only while a broker vault's destination cools down. Times are epoch
 * milliseconds. `conversion` is set on a conversion source asset: it pays nothing in kind, and
 * the payout asset's entry includes the expected outputs.
 */
export type AutoWithdrawPreviewAsset = v.InferOutput<typeof AutoWithdrawPreviewAssetSchema>;

export const AutoWithdrawRulePreviewSchema = v.pipe(
    v.object({
        ruleId: v.optional(publicIdOrEmptySchema("autoWithdrawRule"), 0n),
        ruleVersion: v.optional(v.number(), 0),
        status: enumLabelSchema(AutoWithdrawPreviewStatusCodec.protoToOutput),
        nextRunAt: OptionalTimestampMsSchema,
        pause: v.optional(AutoWithdrawPauseSchema),
        minUsdValueE18: v.optional(U128Schema),
        assets: v.array(AutoWithdrawPreviewAssetSchema),
    }),
    v.transform(({ nextRunAt, pause, minUsdValueE18, ...preview }) => ({
        ...preview,
        nextRunAt: nextRunAt ?? null,
        pause: pause ?? null,
        minUsdValue: fromU128(minUsdValueE18) === 0n ? null : e18ToDecimal(minUsdValueE18),
    })),
);

/**
 * One rule's next run as it would go now; balances, prices and fees can change before
 * `nextRunAt`. `nextRunAt` is null while the rule is paused. `pause` is set only when the rule
 * paused itself. `minUsdValue` is null when there is no USD minimum. Times are epoch milliseconds.
 */
export type AutoWithdrawRulePreview = v.InferOutput<typeof AutoWithdrawRulePreviewSchema>;

export const PreviewAutoWithdrawRunsResultSchema = v.object({
    /**
     * One preview per non-deleted rule, oldest first. Each preview is computed independently against
     * current balances, so previews for rules sharing an asset are not additive and an earlier run
     * can spend a balance before a later one — do not sum them as a total.
     */
    previews: v.optional(v.array(AutoWithdrawRulePreviewSchema), []),
    computedAt: TimestampMsSchema,
});

/**
 * Previews of each non-deleted rule of the account, oldest first, read at `computedAt`. Each rule
 * preview is computed independently against current balances: previews across rules sharing an
 * asset are not additive and can sum to more than the account holds, and an earlier run can spend
 * a balance first and leave less for a later one — do not sum them as a total.
 */
export type PreviewAutoWithdrawRunsResult = v.InferOutput<
    typeof PreviewAutoWithdrawRunsResultSchema
>;

/** An exact 10^18-scaled decimal integer string; empty means the comparison did not apply. */
const CheckE18Schema = v.pipe(
    v.optional(v.pipe(v.string(), v.regex(/^\d*$/u)), ""),
    v.transform((value) => (value === "" ? null : scaledToDecimalOutput(BigInt(value), E18_SCALE))),
);

const AutoWithdrawCheckAssetSchema = v.pipe(
    v.object({
        assetId: v.number(),
        availableE18: CheckE18Schema,
        keepAtLeastE18: CheckE18Schema,
        candidateE18: CheckE18Schema,
        minimumE18: CheckE18Schema,
        feeE18: CheckE18Schema,
        requiredGrossE18: CheckE18Schema,
        holdReason: reasonSchema<AutoWithdrawHoldReason>(),
        valueUsdE18: CheckE18Schema,
        thresholdUsdE18: CheckE18Schema,
    }),
    v.transform((a) => ({
        assetId: a.assetId,
        available: a.availableE18,
        keepAtLeast: a.keepAtLeastE18,
        /** Candidate payout before minimums. */
        candidate: a.candidateE18,
        minimum: a.minimumE18,
        /** Fee on top of a fixed payout. */
        fee: a.feeE18,
        /** Fixed payout plus its fee. */
        requiredGross: a.requiredGrossE18,
        holdReason: a.holdReason,
        valueUsd: a.valueUsdE18,
        /** Minimum USD value applied. */
        thresholdUsd: a.thresholdUsdE18,
    })),
);

/**
 * One destination's decision inputs at a check. Amounts are decimal strings, null when the
 * comparison did not apply.
 */
export type AutoWithdrawCheckAsset = v.InferOutput<typeof AutoWithdrawCheckAssetSchema>;

const AutoWithdrawCheckReadSchema = v.pipe(
    v.object({
        tradingEpoch: BigIntStringSchema,
        tradingSequence: BigIntStringSchema,
        readAt: OptionalTimestampMsSchema,
    }),
    v.transform(({ readAt, ...read }) => ({ ...read, readAt: readAt ?? null })),
);

/** The Trading balance observation a check used: epoch and sequence as decimal strings, `readAt` epoch ms. */
export type AutoWithdrawCheckRead = v.InferOutput<typeof AutoWithdrawCheckReadSchema>;

const AutoWithdrawCheckSchema = v.pipe(
    v.object({
        ruleId: v.optional(publicIdOrEmptySchema("autoWithdrawRule"), 0n),
        ruleVersion: v.number(),
        firstSlot: OptionalTimestampMsSchema,
        lastSlot: OptionalTimestampMsSchema,
        slotCount: v.number(),
        outcome: enumLabelSchema(AutoWithdrawCheckOutcomeCodec.protoToOutput),
        reason: reasonSchema<AutoWithdrawCheckReason>(),
        runId: v.optional(v.bigint(), 0n),
        blockingRunId: v.optional(v.bigint(), 0n),
        destinations: v.optional(v.array(AutoWithdrawCheckAssetSchema), []),
        aggregateUsdE18: CheckE18Schema,
        aggregateThresholdUsdE18: CheckE18Schema,
        firstCheckedAt: OptionalTimestampMsSchema,
        lastCheckedAt: OptionalTimestampMsSchema,
        firstRead: v.optional(AutoWithdrawCheckReadSchema),
        lastRead: v.optional(AutoWithdrawCheckReadSchema),
    }),
    v.transform((c) => ({
        ruleId: c.ruleId,
        ruleVersion: c.ruleVersion,
        firstSlot: c.firstSlot ?? null,
        lastSlot: c.lastSlot ?? null,
        slotCount: c.slotCount,
        outcome: c.outcome,
        reason: c.reason,
        /** Run this check started (`awr_…`); null when none. */
        runId: formatNullablePublicId("autoWithdrawRun", c.runId),
        /** Earlier run that deferred this slot (`awr_…`); null when none. */
        blockingRunId: formatNullablePublicId("autoWithdrawRun", c.blockingRunId),
        destinations: c.destinations,
        /** Aggregate conversion value in USD; null when not applicable. */
        aggregateUsd: c.aggregateUsdE18,
        aggregateThresholdUsd: c.aggregateThresholdUsdE18,
        firstCheckedAt: c.firstCheckedAt ?? null,
        lastCheckedAt: c.lastCheckedAt ?? null,
        firstRead: c.firstRead ?? null,
        lastRead: c.lastRead ?? null,
    })),
);

/**
 * One scheduled slot, or consecutive identical hourly outcomes on one UTC day (`slotCount` slots
 * from `firstSlot` to `lastSlot`, inclusive). `destinations` holds a no-payout check's decision
 * inputs, ordered by asset. A `deferred` row can acquire its decision later, so a new traversal can
 * see it change. Times are epoch milliseconds.
 */
export type AutoWithdrawCheck = v.InferOutput<typeof AutoWithdrawCheckSchema>;

export const ListAutoWithdrawChecksResultSchema = v.pipe(
    v.object({
        checks: v.optional(v.array(AutoWithdrawCheckSchema), []),
        nextPageToken: v.optional(v.string(), ""),
        coverageStart: OptionalTimestampMsSchema,
        windowStart: OptionalTimestampMsSchema,
        windowEnd: OptionalTimestampMsSchema,
    }),
    v.transform(({ coverageStart, windowStart, windowEnd, ...page }) => ({
        ...page,
        /** Earliest covered slot in scope; null until capture starts. */
        coverageStart: coverageStart ?? null,
        /** Resolved inclusive start of this traversal. */
        windowStart: windowStart ?? null,
        /** Resolved exclusive end of this traversal. */
        windowEnd: windowEnd ?? null,
    })),
);

/**
 * One page of checks, newest slot first. An empty `nextPageToken` means no more; keep the scope,
 * filters and time bounds when passing it back.
 */
export type ListAutoWithdrawChecksResult = v.InferOutput<typeof ListAutoWithdrawChecksResultSchema>;

export const GetAutoWithdrawRunResultSchema = v.object({ run: AutoWithdrawRunSchema });
