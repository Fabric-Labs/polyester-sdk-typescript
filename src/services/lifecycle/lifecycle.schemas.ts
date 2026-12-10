import type { MessageInitShape } from "@bufbuild/protobuf";
import * as v from "valibot";
import {
    FlowParticipation,
    type ListAccountFlowsRequestSchema,
    type ListFlowsRequestSchema,
} from "../../gen/chain/lifecycle/v1/lifecycle_read_pb.js";
import {
    LIFECYCLE_FLOW_KIND_VALUES,
    LIFECYCLE_FLOW_PARTICIPATION_VALUES,
    LIFECYCLE_FLOW_STATE_VALUES,
    LIFECYCLE_LIST_SCOPE_VALUES,
    LIFECYCLE_LIST_ORDER_BY_VALUES,
    LIFECYCLE_SORT_VALUES,
    LIFECYCLE_TX_LOOKUP_KIND_VALUES,
    LifecycleFlowDomainCodec,
    LifecycleFlowKindCodec,
    LifecycleFlowParticipationCodec,
    lifecycleReasonFromCode,
    LifecycleFlowStateCodec,
    LifecycleFlowStepActivityKindCodec,
    LifecycleFlowStepCodec,
    LifecycleFlowTimelineStatusCodec,
    LifecycleListOrderByCodec,
    LifecycleListScopeCodec,
    LifecycleRequestFeeStatusCodec,
    LifecycleSortCodec,
    LifecycleSourceCodec,
    LifecycleTxLookupKindCodec,
    type LifecycleFlowParticipationValue,
    type LifecycleReasonValue,
    type LifecycleListOrderByValue,
    type LifecycleListScopeValue,
    type LifecycleRequestFeeStatusValue,
    type LifecycleSortValue,
    type LifecycleTxLookupKindValue,
    type ZipperReasonCodeValue,
    zipperReasonFromCode,
} from "./lifecycle.codecs.js";
import { fromU128 } from "../../utils/u128.js";
import { formatDecimalPublicIdOrEmpty } from "../../utils/public-id.js";
import { enumLabelSchema } from "../../shared/proto-enum-codec.js";
import {
    AccountScopeInputEntries,
    accountScopeToSubaccountId,
} from "../../shared/account-scope.js";
import { E18_SCALE, scaledToDecimalOutput } from "../../shared/decimal-surface.js";

const FlowKindSchema = v.picklist(LIFECYCLE_FLOW_KIND_VALUES);
const FlowStateSchema = v.picklist(LIFECYCLE_FLOW_STATE_VALUES);

const canonicalTxHashPattern = /^0x[0-9a-fA-F]{64}$/;
const chainTxHexPattern = /^[0-9a-fA-F]{64}$/;
const chainNativeTxIdPattern = /^[A-Za-z0-9]{8,128}$/;
const smartAccountAddressPattern = /^0x[0-9a-fA-F]{40}$/;
const maxUint32 = 4_294_967_295;

function isChainTxIdentifier(value: string): boolean {
    if (canonicalTxHashPattern.test(value)) return true;
    if (chainTxHexPattern.test(value)) return true;
    return chainNativeTxIdPattern.test(value);
}

function normalizeChainTxIdentifier(value: string): string {
    if (canonicalTxHashPattern.test(value)) return value.toLowerCase();
    // Preserve caller casing — XRP and other chains may be case-sensitive on the API.
    if (chainTxHexPattern.test(value)) return value;
    return value;
}

const ChainTxIdentifierSchema = v.pipe(
    v.string(),
    v.trim(),
    v.minLength(1, "txHash is required."),
    v.check(isChainTxIdentifier, "txHash must be a valid EVM hash or chain-native transaction id."),
    v.transform(normalizeChainTxIdentifier),
);

const SmartAccountAddressSchema = v.pipe(
    v.string(),
    v.trim(),
    v.regex(smartAccountAddressPattern, "smartAccountAddress must be a canonical 0x address."),
);

const LifecycleAccountSelectorInputSchema = v.pipe(
    v.strictObject({
        kind: v.literal("smartAccountAddress"),
        smartAccountAddress: SmartAccountAddressSchema,
    }),
    v.transform((selector) => ({
        case: "smartAccountAddress" as const,
        value: selector.smartAccountAddress,
    })),
);

const Uint32Schema = v.pipe(v.number(), v.integer(), v.gtValue(0), v.maxValue(maxUint32));

const LifecycleU128RawSchema = v.object({
    hi: v.bigint(),
    lo: v.bigint(),
});

/**
 * Wire `amount_e18` u128 → public decimal string. On-chain unified-asset
 * amounts are always 18-decimal scaled, so the conversion uses the constant
 * E18 scale and needs no catalog access.
 */
const LifecycleAmountSchema = v.pipe(
    LifecycleU128RawSchema,
    v.transform((v) => scaledToDecimalOutput(fromU128(v), E18_SCALE)),
);

/**
 * Renames the wire `amountE18` key to the public decimal `amount` field.
 * Preserves optional semantics exactly: when the wire field is unset, the
 * output carries no `amount` key.
 */
function renameAmountE18<T extends { amountE18?: string }>(
    value: T,
): Omit<T, "amountE18"> & { amount?: string } {
    const { amountE18, ...rest } = value;
    return amountE18 === undefined ? rest : { ...rest, amount: amountE18 };
}

const LifecycleAssetIdsSchema = v.object({
    zippedAssetId: v.pipe(v.number(), v.integer(), v.minValue(0)),
    unifiedAssetId: v.pipe(v.number(), v.integer(), v.minValue(0)),
});

const LifecycleFlowStepEnumSchema = enumLabelSchema(LifecycleFlowStepCodec.protoToOutput);
const LifecycleSourceEnumSchema = enumLabelSchema(LifecycleSourceCodec.protoToOutput);
const LifecycleFlowKindEnumSchema = enumLabelSchema(LifecycleFlowKindCodec.protoToOutput);
const LifecycleFlowParticipationEnumSchema = enumLabelSchema(
    LifecycleFlowParticipationCodec.protoToOutput,
);

const LifecycleFlowDomainEnumSchema = enumLabelSchema(LifecycleFlowDomainCodec.protoToOutput);
const LifecycleFlowStateEnumSchema = enumLabelSchema(LifecycleFlowStateCodec.protoToOutput);
const LifecycleFlowStepActivityKindEnumSchema = enumLabelSchema(
    LifecycleFlowStepActivityKindCodec.protoToOutput,
);
const LifecycleFlowTimelineStatusEnumSchema = enumLabelSchema(
    LifecycleFlowTimelineStatusCodec.protoToOutput,
);
/**
 * `REASON_UNSPECIFIED` (0) is the normal wire value for flows without a
 * notable reason, so this schema accepts zero unlike the other lifecycle enum
 * schemas. The catalog also grows on the backend ahead of SDK regeneration, so
 * uncataloged codes decode to `unknown_reason_${code}` instead of rejecting the whole flow —
 * a strict enum here froze failed flows out of the UI when the backend shipped
 * new reason codes.
 */
const LifecycleReasonEnumSchema = v.pipe(
    v.number(),
    v.integer(),
    v.minValue(0),
    v.transform((value) => lifecycleReasonFromCode(value)),
);
const LifecycleRequestFeeStatusEnumSchema = enumLabelSchema(
    LifecycleRequestFeeStatusCodec.protoToOutput,
);
const LifecycleMsSchema = v.pipe(
    v.bigint(),
    v.transform((v) => Number(v)),
);
const LifecycleTxOccurrenceIndexSchema = v.pipe(
    v.optional(v.bigint()),
    v.transform((v) => Number(v ?? 0n)),
);
const LifecycleLedgerTransferIdSchema = v.pipe(
    v.optional(v.string(), ""),
    v.transform((value) => formatDecimalPublicIdOrEmpty("transfer", value)),
);
const LifecycleZipperReasonSchema = v.object({
    code: v.pipe(v.number(), v.integer(), v.minValue(0), v.transform(zipperReasonFromCode)),
    reasonId: v.string(),
    message: v.string(),
});

const LifecycleFlowFilterEntries = {
    limit: v.optional(v.pipe(v.number(), v.integer(), v.gtValue(0), v.maxValue(500)), 100),
    sort: v.pipe(
        v.optional(v.picklist(LIFECYCLE_SORT_VALUES), "newest"),
        v.transform((value) => LifecycleSortCodec.inputToProto[value]),
    ),
    /** Match any listed kind. Omit or pass empty to include every kind. */
    flowKinds: v.optional(
        v.pipe(
            v.array(FlowKindSchema),
            v.transform((values) =>
                values.map((value) => LifecycleFlowKindCodec.inputToProto[value]),
            ),
        ),
    ),
    /** Match any listed state within scope. Omit or pass empty to include every state in scope. */
    flowStates: v.optional(
        v.pipe(
            v.array(FlowStateSchema),
            v.transform((values) =>
                values.map((value) => LifecycleFlowStateCodec.inputToProto[value]),
            ),
        ),
    ),
    txRef: v.optional(ChainTxIdentifierSchema),
    scope: v.pipe(
        v.optional(v.picklist(LIFECYCLE_LIST_SCOPE_VALUES), "all"),
        v.transform((v) => LifecycleListScopeCodec.inputToProto[v ?? "all"]),
    ),
    polyesterChainIds: v.optional(v.array(Uint32Schema)),
    zippedAssetIds: v.optional(v.array(Uint32Schema)),
    unifiedAssetIds: v.optional(v.array(Uint32Schema)),
    pageToken: v.optional(v.pipe(v.string(), v.trim()), ""),
    orderBy: v.pipe(
        v.optional(v.picklist(LIFECYCLE_LIST_ORDER_BY_VALUES), "last_activity"),
        v.transform((value) => LifecycleListOrderByCodec.inputToProto[value]),
    ),
    /**
     * Inclusive lower bound on the ordering timestamp (`orderBy`), in epoch ms (UTC).
     * Omit or 0 for 7 days before `endMs`. The range is at most 31 days.
     */
    startMs: v.optional(
        v.pipe(
            v.number(),
            v.integer(),
            v.minValue(0),
            v.maxValue(Number.MAX_SAFE_INTEGER),
            v.transform((value) => BigInt(value)),
        ),
    ),
    /**
     * Inclusive upper bound on the ordering timestamp (`orderBy`), in epoch ms (UTC).
     * Omit or 0 for now. Must not be earlier than `startMs` when both are set.
     */
    endMs: v.optional(
        v.pipe(
            v.number(),
            v.integer(),
            v.minValue(0),
            v.maxValue(Number.MAX_SAFE_INTEGER),
            v.transform((value) => BigInt(value)),
        ),
    ),
};

const LifecycleFlowParticipationEntry = {
    /**
     * Narrows an account's list to the flows it owns (`"owner"`, the list before
     * received transfers were added) or the transfers it receives (`"recipient"`).
     * Omit for both.
     */
    participation: v.pipe(
        v.optional(v.picklist(LIFECYCLE_FLOW_PARTICIPATION_VALUES)),
        v.transform((value) =>
            value
                ? LifecycleFlowParticipationCodec.inputToProto[value]
                : FlowParticipation.PARTICIPATION_UNSPECIFIED,
        ),
    ),
};

export const ListLifecycleFlowsInputSchema = v.pipe(
    v.strictObject({
        ...LifecycleFlowFilterEntries,
        accountSelector: v.optional(LifecycleAccountSelectorInputSchema),
        ...LifecycleFlowParticipationEntry,
    }),
    v.check(
        (value) =>
            // Absent or unspecified participation (0) needs no selector.
            !value.participation || value.accountSelector !== undefined,
        "participation requires accountSelector.",
    ),
    v.check(
        (value) =>
            value.startMs === undefined ||
            value.startMs === 0n ||
            value.endMs === undefined ||
            value.endMs === 0n ||
            value.endMs >= value.startMs,
        "endMs must not be earlier than startMs.",
    ),
    v.transform(
        (value) =>
            ({
                limit: value.limit,
                sort: value.sort,
                flowKinds: value.flowKinds,
                flowStates: value.flowStates,
                txRef: value.txRef,
                scope: value.scope,
                accountSelector: value.accountSelector,
                participation: value.participation,
                polyesterChainIds: value.polyesterChainIds,
                zippedAssetIds: value.zippedAssetIds,
                unifiedAssetIds: value.unifiedAssetIds,
                pageToken: value.pageToken,
                orderBy: value.orderBy,
                ...(value.startMs !== undefined ? { startMs: value.startMs } : {}),
                ...(value.endMs !== undefined ? { endMs: value.endMs } : {}),
            }) satisfies MessageInitShape<typeof ListFlowsRequestSchema>,
    ),
);

/**
 * Filters for the authenticated account's own flows. `account` picks the root account or a
 * subaccount; a subaccount-scoped API key reads its bound subaccount when it is omitted.
 */
export const ListLifecycleAccountFlowsInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        ...LifecycleFlowFilterEntries,
        ...LifecycleFlowParticipationEntry,
    }),
    v.check(
        (value) =>
            value.startMs === undefined ||
            value.startMs === 0n ||
            value.endMs === undefined ||
            value.endMs === 0n ||
            value.endMs >= value.startMs,
        "endMs must not be earlier than startMs.",
    ),
    v.transform(
        ({ account, ...value }) =>
            ({
                subaccountId: accountScopeToSubaccountId(account),
                ...value,
            }) satisfies MessageInitShape<typeof ListAccountFlowsRequestSchema>,
    ),
);

export const GetLifecycleAccountFlowInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        flowId: v.pipe(v.string(), v.trim(), v.minLength(1, "flowId is required.")),
    }),
    v.transform(({ account, flowId }) => ({
        subaccountId: accountScopeToSubaccountId(account),
        flowId,
    })),
);

export const LifecycleRequestFeeSchema = v.pipe(
    v.object({
        assetIds: v.optional(LifecycleAssetIdsSchema),
        amountE18: v.optional(LifecycleAmountSchema),
        recipientAddress: v.string(),
        status: LifecycleRequestFeeStatusEnumSchema,
    }),
    v.transform((value) => renameAmountE18(value)),
);

export function createLifecycleRequestFeeSchema() {
    return LifecycleRequestFeeSchema;
}

export const GetLifecycleFlowInputSchema = v.pipe(
    v.strictObject({
        flowId: v.pipe(v.string(), v.trim(), v.minLength(1, "flowId is required.")),
    }),
    v.transform((value) => ({
        flowId: value.flowId,
    })),
);

export const ListLifecycleFlowsByTxInputSchema = v.strictObject({
    txHash: ChainTxIdentifierSchema,
    lookupKind: v.pipe(
        v.picklist(LIFECYCLE_TX_LOOKUP_KIND_VALUES),
        v.transform((v) => LifecycleTxLookupKindCodec.inputToProto[v]),
    ),
    limit: v.optional(v.pipe(v.number(), v.integer(), v.gtValue(0), v.maxValue(500)), 100),
    pageToken: v.optional(v.pipe(v.string(), v.trim()), ""),
});

export const LifecycleFlowStepActivitySchema = v.pipe(
    v.object({
        sequence: v.pipe(v.number(), v.integer(), v.minValue(0)),
        txRef: v.string(),
        /** Chain holding `txRef`; a `GetDepositWithdrawConfig` chain ID, 0 when `txRef` is not a chain transaction. */
        txChainId: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0)), 0),
        occurredAtUnixMs: LifecycleMsSchema,
        lifecycleSource: LifecycleSourceEnumSchema,
        lifecycleReason: LifecycleReasonEnumSchema,
        zipperReason: v.optional(LifecycleZipperReasonSchema),
        currentConfirmations: v.pipe(v.number(), v.integer(), v.minValue(0)),
        requiredConfirmations: v.pipe(v.number(), v.integer(), v.minValue(0)),
        approveCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
        rejectCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
        validatorCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
        kind: LifecycleFlowStepActivityKindEnumSchema,
        requiredApprovals: v.pipe(v.number(), v.integer(), v.minValue(0)),
        requiredRejections: v.pipe(v.number(), v.integer(), v.minValue(0)),
        amountE18: v.optional(LifecycleAmountSchema),
        ledgerTransferId: LifecycleLedgerTransferIdSchema,
    }),
    v.transform((value) => renameAmountE18(value)),
);

export const LifecycleFlowStepSchema = v.pipe(
    v.object({
        sequence: v.pipe(v.number(), v.integer(), v.minValue(0)),
        step: LifecycleFlowStepEnumSchema,
        assetIds: v.optional(LifecycleAssetIdsSchema),
        polyesterChainId: v.pipe(v.number(), v.integer(), v.minValue(0)),
        amountE18: v.optional(LifecycleAmountSchema),
        requestFee: v.optional(LifecycleRequestFeeSchema),
        milestoneTxRef: v.string(),
        /** Chain holding `milestoneTxRef`; a `GetDepositWithdrawConfig` chain ID, 0 when it is not a chain transaction. */
        milestoneTxChainId: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0)), 0),
        lifecycleSource: LifecycleSourceEnumSchema,
        lifecycleReason: LifecycleReasonEnumSchema,
        zipperReason: v.optional(LifecycleZipperReasonSchema),
        currentConfirmations: v.pipe(v.number(), v.integer(), v.minValue(0)),
        requiredConfirmations: v.pipe(v.number(), v.integer(), v.minValue(0)),
        approveCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
        rejectCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
        validatorCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
        requiredApprovals: v.pipe(v.number(), v.integer(), v.minValue(0)),
        requiredRejections: v.pipe(v.number(), v.integer(), v.minValue(0)),
        occurredAtUnixMs: LifecycleMsSchema,
        blockTimeMovingAverageMs: LifecycleMsSchema,
        activities: v.optional(v.array(LifecycleFlowStepActivitySchema), []),
        /**
         * Polyester Chain smart account a rejected withdrawal's zTokens (net of the kept
         * request fee) were returned to; set only on a withdrawal's `refunded` step, `""`
         * otherwise. The zTokens stay there until moved.
         */
        refundAddress: v.optional(v.string(), ""),
    }),
    v.transform((value) => renameAmountE18(value)),
);

export function createLifecycleFlowStepSchema() {
    return LifecycleFlowStepSchema;
}

export const LifecycleFlowTimelineItemSchema = v.object({
    sequence: v.pipe(v.number(), v.integer(), v.minValue(0)),
    step: LifecycleFlowStepEnumSchema,
    status: LifecycleFlowTimelineStatusEnumSchema,
    expectedDurationMs: LifecycleMsSchema,
});

export const LifecycleFlowSummaryProgressSchema = v.object({
    currentStepStartedAtUnixMs: LifecycleMsSchema,
    currentStepExpectedDurationMs: LifecycleMsSchema,
    currentConfirmations: v.pipe(v.number(), v.integer(), v.minValue(0)),
    requiredConfirmations: v.pipe(v.number(), v.integer(), v.minValue(0)),
    approveCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
    rejectCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
    validatorCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
    requiredApprovals: v.pipe(v.number(), v.integer(), v.minValue(0)),
    requiredRejections: v.pipe(v.number(), v.integer(), v.minValue(0)),
});

export const LifecycleFlowSummarySchema = v.pipe(
    v.object({
        smartAccountAddress: v.string(),
        flowId: v.string(),
        flowKind: LifecycleFlowKindEnumSchema,
        currentStep: LifecycleFlowStepEnumSchema,
        assetIds: v.optional(LifecycleAssetIdsSchema),
        polyesterChainId: v.pipe(v.number(), v.integer(), v.minValue(0)),
        amountE18: v.optional(LifecycleAmountSchema),
        requestFee: v.optional(LifecycleRequestFeeSchema),
        sourceTxHash: v.string(),
        txOccurrenceIndex: LifecycleTxOccurrenceIndexSchema,
        sourceAddress: v.string(),
        destinationAddress: v.string(),
        sourceDomain: LifecycleFlowDomainEnumSchema,
        destinationDomain: LifecycleFlowDomainEnumSchema,
        latestTxRef: v.string(),
        latestLifecycleSource: LifecycleSourceEnumSchema,
        lifecycleReason: LifecycleReasonEnumSchema,
        zipperReason: v.optional(LifecycleZipperReasonSchema),
        startedAtUnixMs: LifecycleMsSchema,
        updatedAtUnixMs: LifecycleMsSchema,
        terminalAtUnixMs: LifecycleMsSchema,
        lastActivityAtUnixMs: LifecycleMsSchema,
        isOpen: v.boolean(),
        isTerminal: v.boolean(),
        currentStepSequence: v.pipe(v.number(), v.integer(), v.minValue(0)),
        currentProgress: v.optional(LifecycleFlowSummaryProgressSchema),
        progressTimeline: v.optional(v.array(LifecycleFlowTimelineItemSchema), []),
        estimatedCompletionUnixMs: LifecycleMsSchema,
        /** An open flow has stalled well past its current step's expected time; `estimatedCompletionUnixMs` is 0 meanwhile. */
        isDelayed: v.optional(v.boolean(), false),
        /**
         * How the listed account takes part: `"owner"` for its own flows, including a
         * transfer it sent, `"recipient"` for a transfer another account sent it.
         * `"unspecified"` outside `listAccountFlows`, `getAccountFlow` and `listFlows` with an
         * `accountSelector`.
         */
        participation: v.optional(
            LifecycleFlowParticipationEnumSchema,
            FlowParticipation.PARTICIPATION_UNSPECIFIED,
        ),
        /**
         * Zipper request ID as an unsigned base-10 integer with no leading zeros.
         * Absent until the request is known, or for a flow without a Zipper request.
         * `"0"` identifies request zero.
         */
        zipperRequestId: v.optional(v.string()),
    }),
    v.transform((value) => renameAmountE18(value)),
);

export function createLifecycleFlowSummarySchema() {
    return LifecycleFlowSummarySchema;
}

export const LifecycleFlowDetailSchema = v.object({
    summary: v.optional(LifecycleFlowSummarySchema),
    observedSteps: v.optional(v.array(LifecycleFlowStepSchema), []),
    fromLiveState: v.boolean(),
});

export function createLifecycleFlowDetailSchema() {
    return LifecycleFlowDetailSchema;
}

export const ListLifecycleFlowsOutputSchema = v.object({
    flows: v.optional(v.array(LifecycleFlowSummarySchema), []),
    nextPageToken: v.optional(v.string(), ""),
});

export function createListLifecycleFlowsOutputSchema() {
    return ListLifecycleFlowsOutputSchema;
}

export const GetLifecycleFlowOutputSchema = v.object({
    flow: v.optional(LifecycleFlowDetailSchema),
});

export function createGetLifecycleFlowOutputSchema() {
    return GetLifecycleFlowOutputSchema;
}

export const LifecycleFlowTxMatchSchema = v.pipe(
    v.object({
        smartAccountAddress: v.string(),
        flowId: v.string(),
        flowKind: LifecycleFlowKindEnumSchema,
        sourceTxHash: v.string(),
        latestTxRef: v.string(),
        txOccurrenceIndex: LifecycleTxOccurrenceIndexSchema,
        sourceDomain: LifecycleFlowDomainEnumSchema,
        destinationDomain: LifecycleFlowDomainEnumSchema,
        currentStep: LifecycleFlowStepEnumSchema,
        isOpen: v.boolean(),
        isTerminal: v.boolean(),
        assetIds: v.optional(LifecycleAssetIdsSchema),
        polyesterChainId: v.pipe(v.number(), v.integer(), v.minValue(0)),
        amountE18: v.optional(LifecycleAmountSchema),
        sourceAddress: v.string(),
        destinationAddress: v.string(),
        lifecycleReason: LifecycleReasonEnumSchema,
        zipperReason: v.optional(LifecycleZipperReasonSchema),
        /**
         * Zipper request ID as an unsigned base-10 integer with no leading zeros.
         * Absent until the request is known, or for a flow without a Zipper request.
         * `"0"` identifies request zero.
         */
        zipperRequestId: v.optional(v.string()),
        lastActivityAtUnixMs: LifecycleMsSchema,
    }),
    v.transform((value) => renameAmountE18(value)),
);

export function createLifecycleFlowTxMatchSchema() {
    return LifecycleFlowTxMatchSchema;
}

export const ListLifecycleFlowsByTxOutputSchema = v.object({
    txHash: v.string(),
    matches: v.optional(v.array(LifecycleFlowTxMatchSchema), []),
    nextPageToken: v.optional(v.string(), ""),
});

export function createListLifecycleFlowsByTxOutputSchema() {
    return ListLifecycleFlowsByTxOutputSchema;
}

export type ListLifecycleFlowsInput = v.InferInput<typeof ListLifecycleFlowsInputSchema>;
export type ParsedListLifecycleFlowsInput = v.InferOutput<typeof ListLifecycleFlowsInputSchema>;

export type ListLifecycleAccountFlowsInput = v.InferInput<
    typeof ListLifecycleAccountFlowsInputSchema
>;
export type GetLifecycleAccountFlowInput = v.InferInput<typeof GetLifecycleAccountFlowInputSchema>;

export type GetLifecycleFlowInput = v.InferInput<typeof GetLifecycleFlowInputSchema>;
export type ParsedGetLifecycleFlowInput = v.InferOutput<typeof GetLifecycleFlowInputSchema>;

export type ListLifecycleFlowsByTxInput = v.InferInput<typeof ListLifecycleFlowsByTxInputSchema>;
export type ParsedListLifecycleFlowsByTxInput = v.InferOutput<
    typeof ListLifecycleFlowsByTxInputSchema
>;

export type LifecycleFlowSummary = v.InferOutput<typeof LifecycleFlowSummarySchema>;
export type LifecycleFlowStep = v.InferOutput<typeof LifecycleFlowStepSchema>;
export type LifecycleFlowStepActivity = v.InferOutput<typeof LifecycleFlowStepActivitySchema>;
export type LifecycleFlowTimelineItem = v.InferOutput<typeof LifecycleFlowTimelineItemSchema>;
export type LifecycleFlowDetail = v.InferOutput<typeof LifecycleFlowDetailSchema>;

export type ListLifecycleFlowsOutput = v.InferOutput<typeof ListLifecycleFlowsOutputSchema>;
export type GetLifecycleFlowOutput = v.InferOutput<typeof GetLifecycleFlowOutputSchema>;
export type ListLifecycleFlowsByTxOutput = v.InferOutput<typeof ListLifecycleFlowsByTxOutputSchema>;

export type LifecycleAssetIds = v.InferOutput<typeof LifecycleAssetIdsSchema>;
export type LifecycleRequestFee = v.InferOutput<typeof LifecycleRequestFeeSchema>;

export type LifecycleFlowSummaryProgress = v.InferOutput<typeof LifecycleFlowSummaryProgressSchema>;
export type LifecycleFlowState = v.InferOutput<typeof LifecycleFlowStateEnumSchema>;
export type LifecycleReason = LifecycleReasonValue;
export type LifecycleZipperReasonCode = ZipperReasonCodeValue;

export type LifecycleZipperReason = v.InferOutput<typeof LifecycleZipperReasonSchema>;
export type LifecycleListOrderBy = LifecycleListOrderByValue;
export type LifecycleListScope = LifecycleListScopeValue;
export type LifecycleFlowParticipation = LifecycleFlowParticipationValue;
export type LifecycleSort = LifecycleSortValue;
export type LifecycleTxLookupKind = LifecycleTxLookupKindValue;
export type LifecycleRequestFeeStatus = LifecycleRequestFeeStatusValue;

export type LifecycleFlowTxMatch = v.InferOutput<typeof LifecycleFlowTxMatchSchema>;
