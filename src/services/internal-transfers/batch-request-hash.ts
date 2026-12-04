import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import * as v from "valibot";
import {
    AccountScopeInputEntries,
    accountScopeToSubaccountIdOrZero,
} from "../../shared/account-scope.js";
import { positiveDecimalInputToE18 } from "../../shared/decimal-surface.js";
import { accountIdInputSchema } from "../../shared/schemas.js";
import { parse } from "../../shared/validation.js";
import { toU128, type U128Value } from "../../utils/u128.js";
import { PositiveUint32InputSchema } from "../shared.js";

const BATCH_REQUEST_HASH_PREFIX = utf8ToBytes("internal-transfer-atomic-batch:v1");
const UNICODE_EDGE_WHITESPACE_RE = /^\p{White_Space}+|\p{White_Space}+$/gu;
const EVM_HEX_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/u;

/** The most legs one internal transfer batch may carry. */
export const MAX_INTERNAL_TRANSFER_BATCH_LEGS = 500;

export const InternalTransferDestinationInputSchema = v.pipe(
    v.variant("type", [
        v.strictObject({
            type: v.literal("account"),
            accountId: accountIdInputSchema("accountId"),
        }),
        v.strictObject({
            type: v.literal("subaccount"),
            subaccountId: accountIdInputSchema("subaccountId"),
        }),
        v.strictObject({
            type: v.literal("smartAccountAddress"),
            address: v.pipe(v.string(), v.trim(), v.minLength(1)),
        }),
    ]),
    v.transform((destination) => {
        switch (destination.type) {
            case "account":
                return {
                    case: "destinationAccountId" as const,
                    value: destination.accountId,
                };
            case "subaccount":
                return {
                    case: "destinationSubaccountId" as const,
                    value: destination.subaccountId,
                };
            case "smartAccountAddress":
                return {
                    case: "destinationSmartAccountAddress" as const,
                    value: destination.address,
                };
        }
    }),
);

export type InternalTransferDestination = v.InferInput<
    typeof InternalTransferDestinationInputSchema
>;

const BatchInternalTransferLegInputSchema = v.strictObject({
    ...AccountScopeInputEntries,
    destination: InternalTransferDestinationInputSchema,
    assetId: PositiveUint32InputSchema,
    quantity: v.string(),
});

export type InternalTransferBatchLegInput = v.InferInput<
    typeof BatchInternalTransferLegInputSchema
>;

export const BatchInternalTransferLegsSchema = v.pipe(
    v.array(BatchInternalTransferLegInputSchema),
    v.minLength(1, "A batch needs at least one leg."),
    v.maxLength(
        MAX_INTERNAL_TRANSFER_BATCH_LEGS,
        `A batch holds at most ${MAX_INTERNAL_TRANSFER_BATCH_LEGS} legs.`,
    ),
    v.transform((legs) =>
        legs.map(({ account, quantity, ...leg }) => ({
            ...leg,
            subaccountId: accountScopeToSubaccountIdOrZero(account),
            amountE18: toU128(positiveDecimalInputToE18("quantity", quantity)),
        })),
    ),
);

export interface InternalTransferBatchProtoLeg {
    subaccountId?: bigint;
    destination?:
        | { case: "destinationAccountId"; value: bigint }
        | { case: "destinationSubaccountId"; value: bigint }
        | { case: "destinationSmartAccountAddress"; value: string }
        | { case: undefined; value?: undefined };
    assetId?: number;
    amountE18?: U128Value;
}

function u64be(value: bigint): Uint8Array {
    const buf = new Uint8Array(8);
    new DataView(buf.buffer).setBigUint64(0, value, false);
    return buf;
}

function normalizeSmartAccountAddress(address: string): string {
    const trimmed = address.replace(UNICODE_EDGE_WHITESPACE_RE, "");
    return EVM_HEX_ADDRESS_RE.test(trimmed) ? trimmed.toLowerCase() : trimmed;
}

/**
 * Computes the 32-byte SHA-256 fingerprint of an ordered list of wire-form internal transfer batch
 * legs, per `transfer.v1.GetInternalTransferBatchRequest.expected_request_hash`.
 */
export function hashInternalTransferBatchProtoLegsBytes(
    legs: readonly InternalTransferBatchProtoLeg[],
): Uint8Array {
    const parts: Uint8Array[] = [BATCH_REQUEST_HASH_PREFIX];

    for (const leg of legs) {
        parts.push(u64be(leg.subaccountId ?? 0n));

        const destination = leg.destination;
        if (destination?.case === "destinationAccountId") {
            parts.push(u64be(1n), u64be(destination.value));
        } else if (destination?.case === "destinationSubaccountId") {
            parts.push(u64be(2n), u64be(destination.value));
        } else if (destination?.case === "destinationSmartAccountAddress") {
            const addrBytes = utf8ToBytes(normalizeSmartAccountAddress(destination.value));
            parts.push(u64be(3n), u64be(BigInt(addrBytes.length)), addrBytes);
        } else {
            parts.push(u64be(0n));
        }

        parts.push(
            u64be(BigInt(leg.assetId ?? 0)),
            u64be(leg.amountE18?.hi ?? 0n),
            u64be(leg.amountE18?.lo ?? 0n),
        );
    }

    let totalLength = 0;
    for (const part of parts) totalLength += part.length;
    const stream = new Uint8Array(totalLength);
    let offset = 0;
    for (const part of parts) {
        stream.set(part, offset);
        offset += part.length;
    }

    return sha256(stream);
}

/** Hex form of {@link hashInternalTransferBatchProtoLegsBytes} (64 lowercase hex characters). */
export function hashInternalTransferBatchProtoLegs(
    legs: readonly InternalTransferBatchProtoLeg[],
): string {
    return bytesToHex(hashInternalTransferBatchProtoLegsBytes(legs));
}

/**
 * Computes the 32-byte SHA-256 fingerprint (64 lowercase hex characters) of an ordered list of
 * internal transfer batch legs, for passing as `expectedRequestHash` to `getBatch` or
 * `abandonBatch` or comparing against `BatchCreateInternalTransfersResult.requestHash`.
 *
 * Omitted leg `account` fields hash as the main account (`subaccountId = 0`). When using a client
 * with an active subaccount, pass explicit `account` fields on every leg or use
 * `client.internalTransfers.hashBatchRequest({ legs })` so omitted accounts resolve identically
 * to `batchCreate`.
 */
export function computeInternalTransferBatchRequestHash(
    legs: readonly InternalTransferBatchLegInput[],
): string {
    const wireLegs = parse(BatchInternalTransferLegsSchema, legs);
    return hashInternalTransferBatchProtoLegs(wireLegs);
}
