import { compareUnsignedIntegerStrings } from "../../shared/reconciliation.js";

/**
 * Returns true when `candidate` is a newer version of the same swap as `current`.
 * For the same `swapId`, a higher `version` is newer and equal versions have identical fields.
 */
export function isSwapNewer(
    candidate: { swapId: string; version: string },
    current: { swapId: string; version: string },
): boolean {
    return (
        candidate.swapId === current.swapId &&
        compareUnsignedIntegerStrings(candidate.version, current.version) > 0
    );
}
