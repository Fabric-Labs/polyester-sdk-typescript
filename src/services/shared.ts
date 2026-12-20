import * as v from "valibot";
import { PROTOBUF_UINT32_MAX } from "../shared/wire-bounds.js";

export const SideSchema = v.picklist(["buy", "sell"]);

const UNPAIRED_SURROGATE_RE = /\p{Cs}/u;

/** True when `value` has no unpaired UTF-16 surrogates that UTF-8 encoding would turn into U+FFFD. */
export function hasNoUnpairedSurrogates(value: string): boolean {
    return !UNPAIRED_SURROGATE_RE.test(value);
}

/** Non-empty string sent unchanged as an idempotency key; rejects unpaired UTF-16 surrogates. */
export const IdempotencyKeyInputSchema = v.pipe(
    v.string(),
    v.minLength(1),
    v.check(
        hasNoUnpairedSurrogates,
        "idempotencyKey must not contain unpaired Unicode surrogates.",
    ),
);

/** A positive identifier that fits its protobuf `uint32` field. */
export const PositiveUint32InputSchema = v.pipe(
    v.number(),
    v.integer(),
    v.gtValue(0),
    v.maxValue(PROTOBUF_UINT32_MAX),
);

/** A positive spot-market identifier that fits its protobuf `uint32` field. */
export const SymbolIdInputSchema = PositiveUint32InputSchema;

export const PositiveStringInputSchema = v.pipe(v.string(), v.trim(), v.minLength(1));

export const PositiveStringOrNumberInputSchema = v.union([
    PositiveStringInputSchema,
    v.pipe(v.number(), v.gtValue(0)),
]);

/** Absolute price distance, as a decimal price string (e.g. "0.50"). */
export const PriceDistanceInputSchema = v.strictObject({
    kind: v.literal("distance"),
    distance: PositiveStringInputSchema,
});

/** Absolute price slippage, as a decimal price string (e.g. "0.25"). */
export const PriceSlippageInputSchema = v.strictObject({
    kind: v.literal("slippage"),
    slippage: PositiveStringInputSchema,
});

export const BpsStringOrNumberInputSchema = v.strictObject({
    kind: v.literal("bps"),
    bps: PositiveStringOrNumberInputSchema,
});

export const NoneInputSchema = v.strictObject({
    kind: v.literal("none"),
});

/** Batch cancel counts describe the individual outcomes, including partial success. */
export function cancelCountsMatch({
    results,
    acceptedCount,
    rejectedCount,
}: {
    results: readonly { status: string }[];
    acceptedCount: number;
    rejectedCount: number;
}): boolean {
    return (
        results.filter((item) => item.status === "accepted").length === acceptedCount &&
        results.filter((item) => item.status === "rejected").length === rejectedCount &&
        acceptedCount + rejectedCount === results.length
    );
}
