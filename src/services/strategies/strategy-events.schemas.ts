import type * as Proto from "../../gen/strategies/v1/strategies_pb.js";
import { enumLabel } from "../../shared/proto-enum-codec.js";
import { TimeframeCodec } from "../candles/candles.codecs.js";
import { StrategyCrossDirectionCodec, StrategyWeekdayCodec } from "./strategies.codecs.js";

function formatSchedule(s: Proto.StrategySchedule | undefined) {
    switch (s?.when.case) {
        case "intervalSec":
            return { type: "interval" as const, intervalSec: s.when.value };
        case "weekly":
            return {
                type: "weekly" as const,
                weekday: enumLabel(StrategyWeekdayCodec.protoToOutput, s.when.value.weekday),
                /** Minutes after 00:00 UTC, 0 to 1439. */
                minuteOfDay: s.when.value.minuteOfDay,
            };
        default:
            return { type: "unspecified" as const };
    }
}

/**
 * What calls a bot: a manifest event, or a handler no event wakes. Markets and timeframes a
 * setting chooses hold the setting's default for a version, and the bot's choice for a bot.
 */
export function formatStrategyEvent(e: Proto.StrategyEvent) {
    switch (e.event.case) {
        case "schedule":
            return { type: "schedule" as const, schedule: formatSchedule(e.event.value) };
        case "candles":
            return {
                type: "candles" as const,
                market: e.event.value.market,
                timeframe: enumLabel(TimeframeCodec.protoToOutput, e.event.value.timeframe),
            };
        case "priceCross":
            return {
                type: "price_cross" as const,
                market: e.event.value.market,
                direction: enumLabel(
                    StrategyCrossDirectionCodec.protoToOutput,
                    e.event.value.direction,
                ),
                /** Exact decimal string. */
                level: e.event.value.level,
                /** The watch's key, unique among the bot's watches. */
                key: e.event.value.key,
            };
        case "trades":
            return { type: "trades" as const, market: e.event.value.market };
        case "quotes":
            return { type: "quotes" as const, market: e.event.value.market };
        case "handler":
            return { type: "handler" as const, handler: e.event.value };
        default:
            return { type: "unspecified" as const };
    }
}
export type StrategyEvent = ReturnType<typeof formatStrategyEvent>;
