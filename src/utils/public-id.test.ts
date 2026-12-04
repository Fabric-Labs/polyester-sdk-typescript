import { describe, expect, it } from "vitest";
import vectors from "../../testdata/prefixed-public-ids.json" with { type: "json" };
import { IdKindSchema } from "../gen/polyester/api/options_pb.js";
import { ValidationError } from "../shared/errors.js";
import {
    decodePublicIdDetailed,
    formatDecimalPublicId,
    formatDecimalPublicIdOrEmpty,
    formatNullablePublicId,
    formatOptionalDecimalPublicId,
    formatOptionalPublicId,
    formatPublicId,
    formatPublicIdOrEmpty,
    isPublicId,
    parseAnyPublicId,
    parsePublicId,
    parseRoutePublicId,
    publicIdPrefixes,
    publicIdToBigInt,
    requireCanonicalPublicId,
    type PublicIdKind,
} from "./public-id.js";

const U64_MAX = (1n << 64n) - 1n;
const U128_MAX = (1n << 128n) - 1n;

const TEXT_ONLY_KINDS = new Set(["flow", "apiKey", "dustQuote", "withdrawBatch", "dailyClaim"]);
const TEXT_ONLY_PREFIXES = new Set(["flow", "ak", "dq", "twb", "dcl"]);

const kindByPrefix = new Map<string, PublicIdKind>(
    (Object.entries(publicIdPrefixes) as [PublicIdKind, string][]).map(([kind, prefix]) => [
        prefix,
        kind,
    ]),
);

function enumNameToKind(name: string): string {
    return name
        .replace(/^ID_KIND_/, "")
        .toLowerCase()
        .replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

describe("public ID registry parity", () => {
    it("covers every non-text-only polyester.api.IdKind value with unique prefixes", () => {
        const protoKinds = IdKindSchema.values
            .filter((value) => value.number !== 0)
            .map((value) => enumNameToKind(value.name));

        const numericProtoKinds = protoKinds.filter((kind) => !TEXT_ONLY_KINDS.has(kind));
        const textOnlyProtoKinds = protoKinds.filter((kind) => TEXT_ONLY_KINDS.has(kind));

        expect(textOnlyProtoKinds).toHaveLength(TEXT_ONLY_KINDS.size);
        expect(Object.keys(publicIdPrefixes).sort()).toEqual([...numericProtoKinds].sort());

        const prefixes = Object.values(publicIdPrefixes);
        expect(new Set(prefixes).size).toBe(prefixes.length);
        for (const prefix of prefixes) {
            expect(TEXT_ONLY_PREFIXES.has(prefix)).toBe(false);
        }
    });
});

describe("backend prefixed-public-ids.json test vectors (56 vectors)", () => {
    it("has all 56 backend vectors", () => {
        expect(vectors).toHaveLength(56);
    });

    it.each(
        vectors.map(
            (vector, index) => [`#${index + 1} ${JSON.stringify(vector.text)}`, vector] as const,
        ),
    )("matches backend vector %s", (_, vector) => {
        if ("mode" in vector && vector.mode === "any") {
            const detailed = decodePublicIdDetailed(undefined, vector.text);
            if ("error" in vector && vector.error) {
                expect(detailed).toMatchObject({ ok: false, error: vector.error });
                expect(parseAnyPublicId(vector.text)).toBeUndefined();
                return;
            }
            const expectedKind = kindByPrefix.get(vector.kind!);
            expect(expectedKind).toBeDefined();
            expect(detailed).toEqual({
                ok: true,
                kind: expectedKind,
                value: BigInt(vector.value!),
                canonical: vector.text,
            });
            expect(parseAnyPublicId(vector.text)).toEqual({
                kind: expectedKind,
                value: BigInt(vector.value!),
            });
            return;
        }

        if (TEXT_ONLY_PREFIXES.has(vector.kind!)) {
            // Text-only kinds like `flow_2` are not formatted by the numeric codec.
            expect(parseAnyPublicId(vector.text)).toBeUndefined();
            return;
        }

        const kind = kindByPrefix.get(vector.kind!);
        if (!kind) throw new Error(`Unknown prefix in vector: ${vector.kind}`);

        if ("value" in vector && vector.value !== undefined) {
            const value = BigInt(vector.value);
            expect(formatPublicId(kind, value)).toBe(vector.text);
            expect(parsePublicId(kind, vector.text)).toBe(value);
            expect(isPublicId(kind, vector.text)).toBe(true);
            expect(decodePublicIdDetailed(kind, vector.text)).toEqual({
                ok: true,
                kind,
                value,
                canonical: vector.text,
            });
            return;
        }

        expect(parsePublicId(kind, vector.text)).toBeUndefined();
        expect(isPublicId(kind, vector.text)).toBe(false);
        expect(decodePublicIdDetailed(kind, vector.text)).toMatchObject({
            ok: false,
            error: vector.error,
        });
    });
});

describe("public ID formatting and parsing helpers", () => {
    it("round-trips boundary values across u64 and u128 kinds", () => {
        for (const value of [0n, 1n, 57n, 58n, 1_000_000n, U64_MAX]) {
            const formatted = formatPublicId("account", value);
            expect(formatted.startsWith("acc_")).toBe(true);
            expect(parsePublicId("account", formatted)).toBe(value);
        }

        for (const kind of ["transfer", "dustConversion"] as const) {
            for (const value of [0n, 1n, U64_MAX, U64_MAX + 1n, U128_MAX]) {
                const formatted = formatPublicId(kind, value);
                expect(formatted.startsWith(`${publicIdPrefixes[kind]}_`)).toBe(true);
                expect(parsePublicId(kind, formatted)).toBe(value);
                expect(formatDecimalPublicId(kind, value.toString())).toBe(formatted);
            }
        }
    });

    it("throws RangeError when formatting out-of-range bigints", () => {
        expect(() => formatPublicId("account", -1n)).toThrow(RangeError);
        expect(() => formatPublicId("account", U64_MAX + 1n)).toThrow(RangeError);
        expect(() => formatPublicId("transfer", -1n)).toThrow(RangeError);
        expect(() => formatPublicId("transfer", U128_MAX + 1n)).toThrow(RangeError);
    });

    it("normalizes bare or prefixed u64 strings and passes malformed strings through unchanged", () => {
        expect(formatPublicId("account", "C3CPq7c8PY")).toBe("acc_C3CPq7c8PY");
        expect(formatPublicId("account", "acc_C3CPq7c8PY")).toBe("acc_C3CPq7c8PY");
        expect(formatPublicId("account", "ord_C3CPq7c8PY")).toBe("ord_C3CPq7c8PY");
        expect(formatPublicId("account", "not-base58!")).toBe("not-base58!");
        expect(formatPublicId("account", "")).toBe("");
        expect(formatPublicId("account", "12")).toBe("12");
        expect(formatPublicId("account", "ord_2")).toBe("ord_2");
        expect(formatPublicId("account", "1")).toBe("acc_1");
        expect(() => formatPublicId("transfer" as never, "23456")).toThrow(TypeError);
        expect(() => formatPublicId("dustConversion" as never, "77001")).toThrow(TypeError);
    });

    it("formats canonical u128 decimals and leaves non-decimal or already-prefixed values unchanged", () => {
        expect(formatDecimalPublicId("transfer", "77001")).toBe("xfr_Ptc");
        expect(formatDecimalPublicId("transfer", "0")).toBe("xfr_1");
        expect(formatDecimalPublicId("dustConversion", "77001")).toBe("cnv_Ptc");
        expect(formatDecimalPublicId("transfer", "xfr_Ptc")).toBe("xfr_Ptc");
        expect(formatDecimalPublicId("transfer", "")).toBe("");
        expect(formatDecimalPublicId("transfer", "01")).toBe("01");
        expect(formatDecimalPublicId("transfer", "settlement-ref")).toBe("settlement-ref");
        expect(formatDecimalPublicId("transfer", (U128_MAX + 1n).toString())).toBe(
            (U128_MAX + 1n).toString(),
        );
        expect(formatDecimalPublicIdOrEmpty("transfer", "0")).toBe("");
        expect(formatDecimalPublicIdOrEmpty("transfer", "")).toBe("");
        expect(formatDecimalPublicIdOrEmpty("transfer", "77001")).toBe("xfr_Ptc");
        expect(formatOptionalDecimalPublicId("dustConversion", "0")).toBeUndefined();
        expect(formatOptionalDecimalPublicId("dustConversion", "")).toBeUndefined();
        expect(formatOptionalDecimalPublicId("dustConversion", undefined)).toBeUndefined();
        expect(formatOptionalDecimalPublicId("dustConversion", "77001")).toBe("cnv_Ptc");
    });

    it("parses route public IDs strictly and supports optional bare fallback", () => {
        expect(parseRoutePublicId("account", "acc_C3CPq7c8PY")).toEqual({
            id: "acc_C3CPq7c8PY",
            value: 81985529216486895n,
            prefixed: true,
        });
        expect(parseRoutePublicId("account", "C3CPq7c8PY")).toBeUndefined();
        expect(parseRoutePublicId("account", "C3CPq7c8PY", { allowBare: true })).toEqual({
            id: "acc_C3CPq7c8PY",
            value: 81985529216486895n,
            prefixed: false,
        });

        // Rejects zero, whitespace, wrong kind, leading 1s, empty, null/undefined.
        expect(parseRoutePublicId("account", "acc_1")).toBeUndefined();
        expect(parseRoutePublicId("account", "1", { allowBare: true })).toBeUndefined();
        expect(parseRoutePublicId("account", " acc_2")).toBeUndefined();
        expect(parseRoutePublicId("account", "acc_2 ")).toBeUndefined();
        expect(parseRoutePublicId("account", "ord_2", { allowBare: true })).toBeUndefined();
        expect(parseRoutePublicId("account", "acc_12")).toBeUndefined();
        expect(parseRoutePublicId("account", "12", { allowBare: true })).toBeUndefined();
        expect(parseRoutePublicId("account", "")).toBeUndefined();
        expect(parseRoutePublicId("account", null)).toBeUndefined();
        expect(parseRoutePublicId("account", undefined)).toBeUndefined();
    });

    it("handles unset 0n IDs without emitting <prefix>_1", () => {
        expect(formatPublicIdOrEmpty("account", 0n)).toBe("");
        expect(formatPublicIdOrEmpty("account", 1n)).toBe("acc_2");
        expect(formatOptionalPublicId("account", 0n)).toBeUndefined();
        expect(formatOptionalPublicId("account", undefined)).toBeUndefined();
        expect(formatOptionalPublicId("account", 1n)).toBe("acc_2");
        expect(formatNullablePublicId("swap", 0n)).toBeNull();
        expect(formatNullablePublicId("swap", undefined)).toBeNull();
        expect(formatNullablePublicId("swap", 1n)).toBe("swp_2");
    });

    it("throws clear ValidationError messages from publicIdToBigInt and requireCanonicalPublicId", () => {
        expect(publicIdToBigInt("account", "acc_2", "accountId")).toBe(1n);
        expect(requireCanonicalPublicId("account", " acc_2 ", "accountId")).toEqual({
            id: "acc_2",
            value: 1n,
        });

        expect(() => publicIdToBigInt("account", "", "accountId")).toThrow(ValidationError);
        expect(() => publicIdToBigInt("account", "", "accountId")).toThrow("accountId: empty");
        expect(() => publicIdToBigInt("account", "2", "accountId")).toThrow(
            'accountId: missing "acc_" prefix',
        );
        expect(() => publicIdToBigInt("account", "ord_2", "accountId")).toThrow(
            'accountId: expected "acc_" prefix, got "ord_"',
        );
        expect(() => publicIdToBigInt("account", "xyz_2", "accountId")).toThrow(
            'accountId: unknown public ID prefix "xyz_", expected "acc_"',
        );
        expect(() => publicIdToBigInt("account", "acc_12", "accountId")).toThrow(
            "accountId: malformed acc_ public ID",
        );
        expect(() => publicIdToBigInt("account", "acc_jpXCZedGfVR", "accountId")).toThrow(
            "accountId: public ID out of range",
        );
        expect(() => publicIdToBigInt("account", " acc_2", "accountId")).toThrow(
            "accountId: malformed acc_ public ID",
        );
        expect(() => publicIdToBigInt("account", "acc_1", "accountId")).toThrow(
            "accountId must be greater than zero",
        );
    });
});
