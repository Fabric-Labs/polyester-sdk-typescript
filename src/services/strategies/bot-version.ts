import { compareUnsignedIntegerStrings } from "../../shared/reconciliation.js";

/**
 * Returns true when `candidate` is a newer version of the same strategy bot as `current`.
 * Works with both `StrategyBotDetails` (from `strategies.getBot`) and `StrategyBotUpdate`.
 */
export function isStrategyBotNewer(
    candidate: { bot: { botId: string }; version: string },
    current: { bot: { botId: string }; version: string },
): boolean {
    return (
        candidate.bot.botId === current.bot.botId &&
        compareUnsignedIntegerStrings(candidate.version, current.version) > 0
    );
}
