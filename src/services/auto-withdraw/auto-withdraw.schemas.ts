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
import { formatNullablePublicId } from "../../utils/public-id.js";
import { removeUndefined } from "../../utils/remove-undefined.js";
import type { DecodedEnum } from "../../utils/types.js";
import { fromU128, toU128 } from "../../utils/u128.js";
import { PositiveUint32InputSchema } from "../shared.js";
import { SwapReasonCodec, SwapStatusCodec } from "../swap/swap.codecs.js";
import { SwapExecutionSchema, SwapLegSchema } from "../swap/swap.schemas.js";
import { AUTO_WITHDRAW_CONVERSION_TWAP_DEFAULT_DURATION_MS } from "./auto-withdraw.constants.js";
import {
    AUTO_WITHDRAW_WEEKDAY_VALUES,
    AutoWithdrawCadenceCodec,
    AutoWithdrawConversionWaitReasonCodec,
    AutoWithdrawPreviewStatusCodec,
    AutoWithdrawRunStateCodec,
    AutoWithdrawStepStateCodec,
    AutoWithdrawWeekdayCodec,
    type AutoWithdrawConversionSkipReason,
    type AutoWithdrawHoldReason,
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
const AutoWithdrawSweepDestinationInputSchema = v.pipe(
    v.strictObject({
        target: AutoWithdrawTargetInputSchema,
        minAmount: v.string(),
        maxAmount: v.string(),
        /**
         * Amount kept when the payout is calculated: auto-withdraw sends only what is above this
         * amount; omit or null to keep nothing. Other activity on the account between calculation
         * and payout can leave less on the account.
         */
        keepAtLeast: v.optional(v.nullable(v.string())),
    }),
    v.transform(({ target, minAmount, maxAmount, keepAtLeast }) => {
        const min = decimalInputToE18("minAmount", minAmount);
        const max = decimalInputToE18("maxAmount", maxAmount);
        if (max === 0n || max < min) {
            throw new ValidationError(
                `maxAmount must be greater than 0 and at least minAmount: ${maxAmount}`,
            );
        }
        return removeUndefined({
            target,
            minAmountE18: toU128(min),
            maxAmountE18: toU128(max),
            keepAtLeastE18:
                keepAtLeast == null
                    ? undefined
                    : toU128(decimalInputToE18("keepAtLeast", keepAtLeast)),
        });
    }),
);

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
            destinations,
            minUsdValueE18:
                minUsdValue == null
                    ? undefined
                    : toU128(decimalInputToE18("minUsdValue", minUsdValue)),
        }),
    })),
);

/** How the rule's payouts are sized. Currently supports `"sweep"`; future releases may add modes. */
export const AutoWithdrawPayoutInputSchema = v.variant("type", [
    AutoWithdrawSweepPayoutInputSchema,
]);

export type AutoWithdrawPayoutInput = v.InferInput<typeof AutoWithdrawPayoutInputSchema>;

/**
 * Sets how much of one source asset a run may sell into the conversion's payout asset.
 * Both `keepAtLeast` and `maxPerRun` preserve presence on the wire: omitting `maxPerRun` (or
 * passing `null`) means no cap, whereas `"0"` explicitly caps the sale at zero (sells nothing).
 */
const AutoWithdrawConversionSourceInputSchema = v.pipe(
    v.strictObject({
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
    }),
    v.transform(({ assetId, keepAtLeast, maxPerRun }) =>
        removeUndefined({
            assetId,
            keepAtLeastE18:
                keepAtLeast == null
                    ? undefined
                    : toU128(decimalInputToE18("keepAtLeast", keepAtLeast)),
            maxPerRunE18:
                maxPerRun == null ? undefined : toU128(decimalInputToE18("maxPerRun", maxPerRun)),
        }),
    ),
);

export type AutoWithdrawConversionSourceInput = v.InferInput<
    typeof AutoWithdrawConversionSourceInputSchema
>;

/**
 * Converts the listed source assets into `payoutAssetId` through swaps from the account before
 * each run pays. Only a sweep rule converts, and its single destination must pay `payoutAssetId`.
 * Creating or resuming a rule with a conversion also needs the swap permission on the account.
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
            sources,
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

/**
 * How a rule's payouts are sized. Treat this union as open: a payout mode added in a future
 * release decodes as `{ type: "unspecified" }`.
 */
export type AutoWithdrawPayout = AutoWithdrawSweepPayout | { type: "unspecified" };

const AutoWithdrawPayoutSchema = v.pipe(
    v.object({
        case: v.optional(v.string()),
        value: v.optional(v.unknown()),
    }),
    v.transform((payout): AutoWithdrawPayout => {
        if (payout.case === "sweep" && payout.value !== undefined) {
            return v.parse(AutoWithdrawSweepPayoutSchema, payout.value);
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
        createdByAccountId: v.optional(publicIdOrEmptySchema("account"), 0n),
    }),
    v.transform(({ schedule, payout, conversion, pause, ...rule }) => ({
        ...rule,
        schedule: schedule ?? ({ cadence: "unspecified" } as AutoWithdrawSchedule),
        payout: payout ?? ({ type: "unspecified" } as AutoWithdrawPayout),
        conversion: conversion ?? null,
        pause: pause ?? null,
    })),
);

/**
 * One version of an account's auto-withdraw rule. `ruleId` is the public rule ID (`awrl_…`);
 * `subaccountId` is the public subaccount ID, `""` for the root account; `createdByAccountId` is
 * the public account ID of whoever created the version. Times are epoch milliseconds. A paused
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
        }),
    ),
);

/**
 * One asset's payout in a run. `available`, `amount` and `valueUsd` are decimal strings;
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
 * rule (even after deletion). Times are epoch milliseconds; `finishedAt` is null while in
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
