import type { MessageInitShape } from "@bufbuild/protobuf";
import * as v from "valibot";
import * as LendingProto from "../../gen/lending/v1/lending_pb.js";
import type * as LendingReadProto from "../../gen/lending/v1/lending_read_pb.js";
import type * as LendingSettingsProto from "../../gen/lending/v1/lending_settings_pb.js";
import type * as LendingExplorerProto from "../../gen/lending/v1/lending_explorer_pb.js";
import {
    AccountScopeInputEntries,
    accountScopeToSubaccountId,
} from "../../shared/account-scope.js";
import {
    decimalInputToE18,
    E18_SCALE,
    scaledToDecimalOutput,
} from "../../shared/decimal-surface.js";
import { enumLabel, enumLabelSchema } from "../../shared/proto-enum-codec.js";
import {
    BigIntStringSchema,
    bigintStringInputSchema,
    OptionalTimestampMsSchema,
    optionalPublicIdSchema,
    publicIdInputSchema,
    publicIdSchema,
    U128Schema,
} from "../../shared/schemas.js";
import { PROTOBUF_TIMESTAMP_MAX_MS, PROTOBUF_UINT64_MAX } from "../../shared/wire-bounds.js";
import { buildProtoPatch, defineProtoPatchFields } from "../../utils/proto-patch.js";
import { msToTimestamp } from "../../utils/timestamp.js";
import { fromU128, toU128 } from "../../utils/u128.js";
import {
    CutKindCodec,
    FILL_SIDE_VALUES,
    FillSideCodec,
    FUND_ENTRY_KIND_VALUES,
    FUND_OWNER_VALUES,
    FundEntryKindCodec,
    FundOwnerCodec,
    LIQUIDATION_END_REASON_VALUES,
    LIQUIDATION_STEP_KIND_VALUES,
    LIQUIDATION_STEP_OUTCOME_VALUES,
    LiquidationEndReasonCodec,
    LiquidationStepKindCodec,
    LiquidationStepOutcomeCodec,
    LOT_STATE_VALUES,
    LossBearerCodec,
    LossStatusCodec,
    LotStateCodec,
    OPEN_ORDER_PRIORITY_VALUES,
    OpenOrderPriorityCodec,
    POOL_KIND_VALUES,
    PoolKindCodec,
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

function optionalAssetIdFilterSchema(fieldName: string) {
    return v.optional(
        v.pipe(
            v.number(),
            v.integer(),
            v.minValue(0, `${fieldName} must be an integer between 0 and ${LENDING_MAX_ASSET_ID}.`),
            v.maxValue(
                LENDING_MAX_ASSET_ID,
                `${fieldName} must be an integer between 0 and ${LENDING_MAX_ASSET_ID}.`,
            ),
        ),
        0,
    );
}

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

const OptionalFundOwnerInputSchema = v.optional(
    v.pipe(
        v.picklist(FUND_OWNER_VALUES),
        v.transform((owner) => FundOwnerCodec.inputToProto[owner]),
    ),
);

const OptionalFundEntryKindInputSchema = v.optional(
    v.pipe(
        v.picklist(FUND_ENTRY_KIND_VALUES),
        v.transform((kind) => FundEntryKindCodec.inputToProto[kind]),
    ),
);

const OptionalLotStateInputSchema = v.optional(
    v.pipe(
        v.picklist(LOT_STATE_VALUES),
        v.transform((state) => LotStateCodec.inputToProto[state]),
    ),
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

const OptionalPoolKindClaimSchema = v.pipe(
    v.number(),
    v.transform((value) =>
        value === LendingProto.PoolKind.POOL_KIND_UNSPECIFIED
            ? null
            : enumLabel(PoolKindCodec.protoToOutput, value),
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

export const PoolRecordPositionSchema = v.object({
    /** Epoch of the pool's record as a uint64 decimal string. */
    epoch: BigIntStringSchema,
    /** Sequence within the epoch as a uint64 decimal string. */
    sequence: BigIntStringSchema,
});

export type PoolRecordPosition = v.InferOutput<typeof PoolRecordPositionSchema>;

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
        position: v.optional(PoolRecordPositionSchema),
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
        position: p.position ?? null,
    })),
);

export type LendingPool = v.InferOutput<typeof LendingPoolSchema>;

export const ListLendingPoolsResultSchema = v.object({
    pools: v.optional(v.array(LendingPoolSchema), []),
});

export const RatePointSchema = v.pipe(
    v.object({
        startTime: OptionalTimestampMsSchema,
        borrowAprPercent: v.string(),
        utilizationPercent: v.string(),
        suppliedE18: U128DecimalSchema,
        borrowedE18: U128DecimalSchema,
    }),
    v.transform((point) => ({
        startTime: point.startTime ?? null,
        borrowAprPercent: point.borrowAprPercent,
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
        /** Default max borrow APR in percent (`"0"` to `"9999.9999999"`, up to 7 decimal places). */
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

export const ListEmergencyFundEntriesInputSchema = v.pipe(
    v.strictObject({
        /** Asset ID of the pool (1 to 2^29 - 1). */
        assetId: LendingAssetIdInputSchema,
        /** Pool kind. */
        poolKind: PoolKindInputSchema,
        /** Filter to one entry kind; omit for every kind. */
        kind: OptionalFundEntryKindInputSchema,
        /** Filter to one backstop owner; omit for both. */
        owner: OptionalFundOwnerInputSchema,
        /** Only entries committed at or after this epoch ms. */
        startTime: v.optional(LendingTimestampMsInputSchema),
        /** Only entries committed before this epoch ms; must be after `startTime` when both are set. */
        endTime: v.optional(LendingTimestampMsInputSchema),
        /** Maximum number of entries to return (0 or omitted uses 100; max 500). */
        limit: ExplorerLimitInputSchema,
        /** Opaque keyset cursor from a previous `nextPageToken`; omit for the first page. */
        pageToken: LendingPageTokenInputSchema,
    }),
    v.check(
        ({ startTime, endTime }) =>
            startTime === undefined || endTime === undefined || endTime > startTime,
        "endTime must be after startTime.",
    ),
    v.transform(
        ({ kind, owner, startTime, endTime, ...rest }) =>
            ({
                ...rest,
                ...(kind !== undefined ? { kind } : {}),
                ...(owner !== undefined ? { owner } : {}),
                ...(startTime !== undefined ? { startTime: msToTimestamp(startTime) } : {}),
                ...(endTime !== undefined ? { endTime: msToTimestamp(endTime) } : {}),
            }) satisfies MessageInitShape<
                typeof LendingExplorerProto.ListEmergencyFundEntriesRequestSchema
            >,
    ),
);

export type ListEmergencyFundEntriesInput = v.InferInput<
    typeof ListEmergencyFundEntriesInputSchema
>;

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

export const ListFundHoldingsInputSchema = v.pipe(
    v.strictObject({
        /** Filter to holdings from this debt asset's pool (1 to 2^29 - 1, or 0/omit for all). */
        debtAssetId: optionalAssetIdFilterSchema("debtAssetId"),
        /** Filter to one owner; omit for both. */
        owner: OptionalFundOwnerInputSchema,
        /** Filter to one lot state; omit for every state. */
        state: OptionalLotStateInputSchema,
        /** Maximum number of holdings to return (0 or omitted uses 100; max 500). */
        limit: ExplorerLimitInputSchema,
        /** Opaque keyset cursor from a previous `nextPageToken`; omit for the first page. */
        pageToken: LendingPageTokenInputSchema,
    }),
    v.transform(
        ({ owner, state, ...rest }) =>
            ({
                ...rest,
                ...(owner !== undefined ? { owner } : {}),
                ...(state !== undefined ? { state } : {}),
            }) satisfies MessageInitShape<
                typeof LendingExplorerProto.ListFundHoldingsRequestSchema
            >,
    ),
);

export type ListFundHoldingsInput = v.InferInput<typeof ListFundHoldingsInputSchema>;

export const GetFundLotInputSchema = v.pipe(
    v.strictObject({
        /** Public fund lot ID (`lot_…`). */
        lotId: publicIdInputSchema("fundLot", "lotId"),
    }),
    v.transform(
        (input) =>
            input satisfies MessageInitShape<typeof LendingExplorerProto.GetFundLotRequestSchema>,
    ),
);

export type GetFundLotInput = v.InferInput<typeof GetFundLotInputSchema>;

export const ListLiquidationReceiptsInputSchema = v.pipe(
    v.strictObject({
        /** Filter to liquidations where this asset was collateral or debt (1 to 2^29 - 1, or 0/omit for all). */
        assetId: optionalAssetIdFilterSchema("assetId"),
        /** Only liquidations that ended at or after this epoch ms. */
        startTime: v.optional(LendingTimestampMsInputSchema),
        /** Only liquidations that ended before this epoch ms; must be after `startTime` when both are set. */
        endTime: v.optional(LendingTimestampMsInputSchema),
        /** Maximum number of receipts to return (0 or omitted uses 100; max 500). */
        limit: ExplorerLimitInputSchema,
        /** Opaque keyset cursor from a previous `nextPageToken`; omit for the first page. */
        pageToken: LendingPageTokenInputSchema,
    }),
    v.check(
        ({ startTime, endTime }) =>
            startTime === undefined || endTime === undefined || endTime > startTime,
        "endTime must be after startTime.",
    ),
    v.transform(
        ({ startTime, endTime, ...rest }) =>
            ({
                ...rest,
                ...(startTime !== undefined ? { startTime: msToTimestamp(startTime) } : {}),
                ...(endTime !== undefined ? { endTime: msToTimestamp(endTime) } : {}),
            }) satisfies MessageInitShape<
                typeof LendingExplorerProto.ListLiquidationReceiptsRequestSchema
            >,
    ),
);

export type ListLiquidationReceiptsInput = v.InferInput<typeof ListLiquidationReceiptsInputSchema>;

export const GetLiquidationReceiptInputSchema = v.pipe(
    v.strictObject({
        /** Public liquidation receipt ID (`liq_…`). */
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
        position: v.optional(PoolRecordPositionSchema),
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
        position: fund.position ?? null,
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

export const FundEntrySchema = v.pipe(
    v.object({
        assetId: v.number(),
        poolKind: enumLabelSchema(PoolKindCodec.protoToOutput),
        kind: enumLabelSchema(FundEntryKindCodec.protoToOutput),
        owner: enumLabelSchema(FundOwnerCodec.protoToOutput),
        amountE18: U128DecimalSchema,
        balanceAfterE18: U128DecimalSchema,
        committedAt: OptionalTimestampMsSchema,
        receiptId: optionalPublicIdSchema("liquidationReceipt"),
        lossId: optionalPublicIdSchema("lendingLoss"),
        lotId: optionalPublicIdSchema("fundLot"),
    }),
    v.transform((entry) => ({
        assetId: entry.assetId,
        poolKind: entry.poolKind,
        kind: entry.kind,
        owner: entry.owner,
        amount: entry.amountE18,
        balanceAfter: entry.balanceAfterE18,
        committedAt: entry.committedAt ?? null,
        receiptId: entry.receiptId ?? null,
        lossId: entry.lossId ?? null,
        lotId: entry.lotId ?? null,
    })),
);

export type FundEntry = v.InferOutput<typeof FundEntrySchema>;

export const EmergencyFundEntriesPageSchema = v.object({
    entries: v.optional(v.array(FundEntrySchema), []),
    nextPageToken: v.optional(v.string(), ""),
});

export type EmergencyFundEntriesPage = v.InferOutput<typeof EmergencyFundEntriesPageSchema>;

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

export const LotContentSchema = v.pipe(
    v.object({
        assetId: v.number(),
        claimPoolKind: OptionalPoolKindClaimSchema,
        amountE18: U128DecimalSchema,
    }),
    v.transform((content) => ({
        assetId: content.assetId,
        /** Pool kind when the holding is a claim on a pool; null when holding the asset itself. */
        claimPoolKind: content.claimPoolKind,
        amount: content.amountE18,
    })),
);

export type LotContent = v.InferOutput<typeof LotContentSchema>;

export const FundLotSchema = v.pipe(
    v.object({
        lotId: publicIdSchema("fundLot"),
        owner: enumLabelSchema(FundOwnerCodec.protoToOutput),
        debtAssetId: v.number(),
        openedAt: OptionalTimestampMsSchema,
        receiptId: publicIdSchema("liquidationReceipt"),
        content: v.optional(LotContentSchema),
        considerationE18: U128DecimalSchema,
        recoveredE18: U128DecimalSchema,
        parentLotId: optionalPublicIdSchema("fundLot"),
        state: enumLabelSchema(LotStateCodec.protoToOutput),
    }),
    v.transform((lot) => ({
        lotId: lot.lotId,
        owner: lot.owner,
        debtAssetId: lot.debtAssetId,
        openedAt: lot.openedAt ?? null,
        receiptId: lot.receiptId,
        content: lot.content ?? null,
        consideration: lot.considerationE18,
        recovered: lot.recoveredE18,
        parentLotId: lot.parentLotId ?? null,
        state: lot.state,
    })),
);

export type FundLot = v.InferOutput<typeof FundLotSchema>;

export const FundHoldingsPageSchema = v.object({
    lots: v.optional(v.array(FundLotSchema), []),
    nextPageToken: v.optional(v.string(), ""),
});

export type FundHoldingsPage = v.InferOutput<typeof FundHoldingsPageSchema>;

export const TriggerPriceSchema = v.pipe(
    v.object({
        assetId: v.number(),
        indexPriceUsdE18: U128DecimalSchema,
        priceTime: OptionalTimestampMsSchema,
    }),
    v.transform((p) => ({
        assetId: p.assetId,
        indexPriceUsd: p.indexPriceUsdE18,
        priceTime: p.priceTime ?? null,
    })),
);

export type TriggerPrice = v.InferOutput<typeof TriggerPriceSchema>;

export const LiquidationTriggerSchema = v.pipe(
    v.object({
        healthFactor: v.string(),
        collateralValueUsdE18: U128DecimalSchema,
        debtValueUsdE18: U128DecimalSchema,
        prices: v.optional(v.array(TriggerPriceSchema), []),
    }),
    v.transform((t) => ({
        healthFactor: t.healthFactor,
        collateralValueUsd: t.collateralValueUsdE18,
        debtValueUsd: t.debtValueUsdE18,
        prices: t.prices,
    })),
);

export type LiquidationTrigger = v.InferOutput<typeof LiquidationTriggerSchema>;

export const LiquidationFillSchema = v.pipe(
    v.object({
        price: v.string(),
        quantityE18: U128DecimalSchema,
        filledAt: OptionalTimestampMsSchema,
    }),
    v.transform((f) => ({
        price: f.price,
        quantity: f.quantityE18,
        filledAt: f.filledAt ?? null,
    })),
);

export type LiquidationFill = v.InferOutput<typeof LiquidationFillSchema>;

export const SaleLegSchema = v.object({
    legNumber: v.number(),
    symbolId: v.number(),
    side: enumLabelSchema(FillSideCodec.protoToOutput),
    outcome: enumLabelSchema(LiquidationStepOutcomeCodec.protoToOutput),
    fills: v.optional(v.array(LiquidationFillSchema), []),
});

export type SaleLeg = v.InferOutput<typeof SaleLegSchema>;

export const LiquidationSaleSchema = v.pipe(
    v.object({
        soldAssetId: v.number(),
        quantityE18: U128DecimalSchema,
        soldE18: U128DecimalSchema,
        debtAssetId: v.number(),
        proceedsFloorE18: U128DecimalSchema,
        proceedsE18: U128DecimalSchema,
        retainedAssetId: v.number(),
        retainedE18: U128DecimalSchema,
        legs: v.optional(v.array(SaleLegSchema), []),
    }),
    v.transform((s) => ({
        soldAssetId: s.soldAssetId,
        quantity: s.quantityE18,
        sold: s.soldE18,
        debtAssetId: s.debtAssetId,
        proceedsFloor: s.proceedsFloorE18,
        proceeds: s.proceedsE18,
        retainedAssetId: s.retainedAssetId,
        retained: s.retainedE18,
        legs: s.legs,
    })),
);

export type LiquidationSale = v.InferOutput<typeof LiquidationSaleSchema>;

export const CollateralPullSchema = v.pipe(
    v.object({
        assetId: v.number(),
        poolKind: enumLabelSchema(PoolKindCodec.protoToOutput),
        requestedE18: U128DecimalSchema,
        receivedE18: U128DecimalSchema,
    }),
    v.transform((p) => ({
        assetId: p.assetId,
        poolKind: p.poolKind,
        requested: p.requestedE18,
        received: p.receivedE18,
    })),
);

export type CollateralPull = v.InferOutput<typeof CollateralPullSchema>;

export const WithdrawalCancelSchema = v.object({
    assetId: v.number(),
    poolKind: enumLabelSchema(PoolKindCodec.protoToOutput),
});

export type WithdrawalCancel = v.InferOutput<typeof WithdrawalCancelSchema>;

export const ClaimSaleSchema = v.pipe(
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
        claimAssetId: c.claimAssetId,
        claimPoolKind: c.claimPoolKind,
        claimAmount: c.claimAmountE18,
        debtAssetId: c.debtAssetId,
        price: c.priceE18,
        buyer: c.buyer,
        inKind: c.inKind,
        lotId: c.lotId ?? null,
    })),
);

export type ClaimSale = v.InferOutput<typeof ClaimSaleSchema>;

export const TakeoverItemSchema = v.pipe(
    v.object({
        content: v.optional(LotContentSchema),
        inKind: v.boolean(),
        lotId: optionalPublicIdSchema("fundLot"),
    }),
    v.transform((item) => ({
        content: item.content ?? null,
        inKind: item.inKind,
        lotId: item.lotId ?? null,
    })),
);

export type TakeoverItem = v.InferOutput<typeof TakeoverItemSchema>;

export const TakeoverSchema = v.pipe(
    v.object({
        buyer: enumLabelSchema(FundOwnerCodec.protoToOutput),
        debtAssetId: v.number(),
        paidE18: U128DecimalSchema,
        items: v.optional(v.array(TakeoverItemSchema), []),
    }),
    v.transform((t) => ({
        buyer: t.buyer,
        debtAssetId: t.debtAssetId,
        paid: t.paidE18,
        items: t.items,
    })),
);

export type Takeover = v.InferOutput<typeof TakeoverSchema>;

export const RepaySchema = v.pipe(
    v.object({
        assetId: v.number(),
        poolKind: enumLabelSchema(PoolKindCodec.protoToOutput),
        amountE18: U128DecimalSchema,
    }),
    v.transform((r) => ({
        assetId: r.assetId,
        poolKind: r.poolKind,
        amount: r.amountE18,
    })),
);

export type Repay = v.InferOutput<typeof RepaySchema>;

export const LiquidationStepSchema = v.pipe(
    v.object({
        stepNumber: v.number(),
        kind: enumLabelSchema(LiquidationStepKindCodec.protoToOutput),
        outcome: enumLabelSchema(LiquidationStepOutcomeCodec.protoToOutput),
        endedAt: OptionalTimestampMsSchema,
        ordersCancelledCount: v.number(),
        sale: v.optional(LiquidationSaleSchema),
        pull: v.optional(CollateralPullSchema),
        withdrawalCancel: v.optional(WithdrawalCancelSchema),
        claimSale: v.optional(ClaimSaleSchema),
        takeover: v.optional(TakeoverSchema),
        repay: v.optional(RepaySchema),
    }),
    v.transform((step) => ({
        stepNumber: step.stepNumber,
        kind: step.kind,
        outcome: step.outcome,
        endedAt: step.endedAt ?? null,
        ordersCancelledCount: step.ordersCancelledCount,
        sale: step.sale ?? null,
        pull: step.pull ?? null,
        withdrawalCancel: step.withdrawalCancel ?? null,
        claimSale: step.claimSale ?? null,
        takeover: step.takeover ?? null,
        repay: step.repay ?? null,
    })),
);

export type LiquidationStep = v.InferOutput<typeof LiquidationStepSchema>;

export const LiquidationPenaltySchema = v.pipe(
    v.object({
        assetId: v.number(),
        totalE18: U128DecimalSchema,
        liquidatorPartE18: U128DecimalSchema,
        fundPartE18: U128DecimalSchema,
    }),
    v.transform((p) => ({
        assetId: p.assetId,
        total: p.totalE18,
        liquidatorPart: p.liquidatorPartE18,
        fundPart: p.fundPartE18,
    })),
);

export type LiquidationPenalty = v.InferOutput<typeof LiquidationPenaltySchema>;

export const BadDebtShareSchema = v.pipe(
    v.object({
        bearer: enumLabelSchema(LossBearerCodec.protoToOutput),
        amountE18: U128DecimalSchema,
    }),
    v.transform((s) => ({
        bearer: s.bearer,
        amount: s.amountE18,
    })),
);

export type BadDebtShare = v.InferOutput<typeof BadDebtShareSchema>;

export const BadDebtSchema = v.pipe(
    v.object({
        assetId: v.number(),
        amountE18: U128DecimalSchema,
        absorbed: v.optional(v.array(BadDebtShareSchema), []),
        lossId: optionalPublicIdSchema("lendingLoss"),
    }),
    v.transform((b) => ({
        assetId: b.assetId,
        amount: b.amountE18,
        absorbed: b.absorbed,
        /** Pool loss joined (`lls_…`); null when the pool's spread absorbed the bad debt directly. */
        lossId: b.lossId ?? null,
    })),
);

export type BadDebt = v.InferOutput<typeof BadDebtSchema>;

export const LiquidationReceiptSchema = v.pipe(
    v.object({
        receiptId: publicIdSchema("liquidationReceipt"),
        startedAt: OptionalTimestampMsSchema,
        endedAt: OptionalTimestampMsSchema,
        endReason: enumLabelSchema(LiquidationEndReasonCodec.protoToOutput),
        trigger: v.optional(LiquidationTriggerSchema),
        steps: v.optional(v.array(LiquidationStepSchema), []),
        penalty: v.optional(LiquidationPenaltySchema),
        remainingEquityUsdE18: U128DecimalSchema,
        healthFactorAfter: v.string(),
        badDebt: v.optional(v.array(BadDebtSchema), []),
    }),
    v.transform((r) => ({
        receiptId: r.receiptId,
        startedAt: r.startedAt ?? null,
        endedAt: r.endedAt ?? null,
        endReason: r.endReason,
        trigger: r.trigger ?? null,
        steps: r.steps,
        penalty: r.penalty ?? null,
        remainingEquityUsd: r.remainingEquityUsdE18,
        healthFactorAfter: r.healthFactorAfter,
        badDebt: r.badDebt,
    })),
);

export type LiquidationReceipt = v.InferOutput<typeof LiquidationReceiptSchema>;

export const LiquidationReceiptsPageSchema = v.object({
    receipts: v.optional(v.array(LiquidationReceiptSchema), []),
    nextPageToken: v.optional(v.string(), ""),
});

export type LiquidationReceiptsPage = v.InferOutput<typeof LiquidationReceiptsPageSchema>;

export {
    FILL_SIDE_VALUES,
    LIQUIDATION_END_REASON_VALUES,
    LIQUIDATION_STEP_KIND_VALUES,
    LIQUIDATION_STEP_OUTCOME_VALUES,
};
