import type { MessageInitShape } from "@bufbuild/protobuf";
import type * as ProtoRead from "../../gen/orders/v1/orders_read_pb.js";
import * as v from "valibot";
import {
    AccountScopeInputEntries,
    accountScopeToSubaccountId,
} from "../../shared/account-scope.js";
import {
    positiveDecimalInputToScaled,
    scaledToDecimalOutput,
    type SdkScales,
} from "../../shared/decimal-surface.js";
import { enumLabel } from "../../shared/proto-enum-codec.js";
import { createMutationRequestId } from "../../shared/request-id.js";
import { positivePublicIdInputSchema, publicIdSchema } from "../../shared/schemas.js";
import { PROTOBUF_UINT32_MAX } from "../../shared/wire-bounds.js";
import { formatOptionalPublicId, formatPublicIdOrEmpty } from "../../utils/public-id.js";
import { tsNsToMs } from "../../utils/time.js";
import { msToTimestamp } from "../../utils/timestamp.js";
import { SideSchema, SymbolIdInputSchema } from "../shared.js";
import { orderErrorCodeName } from "./order-errors.schemas.js";
import {
    FEE_ASSET_VALUES,
    FeeAssetCodec,
    ORDER_LIST_PHASE_VALUES,
    OrderListFailureStageCodec,
    OrderListFundingPolicyCodec,
    OrderListPhaseCodec,
    OrderListRoleCodec,
    OrderSideCodec,
    SELF_TRADE_PREVENTION_MODE_VALUES,
    SelfTradePreventionModeCodec,
    TriggerPriceSourceCodec,
} from "./orders.codecs.js";
import { attachedTriggerInputSchema } from "./orders-risk.schemas.js";
import { DryRunResultSchema } from "./orders-dry-run.schemas.js";
import type * as ProtoWrite from "../../gen/orders/v1/orders_pb.js";

const DecimalInputStringSchema = v.pipe(v.string(), v.trim(), v.minLength(1));
const OrderListIdInputSchema = positivePublicIdInputSchema("orderList", "orderListId");
// Sent unchanged: proto3 sends "" as unset, so only a blank key is refused here.
const ClientListIdInputSchema = v.pipe(v.string(), v.minLength(1));

const OrderListLimitInputSchema = v.strictObject({
    side: SideSchema,
    /** Base quantity, as a decimal string. */
    qty: DecimalInputStringSchema,
    /** Limit price, as a decimal string. */
    price: DecimalInputStringSchema,
    /** Refuse the order if it would immediately take liquidity. */
    postOnly: v.optional(v.boolean(), false),
    /** Defaults to `"quote"`; `"base"` only for eligible buys. */
    feeAsset: v.optional(v.picklist(FEE_ASSET_VALUES)),
});

type OrderListLimitInputValue = v.InferOutput<typeof OrderListLimitInputSchema>;

function toOrderListLimit(
    field: "working" | "pendingOrder",
    limit: OrderListLimitInputValue,
    symbolId: number,
    scales: SdkScales,
): MessageInitShape<typeof ProtoWrite.OrderListLimitSchema> {
    return {
        side: OrderSideCodec.inputToProto[limit.side],
        baseQtyScaled: positiveDecimalInputToScaled(
            `${field}.qty`,
            limit.qty,
            scales.baseQty(symbolId),
        ),
        priceTicks: positiveDecimalInputToScaled(`${field}.price`, limit.price, scales.price()),
        postOnly: limit.postOnly,
        ...(limit.feeAsset === undefined
            ? {}
            : { feeAsset: FeeAssetCodec.inputToProto[limit.feeAsset] }),
    };
}

function createOrderListOcoInputSchema(scales: SdkScales) {
    return v.strictObject({
        /** The side both exits trade: `"sell"` sells base, `"buy"` buys it back. */
        side: SideSchema,
        /** Base quantity, as a decimal string; at most the working order's. */
        qty: DecimalInputStringSchema,
        takeProfit: attachedTriggerInputSchema(scales, "takeProfit"),
        stopLoss: attachedTriggerInputSchema(scales, "stopLoss"),
    });
}

export function createCreateOrderListInputSchema(scales: SdkScales) {
    return v.pipe(
        v.strictObject({
            ...AccountScopeInputEntries,
            symbolId: SymbolIdInputSchema,
            /**
             * Idempotency key, unique for the account until 90 seconds after the list's obligations
             * close; generated when omitted. Resend identical terms under the same key to recover
             * the original receipt.
             */
            clientListId: v.optional(ClientListIdInputSchema, createMutationRequestId),
            /** The GTC limit placed and funded now. */
            working: OrderListLimitInputSchema,
            /**
             * The GTC limit submitted once `working` has fully executed and settled; funded only
             * then. A partial fill alone never submits it. Give exactly one of `pendingOrder` or
             * `pendingOco`.
             */
            pendingOrder: v.optional(OrderListLimitInputSchema),
            /**
             * A take-profit and stop-loss OCO over `qty`, placed once `working` has fully executed
             * and settled (OTOCO). `working` then pays its fee in the quote asset.
             */
            pendingOco: v.optional(createOrderListOcoInputSchema(scales)),
            /** Shared by both members. Defaults to `"expire_maker"`; `"decrement"` is refused. */
            selfTradePreventionMode: v.optional(v.picklist(SELF_TRADE_PREVENTION_MODE_VALUES)),
        }),
        v.check(
            (input) => (input.pendingOrder === undefined) !== (input.pendingOco === undefined),
            "Provide exactly one of pendingOrder or pendingOco",
        ),
        v.transform(
            ({
                account,
                symbolId,
                clientListId,
                working,
                pendingOrder,
                pendingOco,
                selfTradePreventionMode,
            }): MessageInitShape<typeof ProtoWrite.CreateOrderListRequestSchema> => {
                const subaccountId = accountScopeToSubaccountId(account);
                return {
                    ...(subaccountId === undefined ? {} : { subaccountId }),
                    symbolId,
                    clientListId,
                    working: toOrderListLimit("working", working, symbolId, scales),
                    pending:
                        pendingOco === undefined
                            ? {
                                  case: "pendingOrder",
                                  // The check above guarantees one of the two.
                                  value: toOrderListLimit(
                                      "pendingOrder",
                                      pendingOrder as OrderListLimitInputValue,
                                      symbolId,
                                      scales,
                                  ),
                              }
                            : {
                                  case: "pendingOco",
                                  value: {
                                      side: OrderSideCodec.inputToProto[pendingOco.side],
                                      baseQtyScaled: positiveDecimalInputToScaled(
                                          "pendingOco.qty",
                                          pendingOco.qty,
                                          scales.baseQty(symbolId),
                                      ),
                                      takeProfit: pendingOco.takeProfit,
                                      stopLoss: pendingOco.stopLoss,
                                  },
                              },
                    ...(selfTradePreventionMode === undefined
                        ? {}
                        : {
                              stpMode:
                                  SelfTradePreventionModeCodec.inputToProto[
                                      selfTradePreventionMode
                                  ],
                          }),
                };
            },
        ),
    );
}

export type CreateOrderListInput = v.InferInput<
    ReturnType<typeof createCreateOrderListInputSchema>
>;

export const CreateOrderListResultSchema = v.pipe(
    v.object({
        orderListId: publicIdSchema("orderList"),
        clientListId: v.string(),
        symbolId: v.number(),
        workingOrderId: publicIdSchema("order"),
        acceptedAtTsNs: v.bigint(),
    }),
    v.transform(({ acceptedAtTsNs, ...result }) => ({
        ...result,
        /** Original admission time, epoch ms; a replay returns the first one. */
        acceptedAt: tsNsToMs(acceptedAtTsNs),
        acceptedAtNs: acceptedAtTsNs.toString(),
    })),
);

export type CreateOrderListResult = v.InferOutput<typeof CreateOrderListResultSchema>;

export const CancelOrderListInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        /** The list's `orderListId` from `createOrderList`. */
        orderListId: OrderListIdInputSchema,
        /**
         * Check the request as a submit would now and change nothing; the result carries
         * `dryRunResult`. Charged to the read (preview) budget.
         */
        dryRun: v.optional(v.boolean()),
    }),
    v.transform(({ account, orderListId, dryRun }) => {
        const subaccountId = accountScopeToSubaccountId(account);
        return {
            ...(subaccountId === undefined ? {} : { subaccountId }),
            orderListId,
            dryRun,
        } satisfies MessageInitShape<typeof ProtoWrite.CancelOrderListRequestSchema>;
    }),
);

export type CancelOrderListInput = v.InferInput<typeof CancelOrderListInputSchema>;

const OrderListPhaseOutputSchema = v.pipe(
    v.number(),
    v.transform((phase) => enumLabel(OrderListPhaseCodec.protoToOutput, phase)),
);

export const CancelOrderListResultSchema = v.pipe(
    v.object({
        orderListId: publicIdSchema("orderList"),
        revision: v.number(),
        phase: OrderListPhaseOutputSchema,
        drained: v.boolean(),
        workingOrderId: publicIdSchema("order"),
        symbolId: v.number(),
        updatedAtTsNs: v.bigint(),
        clientListId: v.string(),
        /** Set only for a `dryRun` request, whose other fields are then empty. */
        dryRunResult: v.optional(DryRunResultSchema),
    }),
    v.transform(({ updatedAtTsNs, ...result }) => ({
        ...result,
        updatedAt: tsNsToMs(updatedAtTsNs),
        updatedAtNs: updatedAtTsNs.toString(),
    })),
);

/** The list after the cancel, also on a repeat. `drained` is true once every obligation closed. */
export type CancelOrderListResult = v.InferOutput<typeof CancelOrderListResultSchema>;

export const GetOrderListInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        orderListId: v.optional(OrderListIdInputSchema),
        /** The latest list created under this key. */
        clientListId: v.optional(ClientListIdInputSchema),
    }),
    v.check(
        (input) => (input.orderListId === undefined) !== (input.clientListId === undefined),
        "Provide exactly one of orderListId or clientListId",
    ),
    v.transform(({ account, orderListId, clientListId }) => {
        const subaccountId = accountScopeToSubaccountId(account);
        return {
            ...(subaccountId === undefined ? {} : { subaccountId }),
            selector:
                orderListId !== undefined
                    ? ({ case: "orderListId", value: orderListId } as const)
                    : ({ case: "clientListId", value: clientListId ?? "" } as const),
        } satisfies MessageInitShape<typeof ProtoRead.GetOrderListRequestSchema>;
    }),
);

export type GetOrderListInput = v.InferInput<typeof GetOrderListInputSchema>;

const TimestampMsInputSchema = v.pipe(
    v.number(),
    v.integer(),
    v.minValue(0),
    v.maxValue(Number.MAX_SAFE_INTEGER),
);

export const ListOrderListsInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        /** Only lists on this pair; omit for every pair. */
        symbolId: v.optional(SymbolIdInputSchema),
        /** Only lists in this phase; omit for every phase. */
        phase: v.optional(v.picklist(ORDER_LIST_PHASE_VALUES)),
        /** Only lists whose obligations have not closed. */
        openOnly: v.optional(v.boolean()),
        /** Inclusive creation lower bound, epoch ms; omit to page through the whole history. */
        startTime: v.optional(TimestampMsInputSchema),
        /** Exclusive creation upper bound, epoch ms; omitted, the first page fixes it for its tokens. */
        endTime: v.optional(TimestampMsInputSchema),
        /** Page size; omit for the server default. */
        limit: v.optional(
            v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(PROTOBUF_UINT32_MAX)),
        ),
        /** `nextPageToken` from the previous page, sent with unchanged filters. */
        pageToken: v.optional(v.string()),
    }),
    v.transform(({ account, phase, startTime, endTime, ...rest }) => {
        const subaccountId = accountScopeToSubaccountId(account);
        return {
            ...rest,
            ...(subaccountId === undefined ? {} : { subaccountId }),
            ...(phase === undefined ? {} : { phase: OrderListPhaseCodec.inputToProto[phase] }),
            ...(startTime === undefined ? {} : { startTime: msToTimestamp(startTime) }),
            ...(endTime === undefined ? {} : { endTime: msToTimestamp(endTime) }),
        } satisfies MessageInitShape<typeof ProtoRead.ListOrderListsRequestSchema>;
    }),
);

export type ListOrderListsInput = v.InferInput<typeof ListOrderListsInputSchema>;

function formatOrderListLimit(
    limit: ProtoWrite.OrderListLimit | undefined,
    symbolId: number,
    scales: SdkScales,
) {
    if (!limit) return null;
    return {
        side: enumLabel(OrderSideCodec.protoToOutput, limit.side),
        qty: scaledToDecimalOutput(limit.baseQtyScaled, scales.baseQty(symbolId)),
        price: scaledToDecimalOutput(limit.priceTicks, scales.price()),
        postOnly: limit.postOnly,
        feeAsset: enumLabel(FeeAssetCodec.protoToOutput, limit.feeAsset),
    };
}

function formatOrderListOcoLeg(
    leg: ProtoWrite.TakeProfitPolicy | ProtoWrite.StopLossPolicy | undefined,
    scales: SdkScales,
) {
    if (!leg) return null;
    const execution = leg.child?.execution;
    return {
        triggerPrice: scaledToDecimalOutput(leg.triggerPriceTicks, scales.price()),
        execution:
            execution?.case === "limitGtc"
                ? ({
                      type: "limit_gtc",
                      price: scaledToDecimalOutput(execution.value.priceTicks, scales.price()),
                  } as const)
                : execution?.case === "marketIoc"
                  ? ({ type: "market_ioc" } as const)
                  : null,
        triggerPriceSource: enumLabel(
            TriggerPriceSourceCodec.protoToOutput,
            leg.triggerPriceSource,
        ),
    };
}

function formatOrderListOco(
    oco: ProtoWrite.OrderListOco | undefined,
    symbolId: number,
    scales: SdkScales,
) {
    if (!oco) return null;
    return {
        side: enumLabel(OrderSideCodec.protoToOutput, oco.side),
        qty: scaledToDecimalOutput(oco.baseQtyScaled, scales.baseQty(symbolId)),
        takeProfit: formatOrderListOcoLeg(oco.takeProfit, scales),
        stopLoss: formatOrderListOcoLeg(oco.stopLoss, scales),
    };
}

/** Formats a decoded order list; quantities use the pair's base scale from the catalog. */
export function formatOrderList(scales: SdkScales, list: ProtoRead.OrderList) {
    return {
        orderListId: formatPublicIdOrEmpty("orderList", list.orderListId),
        clientListId: list.clientListId,
        symbolId: list.symbolId,
        createdAt: tsNsToMs(list.createdAtTsNs),
        createdAtNs: list.createdAtTsNs.toString(),
        updatedAt: tsNsToMs(list.updatedAtTsNs),
        updatedAtNs: list.updatedAtTsNs.toString(),
        /** Rises with each state change of the list, from 1. */
        revision: list.revision,
        phase: enumLabel(OrderListPhaseCodec.protoToOutput, list.phase),
        /** True once every obligation of the list has closed. */
        drained: list.drained,
        working: formatOrderListLimit(list.working, list.symbolId, scales),
        /** The pending limit's terms; null when the pending member is an OCO. */
        pendingOrder: formatOrderListLimit(
            list.pending.case === "pendingOrder" ? list.pending.value : undefined,
            list.symbolId,
            scales,
        ),
        /** The pending OCO's terms; null when the pending member is a limit. */
        pendingOco: formatOrderListOco(
            list.pending.case === "pendingOco" ? list.pending.value : undefined,
            list.symbolId,
            scales,
        ),
        /** Read its fills with `getDetails`. */
        workingOrderId: formatPublicIdOrEmpty("order", list.workingOrderId),
        /** Assigned once the pending limit is submitted. */
        pendingOrderId: formatOptionalPublicId("order", list.pendingOrderId),
        /** Assigned once the pending OCO is submitted; read the leg with `triggers.get`. */
        takeProfitTriggerId: formatOptionalPublicId("trigger", list.takeProfitTriggerId),
        /** Assigned with `takeProfitTriggerId`. */
        stopLossTriggerId: formatOptionalPublicId("trigger", list.stopLossTriggerId),
        selfTradePreventionMode: enumLabel(
            SelfTradePreventionModeCodec.protoToOutput,
            list.stpMode,
        ),
        /** The refusal of the working member, the activation or the submitted pending member. */
        failure: list.failure === undefined ? undefined : orderErrorCodeName(list.failure),
        /** Which step was refused; undefined without a refusal. */
        failureStage:
            list.failureStage === undefined
                ? undefined
                : enumLabel(OrderListFailureStageCodec.protoToOutput, list.failureStage),
        /** True when a cancel-all ended the list. */
        canceledByCancelAll: list.canceledByCancelAll,
        fundingPolicy: enumLabel(OrderListFundingPolicyCodec.protoToOutput, list.fundingPolicy),
    };
}

/** A working GTC limit and a pending limit or OCO, submitted once the working order has fully executed and settled. */
export type OrderList = ReturnType<typeof formatOrderList>;

export type OrderListsPage = { orderLists: OrderList[]; nextPageToken: string };

/** Links an order to the order list that placed it. */
export const OrderListMembershipSchema = v.pipe(
    v.object({ orderListId: v.bigint(), role: v.number() }),
    v.transform((membership) => ({
        orderListId: formatPublicIdOrEmpty("orderList", membership.orderListId),
        role: enumLabel(OrderListRoleCodec.protoToOutput, membership.role),
    })),
);

export type OrderListMembership = v.InferOutput<typeof OrderListMembershipSchema>;
