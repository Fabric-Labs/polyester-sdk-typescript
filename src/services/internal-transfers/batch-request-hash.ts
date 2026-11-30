import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { U128Value } from "../../utils/u128.js";

const BATCH_REQUEST_HASH_PREFIX = utf8ToBytes("internal-transfer-atomic-batch:v1");
const UNICODE_EDGE_WHITESPACE_RE = /^\p{White_Space}+|\p{White_Space}+$/gu;
const EVM_HEX_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/u;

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
