import { cancelCountsMatch } from "../shared.js";
import * as v from "valibot";
import {
    BigIntStringSchema,
    OptionalTimestampMsSchema,
    TimestampSchema,
    publicIdSchema,
    U128Schema,
} from "../../shared/schemas.js";
import { enumLabel, enumLabelSchema } from "../../shared/proto-enum-codec.js";
import { E18_SCALE, scaledToDecimalOutput, type SdkScales } from "../../shared/decimal-surface.js";
import { tsNsToMs, tsObjToMs, tsObjToNsString } from "../../utils/time.js";
import { formatOptionalPublicId, formatPublicIdOrEmpty } from "../../utils/public-id.js";
import { fromU128 } from "../../utils/u128.js";
import { DryRunResultSchema } from "../orders/orders-dry-run.schemas.js";
import { OrderErrorDetailSchema } from "../orders/order-errors.schemas.js";
import {
    BatchCancelTriggerStatusCodec,
    CancelAllTriggersStatusCodec,
    TriggerTypeCodec,
    TriggerStatusCodec,
    FeeAssetCodec,
    SelfTradePreventionModeCodec,
    TriggerPriceSourceCodec,
    TriggerDirectionCodec,
    LadderDistributionCodec,
    LadderOutcomeCodec,
    type LadderDistributionValue,
    type TriggerSideValue,
    type LadderOutcomeValue,
    TriggerSideCodec,
    TriggerEventTypeCodec,
    TriggerCancelReasonCodec,
    TriggerFailureReasonCodec,
} from "./triggers.codecs.js";

type TriggerPriceSourceLabel = "last" | "index" | "mark" | "unspecified";

type TriggerDirectionLabel = "above" | "below" | "unspecified";

const TriggerResultStatusSchema = enumLabelSchema(TriggerStatusCodec.protoToOutput);
const BatchCountSchema = v.pipe(v.number(), v.integer(), v.minValue(0));

const TriggerMutationResultBaseSchema = v.pipe(
    v.object({
        triggerId: publicIdSchema("trigger"),
        status: TriggerResultStatusSchema,
        tsNs: v.bigint(),
        /** Set only for a `dryRun` request. */
        dryRunResult: v.optional(DryRunResultSchema),
    }),
    v.transform(({ tsNs, ...result }) => ({
        ...result,
        ts: tsNsToMs(tsNs),
        tsNs: tsNs.toString(),
    })),
);

export const CreateTriggerResultSchema = v.pipe(
    v.object({
        triggerId: publicIdSchema("trigger"),
        clientTriggerId: v.string(),
        acceptedAt: OptionalTimestampMsSchema,
        acceptedAtTsNs: BigIntStringSchema,
    }),
    v.transform(({ acceptedAt, acceptedAtTsNs, ...result }) => ({
        ...result,
        acceptedAt: acceptedAt ?? tsNsToMs(BigInt(acceptedAtTsNs)),
        acceptedAtNs: acceptedAtTsNs,
    })),
);

export type CreateTriggerResult = v.InferOutput<typeof CreateTriggerResultSchema>;

export const CancelTriggerResultSchema = TriggerMutationResultBaseSchema;

export type CancelTriggerResult = v.InferOutput<typeof CancelTriggerResultSchema>;

export const ModifyTriggerResultSchema = TriggerMutationResultBaseSchema;

export type ModifyTriggerResult = v.InferOutput<typeof ModifyTriggerResultSchema>;

export const CreateOcoResultSchema = v.pipe(
    v.object({
        orderListId: publicIdSchema("orderList"),
        clientListId: v.string(),
        takeProfitTriggerId: publicIdSchema("trigger"),
        stopLossTriggerId: publicIdSchema("trigger"),
        acceptedAt: OptionalTimestampMsSchema,
        acceptedAtTsNs: BigIntStringSchema,
    }),
    v.transform(({ acceptedAt, acceptedAtTsNs, ...result }) => ({
        ...result,
        acceptedAt: acceptedAt ?? tsNsToMs(BigInt(acceptedAtTsNs)),
        acceptedAtNs: acceptedAtTsNs,
    })),
);
export type CreateOcoResult = v.InferOutput<typeof CreateOcoResultSchema>;

export const CancelOcoResultSchema = v.pipe(
    v.object({
        orderListId: publicIdSchema("orderList"),
        status: TriggerResultStatusSchema,
        tsNs: v.bigint(),
        /** Set only for a `dryRun` request. */
        dryRunResult: v.optional(DryRunResultSchema),
    }),
    v.transform(({ tsNs, ...result }) => ({
        ...result,
        ts: tsNsToMs(tsNs),
        tsNs: tsNs.toString(),
    })),
);
export type CancelOcoResult = v.InferOutput<typeof CancelOcoResultSchema>;

const BatchCancelTriggerResultSchema = v.object({
    status: enumLabelSchema(BatchCancelTriggerStatusCodec.protoToOutput),
    triggerId: publicIdSchema("trigger"),
    /** Rejection code, empty when accepted. `TRIGGER_STATUS_INVALID`: already ended, treat as done. */
    code: v.string(),
    error: v.optional(OrderErrorDetailSchema),
});
export type BatchCancelTriggerResult = v.InferOutput<typeof BatchCancelTriggerResultSchema>;

export const BatchCancelTriggersResultSchema = v.pipe(
    v.object({
        results: v.array(BatchCancelTriggerResultSchema),
        acceptedCount: BatchCountSchema,
        rejectedCount: BatchCountSchema,
        tsNs: v.bigint(),
    }),
    v.check(
        (response) => cancelCountsMatch(response),
        "Batch cancel result counts do not match the returned results.",
    ),
    v.transform(({ tsNs, ...response }) => ({
        ...response,
        ts: tsNsToMs(tsNs),
        tsNs: tsNs.toString(),
    })),
);
export type BatchCancelTriggersResult = v.InferOutput<typeof BatchCancelTriggersResultSchema>;

export const CancelAllTriggersResultSchema = v.pipe(
    v.object({
        status: enumLabelSchema(CancelAllTriggersStatusCodec.protoToOutput),
        /** Triggers matched; each is canceled unless `dryRun`. */
        matchedTriggers: v.number(),
        tsNs: v.bigint(),
    }),
    v.transform(({ tsNs, ...result }) => ({
        ...result,
        ts: tsNsToMs(tsNs),
        tsNs: tsNs.toString(),
    })),
);
export type CancelAllTriggersResult = v.InferOutput<typeof CancelAllTriggersResultSchema>;

export const PauseTriggerResultSchema = TriggerMutationResultBaseSchema;
export type PauseTriggerResult = v.InferOutput<typeof PauseTriggerResultSchema>;

export const ResumeTriggerResultSchema = TriggerMutationResultBaseSchema;
export type ResumeTriggerResult = v.InferOutput<typeof ResumeTriggerResultSchema>;

const MaxSlippageRawSchema = v.variant("case", [
    v.object({ case: v.literal("maxSlippageTicks"), value: v.bigint() }),
    v.object({ case: v.literal("maxSlippageBps"), value: v.number() }),
    v.object({ case: v.undefined(), value: v.optional(v.undefined()) }),
]);

const ConditionalExecutionRawSchema = v.variant("case", [
    v.object({
        case: v.literal("marketIoc"),
        value: v.object({ maxSlippage: v.optional(MaxSlippageRawSchema, { case: undefined }) }),
    }),
    v.object({
        case: v.literal("limitGtc"),
        value: v.object({
            priceTicks: v.bigint(),
            postOnly: v.boolean(),
        }),
    }),
    v.object({
        case: v.literal("limitIoc"),
        value: v.object({ priceTicks: v.bigint() }),
    }),
    v.object({
        case: v.literal("limitFok"),
        value: v.object({ priceTicks: v.bigint() }),
    }),
    v.object({ case: v.undefined(), value: v.optional(v.undefined()) }),
]);

const ConditionalConfigurationRawSchema = v.object({
    triggerPriceTicks: v.bigint(),
    triggerPriceSource: v.optional(v.number(), 0),
    side: v.number(),
    child: v.optional(
        v.object({
            execution: ConditionalExecutionRawSchema,
        }),
    ),
});

const TrailingConfigurationRawSchema = v.object({
    trailingDistance: v.variant("case", [
        v.object({ case: v.literal("trailingDistanceTicks"), value: v.bigint() }),
        v.object({ case: v.literal("trailingDistanceBps"), value: v.number() }),
        v.object({ case: v.undefined(), value: v.optional(v.undefined()) }),
    ]),
    activationPriceTicks: v.bigint(),
    maxSlippage: MaxSlippageRawSchema,
    side: v.number(),
    limitPriceTicks: v.optional(v.bigint(), 0n),
    triggerPriceSource: v.optional(v.number(), 0),
});

const TwapConfigurationRawSchema = v.object({
    side: v.number(),
    durationMs: v.bigint(),
    sliceIntervalMs: v.bigint(),
    jitterEnabled: v.optional(v.boolean(), false),
    sliceSizeVarianceBps: v.optional(v.number(), 0),
    execution: v.variant("case", [
        v.object({
            case: v.literal("marketIoc"),
            value: v.object({ maxSlippage: MaxSlippageRawSchema }),
        }),
        v.object({
            case: v.literal("limitGtc"),
            value: v.object({ priceTicks: v.bigint() }),
        }),
        v.object({ case: v.undefined(), value: v.optional(v.undefined()) }),
    ]),
});

const PovConfigurationRawSchema = v.object({
    side: v.number(),
    limitPriceTicks: v.bigint(),
    participationRateBps: v.number(),
    durationMs: v.bigint(),
});

const TriggerConfigurationRawSchema = v.variant("case", [
    v.object({ case: v.literal("stopLoss"), value: ConditionalConfigurationRawSchema }),
    v.object({ case: v.literal("takeProfit"), value: ConditionalConfigurationRawSchema }),
    v.object({ case: v.literal("trailingStop"), value: TrailingConfigurationRawSchema }),
    v.object({ case: v.literal("twap"), value: TwapConfigurationRawSchema }),
    v.object({ case: v.literal("pov"), value: PovConfigurationRawSchema }),
    v.object({ case: v.undefined(), value: v.optional(v.undefined()) }),
]);

function transformConditionalExecution(
    execution: v.InferOutput<typeof ConditionalExecutionRawSchema>,
    scales: SdkScales,
) {
    switch (execution.case) {
        case "marketIoc":
            return {
                type: "market_ioc",
                maxSlippage: formatMaxSlippage(execution.value.maxSlippage, scales),
            } as const;
        case "limitGtc":
            return {
                type: "limit_gtc",
                price: scaledToDecimalOutput(execution.value.priceTicks, scales.price()),
                postOnly: execution.value.postOnly,
            } as const;
        case "limitIoc":
            return {
                type: "limit_ioc",
                price: scaledToDecimalOutput(execution.value.priceTicks, scales.price()),
            } as const;
        case "limitFok":
            return {
                type: "limit_fok",
                price: scaledToDecimalOutput(execution.value.priceTicks, scales.price()),
            } as const;
        default:
            return { type: "unspecified" } as const;
    }
}

function transformTriggerConfiguration(
    configuration: v.InferOutput<typeof TriggerConfigurationRawSchema>,
    scales: SdkScales,
) {
    switch (configuration.case) {
        case "stopLoss":
        case "takeProfit":
            return {
                type:
                    configuration.case === "stopLoss"
                        ? ("stop_loss" as const)
                        : ("take_profit" as const),
                side: enumLabel(TriggerSideCodec.protoToOutput, configuration.value.side),
                triggerPrice: scaledToDecimalOutput(
                    configuration.value.triggerPriceTicks,
                    scales.price(),
                ),
                triggerPriceSource: enumLabel(
                    TriggerPriceSourceCodec.protoToOutput,
                    configuration.value.triggerPriceSource,
                ),
                execution: transformConditionalExecution(
                    configuration.value.child?.execution ?? { case: undefined },
                    scales,
                ),
            };
        case "trailingStop":
            return {
                type: "trailing_stop" as const,
                side: enumLabel(TriggerSideCodec.protoToOutput, configuration.value.side),
                trailingDistance:
                    configuration.value.trailingDistance.case === "trailingDistanceTicks"
                        ? {
                              kind: "distance" as const,
                              distance: scaledToDecimalOutput(
                                  configuration.value.trailingDistance.value,
                                  scales.price(),
                              ),
                          }
                        : configuration.value.trailingDistance.case === "trailingDistanceBps"
                          ? {
                                kind: "bps" as const,
                                bps: configuration.value.trailingDistance.value,
                            }
                          : { kind: "unspecified" as const },
                activationPrice:
                    configuration.value.activationPriceTicks > 0n
                        ? scaledToDecimalOutput(
                              configuration.value.activationPriceTicks,
                              scales.price(),
                          )
                        : undefined,
                maxSlippage: formatMaxSlippage(configuration.value.maxSlippage, scales),
                limitPrice:
                    configuration.value.limitPriceTicks > 0n
                        ? scaledToDecimalOutput(configuration.value.limitPriceTicks, scales.price())
                        : undefined,
                triggerPriceSource: enumLabel(
                    TriggerPriceSourceCodec.protoToOutput,
                    configuration.value.triggerPriceSource,
                ),
            };
        case "twap":
            return {
                type: "twap" as const,
                side: enumLabel(TriggerSideCodec.protoToOutput, configuration.value.side),
                durationMs: Number(configuration.value.durationMs),
                sliceIntervalMs: Number(configuration.value.sliceIntervalMs),
                /** Each slice's start is randomized within its interval. */
                jitterEnabled: configuration.value.jitterEnabled,
                /** Each slice's size varies by up to this many bps of the even slice; 0 is even. */
                sliceSizeVarianceBps: configuration.value.sliceSizeVarianceBps,
                execution:
                    configuration.value.execution.case === "marketIoc"
                        ? ({
                              type: "market_ioc",
                              maxSlippage: formatMaxSlippage(
                                  configuration.value.execution.value.maxSlippage,
                                  scales,
                              ),
                          } as const)
                        : configuration.value.execution.case === "limitGtc"
                          ? ({
                                type: "limit_gtc",
                                price: scaledToDecimalOutput(
                                    configuration.value.execution.value.priceTicks,
                                    scales.price(),
                                ),
                            } as const)
                          : ({ type: "unspecified" } as const),
            };
        case "pov":
            return {
                type: "pov" as const,
                side: enumLabel(TriggerSideCodec.protoToOutput, configuration.value.side),
                limitPrice: scaledToDecimalOutput(
                    configuration.value.limitPriceTicks,
                    scales.price(),
                ),
                participationRateBps: configuration.value.participationRateBps,
                durationMs: Number(configuration.value.durationMs),
            };
        default:
            return { type: "unspecified" as const };
    }
}

function formatMaxSlippage(
    maxSlippage: v.InferOutput<typeof MaxSlippageRawSchema>,
    scales: SdkScales,
) {
    return maxSlippage.case === "maxSlippageTicks"
        ? {
              kind: "slippage" as const,
              slippage: scaledToDecimalOutput(maxSlippage.value, scales.price()),
          }
        : maxSlippage.case === "maxSlippageBps"
          ? { kind: "bps" as const, bps: maxSlippage.value }
          : { kind: "none" as const };
}

const TerminalReasonRawSchema = v.variant("case", [
    v.object({ case: v.literal("cancelReason"), value: v.number() }),
    v.object({ case: v.literal("failureReason"), value: v.number() }),
    v.object({ case: v.undefined(), value: v.optional(v.undefined()) }),
]);

function transformTerminalReason(reason: v.InferOutput<typeof TerminalReasonRawSchema>) {
    switch (reason.case) {
        case "cancelReason":
            return {
                cancelReason: enumLabel(TriggerCancelReasonCodec.protoToOutput, reason.value),
                failureReason: undefined,
            };
        case "failureReason":
            return {
                cancelReason: undefined,
                failureReason: enumLabel(TriggerFailureReasonCodec.protoToOutput, reason.value),
            };
        default:
            return { cancelReason: undefined, failureReason: undefined };
    }
}

const StopDetailsRawSchema = v.object({
    triggerPriceTicks: v.bigint(),
    triggerPriceSource: v.number(),
    triggerDirection: v.number(),
});

const TrailingDetailsRawSchema = v.object({
    trailingDistanceTicks: v.bigint(),
    activationPriceTicks: v.bigint(),
    peakPriceTicks: v.bigint(),
    troughPriceTicks: v.bigint(),
    trailingDistanceBps: v.number(),
    maxSlippageTicks: v.bigint(),
    maxSlippageBps: v.number(),
    triggerPriceSource: v.number(),
    triggerDirection: v.number(),
    triggerPriceTicks: v.optional(v.bigint()),
});

const TwapDetailsRawSchema = v.object({
    twapDurationMs: v.bigint(),
    twapSliceIntervalMs: v.bigint(),
    sliceIdx: v.number(),
    sliceCount: v.number(),
    executedQtyScaled: v.bigint(),
});

const LadderDetailsRawSchema = v.object({
    ladderPriceMinTicks: v.bigint(),
    ladderPriceMaxTicks: v.bigint(),
    ladderLevels: v.number(),
    ladderDistribution: v.number(),
    executedQtyScaled: v.bigint(),
    executedLevels: v.number(),
    requestedLevels: v.number(),
    placedLevels: v.number(),
    rejectedLevels: v.number(),
    canceledLevels: v.number(),
    outcome: v.number(),
    customPrices: v.boolean(),
    postOnly: v.boolean(),
    side: v.number(),
});

const PovDetailsRawSchema = v.object({
    executedQtyScaled: v.bigint(),
    eligibleVolumeScaled: v.optional(U128Schema),
    slicesPlaced: v.number(),
    beyondLimit: v.boolean(),
    expiresAt: v.optional(TimestampSchema),
});

const TriggerDetailsRawSchema = v.variant("case", [
    v.object({ case: v.literal("stop"), value: StopDetailsRawSchema }),
    v.object({ case: v.literal("trailing"), value: TrailingDetailsRawSchema }),
    v.object({ case: v.literal("twapState"), value: TwapDetailsRawSchema }),
    v.object({ case: v.literal("ladderState"), value: LadderDetailsRawSchema }),
    v.object({ case: v.literal("povState"), value: PovDetailsRawSchema }),
    v.object({ case: v.undefined(), value: v.optional(v.undefined()) }),
]);

export type StopDetailsOutput = {
    case: "stop";
    triggerPrice: string;
    triggerPriceSource: TriggerPriceSourceLabel;
    triggerDirection: TriggerDirectionLabel;
};

export type TrailingDetailsOutput = {
    case: "trailing";
    trailingDistance: string | undefined;
    trailingDistanceBps: number;
    activationPrice: string | undefined;
    peakPrice: string | undefined;
    troughPrice: string | undefined;
    maxSlippage: string | undefined;
    maxSlippageBps: number;
    triggerPriceSource: TriggerPriceSourceLabel;
    triggerDirection: TriggerDirectionLabel;
    /** Current trailing threshold; absent until the trigger is armed. Moves with the peak or trough. */
    triggerPrice: string | undefined;
};

export type TwapDetailsOutput = {
    case: "twap";
    twapDurationMs: number;
    twapSliceIntervalMs: number;
    /** Number of slices placed so far: `0` before the first is placed, `sliceCount` once all are placed. */
    sliceIdx: number;
    sliceCount: number;
    /** Cumulative filled child-order base quantity. */
    executedQty: string;
};

export type LadderDetailsOutput = {
    case: "ladder";
    /** Side shared by every level. */
    side: TriggerSideValue | "unspecified";
    /** Lowest level price. */
    ladderPriceMin: string;
    /** Highest level price. */
    ladderPriceMax: string;
    ladderLevels: number;
    ladderDistribution: LadderDistributionValue | "unspecified";
    /** `true` when the levels were priced one by one (`prices`); read the child orders for each price. */
    customPrices: boolean;
    /** Whether every level is maker-only. */
    postOnly: boolean;
    /** Cumulative filled child-order base quantity. */
    executedQty: string;
    /** Number of ladder levels with at least one fill. */
    executedLevels: number;
    /** Child orders the ladder requested, one per level. */
    requestedLevels: number;
    /** Child orders placed on the book, including those still open. */
    placedLevels: number;
    /** Child orders rejected before they were placed; each child order's status says why. */
    rejectedLevels: number;
    /** Placed child orders canceled or expired, including those canceled when the ladder ended. */
    canceledLevels: number;
    /**
     * How the ended ladder's child orders were placed; `"unspecified"` while it runs and for a
     * ladder rejected at its creation. A completed ladder with `"mixed_rejections"` placed
     * `placedLevels` of `requestedLevels`.
     */
    outcome: LadderOutcomeValue | "unspecified";
};

export type PovDetailsOutput = {
    case: "pov";
    /** Cumulative filled child-order base quantity. */
    executedQty: string;
    /** Exact eligible market volume since the POV's creation, in base units. */
    eligibleVolume: string;
    /** Number of slices the POV placed. */
    slicesPlaced: number;
    /** True while the market's last eligible price is beyond the limit price. */
    beyondLimit: boolean;
    /** When the POV's duration ends (epoch ms). */
    expiresAt: number | undefined;
    /** Exact POV expiry time in Unix nanoseconds, as a decimal string. */
    expiresAtNs?: string;
};

export type TriggerDetailsOutput =
    | StopDetailsOutput
    | TrailingDetailsOutput
    | TwapDetailsOutput
    | LadderDetailsOutput
    | PovDetailsOutput
    | { case: undefined };

function transformTriggerDetails(
    details: v.InferOutput<typeof TriggerDetailsRawSchema>,
    scales: SdkScales,
    symbolId: number,
): TriggerDetailsOutput {
    switch (details.case) {
        case "stop":
            return {
                case: "stop",
                triggerPrice: scaledToDecimalOutput(
                    details.value.triggerPriceTicks,
                    scales.price(),
                ),
                triggerPriceSource: enumLabel(
                    TriggerPriceSourceCodec.protoToOutput,
                    details.value.triggerPriceSource,
                ),
                triggerDirection: enumLabel(
                    TriggerDirectionCodec.protoToOutput,
                    details.value.triggerDirection,
                ),
            };
        case "trailing":
            return {
                case: "trailing",
                trailingDistance:
                    details.value.trailingDistanceTicks > 0n
                        ? scaledToDecimalOutput(details.value.trailingDistanceTicks, scales.price())
                        : undefined,
                trailingDistanceBps: details.value.trailingDistanceBps,
                activationPrice:
                    details.value.activationPriceTicks > 0n
                        ? scaledToDecimalOutput(details.value.activationPriceTicks, scales.price())
                        : undefined,
                peakPrice:
                    details.value.peakPriceTicks > 0n
                        ? scaledToDecimalOutput(details.value.peakPriceTicks, scales.price())
                        : undefined,
                troughPrice:
                    details.value.troughPriceTicks > 0n
                        ? scaledToDecimalOutput(details.value.troughPriceTicks, scales.price())
                        : undefined,
                maxSlippage:
                    details.value.maxSlippageTicks > 0n
                        ? scaledToDecimalOutput(details.value.maxSlippageTicks, scales.price())
                        : undefined,
                maxSlippageBps: details.value.maxSlippageBps,
                triggerPriceSource: enumLabel(
                    TriggerPriceSourceCodec.protoToOutput,
                    details.value.triggerPriceSource,
                ),
                triggerDirection: enumLabel(
                    TriggerDirectionCodec.protoToOutput,
                    details.value.triggerDirection,
                ),
                triggerPrice:
                    details.value.triggerPriceTicks !== undefined &&
                    details.value.triggerPriceTicks > 0n
                        ? scaledToDecimalOutput(details.value.triggerPriceTicks, scales.price())
                        : undefined,
            };
        case "twapState":
            return {
                case: "twap",
                twapDurationMs: Number(details.value.twapDurationMs),
                twapSliceIntervalMs: Number(details.value.twapSliceIntervalMs),
                sliceIdx: details.value.sliceIdx,
                sliceCount: details.value.sliceCount,
                executedQty: scaledToDecimalOutput(
                    details.value.executedQtyScaled,
                    scales.baseQty(symbolId),
                ),
            };
        case "ladderState":
            return {
                case: "ladder",
                side: enumLabel(TriggerSideCodec.protoToOutput, details.value.side),
                ladderPriceMin: scaledToDecimalOutput(
                    details.value.ladderPriceMinTicks,
                    scales.price(),
                ),
                ladderPriceMax: scaledToDecimalOutput(
                    details.value.ladderPriceMaxTicks,
                    scales.price(),
                ),
                ladderLevels: details.value.ladderLevels,
                ladderDistribution: enumLabel(
                    LadderDistributionCodec.protoToOutput,
                    details.value.ladderDistribution,
                ),
                executedQty: scaledToDecimalOutput(
                    details.value.executedQtyScaled,
                    scales.baseQty(symbolId),
                ),
                executedLevels: details.value.executedLevels,
                requestedLevels: details.value.requestedLevels,
                placedLevels: details.value.placedLevels,
                rejectedLevels: details.value.rejectedLevels,
                canceledLevels: details.value.canceledLevels,
                outcome: enumLabel(LadderOutcomeCodec.protoToOutput, details.value.outcome),
                customPrices: details.value.customPrices,
                postOnly: details.value.postOnly,
            };
        case "povState": {
            const baseScale = scales.baseQty(symbolId);
            return {
                case: "pov",
                executedQty: scaledToDecimalOutput(details.value.executedQtyScaled, baseScale),
                eligibleVolume: scaledToDecimalOutput(
                    fromU128(details.value.eligibleVolumeScaled),
                    baseScale,
                ),
                slicesPlaced: details.value.slicesPlaced,
                beyondLimit: details.value.beyondLimit,
                expiresAt: details.value.expiresAt ? tsObjToMs(details.value.expiresAt) : undefined,
                /** Exact POV expiry time in Unix nanoseconds, as a decimal string. */
                expiresAtNs: tsObjToNsString(details.value.expiresAt),
            };
        }
        default:
            return { case: undefined };
    }
}

/** Builds the public trigger output schema using each record's symbol ID for quantity scaling. */
export function createTriggerSchema(scales: SdkScales) {
    return v.pipe(
        v.object({
            triggerId: v.bigint(),
            subaccountId: v.bigint(),
            symbolId: v.number(),
            status: v.number(),
            parentOrderId: v.optional(v.bigint()),
            orderListId: v.optional(v.bigint()),
            qtyScaled: v.bigint(),
            feeAsset: v.number(),
            selfTradePreventionMode: v.number(),
            configuration: TriggerConfigurationRawSchema,
            clientTriggerId: v.string(),
            clientListId: v.optional(v.string(), ""),
            createdAt: v.optional(TimestampSchema),
            updatedAt: v.optional(TimestampSchema),
            armedAt: v.optional(TimestampSchema),
            completedAt: v.optional(TimestampSchema),
            terminalReason: TerminalReasonRawSchema,
            runtimeDetails: TriggerDetailsRawSchema,
            version: v.pipe(v.number(), v.integer(), v.minValue(0)),
            hold: v.optional(v.object({ assetId: v.number(), amount: v.optional(U128Schema) })),
            fireRefusalReason: v.optional(v.number()),
        }),
        v.transform((t) => ({
            triggerId: formatPublicIdOrEmpty("trigger", t.triggerId),
            subaccountId: formatPublicIdOrEmpty("account", t.subaccountId),
            symbolId: t.symbolId,
            status: enumLabel(TriggerStatusCodec.protoToOutput, t.status),
            parentOrderId: formatOptionalPublicId("order", t.parentOrderId),
            /** The OCO this take-profit or stop-loss belongs to; undefined for any other trigger. */
            orderListId: formatOptionalPublicId("orderList", t.orderListId),
            qty: scaledToDecimalOutput(t.qtyScaled, scales.baseQty(t.symbolId)),
            feeAsset: enumLabel(FeeAssetCodec.protoToOutput, t.feeAsset),
            selfTradePreventionMode: enumLabel(
                SelfTradePreventionModeCodec.protoToOutput,
                t.selfTradePreventionMode,
            ),
            configuration: transformTriggerConfiguration(t.configuration, scales),
            /** Empty for an OCO leg, which carries `clientListId` instead. */
            clientTriggerId: t.clientTriggerId,
            /** The `clientListId` the leg's OCO was created with; empty for any other trigger. */
            clientListId: t.clientListId,
            createdTs: t.createdAt ? tsObjToMs(t.createdAt) : undefined,
            /** Exact creation time in Unix nanoseconds, as a decimal string. */
            createdTsNs: tsObjToNsString(t.createdAt),
            updatedTs: t.updatedAt ? tsObjToMs(t.updatedAt) : undefined,
            /** Exact last update time in Unix nanoseconds, as a decimal string. */
            updatedTsNs: tsObjToNsString(t.updatedAt),
            armedTs: t.armedAt ? tsObjToMs(t.armedAt) : undefined,
            /** Exact armed time in Unix nanoseconds, as a decimal string. */
            armedTsNs: tsObjToNsString(t.armedAt),
            completedTs: t.completedAt ? tsObjToMs(t.completedAt) : undefined,
            /** Exact completion time in Unix nanoseconds, as a decimal string. */
            completedTsNs: tsObjToNsString(t.completedAt),
            ...transformTerminalReason(t.terminalReason),
            runtimeDetails: transformTriggerDetails(t.runtimeDetails, scales, t.symbolId),
            version: t.version,
            /**
             * What a live trigger holds of the trading balance, as a decimal `amount` of `assetId`,
             * without what its placed orders hold. Undefined in realtime updates and once the
             * trigger ended, which means not reported, not zero. It can change without a new
             * `version`, so keep the one from your latest read. The triggers of an OCO
             * (`orderListId`), or those attached to one order (`parentOrderId`), share one hold and
             * each show the whole amount: count it once.
             */
            hold: t.hold && {
                assetId: t.hold.assetId,
                amount: scaledToDecimalOutput(fromU128(t.hold.amount), E18_SCALE),
            },
            /**
             * Why the latest fire was refused while the trigger stays live. Cleared by the next
             * accepted fire, or when the trigger ends.
             */
            fireRefusalReason:
                t.fireRefusalReason === undefined
                    ? undefined
                    : enumLabel(TriggerFailureReasonCodec.protoToOutput, t.fireRefusalReason),
        })),
    );
}

/** A normalized standalone trigger record. */
export type Trigger = v.InferOutput<ReturnType<typeof createTriggerSchema>>;

export function createTriggerEventSchema(scales: SdkScales) {
    return v.pipe(
        v.object({
            triggerId: v.bigint(),
            subaccountId: v.bigint(),
            symbolId: v.number(),
            triggerType: v.number(),
            eventType: v.number(),
            tsNs: v.bigint(),
            childSeq: v.number(),
            childOrderId: v.bigint(),
            firePriceTicks: v.optional(v.bigint()),
            terminalReason: TerminalReasonRawSchema,
            fireRefusalReason: v.optional(v.number()),
        }),
        v.transform((e) => ({
            triggerId: formatPublicIdOrEmpty("trigger", e.triggerId),
            subaccountId: formatPublicIdOrEmpty("account", e.subaccountId),
            symbolId: e.symbolId,
            triggerType: enumLabel(TriggerTypeCodec.protoToOutput, e.triggerType),
            eventType: enumLabel(TriggerEventTypeCodec.protoToOutput, e.eventType),
            ts: tsNsToMs(e.tsNs),
            tsNs: e.tsNs.toString(),
            childSeq: e.childSeq,
            childOrderId: formatOptionalPublicId("order", e.childOrderId),
            firePrice:
                e.firePriceTicks !== undefined && e.firePriceTicks > 0n
                    ? scaledToDecimalOutput(e.firePriceTicks, scales.price())
                    : undefined,
            ...transformTerminalReason(e.terminalReason),
            /** Why a `fire_refused` attempt was refused; the trigger stayed live. */
            fireRefusalReason:
                e.fireRefusalReason === undefined
                    ? undefined
                    : enumLabel(TriggerFailureReasonCodec.protoToOutput, e.fireRefusalReason),
        })),
    );
}

export type TriggerEvent = v.InferOutput<ReturnType<typeof createTriggerEventSchema>>;

export type ListTriggerEventsResult = {
    events: TriggerEvent[];
    nextPageToken: string;
};
