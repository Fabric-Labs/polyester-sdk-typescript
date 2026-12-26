import type { MessageInitShape } from "@bufbuild/protobuf";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
    hasNoUnpairedSurrogates,
    IdempotencyKeyInputSchema,
    PositiveUint32InputSchema,
} from "../shared.js";
import * as v from "valibot";
import type * as Proto from "../../gen/transfer/v1/internal_transfer_pb.js";
import { positiveDecimalPublicIdInputSchema, U128Schema } from "../../shared/schemas.js";
import {
    formatDecimalPublicIdOrEmpty,
    formatOptionalDecimalPublicId,
    formatOptionalPublicId,
} from "../../utils/public-id.js";
import { tsNsToMs } from "../../utils/time.js";
import {
    E18_SCALE,
    positiveDecimalInputToE18,
    scaledToDecimalOutput,
    type SdkScales,
} from "../../shared/decimal-surface.js";
import {
    InternalTransferBatchLegStatusCodec,
    InternalTransferBatchStatusCodec,
    InternalTransferStatusCodec,
    internalTransferErrorCodeName,
} from "./internal-transfers.codecs.js";
import { enumLabelSchema } from "../../shared/proto-enum-codec.js";
import {
    AccountScopeInputEntries,
    accountScopeToSubaccountId,
} from "../../shared/account-scope.js";
import { fromU128, toU128 } from "../../utils/u128.js";
import {
    BatchInternalTransferLegsSchema,
    computeInternalTransferBatchRequestHash,
    InternalTransferDestinationInputSchema,
    MAX_INTERNAL_TRANSFER_BATCH_LEGS,
    type InternalTransferBatchLegInput,
    type InternalTransferDestination,
} from "./batch-request-hash.js";

export {
    computeInternalTransferBatchRequestHash,
    InternalTransferDestinationInputSchema,
    MAX_INTERNAL_TRANSFER_BATCH_LEGS,
    type InternalTransferBatchLegInput,
    type InternalTransferDestination,
};

// `_scales` is unused: kept so the public factory signature does not break.
export function createCreateInternalTransferInputSchema(_scales?: SdkScales) {
    return v.pipe(
        v.strictObject({
            ...AccountScopeInputEntries,
            destination: InternalTransferDestinationInputSchema,
            assetId: PositiveUint32InputSchema,
            quantity: v.string(),
            // sent unchanged: trimming would fold " k " and "k" into the same key.
            idempotencyKey: IdempotencyKeyInputSchema,
        }),
        v.transform(
            ({ account, quantity, ...input }) =>
                ({
                    ...input,
                    // amount_e18 is full 18-decimal, not the asset's order-quantity scale.
                    amountE18: toU128(positiveDecimalInputToE18("quantity", quantity)),
                    subaccountId: accountScopeToSubaccountId(account),
                }) satisfies MessageInitShape<typeof Proto.CreateInternalTransferRequestSchema>,
        ),
    );
}

export type CreateInternalTransferInput = v.InferInput<
    ReturnType<typeof createCreateInternalTransferInputSchema>
>;
export type CreateInternalTransferRequest = v.InferOutput<
    ReturnType<typeof createCreateInternalTransferInputSchema>
>;

const NonEmptyResponseStringSchema = v.pipe(v.string(), v.trim(), v.minLength(1));
const OptionalResponseStringSchema = v.pipe(
    v.optional(v.pipe(v.string(), v.trim())),
    v.transform((value) => (value ? value : undefined)),
);

export const ResolvedInternalTransferDestinationSchema = v.pipe(
    v.object({
        rootAccountId: v.bigint(),
        accountId: v.bigint(),
        smartAccountAddress: OptionalResponseStringSchema,
    }),
    v.transform(({ rootAccountId, accountId, smartAccountAddress }) => ({
        /** Main account that owns the receiving account. */
        rootAccountId: formatOptionalPublicId("account", rootAccountId),
        /** Receiving subaccount; undefined when the main account itself receives the transfer. */
        subaccountId:
            accountId === rootAccountId ? undefined : formatOptionalPublicId("account", accountId),
        smartAccountAddress,
    })),
);

export type ResolvedInternalTransferDestination = v.InferOutput<
    typeof ResolvedInternalTransferDestinationSchema
>;

export function createCreateInternalTransferResultSchema() {
    return v.pipe(
        v.object({
            requestId: NonEmptyResponseStringSchema,
            transferId: v.pipe(
                NonEmptyResponseStringSchema,
                v.transform((value) => formatDecimalPublicIdOrEmpty("transfer", value)),
            ),
            acceptedAtTsNs: v.bigint(),
            assetId: v.number(),
            assetCode: NonEmptyResponseStringSchema,
            uAssetId: NonEmptyResponseStringSchema,
            amountE18: U128Schema,
            destination: v.optional(ResolvedInternalTransferDestinationSchema),
            status: enumLabelSchema(InternalTransferStatusCodec.protoToOutput),
            /** Lifecycle flow ID for `lifecycle.getAccountFlow`; empty when the server did not return one. */
            flowId: v.optional(v.pipe(v.string(), v.trim()), ""),
        }),
        v.transform(({ acceptedAtTsNs, amountE18, ...result }) => ({
            ...result,
            acceptedAtUnixMs: tsNsToMs(acceptedAtTsNs),
            /** Exact acceptance time in nanoseconds since epoch, as a decimal string. */
            acceptedAtNs: acceptedAtTsNs.toString(),
            quantity: scaledToDecimalOutput(fromU128(amountE18), E18_SCALE),
        })),
    );
}

export type CreateInternalTransferResult = v.InferOutput<
    ReturnType<typeof createCreateInternalTransferResultSchema>
>;

// `_scales` is unused: kept so the public factory signature does not break.
export function createBatchCreateInternalTransfersInputSchema(_scales?: SdkScales) {
    return v.pipe(
        v.strictObject({
            /**
             * Up to 500 transfers, moved together, in order. Each leg debits its own `account`
             * (the resolved active account when omitted). A batch debits at most 10 distinct
             * source accounts and 50 distinct source account and asset pairs, and a source,
             * destination and asset combination appears at most once; legs may otherwise repeat
             * an asset, a source or a destination.
             */
            legs: BatchInternalTransferLegsSchema,
            /** Covers the whole batch; a retry must send the same legs in the same order. */
            idempotencyKey: IdempotencyKeyInputSchema,
        }),
        v.transform(
            ({ legs, idempotencyKey }) =>
                ({
                    idempotencyKey,
                    legs,
                }) satisfies MessageInitShape<
                    typeof Proto.BatchCreateInternalTransfersRequestSchema
                >,
        ),
    );
}

export type BatchCreateInternalTransfersInput = v.InferInput<
    ReturnType<typeof createBatchCreateInternalTransfersInputSchema>
>;

const InternalTransferBatchLegResultSchema = v.pipe(
    v.object({
        legIndex: v.number(),
        status: enumLabelSchema(InternalTransferBatchLegStatusCodec.protoToOutput),
        /** Set once the batch is accepted for processing. */
        transferId: v.pipe(
            OptionalResponseStringSchema,
            v.transform((value) => formatOptionalDecimalPublicId("transfer", value)),
        ),
        /** Lifecycle flow ID for `lifecycle.getAccountFlow`; set once the leg is credited. */
        flowId: OptionalResponseStringSchema,
        creditedAtTsNs: v.optional(v.bigint(), 0n),
        assetId: v.number(),
        assetCode: OptionalResponseStringSchema,
        amountE18: v.optional(U128Schema),
        destination: v.optional(ResolvedInternalTransferDestinationSchema),
        errorCode: v.optional(v.number(), 0),
        errorMessage: OptionalResponseStringSchema,
    }),
    v.transform(({ creditedAtTsNs, amountE18, errorCode, ...leg }) => ({
        ...leg,
        /** When the leg was credited; unset before. */
        creditedAtUnixMs: creditedAtTsNs ? tsNsToMs(creditedAtTsNs) : undefined,
        /** Exact credit time in nanoseconds since epoch, as a decimal string; unset before. */
        creditedAtNs: creditedAtTsNs ? creditedAtTsNs.toString() : undefined,
        quantity: amountE18 ? scaledToDecimalOutput(fromU128(amountE18), E18_SCALE) : undefined,
        /** Why the leg caused its batch's refusal; unset for every other leg. */
        errorCode: errorCode ? internalTransferErrorCodeName(errorCode) : undefined,
    })),
);

export type InternalTransferBatchLegResult = v.InferOutput<
    typeof InternalTransferBatchLegResultSchema
>;

function isUint8Array(value: unknown): value is Uint8Array {
    return (
        value instanceof Uint8Array ||
        (ArrayBuffer.isView(value) &&
            Object.prototype.toString.call(value) === "[object Uint8Array]")
    );
}

const Uint8ArraySchema = v.pipe(
    v.custom<Uint8Array>(isUint8Array, "Expected a Uint8Array."),
    // Copy cross-realm Uint8Array instances so @bufbuild/protobuf JSON serialization accepts them.
    v.transform((bytes) => (bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))),
);

const OptionalRequestHashOutputSchema = v.pipe(
    v.optional(Uint8ArraySchema),
    v.transform((value) => (value && value.length > 0 ? bytesToHex(value) : undefined)),
);

const ExpectedRequestHashInputSchema = v.union(
    [
        v.pipe(
            Uint8ArraySchema,
            v.check((bytes) => bytes.length === 32, "expectedRequestHash must be 32 bytes."),
        ),
        v.pipe(
            v.string(),
            v.trim(),
            v.regex(
                /^(?:0x)?[0-9a-fA-F]{64}$/u,
                "expectedRequestHash must be a 32-byte Uint8Array or 64-character hex string.",
            ),
            v.transform((hex) => hexToBytes(hex.startsWith("0x") ? hex.slice(2) : hex)),
        ),
    ],
    "expectedRequestHash must be a 32-byte Uint8Array or 64-character hex string.",
);

export const BatchCreateInternalTransfersResultSchema = v.pipe(
    v.object({
        /**
         * Batch request ID for `internalTransfers.getBatch`; unset when the batch was refused before
         * it was accepted for processing or when the idempotency key was `"abandoned"`.
         */
        requestId: OptionalResponseStringSchema,
        status: enumLabelSchema(InternalTransferBatchStatusCodec.protoToOutput),
        /** One result per leg, in request order; empty for `"abandoned"`. */
        legs: v.optional(v.array(InternalTransferBatchLegResultSchema), []),
        /**
         * Stored 32-byte SHA-256 create fingerprint as 64 lowercase hex characters when read by
         * `idempotencyKey`; absent when read by `requestId`, from `batchCreate`, or when abandoned.
         */
        requestHash: OptionalRequestHashOutputSchema,
    }),
    v.transform(({ requestHash, ...result }) => ({
        ...result,
        ...(requestHash !== undefined ? { requestHash } : {}),
    })),
);

export type BatchCreateInternalTransfersResult = v.InferOutput<
    typeof BatchCreateInternalTransfersResultSchema
>;

const TransferLookupIdSchema = v.pipe(v.string(), v.trim(), v.minLength(1));

export const GetInternalTransferBatchInputSchema = v.union(
    [
        v.strictObject({
            /** Batch `requestId` returned by `internalTransfers.batchCreate`. */
            requestId: TransferLookupIdSchema,
        }),
        v.strictObject({
            /**
             * The `idempotencyKey` sent to `internalTransfers.batchCreate`, sent unchanged: reads
             * that batch's stored outcome when its answer was lost, including a refused batch or
             * an `"abandoned"` key.
             */
            idempotencyKey: IdempotencyKeyInputSchema,
            /**
             * Optional 32-byte SHA-256 create fingerprint (`Uint8Array` or 64-char hex string, from
             * `hashBatchRequest` / `computeInternalTransferBatchRequestHash`). A different stored
             * batch is refused with `BATCH_REQUEST_HASH_MISMATCH`.
             */
            expectedRequestHash: v.optional(ExpectedRequestHashInputSchema),
        }),
    ],
    (issue) => {
        const input = issue.input;
        if (
            typeof input === "object" &&
            input !== null &&
            "idempotencyKey" in input &&
            !("requestId" in input) &&
            typeof input.idempotencyKey === "string" &&
            input.idempotencyKey.length > 0
        ) {
            if (!hasNoUnpairedSurrogates(input.idempotencyKey)) {
                return "idempotencyKey must not contain unpaired Unicode surrogates.";
            }
            if ("expectedRequestHash" in input && input.expectedRequestHash !== undefined) {
                return "expectedRequestHash must be a 32-byte Uint8Array or 64-character hex string.";
            }
        }
        return "Pass exactly one of requestId or idempotencyKey; expectedRequestHash is only valid with idempotencyKey.";
    },
);

export type GetInternalTransferBatchInput = v.InferInput<
    typeof GetInternalTransferBatchInputSchema
>;

export const AbandonInternalTransferBatchInputSchema = v.strictObject({
    /**
     * The `idempotencyKey` sent, or that may have been sent, to `internalTransfers.batchCreate`,
     * sent unchanged.
     */
    idempotencyKey: IdempotencyKeyInputSchema,
    /**
     * Optional 32-byte SHA-256 create fingerprint (`Uint8Array` or 64-char hex string, from
     * `hashBatchRequest` / `computeInternalTransferBatchRequestHash`). A different existing batch
     * is refused with `BATCH_REQUEST_HASH_MISMATCH` and stays unchanged.
     */
    expectedRequestHash: v.optional(ExpectedRequestHashInputSchema),
});

export type AbandonInternalTransferBatchInput = v.InferInput<
    typeof AbandonInternalTransferBatchInputSchema
>;

export const GetInternalTransferInputSchema = v.pipe(
    v.union(
        [
            v.strictObject({ ...AccountScopeInputEntries, requestId: TransferLookupIdSchema }),
            v.strictObject({
                ...AccountScopeInputEntries,
                transferId: positiveDecimalPublicIdInputSchema("transfer", "transferId"),
            }),
        ],
        "Pass exactly one of requestId or transferId.",
    ),
    v.transform(
        ({ account, ...selector }) =>
            ({
                subaccountId: accountScopeToSubaccountId(account),
                identifier:
                    "requestId" in selector
                        ? { case: "requestId", value: selector.requestId }
                        : { case: "transferId", value: selector.transferId },
            }) satisfies MessageInitShape<typeof Proto.GetInternalTransferRequestSchema>,
    ),
);

/** Selects an accepted transfer by exactly one of its `requestId` or `transferId`. */
export type GetInternalTransferInput = v.InferInput<typeof GetInternalTransferInputSchema>;

export const GetInternalTransferResultSchema = v.pipe(
    v.object({
        requestId: NonEmptyResponseStringSchema,
        transferId: v.pipe(
            NonEmptyResponseStringSchema,
            v.transform((value) => formatDecimalPublicIdOrEmpty("transfer", value)),
        ),
        flowId: NonEmptyResponseStringSchema,
        acceptedAtTsNs: v.bigint(),
    }),
    v.transform(({ acceptedAtTsNs, ...result }) => ({
        ...result,
        acceptedAtUnixMs: tsNsToMs(acceptedAtTsNs),
        /** Exact acceptance time in nanoseconds since epoch, as a decimal string. */
        acceptedAtNs: acceptedAtTsNs.toString(),
    })),
);

export type GetInternalTransferResult = v.InferOutput<typeof GetInternalTransferResultSchema>;
