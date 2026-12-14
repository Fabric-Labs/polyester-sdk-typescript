import { ValidationError } from "../shared/errors.js";

/**
 * Canonical public ID prefixes mirroring the backend `polyester.api.IdKind` registry
 * and its `id_prefix` option.
 *
 * Kinds the backend already sends as finished text are intentionally omitted:
 * `flow_` lifecycle IDs and the 32-hex-digit handles (`ak_`, `dq_`, `twb_`, `dcl_`).
 */
export const publicIdPrefixes = {
    account: "acc",
    order: "ord",
    trigger: "trg",
    orderList: "ol",
    batchRequest: "bat",
    transfer: "xfr",
    dustConversion: "cnv",
    policy: "pol",
    invite: "inv",
    addressBookEntry: "abe",
    addressBookTag: "tag",
    counterparty: "cpty",
    whitelistEntry: "wle",
    quickSwap: "qs",
    swap: "swp",
    referralPartner: "prt",
    autoWithdrawRule: "awrl",
    autoWithdrawRun: "awr",
    feeCredit: "fcr",
    allowlistChange: "alc",
    priceAlert: "alr",
    notification: "ntf",
    statusEvent: "sev",
    changelogChange: "chg",
    statementExport: "exp",
    connectedApp: "app",
    strategy: "stg",
    proposal: "prop",
    backtest: "bt",
    bot: "bot",
    listing: "lst",
    fundsReturn: "ret",
    fundingChange: "fch",
    conversation: "conv",
    message: "msg",
    assistantRun: "run",
    approval: "apr",
    memory: "mem",
    image: "img",
    setup: "setup",
    liquidationReceipt: "liq",
    lendingLoss: "lls",
    fundLot: "lot",
    lendingRequest: "lrq",
} as const;

export type PublicIdKind = keyof typeof publicIdPrefixes;

/** Unsigned 128-bit ledger IDs carried on the ConnectRPC wire as decimal text. */
export type WidePublicIdKind = "transfer" | "dustConversion";

/** Standard unsigned 64-bit IDs carried on the ConnectRPC wire as `fixed64`/`uint64`. */
export type StandardPublicIdKind = Exclude<PublicIdKind, WidePublicIdKind>;

export type PublicIdPrefix = (typeof publicIdPrefixes)[PublicIdKind];

export type PublicIdParseError =
    | "malformed"
    | "missing_kind"
    | "unknown_kind"
    | "wrong_kind"
    | "out_of_range";

export interface ParsedRoutePublicId {
    /** Canonical `<prefix>_<base58>` ID, ready for `@polyester/sdk` calls and canonical URLs. */
    id: string;
    /** Decoded positive unsigned integer value (`> 0n`). */
    value: bigint;
    /** `true` when the input already carried the kind prefix; `false` when `allowBare` matched a bare ID. */
    prefixed: boolean;
}

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58_DIGITS = new Map<string, bigint>(
    [...BASE58_ALPHABET].map((digit, value) => [digit, BigInt(value)]),
);

const U64_MAX = (1n << 64n) - 1n;
const U128_MAX = (1n << 128n) - 1n;
/** Longest valid prefixed public ID: `setup_` (6) + 22 base58 chars (u128 max) = 28 UTF-8 bytes. */
const MAX_PUBLIC_ID_BYTES = 28;
const PREFIX_PATTERN = /^[a-z]{2,5}$/;
const CANONICAL_DECIMAL_PATTERN = /^(0|[1-9]\d{0,38})$/;

/** Finished-text kinds registered in `polyester.api.IdKind` (distinguishes `wrong_kind` from `unknown_kind`). */
const TEXT_ONLY_PREFIXES: ReadonlySet<string> = new Set(["flow", "ak", "dq", "twb", "dcl"]);

const PREFIX_TO_KIND = new Map<string, PublicIdKind>(
    (Object.entries(publicIdPrefixes) as [PublicIdKind, PublicIdPrefix][]).map(([kind, prefix]) => [
        prefix,
        kind,
    ]),
);

function maxValue(kind: PublicIdKind): bigint {
    return kind === "transfer" || kind === "dustConversion" ? U128_MAX : U64_MAX;
}

function utf8ByteLength(text: string): number {
    let bytes = 0;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (code < 0x80) {
            bytes += 1;
        } else if (code < 0x800) {
            bytes += 2;
        } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
            const next = text.charCodeAt(i + 1);
            if (next >= 0xdc00 && next <= 0xdfff) {
                bytes += 4;
                i++;
            } else {
                bytes += 3;
            }
        } else {
            bytes += 3;
        }
    }
    return bytes;
}

function encodeBase58(value: bigint): string {
    if (value === 0n) return "1";
    let digits = "";
    for (let rest = value; rest > 0n; rest /= 58n) {
        digits = BASE58_ALPHABET[Number(rest % 58n)]! + digits;
    }
    return digits;
}

type Base58DecodeResult =
    | { ok: true; value: bigint }
    | { ok: false; error: "malformed" | "out_of_range" };

/**
 * Decodes canonical base58 digits (no leading `"1"` except `"1"` for zero, no whitespace).
 * Validates every character before checking the integer ceiling so invalid digits report
 * `"malformed"` even on overlong inputs.
 */
function decodeBase58Strict(digits: string, max: bigint): Base58DecodeResult {
    if (digits.length === 0 || (digits.length > 1 && digits[0] === "1")) {
        return { ok: false, error: "malformed" };
    }
    let value = 0n;
    let overflowed = false;
    for (let i = 0; i < digits.length; i++) {
        const digitValue = BASE58_DIGITS.get(digits[i]!);
        if (digitValue === undefined) {
            return { ok: false, error: "malformed" };
        }
        if (!overflowed) {
            value = value * 58n + digitValue;
            if (value > max) overflowed = true;
        }
    }
    if (overflowed) return { ok: false, error: "out_of_range" };
    return { ok: true, value };
}

export type DetailedPublicIdParseResult =
    | { ok: true; kind: PublicIdKind; value: bigint; canonical: string }
    | { ok: false; error: PublicIdParseError; gotPrefix?: string };

/**
 * Strictly decodes a prefixed public ID, reporting the backend-aligned error code
 * (`malformed`, `missing_kind`, `unknown_kind`, `wrong_kind`, `out_of_range`).
 * Rejects leading/trailing whitespace, non-canonical leading `"1"`s, and out-of-range values.
 */
export function decodePublicIdDetailed(
    expectedKind: PublicIdKind | undefined,
    text: string,
): DetailedPublicIdParseResult {
    if (text.length === 0 || utf8ByteLength(text) > MAX_PUBLIC_ID_BYTES) {
        return { ok: false, error: "malformed" };
    }
    const sep = text.indexOf("_");
    if (sep === -1) {
        return { ok: false, error: "missing_kind" };
    }
    const prefix = text.slice(0, sep);
    if (!PREFIX_PATTERN.test(prefix)) {
        return { ok: false, error: "malformed" };
    }
    const matchedKind = PREFIX_TO_KIND.get(prefix);
    const isKnownTextOnly = matchedKind === undefined && TEXT_ONLY_PREFIXES.has(prefix);
    if (matchedKind === undefined && !isKnownTextOnly) {
        return { ok: false, error: "unknown_kind", gotPrefix: prefix };
    }
    if (expectedKind !== undefined) {
        if (matchedKind !== expectedKind) {
            return { ok: false, error: "wrong_kind", gotPrefix: prefix };
        }
    } else if (matchedKind === undefined) {
        return { ok: false, error: "wrong_kind", gotPrefix: prefix };
    }

    const digits = text.slice(sep + 1);
    const decoded = decodeBase58Strict(digits, maxValue(matchedKind));
    if (!decoded.ok) {
        return { ok: false, error: decoded.error };
    }
    return { ok: true, kind: matchedKind, value: decoded.value, canonical: text };
}

/**
 * Formats an ID of `kind` as its canonical `<prefix>_<base58>` string, e.g. `acc_C3CPq7c8PY`.
 *
 * - For `bigint`: validates `0 <= id <= max` (`2^64 - 1`, or `2^128 - 1` for `transfer` and
 *   `dustConversion`) and throws `RangeError` if out of range.
 * - For `string` (u64 kinds only): accepts canonical bare base58 or an already-prefixed ID of
 *   `kind`; text that is neither comes back unchanged so malformed values are never silently
 *   corrupted or double-prefixed.
 */
export function formatPublicId(kind: PublicIdKind, id: bigint): string;
export function formatPublicId(kind: StandardPublicIdKind, id: bigint | string): string;
export function formatPublicId(kind: PublicIdKind, id: bigint | string): string {
    const prefix = publicIdPrefixes[kind];
    if (typeof id === "bigint") {
        const limit = maxValue(kind);
        if (id < 0n || id > limit) {
            throw new RangeError(`A ${kind} ID must be between 0 and ${limit}.`);
        }
        return `${prefix}_${encodeBase58(id)}`;
    }
    if (kind === "transfer" || kind === "dustConversion") {
        throw new TypeError(
            `formatPublicId("${kind}", string) is not supported; pass a bigint or use formatDecimalPublicId("${kind}", decimal).`,
        );
    }
    const digits = id.startsWith(`${prefix}_`) ? id.slice(prefix.length + 1) : id;
    const decoded = decodeBase58Strict(digits, maxValue(kind));
    return decoded.ok ? `${prefix}_${digits}` : id;
}

/**
 * Formats a u128 decimal wire ID (`transfer` or `dustConversion`) as `<prefix>_<base58>`,
 * e.g. `formatDecimalPublicId("transfer", "77001")` -> `"xfr_Ptc"`.
 *
 * Text that is not a canonical unsigned decimal in `0..2^128-1` (such as `""`, an
 * already-prefixed `xfr_…` ID, or a non-decimal settlement reference) returns unchanged.
 */
export function formatDecimalPublicId(kind: WidePublicIdKind, decimal: string): string {
    if (!CANONICAL_DECIMAL_PATTERN.test(decimal)) return decimal;
    const value = BigInt(decimal);
    if (value > U128_MAX) return decimal;
    return formatPublicId(kind, value);
}

/**
 * Strictly parses a canonical `<prefix>_<base58>` public ID of `kind` into its `bigint` value,
 * or returns `undefined` if invalid.
 *
 * Rejects surrounding or internal whitespace, missing or wrong-kind prefixes, non-canonical
 * leading `"1"`s, invalid base58 characters, and out-of-range values.
 */
export function parsePublicId(kind: PublicIdKind, text: string): bigint | undefined {
    const result = decodePublicIdDetailed(kind, text);
    return result.ok ? result.value : undefined;
}

/**
 * Strictly parses a canonical `<prefix>_<base58>` public ID of any numeric kind, returning its
 * `kind` and `bigint` `value`, or `undefined` if invalid or text-only.
 */
export function parseAnyPublicId(text: string): { kind: PublicIdKind; value: bigint } | undefined {
    const result = decodePublicIdDetailed(undefined, text);
    return result.ok ? { kind: result.kind, value: result.value } : undefined;
}

/** Returns `true` when `text` is a valid canonical `<prefix>_<base58>` public ID of `kind`. */
export function isPublicId(kind: PublicIdKind, text: string): boolean {
    return parsePublicId(kind, text) !== undefined;
}

/**
 * Parses a URL route segment or query parameter of `kind`, rejecting empty values, any
 * whitespace, zero (`"1"` / `"<prefix>_1"`), non-canonical base58, wrong-kind prefixes, and
 * out-of-range values.
 *
 * Returns the canonical prefixed `id` (ready for `@polyester/sdk` and canonical URLs), its
 * positive `bigint` `value`, and whether the input was already `prefixed`. When `allowBare` is
 * `true`, canonical non-zero bare base58 IDs also match (`prefixed: false`) so routes can
 * redirect legacy links to their canonical prefixed URL.
 */
export function parseRoutePublicId(
    kind: PublicIdKind,
    text: string | null | undefined,
    options: { allowBare?: boolean } = {},
): ParsedRoutePublicId | undefined {
    if (!text) return undefined;
    const prefixed = parsePublicId(kind, text);
    if (prefixed !== undefined) {
        return prefixed === 0n ? undefined : { id: text, value: prefixed, prefixed: true };
    }
    if (!options.allowBare) return undefined;
    const decoded = decodeBase58Strict(text, maxValue(kind));
    if (!decoded.ok || decoded.value === 0n) return undefined;
    return {
        id: `${publicIdPrefixes[kind]}_${text}`,
        value: decoded.value,
        prefixed: false,
    };
}

/** Formats a wire ID as `<prefix>_<base58>`, mapping proto unset `0n` to `""`. */
export function formatPublicIdOrEmpty(kind: PublicIdKind, id: bigint): string {
    return id === 0n ? "" : formatPublicId(kind, id);
}

/** Formats an optional wire ID as `<prefix>_<base58>`, mapping `undefined` and `0n` to `undefined`. */
export function formatOptionalPublicId(
    kind: PublicIdKind,
    id: bigint | undefined,
): string | undefined {
    return id ? formatPublicId(kind, id) : undefined;
}

/** Formats a nullable wire ID as `<prefix>_<base58>`, mapping `undefined` and `0n` to `null`. */
export function formatNullablePublicId(kind: PublicIdKind, id: bigint | undefined): string | null {
    return id ? formatPublicId(kind, id) : null;
}

/**
 * Formats a u128 decimal wire ID (`transfer` or `dustConversion`) as `<prefix>_<base58>`,
 * mapping unset `""` and `"0"` to `""` so SDK outputs never emit `<prefix>_1`.
 */
export function formatDecimalPublicIdOrEmpty(kind: WidePublicIdKind, decimal: string): string {
    if (decimal === "" || decimal === "0") return "";
    return formatDecimalPublicId(kind, decimal);
}

/**
 * Formats an optional u128 decimal wire ID (`transfer` or `dustConversion`) as `<prefix>_<base58>`,
 * mapping `undefined`, `""`, and `"0"` to `undefined`.
 */
export function formatOptionalDecimalPublicId(
    kind: WidePublicIdKind,
    decimal: string | undefined,
): string | undefined {
    if (!decimal || decimal === "0") return undefined;
    return formatDecimalPublicId(kind, decimal);
}

/**
 * Strictly decodes a positive kind-prefixed public ID (`> 0n`) to `bigint`, throwing
 * {@link ValidationError} with a specific reason (empty, missing prefix, wrong kind,
 * unknown kind, malformed, zero, or out of range).
 */
export function publicIdToBigInt(kind: PublicIdKind, input: string, label = "id"): bigint {
    if (typeof input !== "string" || input.length === 0) {
        throw new ValidationError(`${label}: empty`);
    }
    const result = decodePublicIdDetailed(kind, input);
    if (result.ok) {
        if (result.value === 0n) {
            throw new ValidationError(`${label} must be greater than zero`);
        }
        return result.value;
    }

    const expectedPrefix = publicIdPrefixes[kind];
    switch (result.error) {
        case "missing_kind":
            throw new ValidationError(`${label}: missing "${expectedPrefix}_" prefix`);
        case "wrong_kind":
            throw new ValidationError(
                `${label}: expected "${expectedPrefix}_" prefix, got "${result.gotPrefix}_"`,
            );
        case "unknown_kind":
            throw new ValidationError(
                `${label}: unknown public ID prefix "${result.gotPrefix}_", expected "${expectedPrefix}_"`,
            );
        case "out_of_range":
            throw new ValidationError(`${label}: public ID out of range`);
        case "malformed":
            throw new ValidationError(`${label}: malformed ${expectedPrefix}_ public ID`);
    }
}

/**
 * Trims surrounding whitespace on an SDK string input, validates it strictly as a canonical
 * `<prefix>_<base58>` ID of `kind`, and returns both the canonical string and decoded `bigint`.
 */
export function requireCanonicalPublicId(
    kind: PublicIdKind,
    input: string,
    label = "id",
): { id: string; value: bigint } {
    const trimmed = typeof input === "string" ? input.trim() : "";
    const value = publicIdToBigInt(kind, trimmed, label);
    return { id: trimmed, value };
}
