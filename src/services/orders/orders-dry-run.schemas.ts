import * as v from "valibot";
import { PRICE_SCALE } from "../../catalogs/readers.js";
import { scaledToDecimalOutput } from "../../shared/decimal-surface.js";
import { enumLabel, enumLabelSchema } from "../../shared/proto-enum-codec.js";
import {
    OptionalTimestampMsSchema,
    optionalPublicIdSchema,
    publicIdSchema,
    TimestampMsSchema,
} from "../../shared/schemas.js";
import { OrderErrorDetailSchema, orderErrorCodeName } from "./order-errors.schemas.js";
import {
    DryRunLegCodec,
    DryRunOrderEffectCodec,
    DryRunTriggerEffectCodec,
    MarketCheckKindCodec,
    MarketCheckResultCodec,
    ModifyActionCodec,
    SelfTradePreventionModeCodec,
} from "./orders.codecs.js";

const DryRunLegSchema = enumLabelSchema(DryRunLegCodec.protoToOutput);

/**
 * What a submit of the same request would do now, from a request sent with `dryRun`. Nothing
 * changed and no identifier was claimed. Advisory: every submit is evaluated again.
 */
export const DryRunResultSchema = v.object({
    /** A submit now would pass every check reported; `not_checked` or `at_risk` market checks don't make it false. */
    admissible: v.boolean(),
    /** The refusal a submit would get, with the same code. Absent when `admissible`. */
    rejection: v.optional(OrderErrorDetailSchema),
    evaluatedAt: TimestampMsSchema,
    /** Per asset, decimal amounts a submit takes from (`reserve`) and gives back to (`release`) the free balance. */
    holds: v.array(
        v.object({
            assetId: v.number(),
            reserve: v.string(),
            feeReserve: v.string(),
            release: v.string(),
            feeRelease: v.string(),
        }),
    ),
    orders: v.array(
        v.object({
            orderId: publicIdSchema("order"),
            effect: enumLabelSchema(DryRunOrderEffectCodec.protoToOutput),
        }),
    ),
    triggers: v.array(
        v.pipe(
            v.object({
                /** Absent for an `installed` leg, whose ID is assigned at submit. */
                triggerId: optionalPublicIdSchema("trigger"),
                /**
                 * `ends_below_minimum`: what was filled is too small for this exit, which ends
                 * failed once the fill has settled and leaves it unprotected. `unspecified` means
                 * the effect cannot be previewed, not that there is none.
                 */
                effect: enumLabelSchema(DryRunTriggerEffectCodec.protoToOutput),
                /** The attached leg's kind; absent for a standalone trigger. */
                leg: v.pipe(
                    v.number(),
                    v.transform((leg) =>
                        leg ? enumLabel(DryRunLegCodec.protoToOutput, leg) : undefined,
                    ),
                ),
                /** The effect happens only if the order is still unfilled when the submit applies. */
                ifUnfilled: v.boolean(),
                /** The leg keeps its pause state; false for `replaced`, whose new leg is never paused. */
                pauseKept: v.boolean(),
                /** For an `installed` leg, the leg it replaces. */
                replacesTriggerId: optionalPublicIdSchema("trigger"),
                triggerPriceTicks: v.optional(v.bigint()),
                selfTradePreventionMode: v.number(),
            }),
            v.transform(({ triggerPriceTicks, selfTradePreventionMode, ...trigger }) => ({
                ...trigger,
                /** The decimal price a `resumed` stop-loss or take-profit resumes with; absent otherwise. */
                triggerPrice:
                    triggerPriceTicks === undefined
                        ? undefined
                        : scaledToDecimalOutput(triggerPriceTicks, PRICE_SCALE),
                /** The mode of the order a `resumed` trigger places; absent for any other effect. */
                selfTradePreventionMode: selfTradePreventionMode
                    ? enumLabel(SelfTradePreventionModeCodec.protoToOutput, selfTradePreventionMode)
                    : undefined,
            })),
        ),
    ),
    endedOrderListIds: v.array(publicIdSchema("orderList")),
    /** Attached legs the request declares that a submit would never place, with the code it would refuse them with. */
    unplacedLegs: v.array(
        v.object({
            leg: DryRunLegSchema,
            code: v.pipe(v.number(), v.transform(orderErrorCodeName)),
        }),
    ),
    /** Checks against recently published prices, in the order a submit meets them. */
    marketChecks: v.array(
        v.pipe(
            v.object({
                kind: enumLabelSchema(MarketCheckKindCodec.protoToOutput),
                result: enumLabelSchema(MarketCheckResultCodec.protoToOutput),
                priceTicks: v.optional(v.bigint()),
                observedAt: OptionalTimestampMsSchema,
            }),
            v.transform(({ priceTicks, ...check }) => ({
                ...check,
                /** The price the check used, as a decimal; absent when `not_checked`. */
                ...(priceTicks === undefined
                    ? {}
                    : { price: scaledToDecimalOutput(priceTicks, PRICE_SCALE) }),
            })),
        ),
    ),
    /** `requestId` names an earlier request: a submit would return its result and change nothing. */
    replaysEarlierRequest: v.boolean(),
    /** The action a modification would take; set only when `admissible`. */
    modifyAction: enumLabelSchema(ModifyActionCodec.protoToOutput),
});

export type DryRunResult = v.InferOutput<typeof DryRunResultSchema>;
