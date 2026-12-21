import * as Proto from "../../gen/triggers/v1/triggers_pb.js";
import * as ProtoOrders from "../../gen/orders/v1/orders_pb.js";
import * as v from "valibot";
import { optionalPublicIdInputSchema, positivePublicIdInputSchema } from "../../shared/schemas.js";
import { createMutationRequestId } from "../../shared/request-id.js";
import {
    AccountScopeInputEntries,
    accountScopeToSubaccountId,
} from "../../shared/account-scope.js";
import { positiveDecimalInputToScaled, type SdkScales } from "../../shared/decimal-surface.js";
import { ValidationError } from "../../shared/errors.js";
import {
    PROTOBUF_INT32_MAX,
    PROTOBUF_INT64_MAX,
    PROTOBUF_UINT32_MAX,
} from "../../shared/wire-bounds.js";
import {
    parseOptionalPositiveBigIntLike,
    parseOptionalPositiveIntLike,
} from "../../utils/numbers.js";
import {
    LADDER_DISTRIBUTION_VALUES,
    LadderDistributionCodec,
    TRIGGER_EVENT_TYPE_VALUES,
    TRIGGER_STATUS_FILTER_VALUES,
    TRIGGER_TYPE_VALUES,
    TriggerEventTypeCodec,
    TriggerSideCodec,
    TriggerTypeCodec,
    TriggerStatusCodec,
} from "./triggers.codecs.js";
import {
    BpsStringOrNumberInputSchema,
    NoneInputSchema,
    PositiveUint32InputSchema,
    SymbolIdInputSchema,
} from "../shared.js";
import { TriggerPriceSourceInputSchema } from "../orders/order-enums.codecs.js";
import { attachedTriggerInputSchema } from "../orders/orders-risk.schemas.js";
import {
    OrderIdempotencyKeyPattern,
    OrderRequestIdInputSchema,
} from "../orders/orders-identifiers.schemas.js";
import {
    BaseTriggerFieldsSchema,
    ConditionalExecutionInputSchema,
    DecimalInputStringSchema,
    TriggerSideInputSchema,
    TwapExecutionInputSchema,
    buildConditionalExecution,
    buildTriggerIntentBase,
    buildTwapExecution,
    MaxSlippageInputSchema,
    parseMaxSlippage,
    type MaxSlippageOneof,
    type TrailingDistanceOneof,
} from "./trigger-child-order.schemas.js";
import {
    MAX_SELLING_SLIPPAGE_BPS,
    MAX_SELLING_TRAILING_DISTANCE_BPS,
    parseSlippageInput,
    parseTrailingDistanceInput,
} from "../trailing-oneof-inputs.js";
import {
    POV_MAX_DURATION_MS,
    POV_MAX_PARTICIPATION_RATE_BPS,
    POV_MIN_DURATION_MS,
    POV_MIN_PARTICIPATION_RATE_BPS,
} from "./pov.js";

const TriggerTypeSchema = v.picklist(TRIGGER_TYPE_VALUES);
const TriggerStatusFilterSchema = v.picklist(TRIGGER_STATUS_FILTER_VALUES);
const TriggerEventTypeSchema = v.picklist(TRIGGER_EVENT_TYPE_VALUES);
const TriggerIdInputSchema = positivePublicIdInputSchema("trigger", "triggerId");
// Same rule as clientOrderId, but sent unchanged like the other SDKs: outer spaces are refused,
// not trimmed.
const ClientListIdInputSchema = v.pipe(
    v.string(),
    v.minLength(1),
    v.maxLength(36),
    v.regex(OrderIdempotencyKeyPattern, "clientListId has an invalid format"),
);

const TriggerScopedInputEntries = {
    triggerId: TriggerIdInputSchema,
    ...AccountScopeInputEntries,
};

const TriggerScopedInputSchema = v.pipe(
    v.strictObject(TriggerScopedInputEntries),
    v.transform(({ account, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account),
    })),
);

const DryRunInputEntries = {
    /**
     * Check the request as a submit would now and change nothing; the result carries
     * `dryRunResult`. Charged to the read (preview) budget.
     */
    dryRun: v.optional(v.boolean()),
};

const TriggerControlInputSchema = v.pipe(
    v.strictObject({ ...TriggerScopedInputEntries, ...DryRunInputEntries }),
    v.transform(({ account, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account),
    })),
);

/** Absolute price distance, as a decimal price string (e.g. "0.50"). */
const PriceDistanceInputSchema = v.strictObject({
    kind: v.literal("distance"),
    distance: DecimalInputStringSchema,
});

const TrailingDistanceInputSchema = v.union([
    PriceDistanceInputSchema,
    BpsStringOrNumberInputSchema,
]);

const ActivationPricePatchInputSchema = v.union([DecimalInputStringSchema, NoneInputSchema]);

function parseTrailingDistance(
    scales: SdkScales,
    distance: v.InferOutput<typeof TrailingDistanceInputSchema>,
    maxBps?: number,
): TrailingDistanceOneof {
    return parseTrailingDistanceInput(scales, distance, "trailingDistance", maxBps);
}

function parseTwapMilliseconds(
    value: string | number,
    fieldName: "durationMs" | "sliceIntervalMs",
    minimum: bigint,
): bigint {
    const parsed = parseOptionalPositiveBigIntLike(value);
    if (parsed === undefined || parsed < minimum || parsed > PROTOBUF_INT64_MAX) {
        throw new ValidationError(
            `${fieldName} must be between ${minimum} and ${PROTOBUF_INT64_MAX} milliseconds`,
        );
    }
    return parsed;
}

function parseMaxSlippagePatch(
    scales: SdkScales,
    slippage: v.InferOutput<typeof MaxSlippageInputSchema>,
): MaxSlippageOneof {
    if (slippage.kind === "none") {
        return { case: "maxSlippageTicks", value: 0n };
    }
    // The patch does not say which trigger it modifies, so it checks only the lower bound: the
    // server's refusal of a value too high names the code for the trigger's kind
    // (ERROR_CODE_MAX_SLIPPAGE_INVALID or ERROR_CODE_SLIPPAGE_BPS_INVALID).
    return parseSlippageInput(scales, slippage, {
        fieldName: "maxSlippage",
        ticksCase: "maxSlippageTicks",
        bpsCase: "maxSlippageBps",
        // Only the uint32 wire bound.
        maxBps: PROTOBUF_UINT32_MAX,
    });
}

function createConditionalTriggerInputSchema<const TriggerType extends "stop_loss" | "take_profit">(
    scales: SdkScales,
    triggerType: TriggerType,
) {
    const sharedEntries = {
        ...BaseTriggerFieldsSchema.entries,
        triggerType: v.literal(triggerType),
        triggerPrice: DecimalInputStringSchema,
        triggerPriceSource: TriggerPriceSourceInputSchema,
    };

    const sellInputSchema = v.strictObject({
        ...sharedEntries,
        side: v.literal("sell"),
        execution: ConditionalExecutionInputSchema,
    });
    const buyInputSchema = v.strictObject({
        ...sharedEntries,
        side: v.literal("buy"),
        execution: ConditionalExecutionInputSchema,
    });

    function transformInput(
        input: v.InferOutput<typeof sellInputSchema> | v.InferOutput<typeof buyInputSchema>,
    ) {
        const { subaccountId, intent } = buildTriggerIntentBase(input, scales);
        const side = TriggerSideCodec.inputToProto[input.side];
        const strategy = {
            triggerPriceTicks: positiveDecimalInputToScaled(
                "triggerPrice",
                input.triggerPrice,
                scales.price(),
            ),
            side,
            child: buildConditionalExecution(input.execution, scales, side),
            triggerPriceSource: input.triggerPriceSource,
        };
        return {
            subaccountId,
            trigger: {
                ...intent,
                strategy:
                    triggerType === "stop_loss"
                        ? ({ case: "stopLoss", value: strategy } as const)
                        : ({ case: "takeProfit", value: strategy } as const),
            },
        };
    }

    return [
        v.pipe(
            sellInputSchema,
            v.check(
                (input) => input.feeAsset === ProtoOrders.FeeAsset.QUOTE,
                "SELL triggers must use the quote fee asset",
            ),
            v.transform((input: v.InferOutput<typeof sellInputSchema>) => transformInput(input)),
        ),
        v.pipe(
            buyInputSchema,
            v.transform((input: v.InferOutput<typeof buyInputSchema>) => transformInput(input)),
        ),
    ] as const;
}

function createTrailingStopTriggerInputSchema(scales: SdkScales) {
    const sharedEntries = {
        ...BaseTriggerFieldsSchema.entries,
        triggerType: v.literal("trailing_stop"),
        trailingDistance: TrailingDistanceInputSchema,
        activationPrice: v.optional(DecimalInputStringSchema),
        maxSlippage: v.optional(MaxSlippageInputSchema),
        triggerPriceSource: TriggerPriceSourceInputSchema,
    };
    const sellInputSchema = v.strictObject({
        ...sharedEntries,
        side: v.optional(v.literal("sell"), "sell"),
        limitPrice: v.optional(v.never()),
    });
    // A buy's child never pays more than `limitPrice`, which also sizes its reserved funds.
    const buyInputSchema = v.strictObject({
        ...sharedEntries,
        side: v.literal("buy"),
        limitPrice: DecimalInputStringSchema,
    });

    function transformInput(
        input: v.InferOutput<typeof sellInputSchema> | v.InferOutput<typeof buyInputSchema>,
    ) {
        const { subaccountId, intent } = buildTriggerIntentBase(input, scales);
        return {
            subaccountId,
            trigger: {
                ...intent,
                strategy: {
                    case: "trailingStop",
                    value: {
                        trailingDistance: parseTrailingDistance(
                            scales,
                            input.trailingDistance,
                            input.side === "sell" ? MAX_SELLING_TRAILING_DISTANCE_BPS : undefined,
                        ),
                        activationPriceTicks:
                            input.activationPrice === undefined
                                ? 0n
                                : positiveDecimalInputToScaled(
                                      "activationPrice",
                                      input.activationPrice,
                                      scales.price(),
                                  ),
                        maxSlippage: parseMaxSlippage(
                            scales,
                            input.maxSlippage,
                            MAX_SELLING_SLIPPAGE_BPS,
                        ),
                        side: TriggerSideCodec.inputToProto[input.side],
                        limitPriceTicks:
                            input.limitPrice === undefined
                                ? 0n
                                : positiveDecimalInputToScaled(
                                      "limitPrice",
                                      input.limitPrice,
                                      scales.price(),
                                  ),
                        triggerPriceSource: input.triggerPriceSource,
                    },
                } as const,
            },
        };
    }

    return [
        v.pipe(
            sellInputSchema,
            v.check(
                (input) => input.feeAsset === ProtoOrders.FeeAsset.QUOTE,
                "SELL triggers must use the quote fee asset",
            ),
            v.transform((input: v.InferOutput<typeof sellInputSchema>) => transformInput(input)),
        ),
        v.pipe(
            buyInputSchema,
            v.transform((input: v.InferOutput<typeof buyInputSchema>) => transformInput(input)),
            v.check(
                ({ trigger: { strategy } }) =>
                    strategy.value.activationPriceTicks <= strategy.value.limitPriceTicks,
                "limitPrice must be at least activationPrice",
            ),
        ),
    ] as const;
}

function createTwapTriggerInputSchema(scales: SdkScales) {
    return v.pipe(
        v.strictObject({
            ...BaseTriggerFieldsSchema.entries,
            triggerType: v.literal("twap"),
            side: TriggerSideInputSchema,
            durationMs: v.pipe(
                v.union([v.pipe(v.string(), v.trim()), v.number()]),
                v.transform((value) => parseTwapMilliseconds(value, "durationMs", 1_000n)),
            ),
            sliceIntervalMs: v.pipe(
                v.union([v.pipe(v.string(), v.trim()), v.number()]),
                v.transform((value) => parseTwapMilliseconds(value, "sliceIntervalMs", 100n)),
            ),
            execution: TwapExecutionInputSchema,
            /** Randomize each slice's start within its interval. Defaults to false. */
            jitterEnabled: v.optional(v.boolean()),
            /**
             * Vary each slice's size around the even slice by up to this many bps of it, keeping the
             * total. Omit or 0 for even slices; the server allows at most 2000.
             */
            sliceSizeVarianceBps: v.optional(
                v.pipe(
                    v.number(),
                    v.integer(),
                    v.minValue(0),
                    v.maxValue(Number(PROTOBUF_INT32_MAX)),
                ),
            ),
        }),
        v.check(
            (input) =>
                input.side !== ProtoOrders.Side.SELL ||
                input.feeAsset === ProtoOrders.FeeAsset.QUOTE,
            "SELL triggers must use the quote fee asset",
        ),
        v.check(
            (input) => input.sliceIntervalMs <= input.durationMs,
            "sliceIntervalMs cannot exceed durationMs",
        ),
        v.transform((input) => {
            const { subaccountId, intent } = buildTriggerIntentBase(input, scales);
            return {
                subaccountId,
                trigger: {
                    ...intent,
                    strategy: {
                        case: "twap",
                        value: {
                            side: input.side,
                            durationMs: input.durationMs,
                            sliceIntervalMs: input.sliceIntervalMs,
                            execution: buildTwapExecution(input.execution, scales, input.side),
                            jitterEnabled: input.jitterEnabled ?? false,
                            sliceSizeVarianceBps: input.sliceSizeVarianceBps ?? 0,
                        },
                    } as const,
                },
            };
        }),
    );
}

const LadderLevelsInputSchema = v.pipe(
    v.union([v.pipe(v.string(), v.trim()), v.pipe(v.number(), v.integer())]),
    v.transform((value) => {
        const levels = parseOptionalPositiveIntLike(value);
        if (!levels || levels < 2 || levels > 100) {
            throw new ValidationError("levels must be between 2 and 100");
        }
        return levels;
    }),
);

function ladderPrices(
    input: { priceMin: string; priceMax: string; levels: number } | { prices: readonly string[] },
    scales: SdkScales,
) {
    if ("prices" in input) {
        return {
            case: "customPrices",
            value: {
                priceTicks: input.prices.map((price, index) =>
                    positiveDecimalInputToScaled(`prices[${index}]`, price, scales.price()),
                ),
            },
        } as const;
    }
    const priceMinTicks = positiveDecimalInputToScaled("priceMin", input.priceMin, scales.price());
    const priceMaxTicks = positiveDecimalInputToScaled("priceMax", input.priceMax, scales.price());
    if (priceMinTicks >= priceMaxTicks) {
        throw new ValidationError("priceMin must be less than priceMax");
    }
    return {
        case: "range",
        value: { priceMinTicks, priceMaxTicks, levels: input.levels },
    } as const;
}

function createLadderTriggerInputSchema(scales: SdkScales) {
    const sharedEntries = {
        ...BaseTriggerFieldsSchema.entries,
        triggerType: v.literal("ladder"),
        side: TriggerSideInputSchema,
        /**
         * How the quantity splits over the levels, in ascending price order; defaults to `"even"`.
         * Each level gets whole `stepSize` lots by weight, rounded down, then the remaining lots go
         * to the largest remainders, higher price first on ties.
         */
        sizeDistribution: v.optional(v.picklist(LADDER_DISTRIBUTION_VALUES), "even"),
        /** `"exponential"` only: each level's weight over the one below it, in basis points. */
        ratioBps: v.optional(PositiveUint32InputSchema),
        /** `"custom"` only: one weight per level in ascending price order, in basis points totaling 10000. */
        weightsBps: v.optional(v.array(PositiveUint32InputSchema)),
        postOnly: v.optional(v.boolean(), false),
    };
    // A generated range (`priceMin`, `priceMax`, `levels`, both ends included) or every level's
    // price (`prices`, strictly increasing): picked by `prices` so errors name the chosen form.
    const rangeSchema = v.strictObject({
        ...sharedEntries,
        priceMin: DecimalInputStringSchema,
        priceMax: DecimalInputStringSchema,
        levels: LadderLevelsInputSchema,
    });
    const customPricesSchema = v.strictObject({
        ...sharedEntries,
        prices: v.array(DecimalInputStringSchema),
    });
    return v.pipe(
        v.lazy((input) =>
            fieldOf(input, "prices") === undefined ? rangeSchema : customPricesSchema,
        ),
        v.check(
            (input) =>
                input.side !== ProtoOrders.Side.SELL ||
                input.feeAsset === ProtoOrders.FeeAsset.QUOTE,
            "SELL triggers must use the quote fee asset",
        ),
        v.transform((input) => {
            const { subaccountId, intent } = buildTriggerIntentBase(input, scales);
            return {
                subaccountId,
                trigger: {
                    ...intent,
                    strategy: {
                        case: "ladder",
                        value: {
                            side: input.side,
                            postOnly: input.postOnly,
                            prices: ladderPrices(input, scales),
                            sizeDistribution:
                                LadderDistributionCodec.inputToProto[input.sizeDistribution],
                            ...(input.ratioBps !== undefined ? { ratioBps: input.ratioBps } : {}),
                            weightsBps: input.weightsBps ?? [],
                        },
                    } as const,
                },
            };
        }),
    );
}

function parsePovParticipationRateBps(value: string | number): number {
    const rate = parseOptionalPositiveIntLike(value);
    if (
        rate === undefined ||
        rate < POV_MIN_PARTICIPATION_RATE_BPS ||
        rate > POV_MAX_PARTICIPATION_RATE_BPS
    ) {
        throw new ValidationError(
            `participationRateBps must be between ${POV_MIN_PARTICIPATION_RATE_BPS} and ${POV_MAX_PARTICIPATION_RATE_BPS}`,
        );
    }
    return rate;
}

function parsePovDurationMs(value: string | number): bigint {
    const parsed = parseOptionalPositiveBigIntLike(value);
    if (
        parsed === undefined ||
        parsed < BigInt(POV_MIN_DURATION_MS) ||
        parsed > BigInt(POV_MAX_DURATION_MS)
    ) {
        throw new ValidationError(
            `durationMs must be between ${POV_MIN_DURATION_MS} and ${POV_MAX_DURATION_MS} milliseconds`,
        );
    }
    return parsed;
}

function createPovTriggerInputSchema(scales: SdkScales) {
    return v.pipe(
        v.strictObject({
            ...BaseTriggerFieldsSchema.entries,
            triggerType: v.literal("pov"),
            side: TriggerSideInputSchema,
            /** Required positive limit price: a BUY never pays more and a SELL never takes less. */
            limitPrice: DecimalInputStringSchema,
            /** Target share of eligible market volume in basis points (100 to 5000, i.e. 1% to 50%). */
            participationRateBps: v.pipe(
                v.union([v.pipe(v.string(), v.trim()), v.pipe(v.number(), v.integer())]),
                v.transform(parsePovParticipationRateBps),
            ),
            /** Execution window in milliseconds from creation (60000 to 86400000, i.e. 1 min to 24 h). */
            durationMs: v.pipe(
                v.union([v.pipe(v.string(), v.trim()), v.number()]),
                v.transform(parsePovDurationMs),
            ),
        }),
        v.check(
            (input) =>
                input.side !== ProtoOrders.Side.SELL ||
                input.feeAsset === ProtoOrders.FeeAsset.QUOTE,
            "SELL triggers must use the quote fee asset",
        ),
        v.transform((input) => {
            const { subaccountId, intent } = buildTriggerIntentBase(input, scales);
            return {
                subaccountId,
                trigger: {
                    ...intent,
                    strategy: {
                        case: "pov",
                        value: {
                            side: input.side,
                            limitPriceTicks: positiveDecimalInputToScaled(
                                "limitPrice",
                                input.limitPrice,
                                scales.price(),
                            ),
                            participationRateBps: input.participationRateBps,
                            durationMs: input.durationMs,
                        },
                    } as const,
                },
            };
        }),
    );
}

type AnySchema = v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>;

function fieldOf(input: unknown, key: string): unknown {
    return typeof input === "object" && input !== null
        ? (input as Record<string, unknown>)[key]
        : undefined;
}

/** Validates against the side the caller chose, so errors name that side's fields. */
function bySide<const Sell extends AnySchema, const Buy extends AnySchema>([sell, buy]: readonly [
    Sell,
    Buy,
]) {
    return v.lazy((input) => (fieldOf(input, "side") === "buy" ? buy : sell));
}

/**
 * Builds the create-trigger boundary schema using catalog scales keyed by symbol ID.
 * The variant is picked by `triggerType` before validating, because a plain union
 * reports the first branch's mismatch (e.g. "Expected stop_loss") instead of the
 * chosen variant's missing or invalid field.
 */
export function createCreateTriggerInputSchema(scales: SdkScales) {
    const variants = {
        stop_loss: bySide(createConditionalTriggerInputSchema(scales, "stop_loss")),
        take_profit: bySide(createConditionalTriggerInputSchema(scales, "take_profit")),
        trailing_stop: bySide(createTrailingStopTriggerInputSchema(scales)),
        twap: createTwapTriggerInputSchema(scales),
        ladder: createLadderTriggerInputSchema(scales),
        pov: createPovTriggerInputSchema(scales),
    } satisfies Record<(typeof TRIGGER_TYPE_VALUES)[number], AnySchema>;
    const unknownVariant = v.never(`triggerType must be one of ${TRIGGER_TYPE_VALUES.join(", ")}`);
    return v.lazy((input) => {
        const triggerType = fieldOf(input, "triggerType");
        return typeof triggerType === "string" && Object.hasOwn(variants, triggerType)
            ? variants[triggerType as keyof typeof variants]
            : unknownVariant;
    });
}

/** Public input for creating a standalone trigger. */
export type CreateTriggerInput = v.InferInput<ReturnType<typeof createCreateTriggerInputSchema>>;

/** Public filters for listing triggers in an account scope. */
export const ListTriggersInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        parentOrderId: optionalPublicIdInputSchema("order", "parentOrderId"),
        /** Both legs of the OCO with this ID. */
        orderListId: optionalPublicIdInputSchema("orderList", "orderListId"),
        /** Both legs of the OCO created with this client list ID. */
        clientListId: v.optional(ClientListIdInputSchema),
        /**
         * The triggers created with this `clientTriggerId`, running or ended, newest first: how to
         * find a create that threw `OutcomeUnknownError`. An ID is reusable 90 s after its trigger
         * ends, so it can match several; add `symbolId` and `triggerType` to keep one ID's scope.
         * An OCO's legs have none: filter them by `clientListId`.
         */
        clientTriggerId: v.optional(v.string()),
        symbolId: v.optional(SymbolIdInputSchema),
        status: v.pipe(
            v.optional(v.array(TriggerStatusFilterSchema)),
            v.transform(
                (values) => values?.map((value) => TriggerStatusCodec.inputToProto[value]) ?? [],
            ),
        ),
        triggerType: v.pipe(
            v.optional(TriggerTypeSchema),
            v.transform((value) =>
                value
                    ? TriggerTypeCodec.inputToProto[value]
                    : Proto.TriggerType.TRIGGER_TYPE_UNSPECIFIED,
            ),
        ),
        limit: v.optional(v.pipe(v.number(), v.integer(), v.gtValue(0), v.maxValue(1000)), 50),
        pageToken: v.optional(v.pipe(v.string(), v.trim()), ""),
    }),
    v.transform(({ account, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account),
    })),
);

/** Public filters for listing triggers. */
export type ListTriggersInput = v.InferInput<typeof ListTriggersInputSchema>;

export const CancelTriggerInputSchema = TriggerControlInputSchema;
export type CancelTriggerInput = v.InferInput<typeof CancelTriggerInputSchema>;

/** 1 to 50 distinct trigger IDs; `requestId` is generated when omitted. */
export const BatchCancelTriggersInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        requestId: v.optional(OrderRequestIdInputSchema),
        triggerIds: v.pipe(
            v.array(positivePublicIdInputSchema("trigger", "triggerIds")),
            v.minLength(1, "At least one trigger is required."),
            v.maxLength(50, "Batch cancel accepts at most 50 triggers."),
            v.check((ids) => new Set(ids).size === ids.length, "triggerIds must be distinct."),
        ),
    }),
    v.transform(({ account, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account),
    })),
);
export type BatchCancelTriggersInput = v.InferInput<typeof BatchCancelTriggersInputSchema>;

/**
 * Matches every trigger of the account scope by `symbolIds`, `side` and `triggerTypes`; an empty
 * list or omitted `side` matches all. `requestId` is generated when omitted.
 */
export const CancelAllTriggersInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        symbolIds: v.optional(v.array(SymbolIdInputSchema), []),
        side: v.optional(TriggerSideInputSchema),
        triggerTypes: v.optional(
            v.array(
                v.pipe(
                    TriggerTypeSchema,
                    v.transform((value) => TriggerTypeCodec.inputToProto[value]),
                ),
            ),
            [],
        ),
        dryRun: v.optional(v.boolean(), false),
        requestId: v.optional(OrderRequestIdInputSchema),
    }),
    v.transform(({ account, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account),
    })),
);
export type CancelAllTriggersInput = v.InferInput<typeof CancelAllTriggersInputSchema>;

export const CancelOcoInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        orderListId: positivePublicIdInputSchema("orderList", "orderListId"),
        ...DryRunInputEntries,
    }),
    v.transform(({ account, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account),
    })),
);
/** The OCO's `orderListId` from `createOco`; a leg's trigger ID is refused as not found. */
export type CancelOcoInput = v.InferInput<typeof CancelOcoInputSchema>;

export function createCreateOcoInputSchema(scales: SdkScales) {
    return v.pipe(
        v.strictObject({
            ...AccountScopeInputEntries,
            symbolId: SymbolIdInputSchema,
            side: TriggerSideInputSchema,
            qty: DecimalInputStringSchema,
            clientListId: v.optional(ClientListIdInputSchema, createMutationRequestId),
            selfTradePreventionMode: BaseTriggerFieldsSchema.entries.selfTradePreventionMode,
            takeProfit: attachedTriggerInputSchema(scales, "takeProfit"),
            stopLoss: attachedTriggerInputSchema(scales, "stopLoss"),
        }),
        v.transform(({ account, ...input }) => ({
            subaccountId: accountScopeToSubaccountId(account),
            oco: {
                symbolId: input.symbolId,
                side: input.side,
                qtyScaled: positiveDecimalInputToScaled(
                    "qty",
                    input.qty,
                    scales.baseQty(input.symbolId),
                ),
                selfTradePreventionMode: input.selfTradePreventionMode,
                clientListId: input.clientListId,
                takeProfit: input.takeProfit,
                stopLoss: input.stopLoss,
            },
        })),
        v.check(
            ({ oco }) =>
                oco.side === ProtoOrders.Side.SELL
                    ? oco.takeProfit.triggerPriceTicks > oco.stopLoss.triggerPriceTicks
                    : oco.takeProfit.triggerPriceTicks < oco.stopLoss.triggerPriceTicks,
            "takeProfit.triggerPrice must be above stopLoss.triggerPrice for a sell OCO and below it for a buy OCO",
        ),
    );
}

/**
 * An OCO over a quantity the account already holds: a take-profit and a stop-loss that share one
 * reserved `qty` of `side` and cancel each other. A sell protects held base, a buy spends held
 * quote. Each leg exits at market (`market_ioc`) or with a resting `limit_gtc`, and places at most
 * 4 child orders (`OCO_LEG_MAX_CHILD_ORDERS`; if quantity remains after the fourth ends, that leg
 * ends failed with `leg_child_limit` while the other leg keeps protecting the rest). The server
 * refuses `decrement` self-trade prevention on an OCO.
 * `clientListId` (1 to 36 letters, digits, `.`, `_`, `:`, `/` or `-`, like `clientOrderId`) is
 * the idempotency key and is generated when omitted: pass your
 * own to find the legs with `list({ clientListId })` after an `OutcomeUnknownError`.
 */
export type CreateOcoInput = v.InferInput<ReturnType<typeof createCreateOcoInputSchema>>;

export const GetTriggerInputSchema = TriggerScopedInputSchema;
export type GetTriggerInput = v.InferInput<typeof GetTriggerInputSchema>;

export const PauseTriggerInputSchema = TriggerControlInputSchema;
export type PauseTriggerInput = v.InferInput<typeof PauseTriggerInputSchema>;

export const ResumeTriggerInputSchema = v.pipe(
    v.strictObject({
        ...TriggerScopedInputEntries,
        symbolId: v.optional(SymbolIdInputSchema),
        ...DryRunInputEntries,
    }),
    v.transform(({ account, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account),
    })),
);
/** Omitting `symbolId` uses the trigger's own market; when set, it must be that market. */
export type ResumeTriggerInput = v.InferInput<typeof ResumeTriggerInputSchema>;

export function createModifyTriggerInputSchema(scales: SdkScales) {
    return v.pipe(
        v.strictObject({
            ...TriggerScopedInputEntries,
            symbolId: v.optional(SymbolIdInputSchema),
            triggerPrice: v.optional(DecimalInputStringSchema),
            trailingDistance: v.optional(TrailingDistanceInputSchema),
            activationPrice: v.optional(ActivationPricePatchInputSchema),
            maxSlippage: v.optional(MaxSlippageInputSchema),
            ...DryRunInputEntries,
        }),
        v.check(
            (input) =>
                input.triggerPrice !== undefined ||
                input.trailingDistance !== undefined ||
                input.activationPrice !== undefined ||
                input.maxSlippage !== undefined,
            "At least one patch field is required",
        ),
        v.transform(({ account, ...input }) => ({
            triggerId: input.triggerId,
            subaccountId: accountScopeToSubaccountId(account),
            dryRun: input.dryRun,
            // Zero targets the trigger's own market.
            symbolId: input.symbolId ?? 0,
            triggerPriceTicks:
                input.triggerPrice === undefined
                    ? undefined
                    : positiveDecimalInputToScaled(
                          "triggerPrice",
                          input.triggerPrice,
                          scales.price(),
                      ),
            // The patch carries no side, so it allows up to 10000 bps (BUY's cap);
            // the server rejects 10000 on SELL trailing stops with TRAILING_DISTANCE_INVALID.
            trailingDistance:
                input.trailingDistance === undefined
                    ? ({ case: undefined, value: undefined } as const)
                    : parseTrailingDistance(scales, input.trailingDistance),
            activationPriceTicks:
                input.activationPrice === undefined
                    ? undefined
                    : typeof input.activationPrice !== "string"
                      ? 0n
                      : positiveDecimalInputToScaled(
                            "activationPrice",
                            input.activationPrice,
                            scales.price(),
                        ),
            maxSlippage:
                input.maxSlippage === undefined
                    ? ({ case: undefined, value: undefined } as const)
                    : parseMaxSlippagePatch(scales, input.maxSlippage),
        })),
    );
}

/**
 * A trigger patch. Omitted fields remain unchanged; `{ kind: "none" }` clears
 * `activationPrice` or `maxSlippage`. A cleared `maxSlippage` on a market child
 * falls back to the pair's default market slippage. Omitting `symbolId` uses
 * the trigger's own market; when set, it must be that market. A child's limit price is
 * fixed at creation: cancel the trigger and create a new one to change it.
 */
export type ModifyTriggerInput = v.InferInput<ReturnType<typeof createModifyTriggerInputSchema>>;

export const ListTriggerEventsInputSchema = v.pipe(
    v.strictObject({
        ...TriggerScopedInputEntries,
        limit: v.optional(v.pipe(v.number(), v.integer(), v.gtValue(0), v.maxValue(1000))),
        eventType: v.optional(TriggerEventTypeSchema),
        pageToken: v.optional(v.pipe(v.string(), v.trim()), ""),
    }),
    v.transform(({ account, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account),
        eventType:
            input.eventType === undefined
                ? undefined
                : TriggerEventTypeCodec.inputToProto[input.eventType],
    })),
);

export type ListTriggerEventsInput = v.InferInput<typeof ListTriggerEventsInputSchema>;
