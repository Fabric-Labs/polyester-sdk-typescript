import { create, type MessageInitShape } from "@bufbuild/protobuf";
import * as v from "valibot";
import * as Proto from "../../gen/pnl/v1/pnl_pb.js";
import {
    AccountScopeInputEntries,
    accountScopeToSubaccountId,
} from "../../shared/account-scope.js";
import { enumLabelSchema } from "../../shared/proto-enum-codec.js";
import { BigIntStringSchema, TimestampMsSchema } from "../../shared/schemas.js";
import { PROTOBUF_TIMESTAMP_MAX_MS, PROTOBUF_UINT32_MAX } from "../../shared/wire-bounds.js";
import { msToTimestamp } from "../../utils/timestamp.js";
import { SymbolIdInputSchema } from "../shared.js";
import {
    PROFIT_AND_LOSS_PRODUCT_VALUES,
    PROFIT_AND_LOSS_WINDOW_VALUES,
    ProfitAndLossNoticeCodec,
    ProfitAndLossProductCodec,
    ProfitAndLossWindowCodec,
} from "./profit-and-loss.codecs.js";

const UTC_DAY_MS = 86_400_000;

const SharedPeriodFilterEntries = {
    /**
     * Defaults to the active subaccount. With none, or with `"main"`, a session or main-account
     * API key reads the main account together with every subaccount it owns; a subaccount API
     * key reads its own subaccount.
     */
    ...AccountScopeInputEntries,
    /** Only this product; omit for every product. */
    product: v.optional(v.picklist(PROFIT_AND_LOSS_PRODUCT_VALUES)),
    /** Only this market; omit for every market. */
    symbolId: v.optional(SymbolIdInputSchema),
};

/** `symbolId` filters `markets` only; totals and holdings cover every market. */
export const GetProfitAndLossInputSchema = v.pipe(
    v.strictObject({
        ...SharedPeriodFilterEntries,
        window: v.picklist(PROFIT_AND_LOSS_WINDOW_VALUES),
    }),
    v.transform(
        ({ account, window, product, ...input }) =>
            ({
                ...input,
                subaccountId: accountScopeToSubaccountId(account),
                window: ProfitAndLossWindowCodec.inputToProto[window],
                product: product && ProfitAndLossProductCodec.inputToProto[product],
            }) satisfies MessageInitShape<typeof Proto.GetProfitAndLossRequestSchema>,
    ),
);
export type GetProfitAndLossInput = v.InferInput<typeof GetProfitAndLossInputSchema>;

const UtcMidnightMsInputSchema = (fieldName: string) =>
    v.pipe(
        v.number(),
        v.safeInteger(),
        v.minValue(0, `${fieldName} must be >= 0`),
        v.maxValue(PROTOBUF_TIMESTAMP_MAX_MS, `${fieldName} exceeds the protobuf Timestamp range`),
        v.check((value) => value % UTC_DAY_MS === 0, `${fieldName} must be at 00:00 UTC`),
    );

/** Explicit UTC day interval for `profitAndLoss.getTradingStatistics`. */
export const TradingStatisticsRangeInputSchema = v.pipe(
    v.strictObject({
        /** First UTC day, inclusive, at 00:00 UTC, in epoch milliseconds. Must be today or earlier. */
        startTime: UtcMidnightMsInputSchema("range.startTime"),
        /**
         * First UTC day to leave out, at 00:00 UTC and after `startTime`, in epoch milliseconds.
         * Omit to include the latest published day.
         */
        endTime: v.optional(UtcMidnightMsInputSchema("range.endTime")),
    }),
    v.check(
        (range) => range.endTime === undefined || range.endTime > range.startTime,
        "range.endTime must be after range.startTime",
    ),
);
export type TradingStatisticsRangeInput = v.InferInput<typeof TradingStatisticsRangeInputSchema>;

/** The return figures cover the whole account, whatever `product` and `symbolId` select. */
export const GetTradingStatisticsInputSchema = v.union([
    v.pipe(
        v.strictObject({
            ...SharedPeriodFilterEntries,
            window: v.picklist(PROFIT_AND_LOSS_WINDOW_VALUES),
            range: v.optional(v.undefined()),
        }),
        v.transform(
            ({ account, window, product, range: _range, ...input }) =>
                ({
                    ...input,
                    subaccountId: accountScopeToSubaccountId(account),
                    period: {
                        case: "window" as const,
                        value: ProfitAndLossWindowCodec.inputToProto[window],
                    },
                    product: product && ProfitAndLossProductCodec.inputToProto[product],
                }) satisfies MessageInitShape<typeof Proto.GetTradingStatisticsRequestSchema>,
        ),
    ),
    v.pipe(
        v.strictObject({
            ...SharedPeriodFilterEntries,
            range: TradingStatisticsRangeInputSchema,
            window: v.optional(v.undefined()),
        }),
        v.transform(
            ({ account, range, product, window: _window, ...input }) =>
                ({
                    ...input,
                    subaccountId: accountScopeToSubaccountId(account),
                    period: {
                        case: "range" as const,
                        value: create(Proto.TradingStatisticsRangeSchema, {
                            startTime: msToTimestamp(range.startTime),
                            ...(range.endTime !== undefined
                                ? { endTime: msToTimestamp(range.endTime) }
                                : {}),
                        }),
                    },
                    product: product && ProfitAndLossProductCodec.inputToProto[product],
                }) satisfies MessageInitShape<typeof Proto.GetTradingStatisticsRequestSchema>,
        ),
    ),
]);
export type GetTradingStatisticsInput = v.InferInput<typeof GetTradingStatisticsInputSchema>;

export const ListDailyProfitAndLossInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        /** First day, inclusive: 00:00 UTC of a day, in epoch milliseconds. */
        startTime: v.pipe(v.number(), v.integer()),
        /** Day after the last one, exclusive: 00:00 UTC, at most 366 days after `startTime`. */
        endTime: v.pipe(v.number(), v.integer()),
        /** Days per page; 0 or omitted means 31, at most 366. */
        limit: v.optional(
            v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(PROTOBUF_UINT32_MAX)),
        ),
        /** Previous `nextPageToken`; reuse only with the same account and days. */
        pageToken: v.optional(v.string()),
    }),
    v.transform(({ account, startTime, endTime, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account),
        startTime: msToTimestamp(startTime),
        endTime: msToTimestamp(endTime),
    })),
);
export type ListDailyProfitAndLossInput = v.InferInput<typeof ListDailyProfitAndLossInputSchema>;

/** Omitted on the wire when a price it needs is not available; never reported as `"0"`. */
const OptionalDecimalSchema = v.optional(v.nullable(v.string()), null);
/** Omitted on the wire when closed-sell figures are unavailable; `"0"` means zero sells. */
const OptionalCountSchema = v.pipe(
    v.optional(v.nullable(v.bigint()), null),
    v.transform((value) => (value === null ? null : value.toString())),
);
const OptionalTimestampNullableSchema = v.optional(v.nullable(TimestampMsSchema), null);
const ProductOutputSchema = enumLabelSchema(ProfitAndLossProductCodec.protoToOutput);
const NoticesSchema = v.array(enumLabelSchema(ProfitAndLossNoticeCodec.protoToOutput));

/** USD amounts and quantities are decimal strings; signed unless noted. */
export const ProductProfitAndLossSchema = v.object({
    product: ProductOutputSchema,
    /** Realized PnL of the period's trades, after fees. */
    realizedPnlUsd: v.string(),
    /** Fees net of rebates; negative when rebates exceed fees. */
    feesUsd: v.string(),
    /** Non-negative. */
    volumeUsd: v.string(),
});
export type ProductProfitAndLoss = v.InferOutput<typeof ProductProfitAndLossSchema>;

export const MarketProfitAndLossSchema = v.object({
    symbolId: v.number(),
    ...ProductProfitAndLossSchema.entries,
    tradeCount: BigIntStringSchema,
});
export type MarketProfitAndLoss = v.InferOutput<typeof MarketProfitAndLossSchema>;

/** An asset held now. Quantities are in whole units of the asset. */
export const HoldingProfitAndLossSchema = v.object({
    assetId: v.number(),
    /** Quantity held: the quantity with a known cost plus `untrackedQuantity`. */
    positionQuantity: v.string(),
    /** Quantity of unknown cost, such as deposited coins; never counts toward PnL. */
    untrackedQuantity: v.string(),
    /** USD cost of the quantity with a known cost. */
    costUsd: v.string(),
    /** Null when no quantity has a known cost. */
    entryPriceUsd: OptionalDecimalSchema,
    /** Current USD price per unit at `markTime`, including for holdings with unknown cost; null when unavailable. */
    markPriceUsd: OptionalDecimalSchema,
    /** Null when the mark is unavailable or no quantity has a known cost. */
    unrealizedPnlUsd: OptionalDecimalSchema,
});
export type HoldingProfitAndLoss = v.InferOutput<typeof HoldingProfitAndLossSchema>;

/** Times are epoch milliseconds (UTC); a null figure needs a price that is not available. */
export const ProfitAndLossSchema = v.object({
    windowStart: TimestampMsSchema,
    /** When the figures were last published; trades settled just before may be missing. */
    asOf: TimestampMsSchema,
    /** Time of the prices that value holdings now. */
    markTime: TimestampMsSchema,
    /** `realizedPnlUsd` plus `unrealizedPnlChangeUsd`; transfers are neutral. */
    pnlUsd: OptionalDecimalSchema,
    realizedPnlUsd: v.string(),
    unrealizedPnlChangeUsd: OptionalDecimalSchema,
    unrealizedPnlUsd: OptionalDecimalSchema,
    feesUsd: v.string(),
    volumeUsd: v.string(),
    products: v.array(ProductProfitAndLossSchema),
    /** Ordered by `symbolId`. */
    markets: v.array(MarketProfitAndLossSchema),
    /** Ordered by `assetId`. */
    holdings: v.array(HoldingProfitAndLossSchema),
    notices: NoticesSchema,
});
export type ProfitAndLoss = v.InferOutput<typeof ProfitAndLossSchema>;

export const DailyProfitAndLossSchema = v.object({
    /** 00:00 UTC of the day. */
    day: TimestampMsSchema,
    pnlUsd: OptionalDecimalSchema,
    realizedPnlUsd: v.string(),
    /** Null for today before it closes. */
    unrealizedPnlAtCloseUsd: OptionalDecimalSchema,
    feesUsd: v.string(),
    volumeUsd: v.string(),
    tradeCount: BigIntStringSchema,
    notices: NoticesSchema,
    /** Equity at the 00:00 UTC that starts the day, reserved funds included. */
    startEquityUsd: OptionalDecimalSchema,
    /** Equity at the 00:00 UTC that ends the day; null for today. */
    endEquityUsd: OptionalDecimalSchema,
    /** Deposits and transfers in minus withdrawals and transfers out. */
    netFlowUsd: OptionalDecimalSchema,
    /** Closed sells with known cost and a USD value, including break-even sells; null when unavailable. */
    closedTradeCount: OptionalCountSchema,
    /** Closed sells with strictly positive profit after fees; null when unavailable. */
    winningTradeCount: OptionalCountSchema,
    /** Completed sells for which every unit had unknown cost; null when unavailable. */
    untrackedClosedTradeCount: OptionalCountSchema,
    /** Completed sells whose earlier orders precede available order history; null when unavailable. */
    preCoverageClosedTradeCount: OptionalCountSchema,
    /** Completed known-cost sells for which a USD price was unavailable; null when unavailable. */
    unvaluedClosedTradeCount: OptionalCountSchema,
    /** Winning sells as a percentage of `closedTradeCount`; null when zero or unavailable. */
    winRatePct: OptionalDecimalSchema,
    /** Largest percentage decline in flow-adjusted return since the first requested day, through this UTC close. */
    maxDrawdownPct: OptionalDecimalSchema,
    /** Annualized Sharpe ratio at this final close using the trailing 30 UTC days from `startTime` onward. */
    sharpe: OptionalDecimalSchema,
    /** Usable daily returns in this close's Sharpe sample (0 to 30). */
    sharpeDays: v.optional(v.number(), 0),
});
/**
 * One UTC day of profit and loss. Closed-day return uses the Modified Dietz formula
 * `(end - start - flow) / (start + flow / 2)`, or `(end - flow) / flow` on a zero-equity
 * start day (`start === 0` with positive `flow`), where `start = startEquityUsd`,
 * `end = endEquityUsd`, and `flow = netFlowUsd`.
 */
export type DailyProfitAndLoss = v.InferOutput<typeof DailyProfitAndLossSchema>;

export const ListDailyProfitAndLossResultSchema = v.object({
    days: v.array(DailyProfitAndLossSchema),
    nextPageToken: v.string(),
    asOf: TimestampMsSchema,
    /** Time through which inputs for closed sells were observed (UTC); null when closed counts are absent. */
    closedTradesAsOf: OptionalTimestampNullableSchema,
});
/**
 * One page of days, oldest first, days without activity included; empty `nextPageToken` means no
 * more. Days after the current UTC day are not listed.
 */
export type ListDailyProfitAndLossResult = v.InferOutput<typeof ListDailyProfitAndLossResultSchema>;

export const TradingStatisticsSchema = v.object({
    windowStart: TimestampMsSchema,
    asOf: TimestampMsSchema,
    tradeCount: BigIntStringSchema,
    volumeUsd: v.string(),
    feesUsd: v.string(),
    realizedPnlUsd: v.string(),
    notices: NoticesSchema,
    /**
     * Time-weighted return in percent over closed days, e.g. `"1.25"` for 1.25%; null for `today`.
     * Compounded from each closed day's return (see {@link DailyProfitAndLoss}).
     */
    returnPct: OptionalDecimalSchema,
    /** Largest fall in percent from a previous peak, at day closes. */
    maxDrawdownPct: OptionalDecimalSchema,
    /**
     * Annualized Sharpe ratio for the trailing 30 UTC days; null below 14 usable returns
     * (`sharpe_insufficient_days`), when returns did not vary (`sharpe_zero_variance`), on `today`,
     * or when equity or flow is missing.
     */
    sharpe: OptionalDecimalSchema,
    /** Daily returns used for the requested period's return and drawdown. */
    returnDays: v.number(),
    /** Closed sells with known cost and a USD value, including break-even sells; null when unavailable. */
    closedTradeCount: OptionalCountSchema,
    /** Closed sells with strictly positive profit after fees; null when unavailable. */
    winningTradeCount: OptionalCountSchema,
    /** Completed sells for which every unit had unknown cost; null when unavailable. */
    untrackedClosedTradeCount: OptionalCountSchema,
    /** Completed sells whose earlier orders precede available order history; null when unavailable. */
    preCoverageClosedTradeCount: OptionalCountSchema,
    /** Completed known-cost sells for which a USD price was unavailable; null when unavailable. */
    unvaluedClosedTradeCount: OptionalCountSchema,
    /** Winning sells as a percentage of `closedTradeCount`; null when zero or unavailable. */
    winRatePct: OptionalDecimalSchema,
    /** Highest realized profit after fees among qualifying sells; null when none. */
    bestClosedTradePnlUsd: OptionalDecimalSchema,
    /** Lowest realized profit after fees among qualifying sells; null when none. */
    worstClosedTradePnlUsd: OptionalDecimalSchema,
    /** Time through which inputs for closed sells were observed (UTC); null when closed counts are absent. */
    closedTradesAsOf: OptionalTimestampNullableSchema,
    /** Earliest covered time for the requested market when the interval starts before coverage; null otherwise. */
    coverageStartTime: OptionalTimestampNullableSchema,
    /** Usable returns in the Sharpe sample (0 to 30). */
    sharpeDays: v.optional(v.number(), 0),
});
export type TradingStatistics = v.InferOutput<typeof TradingStatisticsSchema>;
