import * as v from "valibot";
import type * as ProtoRead from "../../gen/orders/v1/orders_read_pb.js";
import { parse } from "../../shared/validation.js";
import { tsNsToISO, tsNsToMs } from "../../utils/time.js";
import { SideSchema, SymbolIdInputSchema } from "../shared.js";
import { FeeAssetCodec, OrderSideCodec } from "../orders/orders.codecs.js";
import { formatOptionalPublicId, formatPublicIdOrEmpty } from "../../utils/public-id.js";
import { optionalUint64DecimalFilterSchema, U128Schema } from "../../shared/schemas.js";
import { parseOptionalUint64DecimalStrict } from "../../utils/numbers.js";
import { PROTOBUF_UINT32_MAX } from "../../shared/wire-bounds.js";
import {
    AccountScopeInputEntries,
    accountScopeToSubaccountId,
} from "../../shared/account-scope.js";
import { TradeLiquidityCodec, TradeSideCodec } from "./trades.codecs.js";
import { enumLabel } from "../../shared/proto-enum-codec.js";
import { E18_SCALE, scaledToDecimalOutput, type SdkScales } from "../../shared/decimal-surface.js";
import { fromU128 } from "../../utils/u128.js";
import { OrderLineageSchema } from "../orders/order-lineage.schemas.js";
import { positiveOrderIdInputSchema } from "../orders/orders-identifiers.schemas.js";

const UserTradeFieldsSchema = v.object({
    orderId: v.bigint(),
    symbolId: v.number(),
    side: v.number(),
    liquidity: v.number(),
    feeAsset: v.number(),
    qtyScaled: v.bigint(),
    priceTicks: v.bigint(),
    feeAmountE18: v.optional(U128Schema),
    referralShareAmountE18: v.optional(U128Schema),
    feeIsRebate: v.boolean(),
    tsNs: v.bigint(),
    matchId: v.bigint(),
    lineage: v.optional(OrderLineageSchema),
    integratorId: v.optional(v.bigint()),
    integratorFeeAmountE18: v.optional(U128Schema),
});

type UserTradeFields = v.InferOutput<typeof UserTradeFieldsSchema>;

// `lineage` is separate so the fast path can pass a proto message without copying it.
function toUserTrade(
    scales: SdkScales,
    t: Omit<UserTradeFields, "lineage">,
    lineage: UserTradeFields["lineage"],
) {
    const feeAsset = enumLabel(FeeAssetCodec.protoToOutput, t.feeAsset);
    const integratorId = formatOptionalPublicId("account", t.integratorId);
    return {
        orderId: formatPublicIdOrEmpty("order", t.orderId),
        symbolId: t.symbolId,
        sideLabel: enumLabel(OrderSideCodec.protoToOutput, t.side),
        /** `auction` for a fill in a call auction's uncrossing. */
        liquidityLabel: enumLabel(TradeLiquidityCodec.protoToOutput, t.liquidity),
        feeAsset,
        qty: scaledToDecimalOutput(t.qtyScaled, scales.baseQty(t.symbolId)),
        price: scaledToDecimalOutput(t.priceTicks, scales.price()),
        fee: scaledToDecimalOutput(fromU128(t.feeAmountE18), E18_SCALE),
        ...(t.referralShareAmountE18 === undefined
            ? {}
            : {
                  referralShare: scaledToDecimalOutput(
                      fromU128(t.referralShareAmountE18),
                      E18_SCALE,
                  ),
              }),
        feeIsRebate: t.feeIsRebate,
        /** Public account ID (`acc_…`) of the integrator's main account; absent when the order named none. */
        ...(integratorId === undefined ? {} : { integratorId }),
        /** Exact integrator fee in `feeAsset`, separate from `fee`; absent when the order named no integrator. */
        ...(t.integratorFeeAmountE18 === undefined
            ? {}
            : {
                  integratorFee: scaledToDecimalOutput(
                      fromU128(t.integratorFeeAmountE18),
                      E18_SCALE,
                  ),
              }),
        tsNs: t.tsNs.toString(),
        tsIso: tsNsToISO(t.tsNs),
        tsMs: tsNsToMs(t.tsNs),
        matchId: t.matchId.toString(),
        ...(lineage === undefined ? {} : { lineage }),
    };
}

/** Parses a generated user-trade fill into the SDK's JSON-safe public shape. */
export function createUserTradeSchema(scales: SdkScales) {
    return v.pipe(
        UserTradeFieldsSchema,
        v.transform((t) => toUserTrade(scales, t, t.lineage)),
    );
}

/** Formats a protobuf-decoded fill like {@link createUserTradeSchema} without re-validating it. */
export function formatUserTrade(scales: SdkScales, t: ProtoRead.UserTrade): Trade {
    return toUserTrade(scales, t, t.lineage && parse(OrderLineageSchema, t.lineage));
}

/** A JSON-safe authenticated trade fill returned by the SDK. */
export type Trade = v.InferOutput<ReturnType<typeof createUserTradeSchema>>;

const AFTER_MATCH_REQUIRES_SYMBOL = "symbolId is required when afterMatchId is set";
const EXECUTION_SCOPE_CONFLICT = "Provide at most one of orderId or lineageId";
const THROUGH_GENERATION_REQUIRES_LINEAGE = "throughGeneration requires lineageId";
const INVALID_FILTERS = "Invalid trade filters";

const GetUserTradesCommonEntries = {
    ...AccountScopeInputEntries,
    side: v.pipe(
        v.optional(SideSchema),
        v.transform((v) => (v ? TradeSideCodec.inputToProto[v] : undefined)),
    ),
    startTsNs: optionalUint64DecimalFilterSchema("startTsNs"),
    endTsNs: optionalUint64DecimalFilterSchema("endTsNs"),
    limit: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(1000))),
    pageToken: v.optional(v.pipe(v.string(), v.trim())),
    includeTransfers: v.optional(v.boolean()),
};

const ThroughGenerationSchema = v.optional(
    v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(PROTOBUF_UINT32_MAX)),
);

function userTradesScopeSchemas<const TEntries extends v.ObjectEntries>(entries: TEntries) {
    return [
        v.strictObject({
            ...entries,
            orderId: v.optional(v.never()),
            lineageId: v.optional(v.never()),
            throughGeneration: v.optional(v.never()),
        }),
        v.strictObject({
            ...entries,
            orderId: positiveOrderIdInputSchema("orderId"),
            lineageId: v.optional(v.never()),
            throughGeneration: v.optional(v.never()),
        }),
        v.strictObject({
            ...entries,
            orderId: v.optional(v.never()),
            lineageId: positiveOrderIdInputSchema("lineageId"),
            throughGeneration: ThroughGenerationSchema,
        }),
    ] as const;
}

/** Browse mode: optional symbol filter, no replay cursor. */
const BrowseUserTradesInputSchema = v.union(
    userTradesScopeSchemas({
        ...GetUserTradesCommonEntries,
        symbolId: v.optional(SymbolIdInputSchema),
        afterMatchId: v.optional(v.never()),
    }),
);

/** Replay mode: `afterMatchId` cursor, which the backend only accepts scoped to a symbol. */
const ReplayUserTradesInputSchema = v.union(
    userTradesScopeSchemas({
        ...GetUserTradesCommonEntries,
        symbolId: SymbolIdInputSchema,
        afterMatchId: v.pipe(
            v.string(),
            v.trim(),
            v.minLength(1),
            v.transform((value) => parseOptionalUint64DecimalStrict(value, "afterMatchId")),
        ),
    }),
);

/** Validates filters accepted by {@link TradesService.list}. */
export const GetUserTradesInputSchema = v.pipe(
    v.union([BrowseUserTradesInputSchema, ReplayUserTradesInputSchema], ({ input }) => {
        const filters: Record<string, unknown> =
            typeof input === "object" && input !== null ? { ...input } : {};
        const has = (key: string) => filters[key] !== undefined;
        if (has("orderId") && has("lineageId")) return EXECUTION_SCOPE_CONFLICT;
        if (has("throughGeneration") && !has("lineageId")) {
            return THROUGH_GENERATION_REQUIRES_LINEAGE;
        }
        if (has("afterMatchId") && !has("symbolId")) return AFTER_MATCH_REQUIRES_SYMBOL;
        return INVALID_FILTERS;
    }),
    v.transform(({ account, orderId, lineageId, ...input }) => {
        const executionScope =
            orderId !== undefined
                ? ({ case: "orderId" as const, value: orderId } as const)
                : lineageId !== undefined
                  ? ({ case: "lineageId" as const, value: lineageId } as const)
                  : undefined;
        return {
            ...input,
            executionScope,
            subaccountId: accountScopeToSubaccountId(account),
        };
    }),
);

/**
 * Filters accepted by {@link TradesService.list}. Passing `afterMatchId` requires
 * `symbolId`, and `throughGeneration` requires `lineageId`; the shapes form a discriminated
 * union so both constraints are compile errors.
 */
export type GetUserTradesInput = v.InferInput<typeof GetUserTradesInputSchema>;
