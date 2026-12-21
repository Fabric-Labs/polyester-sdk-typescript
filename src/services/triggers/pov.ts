/** Minimum POV participation rate in basis points (1%). */
export const POV_MIN_PARTICIPATION_RATE_BPS = 100;

/** Maximum POV participation rate in basis points (50%). */
export const POV_MAX_PARTICIPATION_RATE_BPS = 5_000;

/** Minimum POV duration in milliseconds (1 minute). */
export const POV_MIN_DURATION_MS = 60_000;

/** Maximum POV duration in milliseconds (24 hours). */
export const POV_MAX_DURATION_MS = 86_400_000;

const UNSIGNED_DECIMAL_RE = /^(\d+)(?:\.(\d+))?$/u;
const IEEE754_SIGNIFICAND_BITS = 53;
const IEEE754_MAX_NORMAL_NEG_EXP = 1022;
const IEEE754_MIN_SUBNORMAL_NEG_EXP = 1074;

function parseUnsignedDecimal(value: string): { digits: bigint; scale: number } | null {
    const match = UNSIGNED_DECIMAL_RE.exec(value.trim());
    if (!match) return null;
    const whole = match[1]!;
    const frac = match[2] ?? "";
    return { digits: BigInt(`${whole}${frac}`), scale: frac.length };
}

/**
 * Exact IEEE-754 round-to-nearest-even division for `0 < numerator < denominator`,
 * avoiding both fixed-point underflow on small positive ratios and float overflow
 * on >128-bit magnitudes.
 */
function ratioToNumber(numerator: bigint, denominator: bigint): number {
    const numBits = numerator.toString(2).length;
    const denBits = denominator.toString(2).length;
    const expDiff = denBits - numBits;
    const shift =
        numerator << BigInt(expDiff) < denominator
            ? expDiff + IEEE754_SIGNIFICAND_BITS
            : expDiff + IEEE754_SIGNIFICAND_BITS - 1;

    if (shift > IEEE754_MIN_SUBNORMAL_NEG_EXP + IEEE754_SIGNIFICAND_BITS) return 0;

    const scaledNumerator = numerator << BigInt(shift);
    let quotient = scaledNumerator / denominator;
    const remainder = scaledNumerator % denominator;
    const twiceRemainder = remainder * 2n;
    if (
        twiceRemainder > denominator ||
        (twiceRemainder === denominator && (quotient & 1n) === 1n)
    ) {
        quotient += 1n;
    }

    if (shift <= IEEE754_MAX_NORMAL_NEG_EXP) {
        return Number(quotient) * 2 ** -shift;
    }
    return (
        Number(quotient) *
        2 ** -IEEE754_MAX_NORMAL_NEG_EXP *
        2 ** -(shift - IEEE754_MAX_NORMAL_NEG_EXP)
    );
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
    if (executedAligned === 0n) return 0;
    if (executedAligned === denominator) return 1;

    return ratioToNumber(executedAligned, denominator);
}
