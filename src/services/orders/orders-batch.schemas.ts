import * as ProtoWrite from "../../gen/orders/v1/orders_pb.js";
import { create } from "@bufbuild/protobuf";
import * as v from "valibot";
import {
    AccountScopeInputEntries,
    accountScopeToSubaccountId,
} from "../../shared/account-scope.js";
import {
    optionalPublicIdSchema,
    positivePublicIdInputSchema,
    positivePublicIdSchema,
    publicIdSchema,
} from "../../shared/schemas.js";
import { ValidationError } from "../../shared/errors.js";
import { enumLabelSchema } from "../../shared/proto-enum-codec.js";
import { tsNsToMs } from "../../utils/time.js";
import { formatPublicIdOrEmpty } from "../../utils/public-id.js";
import { SideSchema, SymbolIdInputSchema } from "../shared.js";
import {
    positiveDecimalInputToScaled,
    scaledToDecimalOutput,
    type SdkScales,
} from "../../shared/decimal-surface.js";
import {
    BatchReplaceAdmissionStatusCodec,
    BatchCancelOrderStatusCodec,
    CancelAllAfterStatusCodec,
    BatchReplaceItemAdmissionStatusCodec,
    BatchReplacePhaseCodec,
    ModifyActionCodec,
    OrderStatusCodec,
    OrderSideCodec,
} from "./orders.codecs.js";
import { createOrderIntentInputSchema } from "./orders-input.schemas.js";
import type { createRequiredRiskPolicyInputSchema } from "./orders-risk.schemas.js";
import { createModifyOrderPatchInputSchema } from "./orders-modify.schemas.js";
import {
    ClientOrderIdInputSchema,
    isAllowedReplacementClientOrderId,
    optionalClientOrderIdWireInputSchema,
    positiveOrderIdInputSchema,
    OrderRequestIdInputSchema,
    RESERVED_NEW_CLIENT_ORDER_ID_MESSAGE,
} from "./orders-identifiers.schemas.js";
import { OrderErrorDetailSchema } from "./order-errors.schemas.js";

const BatchCountSchema = v.pipe(v.number(), v.integer(), v.minValue(0));
const BatchItemIndexSchema = v.pipe(v.number(), v.integer(), v.minValue(0));
const PositiveBatchRequestIdSchema = positivePublicIdSchema("batchRequest");
const OptionalSideInputSchema = v.pipe(
    v.optional(SideSchema),
    v.transform((side) => (side ? OrderSideCodec.inputToProto[side] : undefined)),
);

const CancelAllAfterTimeoutInputSchema = v.pipe(
    v.number(),
    v.integer(),
    v.check(
        (timeoutSec) => timeoutSec === 0 || (timeoutSec >= 10 && timeoutSec <= 120),
        "timeoutSec must be 0 to disable or between 10 and 120 seconds to arm",
    ),
);

export const CancelAllAfterInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        timeoutSec: CancelAllAfterTimeoutInputSchema,
        symbolId: v.optional(SymbolIdInputSchema),
        side: OptionalSideInputSchema,
        /** On expiry, also stop the triggers in scope created before the expiry time. Each arm or refresh sets it again. */
        includeTriggers: v.optional(v.boolean(), false),
        requestId: v.optional(OrderRequestIdInputSchema),
    }),
    v.transform(({ account, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account),
    })),
);

export type CancelAllAfterInput = v.InferInput<typeof CancelAllAfterInputSchema>;

export const CancelAllAfterResultSchema = v.pipe(
    v.object({
        status: enumLabelSchema(CancelAllAfterStatusCodec.protoToOutput),
        effectiveTimeoutSec: v.pipe(v.number(), v.integer(), v.minValue(0)),
        expiresAtTsNs: v.bigint(),
        tsNs: v.bigint(),
        effectiveScope: v.optional(
            v.object({ accountId: v.bigint(), symbolId: v.number(), side: v.number() }),
        ),
    }),
    v.transform(({ expiresAtTsNs, tsNs, effectiveScope, ...result }) => ({
        ...result,
        // Absent while disabled; an unset symbol or side covers all of them.
        effectiveScope: effectiveScope && {
            accountId: formatPublicIdOrEmpty("account", effectiveScope.accountId),
            symbolId: effectiveScope.symbolId || undefined,
            side:
                effectiveScope.side === ProtoWrite.Side.BUY
                    ? ("buy" as const)
                    : effectiveScope.side === ProtoWrite.Side.SELL
                      ? ("sell" as const)
                      : undefined,
        },
        expiresAt: tsNsToMs(expiresAtTsNs),
        expiresAtNs: expiresAtTsNs.toString(),
        ts: tsNsToMs(tsNs),
        tsNs: tsNs.toString(),
    })),
);

export type CancelAllAfterResult = v.InferOutput<typeof CancelAllAfterResultSchema>;

export function createBatchCreateOrdersInputSchema(scales: SdkScales) {
    return v.pipe(
        v.strictObject({
            ...AccountScopeInputEntries,
            requestId: v.optional(OrderRequestIdInputSchema),
            items: v.pipe(
                v.array(createOrderIntentInputSchema(scales)),
                v.minLength(1, "At least one order is required."),
                v.maxLength(20, "Batch create accepts at most 20 orders."),
            ),
        }),
        v.check((input) => {
            const clientOrderIds = input.items
                .map((item) => item.clientOrderId)
                .filter((clientOrderId) => clientOrderId !== undefined && clientOrderId !== "");
            return new Set(clientOrderIds).size === clientOrderIds.length;
        }, "Each non-empty batch create clientOrderId must be unique."),
        v.transform(({ account, ...input }) => ({
            ...input,
            subaccountId: accountScopeToSubaccountId(account),
        })),
    );
}

export type BatchCreateOrdersInput = v.InferInput<
    ReturnType<typeof createBatchCreateOrdersInputSchema>
>;

const BatchCreateOrderResultRawSchema = v.object({
    clientOrderId: v.string(),
    outcome: v.variant("case", [
        v.object({
            case: v.literal("accepted"),
            value: v.object({
                orderId: publicIdSchema("order"),
                takeProfitTriggerId: optionalPublicIdSchema("trigger"),
                stopLossTriggerId: optionalPublicIdSchema("trigger"),
                trailingStopTriggerId: optionalPublicIdSchema("trigger"),
                resolvedBaseQtyScaled: v.bigint(),
                submittedMaxQuoteDebitScaled: v.optional(v.bigint()),
                submittedQuoteProceedsScaled: v.optional(v.bigint()),
            }),
        }),
        v.object({
            case: v.literal("rejected"),
            value: v.object({
                // The server may reject without a structured detail (e.g. capacity
                // limits); surface the rejection instead of failing the parse.
                error: v.optional(OrderErrorDetailSchema),
            }),
        }),
    ]),
});

export function createBatchCreateOrdersResultSchema(scales: SdkScales, symbolIds: number[]) {
    return v.pipe(
        v.object({
            results: v.array(BatchCreateOrderResultRawSchema),
            acceptedCount: BatchCountSchema,
            rejectedCount: BatchCountSchema,
            tsNs: v.bigint(),
        }),
        v.check(
            (response) =>
                response.acceptedCount + response.rejectedCount === response.results.length,
            "Batch create result counts do not match the returned results.",
        ),
        v.check(
            (response) => response.results.length === symbolIds.length,
            "Batch create result count does not match the submitted item count.",
        ),
        v.transform(({ tsNs, ...response }) => ({
            ...response,
            results: response.results.map(({ clientOrderId, outcome }, index) => {
                if (outcome.case === "rejected") {
                    return {
                        status: "rejected" as const,
                        clientOrderId,
                        error: outcome.value.error,
                    };
                }
                const {
                    resolvedBaseQtyScaled,
                    submittedMaxQuoteDebitScaled,
                    submittedQuoteProceedsScaled,
                    ...accepted
                } = outcome.value;
                const symbolId = symbolIds[index]!;
                return {
                    status: "accepted" as const,
                    clientOrderId,
                    ...accepted,
                    resolvedBaseQty: scaledToDecimalOutput(
                        resolvedBaseQtyScaled,
                        scales.baseQty(symbolId),
                    ),
                    ...(submittedMaxQuoteDebitScaled === undefined
                        ? {}
                        : {
                              submittedMaxQuoteDebit: scaledToDecimalOutput(
                                  submittedMaxQuoteDebitScaled,
                                  scales.quoteAmount(symbolId),
                              ),
                          }),
                    ...(submittedQuoteProceedsScaled === undefined
                        ? {}
                        : {
                              submittedQuoteProceeds: scaledToDecimalOutput(
                                  submittedQuoteProceedsScaled,
                                  scales.quoteAmount(symbolId),
                              ),
                          }),
                };
            }),
            ts: tsNsToMs(tsNs),
            tsNs: tsNs.toString(),
        })),
    );
}

export type BatchCreateOrdersResult = v.InferOutput<
    ReturnType<typeof createBatchCreateOrdersResultSchema>
>;
export type BatchCreateOrderResult = BatchCreateOrdersResult["results"][number];

const BATCH_REPLACE_ITEM_INPUT_KEYS = new Set([
    "orderId",
    "clientOrderId",
    "newPrice",
    "newQty",
    "risk",
    "clearRisk",
    "newClientOrderId",
]);

export function assertKnownBatchReplaceOrderItemInputKeys(input: object): void {
    for (const key of Object.keys(input)) {
        if (!BATCH_REPLACE_ITEM_INPUT_KEYS.has(key)) {
            throw new ValidationError(`Unknown key "${key}" in batch replace order item.`);
        }
    }
}

const BatchReplaceTargetInputSchema = v.union([
    v.pipe(
        v.object({
            orderId: positiveOrderIdInputSchema("items.orderId"),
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

function createBatchReplaceOrderItemInputSchema(scales: SdkScales) {
    return v.pipe(
        v.intersect([
            BatchReplaceTargetInputSchema,
            createModifyOrderPatchInputSchema(scales),
            v.object({
                newClientOrderId: optionalClientOrderIdWireInputSchema("newClientOrderId"),
            }),
        ]),
        v.check(
            (item) => isAllowedReplacementClientOrderId(item),
            RESERVED_NEW_CLIENT_ORDER_ID_MESSAGE,
        ),
    );
}

export function createBatchReplaceOrdersInputSchema(scales: SdkScales) {
    return v.pipe(
        v.strictObject({
            ...AccountScopeInputEntries,
            symbolId: SymbolIdInputSchema,
            requestId: v.optional(OrderRequestIdInputSchema),
            items: v.pipe(
                v.array(createBatchReplaceOrderItemInputSchema(scales)),
                v.minLength(1, "At least one replacement is required."),
                v.maxLength(50, "Batch replace accepts at most 50 replacements."),
            ),
        }),
        v.check((input) => {
            const targets = input.items.map(
                (item) => `${item.key.case}:${item.key.value.toString()}`,
            );
            return new Set(targets).size === targets.length;
        }, "Each batch replace target must be unique."),
        v.transform(({ account, items, ...input }) => {
            return {
                ...input,
                items: items.map((item) => ({
                    key: item.key,
                    newPriceTicks:
                        item.newPrice === undefined
                            ? undefined
                            : positiveDecimalInputToScaled(
                                  "items.newPrice",
                                  item.newPrice,
                                  scales.price(),
                              ),
                    newQtyScaled:
                        item.newQty === undefined
                            ? undefined
                            : positiveDecimalInputToScaled(
                                  "items.newQty",
                                  item.newQty,
                                  scales.baseQty(input.symbolId),
                              ),
                    newAttachedRisk:
                        item.clearRisk === true ? create(ProtoWrite.RiskPolicySchema) : item.risk,
                    newClientOrderId: item.newClientOrderId ?? "",
                })),
                subaccountId: accountScopeToSubaccountId(account),
            };
        }),
    );
}

export type BatchReplaceOrdersInput = {
    account?: v.InferInput<typeof AccountScopeInputEntries.account>;
    symbolId: number;
    requestId?: string;
    items: Array<{
        orderId?: string;
        clientOrderId?: string;
        newPrice?: string;
        newQty?: string;
        risk?: v.InferInput<ReturnType<typeof createRequiredRiskPolicyInputSchema>>;
        clearRisk?: boolean;
        newClientOrderId?: string;
    }>;
};

const BatchReplaceAdmissionItemSchema = v.pipe(
    v.object({
        itemIndex: BatchItemIndexSchema,
        status: enumLabelSchema(BatchReplaceItemAdmissionStatusCodec.protoToOutput),
        oldOrderId: optionalPublicIdSchema("order"),
        replacementOrderId: optionalPublicIdSchema("order"),
        actionTaken: enumLabelSchema(ModifyActionCodec.protoToOutput),
        clientOrderId: v.string(),
        code: v.string(),
        error: v.optional(OrderErrorDetailSchema),
    }),
    v.transform((item) => ({
        ...item,
        code: item.code || undefined,
    })),
);

export type BatchReplaceAdmissionItem = v.InferOutput<typeof BatchReplaceAdmissionItemSchema>;

export const BatchReplaceOrdersResultSchema = v.pipe(
    v.object({
        batchRequestId: PositiveBatchRequestIdSchema,
        status: enumLabelSchema(BatchReplaceAdmissionStatusCodec.protoToOutput),
        results: v.array(BatchReplaceAdmissionItemSchema),
        acceptedCount: BatchCountSchema,
        rejectedCount: BatchCountSchema,
        acceptedTsNs: v.bigint(),
    }),
    v.check(
        (response) => response.acceptedCount + response.rejectedCount === response.results.length,
        "Batch replace result counts do not match the returned results.",
    ),
    v.check(
        (response) => response.results.every((item, index) => item.itemIndex === index),
        "Batch replace results must preserve request item order.",
    ),
    v.transform(({ acceptedTsNs, ...response }) => ({
        ...response,
        acceptedTs: tsNsToMs(acceptedTsNs),
        acceptedTsNs: acceptedTsNs.toString(),
    })),
);

export type BatchReplaceOrdersResult = v.InferOutput<typeof BatchReplaceOrdersResultSchema>;

export const GetBatchReplaceStatusInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        batchRequestId: positivePublicIdInputSchema("batchRequest", "batchRequestId"),
    }),
    v.transform(({ account, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account),
    })),
);

export type GetBatchReplaceStatusInput = v.InferInput<typeof GetBatchReplaceStatusInputSchema>;

const BatchReplaceStatusItemSchema = v.pipe(
    v.object({
        itemIndex: BatchItemIndexSchema,
        phase: enumLabelSchema(BatchReplacePhaseCodec.protoToOutput),
        oldOrderId: optionalPublicIdSchema("order"),
        replacementOrderId: optionalPublicIdSchema("order"),
        actionTaken: enumLabelSchema(ModifyActionCodec.protoToOutput),
        orderStatus: enumLabelSchema(OrderStatusCodec.protoToOutput),
        code: v.string(),
        updatedTsNs: v.bigint(),
    }),
    v.transform(({ updatedTsNs, ...item }) => ({
        ...item,
        code: item.code || undefined,
        updatedTs: tsNsToMs(updatedTsNs),
        updatedTsNs: updatedTsNs.toString(),
    })),
);

export const GetBatchReplaceStatusResultSchema = v.pipe(
    v.object({
        batchRequestId: PositiveBatchRequestIdSchema,
        admissionStatus: enumLabelSchema(BatchReplaceAdmissionStatusCodec.protoToOutput),
        items: v.array(BatchReplaceStatusItemSchema),
        acceptedCount: BatchCountSchema,
        rejectedCount: BatchCountSchema,
        acceptedTsNs: v.bigint(),
        updatedTsNs: v.bigint(),
    }),
    v.check(
        (response) => response.acceptedCount + response.rejectedCount === response.items.length,
        "Batch replace status counts do not match the returned items.",
    ),
    v.check(
        (response) => response.items.every((item, index) => item.itemIndex === index),
        "Batch replace status items must preserve request item order.",
    ),
    v.transform(({ acceptedTsNs, updatedTsNs, ...response }) => ({
        ...response,
        acceptedTs: tsNsToMs(acceptedTsNs),
        acceptedTsNs: acceptedTsNs.toString(),
        updatedTs: tsNsToMs(updatedTsNs),
        updatedTsNs: updatedTsNs.toString(),
    })),
);

export type GetBatchReplaceStatusResult = v.InferOutput<typeof GetBatchReplaceStatusResultSchema>;

const BatchCancelOrderInputSchema = v.union([
    v.pipe(
        v.strictObject({
            orderId: positiveOrderIdInputSchema("items.orderId"),
            clientOrderId: v.optional(v.never()),
            symbolId: v.optional(SymbolIdInputSchema),
        }),
        v.transform(({ orderId, symbolId }) => ({ orderId, symbolId })),
    ),
    v.pipe(
        v.strictObject({
            orderId: v.optional(v.never()),
            clientOrderId: ClientOrderIdInputSchema,
            symbolId: v.optional(SymbolIdInputSchema),
        }),
        v.transform(({ clientOrderId, symbolId }) => ({ clientOrderId, symbolId })),
    ),
]);

export type BatchCancelOrderInput = v.InferInput<typeof BatchCancelOrderInputSchema>;

export const BatchCancelOrdersInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        requestId: v.optional(OrderRequestIdInputSchema),
        items: v.pipe(
            v.array(BatchCancelOrderInputSchema),
            v.minLength(1, "At least one order is required."),
            v.maxLength(50, "Batch cancel accepts at most 50 orders."),
        ),
    }),
    v.transform(({ account, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account),
    })),
);

export type BatchCancelOrdersInput = v.InferInput<typeof BatchCancelOrdersInputSchema>;

const BatchCancelOrderResultSchema = v.object({
    status: enumLabelSchema(BatchCancelOrderStatusCodec.protoToOutput),
    orderId: optionalPublicIdSchema("order"),
    clientOrderId: v.string(),
    code: v.string(),
    error: v.optional(OrderErrorDetailSchema),
});

export type BatchCancelOrderResult = v.InferOutput<typeof BatchCancelOrderResultSchema>;

export const BatchCancelOrdersResultSchema = v.pipe(
    v.object({
        results: v.array(BatchCancelOrderResultSchema),
        acceptedCount: BatchCountSchema,
        rejectedCount: BatchCountSchema,
        tsNs: v.bigint(),
    }),
    v.check(
        (response) => response.acceptedCount + response.rejectedCount === response.results.length,
        "Batch cancel result counts do not match the returned results.",
    ),
    v.transform(({ tsNs, ...response }) => ({
        ...response,
        ts: tsNsToMs(tsNs),
        tsNs: tsNs.toString(),
    })),
);

export type BatchCancelOrdersResult = v.InferOutput<typeof BatchCancelOrdersResultSchema>;
