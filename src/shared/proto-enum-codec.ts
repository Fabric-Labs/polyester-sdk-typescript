import * as v from "valibot";
import { safeWarn } from "../utils/safe-warn.js";
import type { UnspecifiedEnumValue } from "../utils/types.js";

const warnedUnknownEnumValues = new WeakMap<object, Set<number>>();

function warnUnknownEnumValue(mapping: object, value: number): void {
    let seen = warnedUnknownEnumValues.get(mapping);
    if (!seen) {
        seen = new Set<number>();
        warnedUnknownEnumValues.set(mapping, seen);
    }
    if (seen.has(value)) return;
    seen.add(value);
    safeWarn(
        `[@polyester/sdk] Unknown protobuf enum value ${value} fell back to "unspecified"; this SDK build may be behind the backend schema.`,
    );
}

/**
 * Maps a proto enum value to its public label. Values the SDK does not know
 * (e.g. added server-side after this build) log a one-time warning and fall
 * back to "unspecified" so a newer enum member degrades one field instead of
 * failing the whole decode.
 */
export function enumLabel<TOutput>(
    mapping: Readonly<Partial<Record<number, TOutput>>>,
    value: number,
): TOutput | UnspecifiedEnumValue {
    const label = mapping[value];
    if (label !== undefined) return label;
    if (typeof value === "number" && value !== 0) {
        warnUnknownEnumValue(mapping, value);
    }
    return "unspecified";
}

/** Schema form of {@link enumLabel}: accepts any number and yields the label. */
export function enumLabelSchema<TOutput>(mapping: Readonly<Partial<Record<number, TOutput>>>) {
    return v.pipe(
        v.number(),
        v.transform((value) => enumLabel(mapping, value)),
    );
}
