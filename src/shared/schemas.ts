import * as v from "valibot";
import {
    formatDecimalPublicId,
    formatOptionalPublicId,
    formatPublicId,
    formatPublicIdOrEmpty,
    publicIdToBigInt,
    type PublicIdKind,
    type StandardPublicIdKind,
    type WidePublicIdKind,
} from "../utils/public-id.js";
import { parseOptionalUint64DecimalStrict, toBpsOrZero } from "../utils/numbers.js";
import { tsNsToMs, tsObjToMs } from "../utils/time.js";
import type { JsonObject } from "@bufbuild/protobuf";
import { PROTOBUF_UINT32_MAX } from "./wire-bounds.js";

const UINT64_MAX = (1n << 64n) - 1n;
const MS_TO_US = 1_000n;
const MS_TO_NS = 1_000_000n;
const MAX_UINT64_TIMESTAMP_MS_US = Number(UINT64_MAX / MS_TO_US);
const MAX_UINT64_TIMESTAMP_MS = Number(UINT64_MAX / MS_TO_NS);

export const U128Schema = v.object({
    hi: v.bigint(),
    lo: v.bigint(),
});

export const TimestampSchema = v.object({
    seconds: v.bigint(),
    nanos: v.optional(v.number(), 0),
});

export const TimestampMsSchema = v.pipe(
    TimestampSchema,
    v.transform((value) => tsObjToMs(value)),
);

export const OptionalTimestampMsSchema = v.pipe(
    v.optional(TimestampSchema),
    v.transform((value) => tsObjToMs(value)),
);

export const OptionalNumberDefaultNullSchema = v.optional(v.nullable(v.number()), null);

export const OptionalNumberToIntOrZeroSchema = v.pipe(
    v.optional(
        v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(PROTOBUF_UINT32_MAX))),
        null,
    ),
    v.transform((value) => value ?? 0),
);

export const OptionalNumberToBpsOrZeroSchema = v.pipe(
    OptionalNumberDefaultNullSchema,
    v.transform((value) => toBpsOrZero(value)),
);

export const TimestampNsMsSchema = v.pipe(
    v.bigint(),
    v.transform((value) => tsNsToMs(value)),
);

export const BigIntStringSchema = v.pipe(
    v.bigint(),
    v.transform((value) => value.toString()),
);

export const OptionalBigIntStringSchema = v.pipe(
    v.optional(v.bigint()),
    v.transform((value) => (value === undefined ? undefined : value.toString())),
);

export const OptionalTimestampMsToNsInputSchema = v.optional(
    v.pipe(
        v.number(),
        v.integer(),
        v.minValue(0),
        v.maxValue(MAX_UINT64_TIMESTAMP_MS),
        v.transform((value) => BigInt(value) * MS_TO_NS),
    ),
);

export const OptionalTimestampMsToUsInputSchema = v.optional(
    v.pipe(
        v.number(),
        v.integer(),
        v.minValue(0),
        v.maxValue(MAX_UINT64_TIMESTAMP_MS_US),
        v.transform((value) => BigInt(value) * MS_TO_US),
    ),
);

export const OptionalTimestampSecondsInputSchema = v.optional(
    v.pipe(
        v.number(),
        v.integer(),
        v.minValue(0),
        v.maxValue(Number.MAX_SAFE_INTEGER),
        v.transform((value) => BigInt(value)),
    ),
);

/** Formats a wire `fixed64`/`uint64` ID as `<prefix>_<base58>`, mapping unset `0n` to `""`. */
export function publicIdSchema(kind: StandardPublicIdKind) {
    return v.pipe(
        v.bigint(),
        v.transform((value) => formatPublicIdOrEmpty(kind, value)),
    );
}

/** Formats a wire `fixed64`/`uint64` ID as `<prefix>_<base58>`, mapping proto unset `0n` to `""`. */
export function publicIdOrEmptySchema(kind: StandardPublicIdKind) {
    return v.pipe(
        v.bigint(),
        v.transform((value) => formatPublicIdOrEmpty(kind, value)),
    );
}

/** Formats a required positive wire `fixed64`/`uint64` ID (`> 0n`) as `<prefix>_<base58>`. */
export function positivePublicIdSchema(kind: StandardPublicIdKind) {
    return v.pipe(
        v.bigint(),
        v.gtValue(0n),
        v.transform((value) => formatPublicId(kind, value)),
    );
}

/** Formats an optional wire `fixed64`/`uint64` ID as `<prefix>_<base58>`, mapping `undefined` and `0n` to `undefined`. */
export function optionalPublicIdSchema(kind: StandardPublicIdKind) {
    return v.pipe(
        v.optional(v.bigint()),
        v.transform((value) => formatOptionalPublicId(kind, value)),
    );
}

/** Formats a u128 decimal wire ID (`transfer` or `dustConversion`) as `<prefix>_<base58>`, leaving empty or non-decimal values unchanged. */
export function decimalPublicIdSchema(kind: WidePublicIdKind) {
    return v.pipe(
        v.string(),
        v.transform((value) => formatDecimalPublicId(kind, value)),
    );
}

const TrimmedStringSchema = v.pipe(v.string(), v.trim());

const OptionalTrimmedStringSchema = v.optional(TrimmedStringSchema);

/**
 * Creates a schema for a required kind-prefixed public ID input (`<prefix>_<base58>` -> `bigint`).
 */
export function publicIdInputSchema(kind: PublicIdKind, fieldName: string) {
    return v.pipe(
        v.string(),
        v.trim(),
        v.minLength(1),
        v.transform((value) => publicIdToBigInt(kind, value, fieldName)),
    );
}

/**
 * Creates a schema for a required positive kind-prefixed public ID input (`<prefix>_<base58>` -> `bigint > 0n`).
 */
export function positivePublicIdInputSchema(kind: PublicIdKind, fieldName: string) {
    return v.pipe(
        publicIdInputSchema(kind, fieldName),
        v.check((value) => value > 0n, `${fieldName} must be greater than zero`),
    );
}

/**
 * Creates a schema for an optional kind-prefixed public ID input (`<prefix>_<base58>` -> `bigint | undefined`).
 */
export function optionalPublicIdInputSchema(kind: PublicIdKind, fieldName: string) {
    return v.pipe(
        OptionalTrimmedStringSchema,
        v.transform((value) => (value ? publicIdToBigInt(kind, value, fieldName) : undefined)),
    );
}

/**
 * Creates a schema for a required positive u128 kind-prefixed public ID carried as canonical decimal text on the wire.
 */
export function positiveDecimalPublicIdInputSchema(kind: WidePublicIdKind, fieldName: string) {
    return v.pipe(
        positivePublicIdInputSchema(kind, fieldName),
        v.transform((value) => value.toString()),
    );
}

/**
 * Creates a schema for required `acc_`-prefixed account or subaccount ID input.
 */
export function accountIdInputSchema(fieldName = "accountId") {
    return publicIdInputSchema("account", fieldName);
}

/**
 * Creates a schema for optional `acc_`-prefixed subaccount ID input.
 */
export function optionalSubaccountIdInputSchema(fieldName = "subaccountId") {
    return optionalPublicIdInputSchema("account", fieldName);
}

/**
 * Creates a schema for optional uint64 decimal filter input.
 */
export function optionalUint64DecimalFilterSchema(fieldName: string) {
    return v.pipe(
        OptionalTrimmedStringSchema,
        v.transform((value) => parseOptionalUint64DecimalStrict(value, fieldName)),
    );
}

/**
 * Creates a schema for positive bigint-like input.
 */
export function positiveBigintLikeSchema(message: string) {
    return v.pipe(
        v.union([
            v.bigint(),
            v.pipe(
                TrimmedStringSchema,
                v.regex(/^\d+$/),
                v.transform((value) => BigInt(value)),
            ),
        ]),
        v.check((value) => value > 0n, message),
    );
}

export function bigintStringInputSchema(fieldName: string) {
    return v.pipe(
        TrimmedStringSchema,
        v.regex(/^\d+$/, `${fieldName} must be a decimal integer`),
        v.transform((value) => BigInt(value)),
    );
}

export function positiveBigintStringInputSchema(fieldName: string) {
    return v.pipe(
        bigintStringInputSchema(fieldName),
        v.check((value) => value > 0n, `${fieldName} must be greater than 0`),
    );
}

export const JsonObjectSchema = v.custom<JsonObject>(
    (input): input is JsonObject =>
        typeof input === "object" && input !== null && !Array.isArray(input),
);
