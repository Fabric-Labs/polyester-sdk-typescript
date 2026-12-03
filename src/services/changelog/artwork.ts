import { ValidationError } from "../../shared/errors.js";

const UINT32_DECIMAL_RE = /^(?:0|[1-9]\d{0,9})$/u;
const UINT32_MAX = 0xffff_ffff;

/**
 * Parses a changelog post artwork's `documentJson` into a JSON object.
 * Returns `null` when `documentJson` is omitted or empty (preset-only artwork).
 * Throws {@link ValidationError} if the string is not a valid JSON object.
 */
export function parseChangelogArtworkDocument(artwork: {
    documentJson?: string;
}): Record<string, unknown> | null {
    if (!artwork.documentJson) return null;
    let parsed: unknown;
    try {
        parsed = JSON.parse(artwork.documentJson);
    } catch (error) {
        throw new ValidationError("Changelog artwork documentJson is not valid JSON.", {
            cause: error,
        });
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new ValidationError("Changelog artwork documentJson must be a JSON object.");
    }
    return parsed as Record<string, unknown>;
}

/**
 * Parses a changelog post artwork's canonical decimal `seed` string into an unsigned 32-bit
 * integer (`0` to `4294967295`). Throws {@link ValidationError} if `seed` is not in range or
 * has leading zeros or non-digits.
 */
export function parseChangelogArtworkSeed(artwork: { seed: string }): number {
    if (!UINT32_DECIMAL_RE.test(artwork.seed)) {
        throw new ValidationError(
            "Changelog artwork seed must be a canonical unsigned 32-bit decimal integer.",
        );
    }
    const value = Number(artwork.seed);
    if (!Number.isSafeInteger(value) || value < 0 || value > UINT32_MAX) {
        throw new ValidationError("Changelog artwork seed must be between 0 and 4294967295.");
    }
    return value;
}
