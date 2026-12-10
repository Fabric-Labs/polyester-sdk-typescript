import * as Proto from "../../gen/strategies/v1/strategies_pb.js";
import type { ProtoToOutput } from "../../utils/types.js";

export const STRATEGY_FILM_STATUS_VALUES = ["ready", "preparing", "absent"] as const;
export type StrategyFilmStatus = (typeof STRATEGY_FILM_STATUS_VALUES)[number];

export const StrategyFilmStatusCodec = {
    protoToOutput: {
        [Proto.StrategyFilm_Status.STATUS_UNSPECIFIED]: "unspecified",
        [Proto.StrategyFilm_Status.READY]: "ready",
        [Proto.StrategyFilm_Status.PREPARING]: "preparing",
        [Proto.StrategyFilm_Status.ABSENT]: "absent",
    } satisfies ProtoToOutput<Proto.StrategyFilm_Status, StrategyFilmStatus>,
} as const;

export const STRATEGY_FILM_ABSENT_REASON_VALUES = [
    "not_started",
    "version_not_ready",
    "settings_incomplete",
    "cannot_be_simulated",
    "no_action_on_any_path",
    "film_check_failed",
    "too_large",
    "timed_out",
    "checks_not_passed",
    "narration_failed",
    "daily_limit",
    "film_failed",
    "settings_unsupported",
] as const;
export type StrategyFilmAbsentReason = (typeof STRATEGY_FILM_ABSENT_REASON_VALUES)[number];

export const StrategyFilmAbsentReasonCodec = {
    protoToOutput: {
        [Proto.StrategyFilm_AbsentReason.ABSENT_REASON_UNSPECIFIED]: "unspecified",
        [Proto.StrategyFilm_AbsentReason.NOT_STARTED]: "not_started",
        [Proto.StrategyFilm_AbsentReason.VERSION_NOT_READY]: "version_not_ready",
        [Proto.StrategyFilm_AbsentReason.SETTINGS_INCOMPLETE]: "settings_incomplete",
        [Proto.StrategyFilm_AbsentReason.CANNOT_BE_SIMULATED]: "cannot_be_simulated",
        [Proto.StrategyFilm_AbsentReason.NO_ACTION_ON_ANY_PATH]: "no_action_on_any_path",
        [Proto.StrategyFilm_AbsentReason.FILM_CHECK_FAILED]: "film_check_failed",
        [Proto.StrategyFilm_AbsentReason.TOO_LARGE]: "too_large",
        [Proto.StrategyFilm_AbsentReason.TIMED_OUT]: "timed_out",
        [Proto.StrategyFilm_AbsentReason.CHECKS_NOT_PASSED]: "checks_not_passed",
        [Proto.StrategyFilm_AbsentReason.NARRATION_FAILED]: "narration_failed",
        [Proto.StrategyFilm_AbsentReason.DAILY_LIMIT]: "daily_limit",
        [Proto.StrategyFilm_AbsentReason.FILM_FAILED]: "film_failed",
        [Proto.StrategyFilm_AbsentReason.SETTINGS_UNSUPPORTED]: "settings_unsupported",
    } satisfies ProtoToOutput<Proto.StrategyFilm_AbsentReason, StrategyFilmAbsentReason>,
} as const;

export const FILM_PANE_VALUES = ["chart", "watch", "measure", "balance"] as const;
export type FilmPane = (typeof FILM_PANE_VALUES)[number];

export const FilmPaneCodec = {
    protoToOutput: {
        [Proto.FilmPane.PANE_UNSPECIFIED]: "unspecified",
        [Proto.FilmPane.CHART]: "chart",
        [Proto.FilmPane.WATCH]: "watch",
        [Proto.FilmPane.MEASURE]: "measure",
        [Proto.FilmPane.BALANCE]: "balance",
    } satisfies ProtoToOutput<Proto.FilmPane, FilmPane>,
} as const;

export const FILM_SCENE_ICON_VALUES = [
    "bot",
    "watch",
    "dip",
    "rise",
    "fall",
    "buy",
    "sell",
    "switch",
    "zone",
    "clock",
    "fast",
    "warning",
    "shield",
    "loop",
    "crown",
    "cash",
    "bolt",
    "flag",
] as const;
export type FilmSceneIcon = (typeof FILM_SCENE_ICON_VALUES)[number];

export const FilmSceneIconCodec = {
    protoToOutput: {
        [Proto.FilmScene_Icon.ICON_UNSPECIFIED]: "unspecified",
        [Proto.FilmScene_Icon.BOT]: "bot",
        [Proto.FilmScene_Icon.WATCH]: "watch",
        [Proto.FilmScene_Icon.DIP]: "dip",
        [Proto.FilmScene_Icon.RISE]: "rise",
        [Proto.FilmScene_Icon.FALL]: "fall",
        [Proto.FilmScene_Icon.BUY]: "buy",
        [Proto.FilmScene_Icon.SELL]: "sell",
        [Proto.FilmScene_Icon.SWITCH]: "switch",
        [Proto.FilmScene_Icon.ZONE]: "zone",
        [Proto.FilmScene_Icon.CLOCK]: "clock",
        [Proto.FilmScene_Icon.FAST]: "fast",
        [Proto.FilmScene_Icon.WARNING]: "warning",
        [Proto.FilmScene_Icon.SHIELD]: "shield",
        [Proto.FilmScene_Icon.LOOP]: "loop",
        [Proto.FilmScene_Icon.CROWN]: "crown",
        [Proto.FilmScene_Icon.CASH]: "cash",
        [Proto.FilmScene_Icon.BOLT]: "bolt",
        [Proto.FilmScene_Icon.FLAG]: "flag",
    } satisfies ProtoToOutput<Proto.FilmScene_Icon, FilmSceneIcon>,
} as const;

export const FILM_RULE_SIDE_VALUES = ["above", "below"] as const;
export type FilmRuleSide = (typeof FILM_RULE_SIDE_VALUES)[number];

export const FilmRuleSideCodec = {
    protoToOutput: {
        [Proto.FilmRuleScene_Side.SIDE_UNSPECIFIED]: "unspecified",
        [Proto.FilmRuleScene_Side.ABOVE]: "above",
        [Proto.FilmRuleScene_Side.BELOW]: "below",
    } satisfies ProtoToOutput<Proto.FilmRuleScene_Side, FilmRuleSide>,
} as const;

export const FILM_RULE_TONE_VALUES = ["buy", "sell", "neutral"] as const;
export type FilmRuleTone = (typeof FILM_RULE_TONE_VALUES)[number];

export const FilmRuleToneCodec = {
    protoToOutput: {
        [Proto.FilmRuleScene_Tone.TONE_UNSPECIFIED]: "unspecified",
        [Proto.FilmRuleScene_Tone.BUY]: "buy",
        [Proto.FilmRuleScene_Tone.SELL]: "sell",
        [Proto.FilmRuleScene_Tone.NEUTRAL]: "neutral",
    } satisfies ProtoToOutput<Proto.FilmRuleScene_Tone, FilmRuleTone>,
} as const;

export const FILM_TRADE_MOMENT_DOES_VALUES = ["buy", "sell", "stop_loss", "take_profit"] as const;
export type FilmTradeMomentDoes = (typeof FILM_TRADE_MOMENT_DOES_VALUES)[number];

export const FilmTradeMomentDoesCodec = {
    protoToOutput: {
        [Proto.FilmTradeMomentScene_Does.DOES_UNSPECIFIED]: "unspecified",
        [Proto.FilmTradeMomentScene_Does.BUY]: "buy",
        [Proto.FilmTradeMomentScene_Does.SELL]: "sell",
        [Proto.FilmTradeMomentScene_Does.STOP_LOSS]: "stop_loss",
        [Proto.FilmTradeMomentScene_Does.TAKE_PROFIT]: "take_profit",
    } satisfies ProtoToOutput<Proto.FilmTradeMomentScene_Does, FilmTradeMomentDoes>,
} as const;

export const FILM_STRETCH_FIGURE_VALUES = ["change", "length"] as const;
export type FilmStretchFigure = (typeof FILM_STRETCH_FIGURE_VALUES)[number];

export const FilmStretchFigureCodec = {
    protoToOutput: {
        [Proto.FilmStretchScene_Figure.FIGURE_UNSPECIFIED]: "unspecified",
        [Proto.FilmStretchScene_Figure.CHANGE]: "change",
        [Proto.FilmStretchScene_Figure.LENGTH]: "length",
    } satisfies ProtoToOutput<Proto.FilmStretchScene_Figure, FilmStretchFigure>,
} as const;

export const FILM_STRETCH_LIMIT_VALUES = ["stop_loss", "no_stop_loss"] as const;
export type FilmStretchLimit = (typeof FILM_STRETCH_LIMIT_VALUES)[number];

export const FilmStretchLimitCodec = {
    protoToOutput: {
        [Proto.FilmStretchScene_Limit.LIMIT_UNSPECIFIED]: "unspecified",
        [Proto.FilmStretchScene_Limit.STOP_LOSS]: "stop_loss",
        [Proto.FilmStretchScene_Limit.NO_STOP_LOSS]: "no_stop_loss",
    } satisfies ProtoToOutput<Proto.FilmStretchScene_Limit, FilmStretchLimit>,
} as const;

export const FILM_PRIMER_VALUES = [
    "market_order",
    "limit_order",
    "take_profit",
    "stop_loss",
    "trailing_stop",
    "oco",
    "average_price",
    "short",
    "funding",
] as const;
export type FilmPrimer = (typeof FILM_PRIMER_VALUES)[number];

export const FilmPrimerCodec = {
    protoToOutput: {
        [Proto.FilmPrimerScene_Primer.PRIMER_UNSPECIFIED]: "unspecified",
        [Proto.FilmPrimerScene_Primer.MARKET_ORDER]: "market_order",
        [Proto.FilmPrimerScene_Primer.LIMIT_ORDER]: "limit_order",
        [Proto.FilmPrimerScene_Primer.TAKE_PROFIT]: "take_profit",
        [Proto.FilmPrimerScene_Primer.STOP_LOSS]: "stop_loss",
        [Proto.FilmPrimerScene_Primer.TRAILING_STOP]: "trailing_stop",
        [Proto.FilmPrimerScene_Primer.OCO]: "oco",
        [Proto.FilmPrimerScene_Primer.AVERAGE_PRICE]: "average_price",
        [Proto.FilmPrimerScene_Primer.SHORT]: "short",
        [Proto.FilmPrimerScene_Primer.FUNDING]: "funding",
    } satisfies ProtoToOutput<Proto.FilmPrimerScene_Primer, FilmPrimer>,
} as const;

export const FILM_READING_BOUND_VALUES = ["at_most", "at_least"] as const;
export type FilmReadingBound = (typeof FILM_READING_BOUND_VALUES)[number];

export const FilmReadingBoundCodec = {
    protoToOutput: {
        [Proto.FilmReading_Bound.BOUND_UNSPECIFIED]: "unspecified",
        [Proto.FilmReading_Bound.AT_MOST]: "at_most",
        [Proto.FilmReading_Bound.AT_LEAST]: "at_least",
    } satisfies ProtoToOutput<Proto.FilmReading_Bound, FilmReadingBound>,
} as const;

export const FILM_READING_UNIT_VALUES = ["bps", "percent"] as const;
export type FilmReadingUnit = (typeof FILM_READING_UNIT_VALUES)[number];

export const FilmReadingUnitCodec = {
    protoToOutput: {
        [Proto.FilmReading_Unit.UNIT_UNSPECIFIED]: "unspecified",
        [Proto.FilmReading_Unit.BPS]: "bps",
        [Proto.FilmReading_Unit.PERCENT]: "percent",
    } satisfies ProtoToOutput<Proto.FilmReading_Unit, FilmReadingUnit>,
} as const;

export const FILM_STOP_STATE_VALUES = ["seen", "none", "unknown", "bot_run"] as const;
export type FilmStopState = (typeof FILM_STOP_STATE_VALUES)[number];

export const FilmStopStateCodec = {
    protoToOutput: {
        [Proto.FilmData_StopState.STOP_STATE_UNSPECIFIED]: "unspecified",
        [Proto.FilmData_StopState.SEEN]: "seen",
        [Proto.FilmData_StopState.NONE]: "none",
        [Proto.FilmData_StopState.UNKNOWN]: "unknown",
        [Proto.FilmData_StopState.BOT_RUN]: "bot_run",
    } satisfies ProtoToOutput<Proto.FilmData_StopState, FilmStopState>,
} as const;

export const FILM_RISK_VALUES = [
    "fell_while_holding",
    "fees_ate_the_gain",
    "no_stop",
    "long_waits",
    "stopped_out_at_a_loss",
] as const;
export type FilmRiskKind = (typeof FILM_RISK_VALUES)[number];

export const FilmRiskCodec = {
    protoToOutput: {
        [Proto.FilmData_Risk.RISK_UNSPECIFIED]: "unspecified",
        [Proto.FilmData_Risk.FELL_WHILE_HOLDING]: "fell_while_holding",
        [Proto.FilmData_Risk.FEES_ATE_THE_GAIN]: "fees_ate_the_gain",
        [Proto.FilmData_Risk.NO_STOP]: "no_stop",
        [Proto.FilmData_Risk.LONG_WAITS]: "long_waits",
        [Proto.FilmData_Risk.STOPPED_OUT_AT_A_LOSS]: "stopped_out_at_a_loss",
    } satisfies ProtoToOutput<Proto.FilmData_Risk, FilmRiskKind>,
} as const;

export const FILM_LINE_KIND_VALUES = ["price", "indicator", "balance"] as const;
export type FilmLineKind = (typeof FILM_LINE_KIND_VALUES)[number];

export const FilmLineKindCodec = {
    protoToOutput: {
        [Proto.FilmLine_Kind.KIND_UNSPECIFIED]: "unspecified",
        [Proto.FilmLine_Kind.PRICE]: "price",
        [Proto.FilmLine_Kind.INDICATOR]: "indicator",
        [Proto.FilmLine_Kind.BALANCE]: "balance",
    } satisfies ProtoToOutput<Proto.FilmLine_Kind, FilmLineKind>,
} as const;

export const FILM_LEVEL_KIND_VALUES = [
    "watch",
    "limit",
    "stop_loss",
    "take_profit",
    "trailing_stop",
    "twap",
    "threshold",
    "bot_stop",
    "bot_take_profit",
] as const;
export type FilmLevelKind = (typeof FILM_LEVEL_KIND_VALUES)[number];

export const FilmLevelKindCodec = {
    protoToOutput: {
        [Proto.FilmLevel_Kind.KIND_UNSPECIFIED]: "unspecified",
        [Proto.FilmLevel_Kind.WATCH]: "watch",
        [Proto.FilmLevel_Kind.LIMIT]: "limit",
        [Proto.FilmLevel_Kind.STOP_LOSS]: "stop_loss",
        [Proto.FilmLevel_Kind.TAKE_PROFIT]: "take_profit",
        [Proto.FilmLevel_Kind.TRAILING_STOP]: "trailing_stop",
        [Proto.FilmLevel_Kind.TWAP]: "twap",
        [Proto.FilmLevel_Kind.THRESHOLD]: "threshold",
        [Proto.FilmLevel_Kind.BOT_STOP]: "bot_stop",
        [Proto.FilmLevel_Kind.BOT_TAKE_PROFIT]: "bot_take_profit",
    } satisfies ProtoToOutput<Proto.FilmLevel_Kind, FilmLevelKind>,
} as const;

export const FILM_LEVEL_END_VALUES = [
    "filled",
    "fired",
    "completed",
    "cancelled",
    "expired",
    "failed",
    "crossed",
    "removed",
    "window_end",
] as const;
export type FilmLevelEnd = (typeof FILM_LEVEL_END_VALUES)[number];

export const FilmLevelEndCodec = {
    protoToOutput: {
        [Proto.FilmLevel_End.END_UNSPECIFIED]: "unspecified",
        [Proto.FilmLevel_End.FILLED]: "filled",
        [Proto.FilmLevel_End.FIRED]: "fired",
        [Proto.FilmLevel_End.COMPLETED]: "completed",
        [Proto.FilmLevel_End.CANCELLED]: "cancelled",
        [Proto.FilmLevel_End.EXPIRED]: "expired",
        [Proto.FilmLevel_End.FAILED]: "failed",
        [Proto.FilmLevel_End.CROSSED]: "crossed",
        [Proto.FilmLevel_End.REMOVED]: "removed",
        [Proto.FilmLevel_End.WINDOW_END]: "window_end",
    } satisfies ProtoToOutput<Proto.FilmLevel_End, FilmLevelEnd>,
} as const;

export const FILM_STEP_KIND_VALUES = [
    "buy",
    "sell",
    "switch",
    "place",
    "skip",
    "limit_fill",
    "stop_loss",
    "take_profit",
    "trailing_stop",
    "twap",
] as const;
export type FilmStepKind = (typeof FILM_STEP_KIND_VALUES)[number];

export const FilmStepKindCodec = {
    protoToOutput: {
        [Proto.FilmStep_Kind.KIND_UNSPECIFIED]: "unspecified",
        [Proto.FilmStep_Kind.BUY]: "buy",
        [Proto.FilmStep_Kind.SELL]: "sell",
        [Proto.FilmStep_Kind.SWITCH]: "switch",
        [Proto.FilmStep_Kind.PLACE]: "place",
        [Proto.FilmStep_Kind.SKIP]: "skip",
        [Proto.FilmStep_Kind.LIMIT_FILL]: "limit_fill",
        [Proto.FilmStep_Kind.STOP_LOSS]: "stop_loss",
        [Proto.FilmStep_Kind.TAKE_PROFIT]: "take_profit",
        [Proto.FilmStep_Kind.TRAILING_STOP]: "trailing_stop",
        [Proto.FilmStep_Kind.TWAP]: "twap",
    } satisfies ProtoToOutput<Proto.FilmStep_Kind, FilmStepKind>,
} as const;
