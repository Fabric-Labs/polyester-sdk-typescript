import * as ProtoWrite from "../../gen/orders/v1/orders_pb.js";
import { create } from "@bufbuild/protobuf";
import * as v from "valibot";
import { tsNsToMs } from "../../utils/time.js";
import { optionalPublicIdSchema, publicIdSchema } from "../../shared/schemas.js";
import { positiveDecimalInputToScaled, type SdkScales } from "../../shared/decimal-surface.js";
import { ValidationError } from "../../shared/errors.js";
import { PROTOBUF_UINT32_MAX } from "../../shared/wire-bounds.js";
import {
    AccountScopeInputEntries,
    accountScopeToSubaccountId,
} from "../../shared/account-scope.js";
import { enumLabelSchema } from "../../shared/proto-enum-codec.js";
import {
    MODIFY_BEHAVIOR_VALUES,
    ModifyActionCodec,
    ModifyBehaviorCodec,
    ModifyOrderResultPhaseCodec,
} from "./orders.codecs.js";
import { createRequiredRiskPolicyInputSchema } from "./orders-risk.schemas.js";
import { DryRunResultSchema } from "./orders-dry-run.schemas.js";
import {
    ClientOrderIdInputSchema,
    isAllowedReplacementClientOrderId,
    optionalClientOrderIdWireInputSchema,
    OrderIdInputSchema,
    OrderRequestIdInputSchema,
    RESERVED_NEW_CLIENT_ORDER_ID_MESSAGE,
} from "./orders-identifiers.schemas.js";

const ModifyBehaviorInputSchema = v.picklist(MODIFY_BEHAVIOR_VALUES);

const DecimalInputStringSchema = v.pipe(v.string(), v.trim(), v.minLength(1));

const ModifyOrderItemBaseInputSchema = v.object({
    symbolId: v.pipe(v.number(), v.integer(), v.gtValue(0), v.maxValue(PROTOBUF_UINT32_MAX)),
    behavior: v.optional(ModifyBehaviorInputSchema),
    newClientOrderId: optionalClientOrderIdWireInputSchema("newClientOrderId"),
});

const ModifyOrderRequestInputSchema = v.object({
    ...AccountScopeInputEntries,
    requestId: v.optional(OrderRequestIdInputSchema),
    /**
     * Check the request as a submit would now and change nothing; the result carries
     * `dryRunResult`. Charged to the read (preview) budget.
     */
    dryRun: v.optional(v.boolean()),
});

const ModifyOrderKeyInputSchema = v.union([
    v.pipe(
        v.object({
            orderId: OrderIdInputSchema,
            clientOrderId: v.optional(v.never()),
        }),
        v.transform(({ orderId }) => ({
            key: { case: "orderId" as const, value: orderId },
        })),
    ),
    v.pipe(
        v.object({
            orderId: v.optional(v.never()),
            clientOrderId: ClientOrderIdInputSchema,
        }),
        v.transform(({ clientOrderId }) => ({
            key: { case: "clientOrderId" as const, value: clientOrderId },
        })),
    ),
]);

const ModifyOrderPricePatchInputSchema = v.object({
    newPrice: DecimalInputStringSchema,
    newQty: v.optional(DecimalInputStringSchema),
});

const ModifyOrderQtyPatchInputSchema = v.object({
    newPrice: v.optional(DecimalInputStringSchema),
    newQty: DecimalInputStringSchema,
});

const ModifyOrderNoPriceQtyPatchInputSchema = v.object({
    newPrice: v.optional(v.never()),
    newQty: v.optional(v.never()),
});

const ModifyOrderClearRiskPatchInputSchema = v.object({
    risk: v.optional(v.never()),
    clearRisk: v.literal(true),
});

const ModifyOrderNoRiskPatchInputSchema = v.object({
    risk: v.optional(v.never()),
    clearRisk: v.optional(v.literal(false)),
});

const MODIFY_ORDER_ITEM_INPUT_KEYS = new Set<string>([
    ...Object.keys(ModifyOrderItemBaseInputSchema.entries),
    "orderId",
    "clientOrderId",
    "newPrice",
    "newQty",
    "risk",
    "clearRisk",
]);

const MODIFY_ORDER_INPUT_KEYS = new Set<string>([
    ...MODIFY_ORDER_ITEM_INPUT_KEYS,
    ...Object.keys(ModifyOrderRequestInputSchema.entries),
]);

/**
 * The modify-order input is a v.intersect of partial object schemas, so its
 * members cannot use v.strictObject (each member would reject the other
 * members' keys). Unknown keys are rejected up front instead, matching the
 * strict-input behavior of every other mutating method.
 */
export function assertKnownModifyOrderInputKeys(input: object): void {
    for (const key of Object.keys(input)) {
        if (!MODIFY_ORDER_INPUT_KEYS.has(key)) {
            throw new ValidationError(`Unknown key "${key}" in modify order input.`);
        }
    }
}

export function createModifyOrderPatchInputSchema(scales: SdkScales) {
    const ModifyOrderSetRiskPatchInputSchema = v.object({
        risk: createRequiredRiskPolicyInputSchema(scales),
        clearRisk: v.optional(v.literal(false)),
    });

    const ModifyOrderAnyRiskPatchInputSchema = v.union([
        ModifyOrderSetRiskPatchInputSchema,
        ModifyOrderClearRiskPatchInputSchema,
        ModifyOrderNoRiskPatchInputSchema,
    ]);

    const ModifyOrderRequiredRiskPatchInputSchema = v.union([
        ModifyOrderSetRiskPatchInputSchema,
        ModifyOrderClearRiskPatchInputSchema,
    ]);

    return v.union([
        v.intersect([ModifyOrderPricePatchInputSchema, ModifyOrderAnyRiskPatchInputSchema]),
        v.intersect([ModifyOrderQtyPatchInputSchema, ModifyOrderAnyRiskPatchInputSchema]),
        v.intersect([
            ModifyOrderNoPriceQtyPatchInputSchema,
            ModifyOrderRequiredRiskPatchInputSchema,
        ]),
    ]);
}

function createModifyOrderItemObjectInputSchema(scales: SdkScales) {
    return v.pipe(
        v.intersect([
            ModifyOrderItemBaseInputSchema,
            ModifyOrderKeyInputSchema,
            createModifyOrderPatchInputSchema(scales),
        ]),
        v.check(
            (input) => isAllowedReplacementClientOrderId(input),
            RESERVED_NEW_CLIENT_ORDER_ID_MESSAGE,
        ),
    );
}

type ParsedModifyOrderItemInput = v.InferOutput<
    ReturnType<typeof createModifyOrderItemObjectInputSchema>
>;

function toModifyOrderItem(
    input: ParsedModifyOrderItemInput,
    scales: SdkScales,
    defaultBehavior: ProtoWrite.ModifyBehavior,
) {
    return {
        key: input.key,
        newPriceTicks:
            input.newPrice === undefined
                ? undefined
                : positiveDecimalInputToScaled("newPrice", input.newPrice, scales.price()),
        newQtyScaled:
            input.newQty === undefined
                ? undefined
                : positiveDecimalInputToScaled(
                      "newQty",
                      input.newQty,
                      scales.baseQty(input.symbolId),
                  ),
        newAttachedRisk:
            input.clearRisk === true ? create(ProtoWrite.RiskPolicySchema) : input.risk,
        behavior: input.behavior
            ? ModifyBehaviorCodec.inputToProto[input.behavior]
            : defaultBehavior,
        newClientOrderId: input.newClientOrderId ?? "",
        symbolId: input.symbolId,
    };
}

export function createModifyOrderInputSchema(scales: SdkScales) {
    return v.pipe(
        v.intersect([
            ModifyOrderRequestInputSchema,
            createModifyOrderItemObjectInputSchema(scales),
        ]),
        v.transform((input) => ({
            subaccountId: accountScopeToSubaccountId(input.account),
            requestId: input.requestId,
            dryRun: input.dryRun,
            ...toModifyOrderItem(input, scales, ProtoWrite.ModifyBehavior.AMEND_OR_REPLACE),
        })),
    );
}

export type ModifyOrderInput = v.InferInput<ReturnType<typeof createModifyOrderInputSchema>>;

export const ModifyOrderResultSchema = v.pipe(
    v.object({
        actionTaken: enumLabelSchema(ModifyActionCodec.protoToOutput),
        oldOrderId: publicIdSchema("order"),
        finalOrderId: publicIdSchema("order"),
        code: v.string(),
        takeProfitTriggerId: optionalPublicIdSchema("trigger"),
        stopLossTriggerId: optionalPublicIdSchema("trigger"),
        trailingStopTriggerId: optionalPublicIdSchema("trigger"),
        tsNs: v.bigint(),
        /** Set only for a `dryRun` request, whose other fields are then empty. */
        dryRunResult: v.optional(DryRunResultSchema),
    }),
    v.transform(({ tsNs, ...result }) => ({
        ...result,
        ts: tsNsToMs(tsNs),
        tsNs: tsNs.toString(),
    })),
);

export type ModifyOrderResult = v.InferOutput<typeof ModifyOrderResultSchema>;

export const GetModifyOrderResultInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        requestId: OrderRequestIdInputSchema,
    }),
    v.transform(({ account, requestId }) => ({
        subaccountId: accountScopeToSubaccountId(account),
        requestId,
    })),
);

export type GetModifyOrderResultInput = v.InferInput<typeof GetModifyOrderResultInputSchema>;

const ModifyOrderRecordedOutcomeSchema = v.pipe(
    v.object({
        actionTaken: enumLabelSchema(ModifyActionCodec.protoToOutput),
        oldOrderId: optionalPublicIdSchema("order"),
        finalOrderId: optionalPublicIdSchema("order"),
        code: v.string(),
        takeProfitTriggerId: optionalPublicIdSchema("trigger"),
        stopLossTriggerId: optionalPublicIdSchema("trigger"),
        trailingStopTriggerId: optionalPublicIdSchema("trigger"),
        tsNs: v.bigint(),
    }),
    v.transform(({ tsNs, ...result }) => ({
        ...result,
        ts: tsNsToMs(tsNs),
        tsNs: tsNs.toString(),
    })),
);

/**
 * Recorded outcome of a modification once `phase` is `"answered"`. An applied modification sets
 * `actionTaken`, `oldOrderId`, `finalOrderId` and attached trigger IDs; a rejected one sets
 * `code` with `actionTaken: "unspecified"` and unset order IDs.
 */
export type ModifyOrderRecordedOutcome = v.InferOutput<typeof ModifyOrderRecordedOutcomeSchema>;

export const GetModifyOrderResultSchema = v.object({
    requestId: v.pipe(v.string(), v.minLength(1)),
    phase: enumLabelSchema(ModifyOrderResultPhaseCodec.protoToOutput),
    result: v.optional(ModifyOrderRecordedOutcomeSchema),
});

export type GetModifyOrderResult = v.InferOutput<typeof GetModifyOrderResultSchema>;
