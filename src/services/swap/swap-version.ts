/**
 * Returns true when `candidate` is a newer version of the same swap as `current`.
 * For the same `swapId`, a higher `version` is newer and equal versions have identical fields.
 */
export function isSwapNewer(
    candidate: { swapId: string; version: bigint },
    current: { swapId: string; version: bigint },
): boolean {
    return candidate.swapId === current.swapId && candidate.version > current.version;
}
