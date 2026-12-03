/** Minimum POV participation rate in basis points (1%). */
export const POV_MIN_PARTICIPATION_RATE_BPS = 100;

/** Maximum POV participation rate in basis points (50%). */
export const POV_MAX_PARTICIPATION_RATE_BPS = 5_000;

/** Minimum POV duration in milliseconds (1 minute). */
export const POV_MIN_DURATION_MS = 60_000;

/** Maximum POV duration in milliseconds (24 hours). */
export const POV_MAX_DURATION_MS = 86_400_000;

const UNSIGNED_DECIMAL_RE = /^(\d+)(?:\.(\d+))?$/u;
const PARTICIPATION_PRECISION = 1_000_000_000_000_000n;
const PARTICIPATION_PRECISION_NUMBER = 1e15;

function parseUnsignedDecimal(value: string): { digits: bigint; scale: number } | null {
    const match = UNSIGNED_DECIMAL_RE.exec(value.trim());
    if (!match) return null;
    const whole = match[1]!;
    const frac = match[2] ?? "";
    return { digits: BigInt(`${whole}${frac}`), scale: frac.length };
}

/**
 * Computes a POV trigger's realized participation share:
 * `executedQty / (executedQty + eligibleVolume)`.
 *
 * Returns `null` when no executed quantity or eligible volume has been recorded yet (or if either
 * string is not a non-negative decimal). Uses exact bigint arithmetic so large 128-bit eligible
 * volumes never lose precision or overflow IEEE-754 numbers.
 */
export function povParticipation(details: {
    executedQty: string;
    eligibleVolume: string;
}): number | null {
    const executed = parseUnsignedDecimal(details.executedQty);
    const eligible = parseUnsignedDecimal(details.eligibleVolume);
    if (!executed || !eligible) return null;

    const maxScale = Math.max(executed.scale, eligible.scale);
    const executedAligned = executed.digits * 10n ** BigInt(maxScale - executed.scale);
    const eligibleAligned = eligible.digits * 10n ** BigInt(maxScale - eligible.scale);
    const denominator = executedAligned + eligibleAligned;
    if (denominator === 0n) return null;

    return (
        Number((executedAligned * PARTICIPATION_PRECISION) / denominator) /
        PARTICIPATION_PRECISION_NUMBER
    );
}
