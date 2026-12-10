import type * as Proto from "../../gen/strategies/v1/strategies_pb.js";
import { enumLabel } from "../../shared/proto-enum-codec.js";
import { tsObjToMs } from "../../utils/time.js";
import { StrategyOrderSideCodec } from "./strategies.codecs.js";
import {
    FilmLevelEndCodec,
    FilmLevelKindCodec,
    FilmLineKindCodec,
    FilmPaneCodec,
    FilmPrimerCodec,
    FilmReadingBoundCodec,
    FilmReadingUnitCodec,
    FilmRiskCodec,
    FilmRuleSideCodec,
    FilmRuleToneCodec,
    FilmSceneIconCodec,
    FilmStepKindCodec,
    FilmStopStateCodec,
    FilmStretchFigureCodec,
    FilmStretchLimitCodec,
    FilmTradeMomentDoesCodec,
    StrategyFilmAbsentReasonCodec,
    StrategyFilmStatusCodec,
} from "./strategy-film.codecs.js";

const ms = (t: Proto.FilmVoice["urlExpiresAt"]) => tsObjToMs(t) ?? null;

function formatFilmDrawn(d: Proto.FilmDrawn | undefined) {
    if (!d) return null;
    return {
        mins: d.mins,
        maxs: d.maxs,
        maxFirst: d.maxFirst,
        atSteps: d.atSteps,
        fromSlot: d.fromSlot,
    };
}

function formatFilmStretch(s: Proto.FilmStretch | undefined) {
    if (!s) return null;
    return {
        fromTsSec: Number(s.fromTsSec),
        fromValue: s.fromValue,
        toTsSec: Number(s.toTsSec),
        toValue: s.toValue,
    };
}

function formatFilmTapeCounts(c: Proto.FilmTapeCounts | undefined) {
    if (!c) return null;
    return {
        quotes: c.quotes,
        trades: c.trades,
        calls: c.calls,
        replaced: c.replaced,
        dropped: c.dropped,
    };
}

function formatFilmTape(t: Proto.FilmTape | undefined) {
    if (!t) return null;
    return {
        tickSize: t.tickSize,
        stepSize: t.stepSize,
        baseTicks: t.baseTicks,
        feedLatencyMs: t.feedLatencyMs,
        orderLatencyMs: t.orderLatencyMs,
        settlementDelayMs: t.settlementDelayMs,
        intervalMs: t.intervalMs,
        counts: formatFilmTapeCounts(t.counts),
        /** Packed sint64 rows, 9 numbers each: slot, loBid, hiBid, loAsk, hiAsk, minSpread, maxSpread, boughtLots, soldLots. */
        tape: t.tape,
        closeUps: t.closeUps.map((c) => ({
            stepId: c.stepId,
            startMs: Number(c.startMs),
            endMs: Number(c.endMs),
            counts: formatFilmTapeCounts(c.counts),
            /** Packed sint64 rows, 6 numbers each: offsetMs, updateId, bidTicks, askTicks, bidLots, askLots. */
            quotes: c.quotes,
            /** Packed sint64 rows, 4 numbers each: offsetMs, tradeId, priceTicks, signedLots. */
            trades: c.trades,
            /** Packed sint64 rows, 4 numbers each: offsetMs, wakingEventId, replaced, dropped. */
            calls: c.calls,
            /** Packed sint64 rows as `tape`, with 50 ms slots, when too busy for quotes/trades. */
            slots: c.slots,
            callStepIds: c.callStepIds,
            readings: c.readings.map((r) => ({
                callIndex: r.callIndex,
                values: r.values.map((v) => ({ keyIndex: v.keyIndex, value: v.value })),
            })),
        })),
        moments: t.moments.map((m) => ({
            stepId: m.stepId,
            atMs: Number(m.atMs),
            reason: m.reason,
            fillMs: Number(m.fillMs),
            fillPrice: m.fillPrice,
            fillQty: m.fillQty,
            limitPrice: m.limitPrice,
            arrivalTouch: m.arrivalTouch,
            outcome: m.outcome,
            levelId: m.levelId,
            settledMs: Number(m.settledMs),
        })),
        levels: t.levels.map((l) => ({
            levelId: l.levelId,
            installedMs: Number(l.installedMs),
            firedMs: Number(l.firedMs),
            endedMs: Number(l.endedMs),
        })),
        markOffsetMs: t.markOffsetMs,
        stepOffsetMs: t.stepOffsetMs,
        startMs: Number(t.startMs),
        endMs: Number(t.endMs),
        settings: t.settings.map((s) => ({ name: s.name, kind: s.kind, value: s.value })),
        tradesRead: t.tradesRead,
        snapshots: t.snapshots.map((s) => ({
            stepId: s.stepId,
            /** 6 sint64 numbers: ageMs, updateId, bidAbsTicks, askAbsTicks, bidLots, askLots. */
            quote: s.quote,
            /** Packed sint64 rows, 4 numbers each: ageMs, tradeId, priceAbsTicks, signedLots. */
            trades: s.trades,
        })),
        plotKeys: t.plotKeys,
    };
}

function formatFilmData(d: Proto.FilmData | undefined) {
    if (!d) return null;
    return {
        startTsSec: Number(d.startTsSec),
        endTsSec: Number(d.endTsSec),
        slots: d.slots,
        markets: d.markets,
        charts: d.charts.map((c) => ({ id: c.id, lineIds: c.lineIds })),
        lines: d.lines.map((l) => ({
            id: l.id,
            kind: enumLabel(FilmLineKindCodec.protoToOutput, l.kind),
            chartId: l.chartId,
            market: l.market,
            indicator: l.indicator,
            timeframe: l.timeframe,
            parameters: l.parameters,
            extra: l.extra,
            drawn: formatFilmDrawn(l.drawn),
        })),
        linesLeftOut: d.linesLeftOut,
        levels: d.levels.map((l) => ({
            id: l.id,
            kind: enumLabel(FilmLevelKindCodec.protoToOutput, l.kind),
            ocoLeg: l.ocoLeg,
            market: l.market,
            side: enumLabel(StrategyOrderSideCodec.protoToOutput, l.side),
            above: l.above,
            chartId: l.chartId,
            reason: l.reason,
            placedTsSec: Number(l.placedTsSec),
            spans: l.spans.map((s) => ({
                fromTsSec: Number(s.fromTsSec),
                toTsSec: Number(s.toTsSec),
                price: s.price,
            })),
            moving: formatFilmDrawn(l.moving),
            end: enumLabel(FilmLevelEndCodec.protoToOutput, l.end),
            endTsSec: Number(l.endTsSec),
            lineId: l.lineId,
            condition: l.condition,
        })),
        levelsLeftOut: d.levelsLeftOut,
        marks: d.marks.map((m) => ({
            tsSec: Number(m.tsSec),
            market: m.market,
            side: enumLabel(StrategyOrderSideCodec.protoToOutput, m.side),
            price: m.price,
            qty: m.qty,
            stepId: m.stepId,
        })),
        markCounts: d.markCounts.map((c) => ({
            slot: c.slot,
            market: c.market,
            side: enumLabel(StrategyOrderSideCodec.protoToOutput, c.side),
            fills: c.fills,
        })),
        steps: d.steps.map((s) => ({
            id: s.id,
            kind: enumLabel(FilmStepKindCodec.protoToOutput, s.kind),
            tsSec: Number(s.tsSec),
            lastTsSec: Number(s.lastTsSec),
            actions: s.actions.map((a) => ({
                side: enumLabel(StrategyOrderSideCodec.protoToOutput, a.side),
                market: a.market,
                what: a.what,
                reason: a.reason,
                levelId: a.levelId,
            })),
            log: s.log,
            placedByStepId: s.placedByStepId,
            levelId: s.levelId,
            causes: s.causes.map((c) => ({
                lineId: c.lineId,
                levelId: c.levelId,
                otherLineId: c.otherLineId,
                above: c.above,
            })),
            /** How a buy was sized from its stop, as exact decimal strings; null otherwise. */
            sizing: s.sizing
                ? {
                      price: s.sizing.price,
                      atr: s.sizing.atr,
                      stopDistance: s.sizing.stopDistance,
                      riskQuote: s.sizing.riskQuote,
                      equity: s.sizing.equity,
                      qty: s.sizing.qty,
                      stopLevelId: s.sizing.stopLevelId,
                  }
                : null,
        })),
        biggestFall: formatFilmStretch(d.biggestFall),
        longestWait: formatFilmStretch(d.longestWait),
        bestRun: formatFilmStretch(d.bestRun),
        biggestHeldFall: d.biggestHeldFall
            ? {
                  market: d.biggestHeldFall.market,
                  fall: formatFilmStretch(d.biggestHeldFall.fall),
              }
            : null,
        recap: d.recap
            ? {
                  filledOrders: d.recap.filledOrders,
                  closesHeld: Number(d.recap.closesHeld),
                  closes: Number(d.recap.closes),
                  upside: d.recap.upside,
              }
            : null,
        stopState: enumLabel(FilmStopStateCodec.protoToOutput, d.stopState),
        risks: d.risks.map((r) => ({
            risk: enumLabel(FilmRiskCodec.protoToOutput, r.risk),
            title: r.title,
            sentence: r.sentence,
        })),
        coins: d.coins.map((c) => ({ asset: c.asset, market: c.market })),
        checks: d.checks,
        notShown: d.notShown.map((n) => ({ label: n.label })),
        tape: formatFilmTape(d.tape),
        /** Consecutive candle runs per market; prices are exact decimal strings. */
        bars: (d.bars ?? []).map((b) => ({
            market: b.market,
            firstTsSec: Number(b.firstTsSec),
            barSec: b.barSec,
            opens: b.opens,
            highs: b.highs,
            lows: b.lows,
            closes: b.closes,
            timeframe: b.timeframe,
        })),
    };
}

export type StrategyFilmData = NonNullable<ReturnType<typeof formatFilmData>>;

function formatHookPicture(p: Proto.FilmHookPicture) {
    if (p.picture.case === "icon") {
        return {
            type: "icon" as const,
            icon: enumLabel(FilmSceneIconCodec.protoToOutput, p.picture.value),
            label: p.label,
        };
    }
    if (p.picture.case === "coin") {
        return {
            type: "coin" as const,
            coin: p.picture.value,
            label: p.label,
        };
    }
    return { type: "unspecified" as const, label: p.label };
}

function formatFilmSceneKind(k: Proto.FilmScene["kind"]) {
    switch (k.case) {
        case "hook":
            return {
                type: "hook" as const,
                pictures: k.value.pictures.map(formatHookPicture),
            };
        case "watch":
            return {
                type: "watch" as const,
                pane: enumLabel(FilmPaneCodec.protoToOutput, k.value.pane),
                seriesIds: k.value.seriesIds,
                levelIds: k.value.levelIds,
                range: k.value.range,
                nearStepId: k.value.nearStepId,
                tight: k.value.tight,
                /** Film step ID of a buy whose sizing the scene measures; empty for none. */
                sizingStepId: k.value.sizingStepId ?? "",
            };
        case "rule":
            return {
                type: "rule" as const,
                pane: enumLabel(FilmPaneCodec.protoToOutput, k.value.pane),
                levelId: k.value.levelId,
                side: enumLabel(FilmRuleSideCodec.protoToOutput, k.value.side),
                tone: enumLabel(FilmRuleToneCodec.protoToOutput, k.value.tone),
                held: k.value.held,
            };
        case "tradeMoment":
            return {
                type: "trade_moment" as const,
                pane: enumLabel(FilmPaneCodec.protoToOutput, k.value.pane),
                stepId: k.value.stepId,
                leadStepId: k.value.leadStepId,
                tight: k.value.tight,
                does: enumLabel(FilmTradeMomentDoesCodec.protoToOutput, k.value.does),
            };
        case "fastForward":
            return {
                type: "fast_forward" as const,
                pane: enumLabel(FilmPaneCodec.protoToOutput, k.value.pane),
            };
        case "stretch":
            return {
                type: "stretch" as const,
                pane: enumLabel(FilmPaneCodec.protoToOutput, k.value.pane),
                stretchId: k.value.stretchId,
                figure: enumLabel(FilmStretchFigureCodec.protoToOutput, k.value.figure),
                limit: enumLabel(FilmStretchLimitCodec.protoToOutput, k.value.limit),
            };
        case "primer":
            return {
                type: "primer" as const,
                primer: enumLabel(FilmPrimerCodec.protoToOutput, k.value.primer),
            };
        case "closeUp":
            return {
                type: "close_up" as const,
                stepId: k.value.stepId,
            };
        case "decision":
            return {
                type: "decision" as const,
                stepId: k.value.stepId,
                readings: k.value.readings.map((r) => ({
                    label: r.label,
                    valueKey: r.valueKey,
                    limitKey: r.limitKey,
                    passKey: r.passKey,
                    bound: enumLabel(FilmReadingBoundCodec.protoToOutput, r.bound),
                    unit: enumLabel(FilmReadingUnitCodec.protoToOutput, r.unit),
                })),
            };
        case "recap":
            return { type: "recap" as const };
        default:
            return { type: "unspecified" as const };
    }
}

function formatFilmScene(s: Proto.FilmScene) {
    return {
        caption: s.caption,
        cue: s.cue,
        icon: enumLabel(FilmSceneIconCodec.protoToOutput, s.icon),
        title: s.title,
        durationMs: s.durationMs,
        voice: s.voice
            ? {
                  url: s.voice.url,
                  urlExpiresAt: ms(s.voice.urlExpiresAt),
                  startMs: s.voice.startMs,
                  durationMs: s.voice.durationMs,
                  wordStartMs: s.voice.wordStartMs,
                  wordEndMs: s.voice.wordEndMs,
              }
            : null,
        kind: formatFilmSceneKind(s.kind),
    };
}

export type StrategyFilmScene = ReturnType<typeof formatFilmScene>;

export function formatStrategyFilm(f: Proto.StrategyFilm) {
    return {
        status: enumLabel(StrategyFilmStatusCodec.protoToOutput, f.status),
        /** Set when `status` is `"absent"`; `"unspecified"` otherwise. */
        absentReason: enumLabel(StrategyFilmAbsentReasonCodec.protoToOutput, f.absentReason),
        versionId: f.versionId,
        effectiveSettings: f.effectiveSettings.map((s) => ({
            name: s.name,
            value: s.value,
            description: s.description,
            kind: s.kind,
            asset: s.asset,
        })),
        defaultSettingsFilm: f.defaultSettingsFilm,
        filmId: f.filmId,
        format: f.format,
        data: formatFilmData(f.data),
        scenes: f.scenes.map(formatFilmScene),
    };
}

export type StrategyFilm = ReturnType<typeof formatStrategyFilm>;
