import type { MessageInitShape } from "@bufbuild/protobuf";
import * as v from "valibot";
import type * as LendingReadProto from "../../gen/lending/v1/lending_read_pb.js";
import type * as LendingSettingsProto from "../../gen/lending/v1/lending_settings_pb.js";
import type * as LendingExplorerProto from "../../gen/lending/v1/lending_explorer_pb.js";
import type * as LendingServiceProto from "../../gen/lending/v1/lending_service_pb.js";
import {
    AccountScopeInputEntries,
    accountScopeToSubaccountId,
} from "../../shared/account-scope.js";
import {
    decimalInputToE18,
    E18_SCALE,
    positiveDecimalInputToE18,
    scaledToDecimalOutput,
} from "../../shared/decimal-surface.js";
import { enumLabel, enumLabelSchema } from "../../shared/proto-enum-codec.js";
import {
    BigIntStringSchema,
    bigintStringInputSchema,
    OptionalBigIntStringSchema,
    OptionalTimestampMsSchema,
    optionalPublicIdSchema,
    publicIdInputSchema,
    publicIdSchema,
    TimestampMsSchema,
    U128Schema,
} from "../../shared/schemas.js";
import { PROTOBUF_TIMESTAMP_MAX_MS, PROTOBUF_UINT64_MAX } from "../../shared/wire-bounds.js";
import { createMutationRequestId } from "../../shared/request-id.js";
import { buildProtoPatch, defineProtoPatchFields } from "../../utils/proto-patch.js";
import { msToTimestamp } from "../../utils/timestamp.js";
import { fromU128, toU128 } from "../../utils/u128.js";
import { hasNoUnpairedSurrogates } from "../shared.js";
import {
    CutKindCodec,
    FundOwnerCodec,
    LENDING_COMMAND_VALUES,
    LendingCommandCodec,
    LendingHealthStatusCodec,
    LendingRequestAnswerCodec,
    LendingRequestResultCodec,
    LendingUnresolvedReasonCodec,
    LIQUIDATION_END_REASON_VALUES,
    LiquidationEndReasonCodec,
    LiquidationSideCodec,
    LiquidationStatusCodec,
    LiquidationStepKindCodec,
    LiquidationStepOutcomeCodec,
    LossBearerCodec,
    LossStatusCodec,
    OPEN_ORDER_PRIORITY_VALUES,
    OpenOrderPriorityCodec,
    POOL_KIND_VALUES,
    POOL_STATUS_VALUES,
    PoolKindCodec,
    PoolRefusalCodec,
    PoolStatusCodec,
    RATE_INTERVAL_VALUES,
    RateIntervalCodec,
} from "./lending.codecs.js";

/** Highest asset ID accepted by lending RPCs (strictly below 2^29). */
export const LENDING_MAX_ASSET_ID = (1 << 29) - 1;

const LENDING_PAGE_TOKEN_RE = /^[A-Za-z0-9_-]*$/;
const MAX_BORROW_APR_RE = /^\d+(?:\.\d{1,7})?$/;

function isValidLendingPageToken(value: string): boolean {
    if (value.length === 0) return true;
    return value.length <= 256 && value.length % 4 !== 1 && LENDING_PAGE_TOKEN_RE.test(value);
}

function isValidMaxBorrowAprPercent(value: string): boolean {
    if (value.length === 0 || value.length > 12 || !MAX_BORROW_APR_RE.test(value)) return false;
    const dot = value.indexOf(".");
    const intPart = dot === -1 ? value : value.slice(0, dot);
    return BigInt(intPart) <= 9999n;
}

const LendingAssetIdInputSchema = v.pipe(
    v.number(),
    v.integer(),
    v.minValue(1, `assetId must be an integer between 1 and ${LENDING_MAX_ASSET_ID}.`),
    v.maxValue(
        LENDING_MAX_ASSET_ID,
        `assetId must be an integer between 1 and ${LENDING_MAX_ASSET_ID}.`,
    ),
);

const LendingPageTokenInputSchema = v.optional(
    v.pipe(
        v.string(),
        v.check(
            isValidLendingPageToken,
            "pageToken must be an unpadded base64url string of at most 256 characters.",
        ),
    ),
    "",
);

const LendingTimestampMsInputSchema = v.pipe(
    v.number(),
    v.integer(),
    v.minValue(0, "timestamp must be on or after 1970-01-01T00:00:00Z."),
    v.maxValue(PROTOBUF_TIMESTAMP_MAX_MS, "timestamp must be before year 10000."),
);

const PoolKindInputSchema = v.pipe(
    v.picklist(POOL_KIND_VALUES),
    v.transform((kind) => PoolKindCodec.inputToProto[kind]),
);

const OptionalPoolKindInputSchema = v.optional(PoolKindInputSchema);

const RateIntervalInputSchema = v.pipe(
    v.picklist(RATE_INTERVAL_VALUES),
    v.transform((interval) => RateIntervalCodec.inputToProto[interval]),
);

const OpenOrderPriorityInputSchema = v.pipe(
    v.picklist(OPEN_ORDER_PRIORITY_VALUES),
    v.transform((priority) => OpenOrderPriorityCodec.inputToProto[priority]),
);

/**
 * Required revision for lending settings and auto-lend writes: explicit `"0"` creates settings
 * that do not exist yet; `"1"` or higher matches the stored revision.
 */
const LendingExpectedRevisionInputSchema = v.pipe(
    bigintStringInputSchema("expectedRevision"),
    v.maxValue(PROTOBUF_UINT64_MAX, "expectedRevision exceeds the uint64 range."),
);

const MaxBorrowAprPercentInputSchema = v.pipe(
    v.string(),
    v.check(
        isValidMaxBorrowAprPercent,
        "maxBorrowAprPercent must be a decimal from 0 to 9999.9999999 with at most 7 decimal places and no sign or exponent.",
    ),
);

const AssetRankingInputSchema = v.pipe(
    v.array(LendingAssetIdInputSchema),
    v.maxLength(16, "assetRanking supports at most 16 asset IDs."),
    v.check(
        (ranking) => new Set(ranking).size === ranking.length,
        "assetRanking must not repeat asset IDs.",
    ),
);

const U128DecimalSchema = v.pipe(
    v.optional(U128Schema, { hi: 0n, lo: 0n }),
    v.transform((value) => scaledToDecimalOutput(fromU128(value), E18_SCALE)),
);

const OptionalU128DecimalNullSchema = v.pipe(
    v.optional(U128Schema, undefined),
    v.transform((value) =>
        value === undefined ? null : scaledToDecimalOutput(fromU128(value), E18_SCALE),
    ),
);

// ---------------------------------------------------------------------------
// LendingReadService inputs & outputs
// ---------------------------------------------------------------------------

export const ListLendingPoolsInputSchema = v.pipe(
    v.strictObject({
        /** Filter to one pool kind; omit to list every pool kind. */
        poolKind: OptionalPoolKindInputSchema,
    }),
    v.transform(
        ({ poolKind }): MessageInitShape<typeof LendingReadProto.ListPoolsRequestSchema> =>
            poolKind !== undefined ? { poolKind } : {},
    ),
);

export type ListLendingPoolsInput = v.InferInput<typeof ListLendingPoolsInputSchema>;

export const GetLendingPoolInputSchema = v.pipe(
    v.strictObject({
        /** Asset ID the pool lends (1 to 2^29 - 1). */
        assetId: LendingAssetIdInputSchema,
        /** Pool kind. */
        poolKind: PoolKindInputSchema,
    }),
    v.transform(
        (input) => input satisfies MessageInitShape<typeof LendingReadProto.GetPoolRequestSchema>,
    ),
);

export type GetLendingPoolInput = v.InferInput<typeof GetLendingPoolInputSchema>;

export const GetPoolRateHistoryInputSchema = v.pipe(
    v.strictObject({
        /** Asset ID the pool lends (1 to 2^29 - 1). */
        assetId: LendingAssetIdInputSchema,
        /** Pool kind. */
        poolKind: PoolKindInputSchema,
        /** Length of each history bucket (`"one_minute"` or `"one_hour"`). */
        interval: RateIntervalInputSchema,
        /** Window start, inclusive, in epoch milliseconds (from 1970-01-01T00:00:00Z). */
        startTime: LendingTimestampMsInputSchema,
        /** Window end, exclusive, in epoch milliseconds; must be after `startTime`. */
        endTime: LendingTimestampMsInputSchema,
        /** Maximum number of points to return (0 or omitted uses 500; max 1500). */
        limit: v.optional(
            v.pipe(
                v.number(),
                v.integer(),
                v.minValue(0, "limit must be between 0 and 1500."),
                v.maxValue(1500, "limit must be between 0 and 1500."),
            ),
            0,
        ),
        /** Opaque keyset cursor from a previous `nextPageToken`; omit for the first page. */
        pageToken: LendingPageTokenInputSchema,
    }),
    v.check(({ startTime, endTime }) => endTime > startTime, "endTime must be after startTime."),
    v.transform(
        ({ startTime, endTime, ...rest }) =>
            ({
                ...rest,
                startTime: msToTimestamp(startTime),
                endTime: msToTimestamp(endTime),
            }) satisfies MessageInitShape<typeof LendingReadProto.GetPoolRateHistoryRequestSchema>,
    ),
);

export type GetPoolRateHistoryInput = v.InferInput<typeof GetPoolRateHistoryInputSchema>;

export const PoolCurveSchema = v.object({
    baseBorrowAprPercent: v.string(),
    kinkUtilizationPercent: v.string(),
    kinkBorrowAprPercent: v.string(),
    fullBorrowAprPercent: v.string(),
    utilizationCapPercent: v.string(),
    borrowAprCeilingPercent: v.string(),
});

export type PoolCurve = v.InferOutput<typeof PoolCurveSchema>;

export const PoolCoveringSchema = v.pipe(
    v.object({
        pendingLossE18: U128DecimalSchema,
        nextCutDecisionTime: OptionalTimestampMsSchema,
    }),
    v.transform((c) => ({
        /** Part of the loss not yet paid, as a decimal string in units of the pool's asset. */
        pendingLoss: c.pendingLossE18,
        /** When the pool next decides whether to cut the pending loss, epoch ms; null when absent. */
        nextCutDecisionTime: c.nextCutDecisionTime ?? null,
    })),
);

export type PoolCovering = v.InferOutput<typeof PoolCoveringSchema>;

export const LendingPoolSchema = v.pipe(
    v.object({
        assetId: v.number(),
        poolKind: enumLabelSchema(PoolKindCodec.protoToOutput),
        status: enumLabelSchema(PoolStatusCodec.protoToOutput),
        supplyAvailable: v.boolean(),
        borrowAvailable: v.boolean(),
        suppliedE18: U128DecimalSchema,
        borrowedE18: U128DecimalSchema,
        utilizationPercent: v.string(),
        borrowAprPercent: v.string(),
        lenderApyPercent: v.string(),
        lenderRatio: v.string(),
        supplyCapE18: U128DecimalSchema,
        borrowCapE18: U128DecimalSchema,
        supplyHeadroomE18: U128DecimalSchema,
        borrowHeadroomE18: U128DecimalSchema,
        withdrawableNowE18: U128DecimalSchema,
        withdrawalQueueEntries: BigIntStringSchema,
        withdrawalQueueAmountE18: U128DecimalSchema,
        curve: v.optional(PoolCurveSchema),
        interestChargedUndistributedE18: U128DecimalSchema,
        covering: v.optional(PoolCoveringSchema),
        version: v.string(),
        minSupplyE18: U128DecimalSchema,
        amountDecimals: v.number(),
    }),
    v.transform((p) => ({
        assetId: p.assetId,
        poolKind: p.poolKind,
        status: p.status,
        supplyAvailable: p.supplyAvailable,
        borrowAvailable: p.borrowAvailable,
        /** Total lenders can claim from the pool, as a decimal string. */
        supplied: p.suppliedE18,
        /** Total borrowers owe the pool, as a decimal string. */
        borrowed: p.borrowedE18,
        utilizationPercent: p.utilizationPercent,
        borrowAprPercent: p.borrowAprPercent,
        lenderApyPercent: p.lenderApyPercent,
        /**
         * Approximate asset value of one supply share, as a decimal string (asset atoms per share,
         * up to 27 decimal places, rounded down). For estimating a position's live value only.
         */
        lenderRatio: p.lenderRatio,
        supplyCap: p.supplyCapE18,
        borrowCap: p.borrowCapE18,
        supplyHeadroom: p.supplyHeadroomE18,
        borrowHeadroom: p.borrowHeadroomE18,
        withdrawableNow: p.withdrawableNowE18,
        /** Number of withdrawals waiting in the pool's queue as a uint64 decimal string. */
        withdrawalQueueEntries: p.withdrawalQueueEntries,
        withdrawalQueueAmount: p.withdrawalQueueAmountE18,
        curve: p.curve ?? null,
        /** Interest charged to borrowers and not yet distributed; never add to `supplied`. */
        interestChargedUndistributed: p.interestChargedUndistributedE18,
        /** Present while the pool is covering a loss; null otherwise. */
        covering: p.covering ?? null,
        /**
         * Opaque version of the pool's figures. Two reads with the same version carry the same
         * figures; compare for equality only, never for order.
         */
        version: p.version,
        /**
         * Least amount one supply may carry, a decimal string; `"0"` when the pool sets none. Check
         * it before sending: a supply below it can be answered as taken and then refused by the
         * pool (`admitted`, `pool_refused`, `amount_below_minimum`).
         */
        minSupply: p.minSupplyE18,
        /**
         * Most decimal places an amount of the asset may have; 0 means whole units only. A supply,
         * withdrawal by amount or repay with more is refused as invalid.
         */
        amountDecimals: p.amountDecimals,
    })),
);

export type LendingPool = v.InferOutput<typeof LendingPoolSchema>;

export const ListLendingPoolsResultSchema = v.object({
    pools: v.optional(v.array(LendingPoolSchema), []),
});

/** A JSON stream's enum name as the SDK's snake_case label; one the SDK does not know reads `unspecified`. */
function jsonEnumLabelSchema<const T extends string>(labels: readonly T[]) {
    return v.pipe(
        v.string(),
        v.transform((name): T | "unspecified" => {
            const label = name.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
            return labels.includes(label as T) ? (label as T) : "unspecified";
        }),
    );
}

/**
 * One pool from `lending.subscribePools`: the figures `listPools` returns, decimal strings in
 * units of the pool's asset.
 */
export const LendingPoolUpdateSchema = v.pipe(
    v.object({
        assetId: v.number(),
        poolKind: jsonEnumLabelSchema(POOL_KIND_VALUES),
        status: jsonEnumLabelSchema(POOL_STATUS_VALUES),
        supplyAvailable: v.boolean(),
        borrowAvailable: v.boolean(),
        supplied: v.string(),
        borrowed: v.string(),
        utilizationPercent: v.string(),
        borrowAprPercent: v.string(),
        lenderApyPercent: v.string(),
        lenderRatio: v.string(),
        supplyCap: v.string(),
        borrowCap: v.string(),
        supplyHeadroom: v.string(),
        borrowHeadroom: v.string(),
        withdrawableNow: v.string(),
        withdrawalQueueEntries: v.string(),
        withdrawalQueueAmount: v.string(),
        curve: v.optional(PoolCurveSchema),
        interestChargedUndistributed: v.string(),
        covering: v.optional(
            v.object({ pendingLoss: v.string(), nextCutDecisionTime: v.optional(v.string()) }),
        ),
        version: v.string(),
        /**
         * Least amount one supply may carry, a decimal string; `"0"` when the pool sets none. Check
         * it before sending: a supply below it can be answered as taken and then refused by the
         * pool (`admitted`, `pool_refused`, `amount_below_minimum`).
         */
        minSupply: v.string(),
        /**
         * Most decimal places an amount of the asset may have; 0 means whole units only. A supply,
         * withdrawal by amount or repay with more is refused as invalid.
         */
        amountDecimals: v.number(),
    }),
    v.transform(({ curve, covering, ...pool }) => ({
        ...pool,
        curve: curve ?? null,
        /** Present while the pool is covering a loss; null otherwise. */
        covering: covering
            ? {
                  pendingLoss: covering.pendingLoss,
                  nextCutDecisionTime:
                      covering.nextCutDecisionTime === undefined
                          ? null
                          : Date.parse(covering.nextCutDecisionTime),
              }
            : null,
        /**
         * Opaque version of the pool's figures, as `listPools` returns it: compare for equality
         * only, never for order.
         */
        version: pool.version,
    })),
);

export type LendingPoolUpdate = v.InferOutput<typeof LendingPoolUpdateSchema>;

const LendingRequestUpdateEntries = {
    /** Public ID (`lrq_…`) of the request, for `getRequest`. */
    lendingRequestId: v.string(),
    assetId: v.number(),
    poolKind: jsonEnumLabelSchema(POOL_KIND_VALUES),
};

/** One change from `lending.subscribeRequests`; `kind` says what to read again. */
export const LendingRequestUpdateSchema = v.variant("kind", [
    /** The request changed: read it with `getRequest`. */
    v.object({ kind: v.literal("request"), ...LendingRequestUpdateEntries }),
    /** The request's queue entry changed, or left the queue: read it with `getRequest`. */
    v.pipe(
        v.object({ kind: v.literal("withdrawalQueue"), ...LendingRequestUpdateEntries }),
        v.transform((update) => ({ ...update, kind: "withdrawal_queue" as const })),
    ),
    /** A liquidation of the account opened, took a step or ended: read `getAccount`. */
    v.object({
        kind: v.literal("liquidation"),
        /** Public ID (`liq_…`) of the liquidation's receipt, the one `getAccount` names. */
        liquidationReceiptId: v.string(),
    }),
]);

export type LendingRequestUpdate = v.InferOutput<typeof LendingRequestUpdateSchema>;

export const RatePointSchema = v.pipe(
    v.object({
        startTime: OptionalTimestampMsSchema,
        borrowAprPercent: v.string(),
        lenderAprPercent: v.optional(v.string(), ""),
        utilizationPercent: v.string(),
        suppliedE18: U128DecimalSchema,
        borrowedE18: U128DecimalSchema,
    }),
    v.transform((point) => ({
        startTime: point.startTime ?? null,
        borrowAprPercent: point.borrowAprPercent,
        /**
         * Lender APR in force for the next interval, in percent: a simple annual rate, not
         * compounded like `lenderApyPercent`. Empty when no lender APR is recorded for the interval.
         */
        lenderAprPercent: point.lenderAprPercent,
        utilizationPercent: point.utilizationPercent,
        supplied: point.suppliedE18,
        borrowed: point.borrowedE18,
    })),
);

export type RatePoint = v.InferOutput<typeof RatePointSchema>;

export const RateGapSchema = v.pipe(
    v.object({
        startTime: OptionalTimestampMsSchema,
        endTime: OptionalTimestampMsSchema,
    }),
    v.transform((gap) => ({
        startTime: gap.startTime ?? null,
        endTime: gap.endTime ?? null,
    })),
);

export type RateGap = v.InferOutput<typeof RateGapSchema>;

export const PoolRateHistoryPageSchema = v.object({
    points: v.optional(v.array(RatePointSchema), []),
    gaps: v.optional(v.array(RateGapSchema), []),
    nextPageToken: v.optional(v.string(), ""),
});

export type PoolRateHistoryPage = v.InferOutput<typeof PoolRateHistoryPageSchema>;

// ---------------------------------------------------------------------------
// LendingSettingsService inputs & outputs
// ---------------------------------------------------------------------------

export const GetLendingSettingsInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
    }),
    v.transform(
        ({
            account,
        }): MessageInitShape<typeof LendingSettingsProto.GetLendingSettingsRequestSchema> => {
            const subaccountId = accountScopeToSubaccountId(account);
            return subaccountId !== undefined ? { subaccountId } : {};
        },
    ),
);

export type GetLendingSettingsInput = v.InferInput<typeof GetLendingSettingsInputSchema>;

type UpdateLendingSettingsPatch = {
    marginEnabled?: boolean;
    maxBorrowAprPercent?: string;
    openOrderPriority?: LendingSettingsProto.OpenOrderPriority;
    assetRanking?: number[];
};

const LENDING_SETTINGS_PATCH_FIELDS = defineProtoPatchFields<UpdateLendingSettingsPatch>()({
    marginEnabled: { path: "margin_enabled", encode: (marginEnabled) => ({ marginEnabled }) },
    maxBorrowAprPercent: {
        path: "max_borrow_apr_percent",
        encode: (maxBorrowAprPercent) => ({ maxBorrowAprPercent }),
    },
    openOrderPriority: {
        path: "open_order_priority",
        encode: (openOrderPriority) => ({ openOrderPriority }),
    },
    assetRanking: { path: "asset_ranking", encode: (assetRanking) => ({ assetRanking }) },
});

export const UpdateLendingSettingsInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        /**
         * Required revision this change is based on: `stored.revision` from the last read to
         * update saved settings, or `"0"` to create settings the account has never saved.
         */
        expectedRevision: LendingExpectedRevisionInputSchema,
        /** Whether the account may borrow to fund orders that allow it. Enabling needs a session login and fresh `stepUpToken`. */
        marginEnabled: v.optional(v.boolean()),
        /** Highest estimated borrow APR, in percent, at which an order may be placed (`"0"` to `"9999.9999999"`, up to 7 decimal places). It does not cap what an open order or a debt pays later. */
        maxBorrowAprPercent: v.optional(MaxBorrowAprPercentInputSchema),
        /** What a liquidation does first with the account's open orders. */
        openOrderPriority: v.optional(OpenOrderPriorityInputSchema),
        /** Liquidation collateral sale order as up to 16 distinct asset IDs; `[]` restores venue order. */
        assetRanking: v.optional(AssetRankingInputSchema),
    }),
    v.check(
        ({ marginEnabled, maxBorrowAprPercent, openOrderPriority, assetRanking }) =>
            marginEnabled !== undefined ||
            maxBorrowAprPercent !== undefined ||
            openOrderPriority !== undefined ||
            assetRanking !== undefined,
        "At least one lending settings field must be provided.",
    ),
    v.transform(({ account, expectedRevision, ...fields }) => {
        const subaccountId = accountScopeToSubaccountId(account);
        const { patch: settings, updateMask } = buildProtoPatch(
            fields,
            LENDING_SETTINGS_PATCH_FIELDS,
        );
        return {
            ...(subaccountId !== undefined ? { subaccountId } : {}),
            settings,
            updateMask,
            expectedRevision,
        } satisfies MessageInitShape<
            typeof LendingSettingsProto.UpdateLendingSettingsRequestSchema
        >;
    }),
);

export type UpdateLendingSettingsInput = v.InferInput<typeof UpdateLendingSettingsInputSchema>;

export const SetAutoLendInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        /** Asset ID of the pool (1 to 2^29 - 1). */
        assetId: LendingAssetIdInputSchema,
        /** Pool kind. */
        poolKind: PoolKindInputSchema,
        /** Whether to automatically supply free balance above `floor` to the pool. */
        enabled: v.boolean(),
        /** Free balance kept out of the pool as a non-negative decimal string (`"0"` supplies all). */
        floor: v.pipe(
            v.string(),
            v.transform((value) => toU128(decimalInputToE18("floor", value))),
        ),
        /**
         * Required revision this change is based on: `stored.revision` of this pool's setting,
         * or `"0"` when the pool has no saved setting yet.
         */
        expectedRevision: LendingExpectedRevisionInputSchema,
    }),
    v.transform(({ account, assetId, poolKind, enabled, floor, expectedRevision }) => {
        const subaccountId = accountScopeToSubaccountId(account);
        return {
            ...(subaccountId !== undefined ? { subaccountId } : {}),
            assetId,
            poolKind,
            enabled,
            floorE18: floor,
            expectedRevision,
        } satisfies MessageInitShape<typeof LendingSettingsProto.SetAutoLendRequestSchema>;
    }),
);

export type SetAutoLendInput = v.InferInput<typeof SetAutoLendInputSchema>;

export const LendingSettingsSchema = v.object({
    marginEnabled: v.boolean(),
    maxBorrowAprPercent: v.string(),
    openOrderPriority: enumLabelSchema(OpenOrderPriorityCodec.protoToOutput),
    assetRanking: v.optional(v.array(v.number()), []),
});

export type LendingSettings = v.InferOutput<typeof LendingSettingsSchema>;

export const StoredLendingSettingsSchema = v.object({
    settings: LendingSettingsSchema,
    /** Revision as a uint64 decimal string; pass as `expectedRevision` on the next update. */
    revision: BigIntStringSchema,
});

export type StoredLendingSettings = v.InferOutput<typeof StoredLendingSettingsSchema>;

export const AutoLendSchema = v.pipe(
    v.object({
        enabled: v.boolean(),
        floorE18: U128DecimalSchema,
    }),
    v.transform((a) => ({
        enabled: a.enabled,
        /** Free balance kept out of the pool, as a decimal string. */
        floor: a.floorE18,
    })),
);

export type AutoLend = v.InferOutput<typeof AutoLendSchema>;

export const StoredAutoLendSchema = v.object({
    autoLend: AutoLendSchema,
    /** Revision as a uint64 decimal string; pass as `expectedRevision` to `setAutoLend`. */
    revision: BigIntStringSchema,
});

export type StoredAutoLend = v.InferOutput<typeof StoredAutoLendSchema>;

export const AutoLendSettingSchema = v.pipe(
    v.object({
        assetId: v.number(),
        poolKind: enumLabelSchema(PoolKindCodec.protoToOutput),
        stored: StoredAutoLendSchema,
        applied: v.optional(AutoLendSchema),
        pendingFields: v.optional(v.array(v.string()), []),
    }),
    v.transform((setting) => ({
        assetId: setting.assetId,
        poolKind: setting.poolKind,
        stored: setting.stored,
        /** Setting currently in force for trading; null when temporarily unreadable (retry; never means "off"). */
        applied: setting.applied ?? null,
        pendingFields: setting.pendingFields,
    })),
);

export type AutoLendSetting = v.InferOutput<typeof AutoLendSettingSchema>;

export const LendingSettingsStateSchema = v.pipe(
    v.object({
        stored: v.optional(StoredLendingSettingsSchema),
        applied: v.optional(LendingSettingsSchema),
        pendingFields: v.optional(v.array(v.string()), []),
        autoLend: v.optional(v.array(AutoLendSettingSchema), []),
    }),
    v.transform((state) => ({
        /** Saved settings; null when the account has never saved any (`expectedRevision: "0"` creates them). */
        stored: state.stored ?? null,
        /** Settings currently in force for trading; null when temporarily unreadable (retry; never means defaults). */
        applied: state.applied ?? null,
        pendingFields: state.pendingFields,
        autoLend: state.autoLend,
    })),
);

export type LendingSettingsState = v.InferOutput<typeof LendingSettingsStateSchema>;

export const SetAutoLendResultSchema = v.object({
    assetId: v.number(),
    poolKind: enumLabelSchema(PoolKindCodec.protoToOutput),
    stored: StoredAutoLendSchema,
});

export type SetAutoLendResult = v.InferOutput<typeof SetAutoLendResultSchema>;

// ---------------------------------------------------------------------------
// LendingExplorerService inputs & outputs
// ---------------------------------------------------------------------------

const ExplorerLimitInputSchema = v.optional(
    v.pipe(
        v.number(),
        v.integer(),
        v.minValue(0, "limit must be between 0 and 500."),
        v.maxValue(500, "limit must be between 0 and 500."),
    ),
    0,
);

export const ListPoolLossesInputSchema = v.pipe(
    v.strictObject({
        /** Asset ID of the pool (1 to 2^29 - 1). */
        assetId: LendingAssetIdInputSchema,
        /** Pool kind. */
        poolKind: PoolKindInputSchema,
        /** Maximum number of losses to return (0 or omitted uses 100; max 500). */
        limit: ExplorerLimitInputSchema,
        /** Opaque keyset cursor from a previous `nextPageToken`; omit for the first page. */
        pageToken: LendingPageTokenInputSchema,
    }),
    v.transform(
        (input) =>
            input satisfies MessageInitShape<
                typeof LendingExplorerProto.ListPoolLossesRequestSchema
            >,
    ),
);

export type ListPoolLossesInput = v.InferInput<typeof ListPoolLossesInputSchema>;

export const GetPoolLossInputSchema = v.pipe(
    v.strictObject({
        /** Public pool loss ID (`lls_…`). */
        lossId: publicIdInputSchema("lendingLoss", "lossId"),
    }),
    v.transform(
        (input) =>
            input satisfies MessageInitShape<typeof LendingExplorerProto.GetPoolLossRequestSchema>,
    ),
);

export type GetPoolLossInput = v.InferInput<typeof GetPoolLossInputSchema>;

export const EmergencyFundSchema = v.pipe(
    v.object({
        assetId: v.number(),
        poolKind: enumLabelSchema(PoolKindCodec.protoToOutput),
        cashE18: U128DecimalSchema,
        treasuryBackstopCashE18: U128DecimalSchema,
        borrowedE18: U128DecimalSchema,
        targetPercentOfBorrows: v.string(),
        targetE18: U128DecimalSchema,
        progressPercent: v.string(),
        spreadSharePercent: v.string(),
        coveringLossId: optionalPublicIdSchema("lendingLoss"),
        valueUsdE18: OptionalU128DecimalNullSchema,
        poolVersion: v.string(),
    }),
    v.transform((fund) => ({
        assetId: fund.assetId,
        poolKind: fund.poolKind,
        cash: fund.cashE18,
        treasuryBackstopCash: fund.treasuryBackstopCashE18,
        borrowed: fund.borrowedE18,
        targetPercentOfBorrows: fund.targetPercentOfBorrows,
        target: fund.targetE18,
        progressPercent: fund.progressPercent,
        spreadSharePercent: fund.spreadSharePercent,
        /** Loss the pool is covering now (`lls_…`); null when covering none. */
        coveringLossId: fund.coveringLossId ?? null,
        /** Display-only USD value of `cash` at `valuedAt`; null when the asset had no current price. */
        valueUsd: fund.valueUsdE18 ?? null,
        /** The pool's `version` the fund's figures are reconciled up to; compare for equality only. */
        poolVersion: fund.poolVersion,
    })),
);

export type EmergencyFund = v.InferOutput<typeof EmergencyFundSchema>;

export const EmergencyFundSummarySchema = v.pipe(
    v.object({
        funds: v.optional(v.array(EmergencyFundSchema), []),
        totalValueUsdE18: U128DecimalSchema,
        unvaluedCount: v.number(),
        valuedAt: OptionalTimestampMsSchema,
    }),
    v.transform((summary) => ({
        funds: summary.funds,
        totalValueUsd: summary.totalValueUsdE18,
        unvaluedCount: summary.unvaluedCount,
        valuedAt: summary.valuedAt ?? null,
    })),
);

export type EmergencyFundSummary = v.InferOutput<typeof EmergencyFundSummarySchema>;

export const LossDeclarationSchema = v.pipe(
    v.object({
        amountE18: U128DecimalSchema,
        declaredAt: OptionalTimestampMsSchema,
        receiptId: optionalPublicIdSchema("liquidationReceipt"),
    }),
    v.transform((d) => ({
        amount: d.amountE18,
        declaredAt: d.declaredAt ?? null,
        receiptId: d.receiptId ?? null,
    })),
);

export type LossDeclaration = v.InferOutput<typeof LossDeclarationSchema>;

export const LossPaymentSchema = v.pipe(
    v.object({
        bearer: enumLabelSchema(LossBearerCodec.protoToOutput),
        amountE18: U128DecimalSchema,
        paidAt: OptionalTimestampMsSchema,
    }),
    v.transform((p) => ({
        bearer: p.bearer,
        amount: p.amountE18,
        paidAt: p.paidAt ?? null,
    })),
);

export type LossPayment = v.InferOutput<typeof LossPaymentSchema>;

export const LossCutSchema = v.pipe(
    v.object({
        kind: enumLabelSchema(CutKindCodec.protoToOutput),
        amountE18: U128DecimalSchema,
        cutAt: OptionalTimestampMsSchema,
    }),
    v.transform((c) => ({
        kind: c.kind,
        amount: c.amountE18,
        cutAt: c.cutAt ?? null,
    })),
);

export type LossCut = v.InferOutput<typeof LossCutSchema>;

export const PoolLossSchema = v.pipe(
    v.object({
        lossId: publicIdSchema("lendingLoss"),
        assetId: v.number(),
        poolKind: enumLabelSchema(PoolKindCodec.protoToOutput),
        status: enumLabelSchema(LossStatusCodec.protoToOutput),
        startedAt: OptionalTimestampMsSchema,
        endedAt: OptionalTimestampMsSchema,
        pendingE18: U128DecimalSchema,
        nextCutDecisionTime: OptionalTimestampMsSchema,
        declarations: v.optional(v.array(LossDeclarationSchema), []),
        payments: v.optional(v.array(LossPaymentSchema), []),
        cut: v.optional(LossCutSchema),
    }),
    v.transform((loss) => ({
        lossId: loss.lossId,
        assetId: loss.assetId,
        poolKind: loss.poolKind,
        status: loss.status,
        startedAt: loss.startedAt ?? null,
        endedAt: loss.endedAt ?? null,
        pending: loss.pendingE18,
        nextCutDecisionTime: loss.nextCutDecisionTime ?? null,
        declarations: loss.declarations,
        payments: loss.payments,
        cut: loss.cut ?? null,
    })),
);

export type PoolLoss = v.InferOutput<typeof PoolLossSchema>;

export const PoolLossesPageSchema = v.object({
    losses: v.optional(v.array(PoolLossSchema), []),
    nextPageToken: v.optional(v.string(), ""),
});

export type PoolLossesPage = v.InferOutput<typeof PoolLossesPageSchema>;

export const ListLiquidationReceiptsInputSchema = v.pipe(
    v.strictObject({
        /** Only liquidations in which this asset was collateral or debt; omit for every asset. */
        assetId: v.optional(LendingAssetIdInputSchema),
        /** Only liquidations that ended at or after this time, in epoch milliseconds. */
        startTime: v.optional(LendingTimestampMsInputSchema),
        /** Only liquidations that ended before this time, in epoch milliseconds; after `startTime`. */
        endTime: v.optional(LendingTimestampMsInputSchema),
        /** Maximum number of receipts to return (0 or omitted uses 100; max 500). */
        limit: ExplorerLimitInputSchema,
        /** Previous `nextPageToken`; reuse only with the same `assetId`, `startTime` and `endTime`. */
        pageToken: LendingPageTokenInputSchema,
    }),
    v.check(
        ({ startTime, endTime }) =>
            startTime === undefined || endTime === undefined || endTime > startTime,
        "endTime must be after startTime.",
    ),
    v.transform(
        ({ startTime, endTime, ...input }) =>
            ({
                ...input,
                startTime: startTime === undefined ? undefined : msToTimestamp(startTime),
                endTime: endTime === undefined ? undefined : msToTimestamp(endTime),
            }) satisfies MessageInitShape<
                typeof LendingExplorerProto.ListLiquidationReceiptsRequestSchema
            >,
    ),
);

export type ListLiquidationReceiptsInput = v.InferInput<typeof ListLiquidationReceiptsInputSchema>;

export const GetLiquidationReceiptInputSchema = v.pipe(
    v.strictObject({
        /** Public receipt ID (`liq_…`), as `getAccount` and a pool loss name it. */
        receiptId: publicIdInputSchema("liquidationReceipt", "receiptId"),
    }),
    v.transform(
        (input) =>
            input satisfies MessageInitShape<
                typeof LendingExplorerProto.GetLiquidationReceiptRequestSchema
            >,
    ),
);

export type GetLiquidationReceiptInput = v.InferInput<typeof GetLiquidationReceiptInputSchema>;

const LiquidationTriggerSchema = v.pipe(
    v.object({
        healthFactor: v.string(),
        collateralValueUsdE18: U128DecimalSchema,
        debtValueUsdE18: U128DecimalSchema,
        prices: v.array(
            v.object({
                assetId: v.number(),
                indexPriceUsdE18: U128DecimalSchema,
                priceTime: OptionalTimestampMsSchema,
            }),
        ),
    }),
    v.transform((t) => ({
        /** Health factor when the liquidation started, a decimal string; below `"1"`. */
        healthFactor: t.healthFactor,
        collateralValueUsd: t.collateralValueUsdE18,
        debtValueUsd: t.debtValueUsdE18,
        /** The index prices the liquidation started on, by `assetId`. */
        prices: t.prices.map((p) => ({
            assetId: p.assetId,
            indexPriceUsd: p.indexPriceUsdE18,
            priceTime: p.priceTime ?? null,
        })),
    })),
);

const LiquidationSaleSchema = v.pipe(
    v.object({
        soldAssetId: v.number(),
        quantityE18: U128DecimalSchema,
        soldE18: U128DecimalSchema,
        debtAssetId: v.number(),
        proceedsFloorE18: U128DecimalSchema,
        proceedsE18: U128DecimalSchema,
        retainedAssetId: v.number(),
        retainedE18: U128DecimalSchema,
        legs: v.array(
            v.object({
                legNumber: v.number(),
                symbolId: v.number(),
                side: enumLabelSchema(LiquidationSideCodec.protoToOutput),
                outcome: enumLabelSchema(LiquidationStepOutcomeCodec.protoToOutput),
                fills: v.array(
                    v.object({
                        price: v.string(),
                        quantityE18: U128DecimalSchema,
                        filledAt: OptionalTimestampMsSchema,
                    }),
                ),
            }),
        ),
    }),
    v.transform((s) => ({
        /** Collateral asset sold. */
        soldAssetId: s.soldAssetId,
        /** Quantity the sale named. */
        qty: s.quantityE18,
        /** Quantity actually sold. */
        soldQty: s.soldE18,
        /** Debt asset the sale delivers. */
        debtAssetId: s.debtAssetId,
        /** The least the sale had to deliver in `debtAssetId` for what it sold, net of fees. */
        proceedsFloor: s.proceedsFloorE18,
        /** What it delivered in `debtAssetId`, net of fees. */
        proceeds: s.proceedsE18,
        /**
         * An `incomplete` sale's intermediate asset, which stays in the account as collateral;
         * null for every other sale.
         */
        retained:
            s.retainedAssetId === 0 ? null : { assetId: s.retainedAssetId, amount: s.retainedE18 },
        /** One order per market, in route order: one on a direct market, two through another asset. */
        legs: s.legs.map(({ fills, ...leg }) => ({
            ...leg,
            /** Oldest first. `price` is in the market's quote asset, `qty` in its base asset. */
            fills: fills.map((f) => ({
                price: f.price,
                qty: f.quantityE18,
                filledAt: f.filledAt ?? null,
            })),
        })),
    })),
);

export type LiquidationSale = v.InferOutput<typeof LiquidationSaleSchema>;

const LiquidationPoolEntries = {
    assetId: v.number(),
    poolKind: enumLabelSchema(PoolKindCodec.protoToOutput),
};

const CollateralPullSchema = v.pipe(
    v.object({
        ...LiquidationPoolEntries,
        requestedE18: U128DecimalSchema,
        receivedE18: U128DecimalSchema,
    }),
    v.transform((p) => ({
        assetId: p.assetId,
        poolKind: p.poolKind,
        requested: p.requestedE18,
        /** What the pool paid. */
        received: p.receivedE18,
    })),
);

const ClaimSaleSchema = v.pipe(
    v.object({
        claimAssetId: v.number(),
        claimPoolKind: enumLabelSchema(PoolKindCodec.protoToOutput),
        claimAmountE18: U128DecimalSchema,
        debtAssetId: v.number(),
        priceE18: U128DecimalSchema,
        buyer: enumLabelSchema(FundOwnerCodec.protoToOutput),
        inKind: v.boolean(),
        lotId: optionalPublicIdSchema("fundLot"),
    }),
    v.transform((c) => ({
        /** Asset of the pool the claim is on. */
        claimAssetId: c.claimAssetId,
        claimPoolKind: c.claimPoolKind,
        /** Value of the claim sold, in units of `claimAssetId`. */
        claimAmount: c.claimAmountE18,
        debtAssetId: c.debtAssetId,
        /** What the backstop paid, in units of `debtAssetId`; `"0"` when `inKind`. */
        price: c.priceE18,
        buyer: c.buyer,
        /** The backstop could not pay: the claim moved to the emergency fund and the debt stays. */
        inKind: c.inKind,
        /** The holding the claim became (`lot_…`). */
        lotId: c.lotId ?? null,
    })),
);

const TakeoverSchema = v.pipe(
    v.object({
        buyer: enumLabelSchema(FundOwnerCodec.protoToOutput),
        debtAssetId: v.number(),
        paidE18: U128DecimalSchema,
        items: v.array(
            v.object({
                content: v.object({
                    assetId: v.number(),
                    claimPoolKind: v.number(),
                    amountE18: U128DecimalSchema,
                }),
                inKind: v.boolean(),
                lotId: optionalPublicIdSchema("fundLot"),
            }),
        ),
    }),
    v.transform((t) => ({
        buyer: t.buyer,
        debtAssetId: t.debtAssetId,
        /** What the backstop paid, in units of `debtAssetId`. */
        paid: t.paidE18,
        items: t.items.map(({ content, inKind, lotId }) => ({
            /** Asset taken over, or the asset of the pool a claim is on. */
            assetId: content.assetId,
            /** Kind of the pool when a claim on it was taken over; null for the asset itself. */
            claimPoolKind:
                content.claimPoolKind === 0
                    ? null
                    : enumLabel(PoolKindCodec.protoToOutput, content.claimPoolKind),
            amount: content.amountE18,
            /** The backstop could not pay for it: it moved to the emergency fund instead. */
            inKind,
            /** The holding it became (`lot_…`). */
            lotId: lotId ?? null,
        })),
    })),
);

const LiquidationAmountSchema = v.pipe(
    v.object({ ...LiquidationPoolEntries, amountE18: U128DecimalSchema }),
    v.transform(({ amountE18, ...pool }) => ({ ...pool, amount: amountE18 })),
);

const LiquidationStepSchema = v.pipe(
    v.object({
        stepNumber: v.number(),
        kind: enumLabelSchema(LiquidationStepKindCodec.protoToOutput),
        outcome: enumLabelSchema(LiquidationStepOutcomeCodec.protoToOutput),
        endedAt: OptionalTimestampMsSchema,
        ordersCancelledCount: v.number(),
        sale: v.optional(LiquidationSaleSchema),
        pull: v.optional(CollateralPullSchema),
        withdrawalCancel: v.optional(v.object(LiquidationPoolEntries)),
        claimSale: v.optional(ClaimSaleSchema),
        takeover: v.optional(TakeoverSchema),
        repay: v.optional(LiquidationAmountSchema),
    }),
    v.transform((s) => ({
        /** Number of the step in the liquidation, from 1. */
        stepNumber: s.stepNumber,
        /** What the step did; the field it names below is set and the others are null. */
        kind: s.kind,
        /** How it ended. A `sale`'s legs have their own outcomes. */
        outcome: s.outcome,
        endedAt: s.endedAt ?? null,
        /** `cancel_orders`: how many open orders were canceled; 0 for every other kind. */
        ordersCanceledCount: s.ordersCancelledCount,
        /** `sale`: collateral sold on the order book. */
        sale: s.sale ?? null,
        /** `collateral_pull`: supplied collateral withdrawn from a lending pool. */
        pull: s.pull ?? null,
        /** `withdrawal_cancel`: the pool whose queued withdrawal was canceled. */
        withdrawalCancel: s.withdrawalCancel ?? null,
        /** `claim_sale`: a claim on a lending pool sold to a backstop. */
        claimSale: s.claimSale ?? null,
        /** `takeover`: what the backstop took over. */
        takeover: s.takeover ?? null,
        /** `repay`: the debt repaid. */
        repay: s.repay ?? null,
    })),
);

export type LiquidationStep = v.InferOutput<typeof LiquidationStepSchema>;

export const LiquidationReceiptSchema = v.pipe(
    v.object({
        receiptId: publicIdSchema("liquidationReceipt"),
        startedAt: OptionalTimestampMsSchema,
        endedAt: OptionalTimestampMsSchema,
        endReason: enumLabelSchema(LiquidationEndReasonCodec.protoToOutput),
        trigger: v.optional(LiquidationTriggerSchema),
        steps: v.array(LiquidationStepSchema),
        penalty: v.optional(
            v.object({
                assetId: v.number(),
                totalE18: U128DecimalSchema,
                liquidatorPartE18: U128DecimalSchema,
                fundPartE18: U128DecimalSchema,
            }),
        ),
        remainingEquityUsdE18: U128DecimalSchema,
        healthFactorAfter: v.string(),
        badDebt: v.array(
            v.object({
                assetId: v.number(),
                amountE18: U128DecimalSchema,
                absorbed: v.array(
                    v.object({
                        bearer: enumLabelSchema(LossBearerCodec.protoToOutput),
                        amountE18: U128DecimalSchema,
                    }),
                ),
                lossId: optionalPublicIdSchema("lendingLoss"),
            }),
        ),
    }),
    v.transform((r) => ({
        /** Public receipt ID (`liq_…`). The receipt names no account and no order. */
        receiptId: r.receiptId,
        /** When the liquidation started and ended, epoch ms. */
        startedAt: r.startedAt ?? null,
        endedAt: r.endedAt ?? null,
        endReason: r.endReason,
        /** The account's state when the liquidation started. */
        trigger: r.trigger ?? null,
        /** In the order they were taken. */
        steps: r.steps,
        /** The penalty charged, in units of its `assetId`, the debt asset; null when none was. */
        penalty: r.penalty
            ? {
                  assetId: r.penalty.assetId,
                  /** `liquidatorPart` plus `fundPart`. */
                  total: r.penalty.totalE18,
                  /** A price concession to the liquidator, not a transfer. */
                  liquidatorPart: r.penalty.liquidatorPartE18,
                  /** Paid from the account into the pool's emergency fund. */
                  fundPart: r.penalty.fundPartE18,
              }
            : null,
        /** The account's equity when the liquidation ended, in USD. */
        remainingEquityUsd: r.remainingEquityUsdE18,
        /** The account's health factor when the liquidation ended, a decimal string. */
        healthFactorAfter: r.healthFactorAfter,
        /** Debt the collateral did not repay, one entry per debt asset; empty when all was repaid. */
        badDebt: r.badDebt.map((d) => ({
            assetId: d.assetId,
            amount: d.amountE18,
            /** Who had taken which part when the liquidation ended. */
            absorbed: d.absorbed.map((a) => ({ bearer: a.bearer, amount: a.amountE18 })),
            /** The pool loss it joined (`lls_…`), for `getPoolLoss`; null when no loss was covered. */
            lossId: d.lossId ?? null,
        })),
    })),
);

export type LiquidationReceipt = v.InferOutput<typeof LiquidationReceiptSchema>;

export const LiquidationReceiptsPageSchema = v.object({
    receipts: v.array(LiquidationReceiptSchema),
    nextPageToken: v.optional(v.string(), ""),
});

export type LiquidationReceiptsPage = v.InferOutput<typeof LiquidationReceiptsPageSchema>;

// ---------------------------------------------------------------------------
// Lending requests and positions (LendingReadService, authenticated)
// ---------------------------------------------------------------------------

/** Default `notAfter` for supply, withdraw and cancel: 10 minutes after sending. */
export const LENDING_DEFAULT_NOT_AFTER_MS = 10 * 60 * 1000;

const LendingCommandInputSchema = v.pipe(
    v.picklist(LENDING_COMMAND_VALUES),
    v.transform((command) => LendingCommandCodec.inputToProto[command]),
);

/** Client request ID: required text, since proto3 sends `""` as unset. */
const LendingClientRequestIdInputSchema = v.pipe(
    v.string(),
    v.minLength(1, "requestId must not be empty."),
    v.check(hasNoUnpairedSurrogates, "requestId must not contain unpaired Unicode surrogates."),
);

const LendingPositionRevisionInputSchema = v.pipe(
    bigintStringInputSchema("expectedPositionRevision"),
    v.maxValue(PROTOBUF_UINT64_MAX, "expectedPositionRevision exceeds the uint64 range."),
);

const LendingAmountInputSchema = v.pipe(
    v.string(),
    v.transform((value) => toU128(positiveDecimalInputToE18("amount", value))),
);

const LendingNotAfterInputSchema = v.optional(
    LendingTimestampMsInputSchema,
    () => Date.now() + LENDING_DEFAULT_NOT_AFTER_MS,
);

export const LendingRequestTermsInputSchema = v.pipe(
    v.strictObject({
        /** Asset ID of the pool (1 to 2^29 - 1). */
        assetId: LendingAssetIdInputSchema,
        /** Pool kind. */
        poolKind: PoolKindInputSchema,
        /** The command the request carried. */
        command: LendingCommandInputSchema,
        /** Amount as sent, a decimal string in units of the asset; omit when `all` was sent. */
        amount: v.optional(LendingAmountInputSchema),
        /** `true` for a withdrawal of everything the position held free, or a repay of the whole debt. */
        all: v.optional(v.literal(true)),
        /** The request's `notAfter` as sent, epoch ms. */
        notAfter: LendingTimestampMsInputSchema,
        /** The withdrawal's `expectedPositionRevision` as sent, if any. */
        expectedPositionRevision: v.optional(LendingPositionRevisionInputSchema),
    }),
    v.transform(
        ({ amount, all, notAfter, expectedPositionRevision, ...rest }) =>
            ({
                ...rest,
                ...(amount !== undefined ? { amountE18: amount } : {}),
                all: all ?? false,
                notAfter: msToTimestamp(notAfter),
                ...(expectedPositionRevision !== undefined ? { expectedPositionRevision } : {}),
            }) satisfies MessageInitShape<typeof LendingReadProto.LendingRequestTermsSchema>,
    ),
);

export type LendingRequestTermsInput = v.InferInput<typeof LendingRequestTermsInputSchema>;

export const GetLendingRequestInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        /** Public ID (`lrq_…`) from the command's answer: exact within the account. */
        lendingRequestId: v.optional(publicIdInputSchema("lendingRequest", "lendingRequestId")),
        /** The client `requestId`, for a request whose answer was lost. */
        requestId: v.optional(LendingClientRequestIdInputSchema),
        /**
         * With `requestId`: the terms the request was sent with, `notAfter` included. Needed to tell
         * it from another request under the same `requestId`; `no_effect` is answered only with them.
         */
        terms: v.optional(LendingRequestTermsInputSchema),
    }),
    v.check(
        ({ lendingRequestId, requestId }) =>
            (lendingRequestId === undefined) !== (requestId === undefined),
        "Provide exactly one of lendingRequestId and requestId.",
    ),
    v.check(
        ({ lendingRequestId, terms }) => lendingRequestId === undefined || terms === undefined,
        "terms are only used with requestId.",
    ),
    v.transform(({ account, lendingRequestId, requestId, terms }) => {
        const subaccountId = accountScopeToSubaccountId(account);
        return {
            ...(subaccountId !== undefined ? { subaccountId } : {}),
            target:
                lendingRequestId !== undefined
                    ? { case: "lendingRequestId" as const, value: lendingRequestId }
                    : { case: "requestId" as const, value: requestId as string },
            ...(terms !== undefined ? { terms } : {}),
        } satisfies MessageInitShape<typeof LendingReadProto.GetLendingRequestRequestSchema>;
    }),
);

export type GetLendingRequestInput = v.InferInput<typeof GetLendingRequestInputSchema>;

export const ListLendingRequestsInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        /** Maximum number of requests to return (omit for 50; max 200). */
        limit: v.optional(
            v.pipe(
                v.number(),
                v.integer(),
                v.minValue(1, "limit must be between 1 and 200."),
                v.maxValue(200, "limit must be between 1 and 200."),
            ),
        ),
        /** Opaque keyset cursor from a previous `nextPageToken`; omit for the first page. */
        pageToken: LendingPageTokenInputSchema,
    }),
    v.transform(({ account, limit, pageToken }) => {
        const subaccountId = accountScopeToSubaccountId(account);
        return {
            ...(subaccountId !== undefined ? { subaccountId } : {}),
            ...(limit !== undefined ? { limit } : {}),
            pageToken,
        } satisfies MessageInitShape<typeof LendingReadProto.ListLendingRequestsRequestSchema>;
    }),
);

export type ListLendingRequestsInput = v.InferInput<typeof ListLendingRequestsInputSchema>;

export const GetLendingAccountInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
    }),
    v.transform(
        ({ account }): MessageInitShape<typeof LendingReadProto.GetLendingAccountRequestSchema> => {
            const subaccountId = accountScopeToSubaccountId(account);
            return subaccountId !== undefined ? { subaccountId } : {};
        },
    ),
);

export type GetLendingAccountInput = v.InferInput<typeof GetLendingAccountInputSchema>;

/** Maps an enum that is unset (0) to null, otherwise to its label. */
function optionalEnumLabelSchema<TOutput>(mapping: Readonly<Partial<Record<number, TOutput>>>) {
    return v.pipe(
        v.number(),
        v.transform((value) => (value === 0 ? null : enumLabel(mapping, value))),
    );
}

export const LendingRequestTermsSchema = v.pipe(
    v.object({
        assetId: v.number(),
        poolKind: enumLabelSchema(PoolKindCodec.protoToOutput),
        command: enumLabelSchema(LendingCommandCodec.protoToOutput),
        amountE18: OptionalU128DecimalNullSchema,
        all: v.boolean(),
        notAfter: OptionalTimestampMsSchema,
        expectedPositionRevision: OptionalBigIntStringSchema,
    }),
    v.transform((t) => ({
        assetId: t.assetId,
        poolKind: t.poolKind,
        command: t.command,
        /** Amount as sent, a decimal string; null for a withdrawal or a repay of everything. */
        amount: t.amountE18 ?? null,
        all: t.all,
        notAfter: t.notAfter ?? null,
        /** The withdrawal's expected position revision as a uint64 decimal string; null when none. */
        expectedPositionRevision: t.expectedPositionRevision ?? null,
    })),
);

export type LendingRequestTerms = v.InferOutput<typeof LendingRequestTermsSchema>;

export const LendingRequestSchema = v.pipe(
    v.object({
        lendingRequestId: publicIdSchema("lendingRequest"),
        terms: v.optional(LendingRequestTermsSchema),
        admittedAt: OptionalTimestampMsSchema,
        result: enumLabelSchema(LendingRequestResultCodec.protoToOutput),
        settledE18: OptionalU128DecimalNullSchema,
        poolRefusal: optionalEnumLabelSchema(PoolRefusalCodec.protoToOutput),
        coveredUntil: OptionalTimestampMsSchema,
        withdrawalQueue: v.optional(v.object({ withdrawalsAhead: OptionalBigIntStringSchema })),
    }),
    v.transform((r) => ({
        /** Public request ID (`lrq_…`), unique within its account only. */
        lendingRequestId: r.lendingRequestId,
        terms: r.terms ?? null,
        admittedAt: r.admittedAt ?? null,
        /**
         * `pending` and `queued` are not finished. `pool_refused` is final: nothing moved, so the
         * intent may be sent again under a new `requestId`.
         */
        result: r.result,
        /**
         * What the request has booked (supply), paid (withdrawal) or taken (repay) so far, as a
         * decimal; null when none. What the account still owes after a repay is in `getAccount`.
         */
        settled: r.settledE18 ?? null,
        /**
         * Why the pool refused, with `result: "pool_refused"`; null otherwise. `"unspecified"` is a
         * refusal this SDK cannot name: `result` alone decides that the request is over.
         */
        poolRefusal: r.poolRefusal,
        /** Time up to which every cancel of this withdrawal is in the result, epoch ms; null when unknown. */
        coveredUntil: r.coveredUntil ?? null,
        /** Present while the withdrawal waits in the pool's queue; null otherwise. */
        withdrawalQueue: r.withdrawalQueue
            ? {
                  /** Withdrawals ahead when read, a uint64 decimal string (`"0"` is first); null when unknown. */
                  withdrawalsAhead: r.withdrawalQueue.withdrawalsAhead ?? null,
              }
            : null,
    })),
);

export type LendingRequest = v.InferOutput<typeof LendingRequestSchema>;

export const LendingRequestLookupSchema = v.pipe(
    v.object({
        answer: enumLabelSchema(LendingRequestAnswerCodec.protoToOutput),
        request: v.optional(LendingRequestSchema),
        unresolvedReason: optionalEnumLabelSchema(LendingUnresolvedReasonCodec.protoToOutput),
        admissions: v.optional(v.array(publicIdSchema("lendingRequest")), []),
    }),
    v.transform((lookup) => ({
        /**
         * `admitted`: `request` holds it. `no_effect`: never taken, send the intent again as a new
         * request. `unresolved`: not proved yet, so never send the intent under a new `requestId`.
         */
        answer: lookup.answer,
        request: lookup.request ?? null,
        /** Why the answer is `unresolved`; null otherwise. */
        unresolvedReason: lookup.unresolvedReason,
        /** With `request_id_reused`: every request taken under the `requestId` (`lrq_…`), oldest first. */
        admissions: lookup.admissions,
    })),
);

export type LendingRequestLookup = v.InferOutput<typeof LendingRequestLookupSchema>;

export const LendingRequestsPageSchema = v.object({
    requests: v.optional(v.array(LendingRequestSchema), []),
    nextPageToken: v.optional(v.string(), ""),
});

export type LendingRequestsPage = v.InferOutput<typeof LendingRequestsPageSchema>;

export const LendingPositionSchema = v.pipe(
    v.object({
        assetId: v.number(),
        poolKind: enumLabelSchema(PoolKindCodec.protoToOutput),
        suppliedE18: U128DecimalSchema,
        suppliedPrincipalE18: U128DecimalSchema,
        suppliedInterestE18: U128DecimalSchema,
        supplyShares: v.optional(U128Schema, { hi: 0n, lo: 0n }),
        borrowedE18: U128DecimalSchema,
        borrowedUnbookedE18: U128DecimalSchema,
        poolVersion: v.string(),
    }),
    v.transform((p) => ({
        assetId: p.assetId,
        poolKind: p.poolKind,
        /** What the account can claim now, less any loss share: `suppliedPrincipal` plus `suppliedInterest`. */
        supplied: p.suppliedE18,
        /** Supplied and not withdrawn. */
        suppliedPrincipal: p.suppliedPrincipalE18,
        suppliedInterest: p.suppliedInterestE18,
        /** Supply shares held, a decimal string of whole shares. */
        supplyShares: fromU128(p.supplyShares).toString(),
        /** What the account owes the pool now, interest charged to date included. */
        borrowed: p.borrowedE18,
        /** The part of `borrowed` that fills have drawn and the pool has not booked yet. */
        borrowedUnbooked: p.borrowedUnbookedE18,
        /** The pool's `version` this row was valued on; compare for equality only. Differs from the pool's own while the pool is `disabled`. */
        poolVersion: p.poolVersion,
    })),
);

export type LendingPosition = v.InferOutput<typeof LendingPositionSchema>;

export const LendingAccountHealthSchema = v.object({
    /**
     * What the account holds, at maintenance thresholds, divided by what it owes. A liquidation can
     * start only when it is below `"1"`. A decimal string rounded down: compare it as a decimal.
     */
    healthFactor: v.string(),
    /** When `healthFactor` was valued, epoch ms; can be older than the answer. */
    valuedAt: TimestampMsSchema,
});

export type LendingAccountHealth = v.InferOutput<typeof LendingAccountHealthSchema>;

export const LendingAccountLiquidationSchema = v.pipe(
    v.object({
        receiptId: optionalPublicIdSchema("liquidationReceipt"),
        startedAt: OptionalTimestampMsSchema,
        endedAt: OptionalTimestampMsSchema,
        endReason: enumLabelSchema(LiquidationEndReasonCodec.protoToOutput),
    }),
    v.transform((l) => ({
        /**
         * Public ID (`liq_…`) of the liquidation's receipt; null in an open liquidation's first
         * moments, until its receipt is recorded, and while receipts cannot be read.
         */
        receiptId: l.receiptId ?? null,
        /** When it started, epoch ms. */
        startedAt: l.startedAt ?? null,
        /** When it ended, epoch ms; null means it is still open, whatever `endReason` says. */
        endedAt: l.endedAt ?? null,
        /** Why it ended; `unspecified` while it is open, and for a reason the API does not name. */
        endReason: l.endReason,
    })),
);

export type LendingAccountLiquidation = v.InferOutput<typeof LendingAccountLiquidationSchema>;

export const LendingAccountSchema = v.pipe(
    v.object({
        version: v.string(),
        positions: v.optional(v.array(LendingPositionSchema), []),
        healthStatus: enumLabelSchema(LendingHealthStatusCodec.protoToOutput),
        health: v.optional(LendingAccountHealthSchema),
        liquidationStatus: enumLabelSchema(LiquidationStatusCodec.protoToOutput),
        liquidation: v.optional(LendingAccountLiquidationSchema),
        lastLiquidation: v.optional(LendingAccountLiquidationSchema),
    }),
    v.transform((account) => ({
        /**
         * Opaque version of the figures. Two answers with the same version carry the same figures;
         * compare for equality only, never for order.
         */
        version: account.version,
        /** Every pool the account has supplied to or borrowed from, by asset ID then pool kind. */
        positions: account.positions,
        /**
         * Whether `health` has a figure: only `valued` does. `price_unavailable` and
         * `health_unavailable` are transient: read again after a second, and never treat them as a
         * health factor of zero.
         */
        healthStatus: account.healthStatus,
        /** The account's margin health with `healthStatus: "valued"`; null otherwise. */
        health: account.health ?? null,
        /**
         * Whether a liquidation of the account is open. Only `not_liquidating` says that none is:
         * `liquidation_unavailable` and `unspecified` mean it is not known, so read again after a
         * second.
         */
        liquidationStatus: account.liquidationStatus,
        /** The open liquidation, with `liquidationStatus: "liquidating"`; null otherwise. */
        liquidation: account.liquidation ?? null,
        /**
         * The account's last liquidation that has ended; null when none has, and while receipts
         * cannot be read, whatever `liquidationStatus` says.
         */
        lastLiquidation: account.lastLiquidation ?? null,
    })),
);

export type LendingAccount = v.InferOutput<typeof LendingAccountSchema>;

// ---------------------------------------------------------------------------
// LendingService (supply, withdraw, cancel, repay) inputs & outputs
// ---------------------------------------------------------------------------

const LendingCommandRetryEntries = {
    /**
     * Client ID of this request (1 to 64 characters); generated when omitted. Never reuse one for
     * another request. To resend after an unknown outcome, pass the same `requestId` and
     * `notAfter` with identical terms, so supply both yourself whenever you may resend.
     */
    requestId: v.optional(LendingClientRequestIdInputSchema),
    /**
     * Deadline, epoch ms, inclusive; at most 15 minutes after the request is taken. Defaults to
     * 10 minutes after sending.
     */
    notAfter: LendingNotAfterInputSchema,
};

export const SupplyLendingInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        /** Asset ID of the pool (1 to 2^29 - 1). */
        assetId: LendingAssetIdInputSchema,
        /** Pool kind. */
        poolKind: PoolKindInputSchema,
        /**
         * Amount to supply from the free balance, a positive decimal string in units of the asset:
         * at least the pool's `minSupply`, with at most its `amountDecimals` decimal places.
         */
        amount: LendingAmountInputSchema,
        ...LendingCommandRetryEntries,
    }),
    v.transform(({ account, amount, requestId, notAfter, ...rest }) => {
        const subaccountId = accountScopeToSubaccountId(account);
        return {
            ...(subaccountId !== undefined ? { subaccountId } : {}),
            ...rest,
            amountE18: amount,
            requestId: requestId ?? createMutationRequestId(),
            notAfter: msToTimestamp(notAfter),
        } satisfies MessageInitShape<typeof LendingServiceProto.SupplyRequestSchema>;
    }),
);

export type SupplyLendingInput = v.InferInput<typeof SupplyLendingInputSchema>;

export const WithdrawLendingInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        /** Asset ID of the pool (1 to 2^29 - 1). */
        assetId: LendingAssetIdInputSchema,
        /** Pool kind. */
        poolKind: PoolKindInputSchema,
        /**
         * Amount to withdraw, a positive decimal string in units of the asset with at most the
         * pool's `amountDecimals` decimal places. Exclusive with `all`.
         */
        amount: v.optional(LendingAmountInputSchema),
        /** `true` to withdraw everything the position holds free. Exclusive with `amount`. */
        all: v.optional(v.literal(true)),
        /**
         * Withdraw only at this position revision, a uint64 decimal string; omit to withdraw at any.
         * Today only a `POSITION_CHANGED` refusal (`detail.currentPositionRevision`) supplies one.
         */
        expectedPositionRevision: v.optional(LendingPositionRevisionInputSchema),
        ...LendingCommandRetryEntries,
    }),
    v.check(
        ({ amount, all }) => (amount === undefined) !== (all === undefined),
        "Provide exactly one of amount and all.",
    ),
    v.transform(
        ({ account, amount, all, requestId, notAfter, expectedPositionRevision, ...rest }) => {
            const subaccountId = accountScopeToSubaccountId(account);
            return {
                ...(subaccountId !== undefined ? { subaccountId } : {}),
                ...rest,
                amount:
                    amount !== undefined
                        ? { case: "amountE18" as const, value: amount }
                        : { case: "all" as const, value: all === true },
                requestId: requestId ?? createMutationRequestId(),
                notAfter: msToTimestamp(notAfter),
                ...(expectedPositionRevision !== undefined ? { expectedPositionRevision } : {}),
            } satisfies MessageInitShape<typeof LendingServiceProto.WithdrawRequestSchema>;
        },
    ),
);

export type WithdrawLendingInput = v.InferInput<typeof WithdrawLendingInputSchema>;

export const RepayLendingInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        /** Asset ID of the pool (1 to 2^29 - 1). */
        assetId: LendingAssetIdInputSchema,
        /** Pool kind. */
        poolKind: PoolKindInputSchema,
        /**
         * Most to repay, a positive decimal string in units of the asset with at most the pool's
         * `amountDecimals` decimal places; the pool takes what is owed, interest first, and returns
         * the rest to the free balance. Exclusive with `all`.
         */
        amount: v.optional(LendingAmountInputSchema),
        /** `true` to repay the whole debt to the pool, or be refused. Exclusive with `amount`. */
        all: v.optional(v.literal(true)),
        ...LendingCommandRetryEntries,
    }),
    v.check(
        ({ amount, all }) => (amount === undefined) !== (all === undefined),
        "Provide exactly one of amount and all.",
    ),
    v.transform(({ account, amount, all, requestId, notAfter, ...rest }) => {
        const subaccountId = accountScopeToSubaccountId(account);
        return {
            ...(subaccountId !== undefined ? { subaccountId } : {}),
            ...rest,
            amount:
                amount !== undefined
                    ? { case: "amountE18" as const, value: amount }
                    : { case: "all" as const, value: all === true },
            requestId: requestId ?? createMutationRequestId(),
            notAfter: msToTimestamp(notAfter),
        } satisfies MessageInitShape<typeof LendingServiceProto.RepayRequestSchema>;
    }),
);

export type RepayLendingInput = v.InferInput<typeof RepayLendingInputSchema>;

export const CancelLendingWithdrawalInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        /** Public ID (`lrq_…`) of the withdrawal, from `withdraw` or a request read. */
        lendingRequestId: publicIdInputSchema("lendingRequest", "lendingRequestId"),
        /** Deadline of this cancel, epoch ms; defaults to 10 minutes after sending. */
        notAfter: LendingNotAfterInputSchema,
    }),
    v.transform(({ account, lendingRequestId, notAfter }) => {
        const subaccountId = accountScopeToSubaccountId(account);
        return {
            ...(subaccountId !== undefined ? { subaccountId } : {}),
            lendingRequestId,
            notAfter: msToTimestamp(notAfter),
        } satisfies MessageInitShape<typeof LendingServiceProto.CancelWithdrawalRequestSchema>;
    }),
);

export type CancelLendingWithdrawalInput = v.InferInput<typeof CancelLendingWithdrawalInputSchema>;

export const LendingCommandResultSchema = v.pipe(
    v.object({
        lendingRequestId: publicIdSchema("lendingRequest"),
        admittedAt: OptionalTimestampMsSchema,
    }),
    v.transform((r) => ({
        /** Public request ID (`lrq_…`): read the outcome with `getRequest`, naming the same account. */
        lendingRequestId: r.lendingRequestId,
        admittedAt: r.admittedAt ?? null,
    })),
);

export type LendingCommandResult = v.InferOutput<typeof LendingCommandResultSchema>;

export { LIQUIDATION_END_REASON_VALUES };
