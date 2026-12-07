import { create, toJson } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import * as Proto from "../../gen/pnl/v1/pnl_pb.js";
import { subaccountResolverStub, unaryTransport } from "../../testing/service-harness.js";
import { formatPublicId } from "../../utils/public-id.js";
import { ProfitAndLossService } from "./profit-and-loss.js";

const ts = (seconds: number) => ({ seconds: BigInt(seconds), nanos: 0 });

function serviceWith(response: Record<string, unknown>, resolverDefault: string | null = null) {
    const transport = unaryTransport(response);
    const service = new ProfitAndLossService(
        { authApi: transport.transport },
        subaccountResolverStub(resolverDefault),
    );
    return { transport, service };
}

describe("ProfitAndLossService", () => {
    it("gets PnL for the resolved account and nulls omitted figures", async () => {
        const { transport, service } = serviceWith(
            create(Proto.GetProfitAndLossResponseSchema, {
                windowStart: ts(1_700_000_000),
                asOf: ts(1_700_000_100),
                markTime: ts(1_700_000_060),
                realizedPnlUsd: "-1.5",
                feesUsd: "0.25",
                volumeUsd: "100",
                products: [
                    {
                        product: Proto.ProfitAndLossProduct.SPOT,
                        realizedPnlUsd: "-1.5",
                        feesUsd: "0.25",
                        volumeUsd: "100",
                    },
                ],
                markets: [
                    {
                        symbolId: 3,
                        product: Proto.ProfitAndLossProduct.SPOT,
                        realizedPnlUsd: "-1.5",
                        feesUsd: "0.25",
                        volumeUsd: "100",
                        tradeCount: 2n,
                    },
                ],
                holdings: [
                    {
                        assetId: 5,
                        positionQuantity: "2",
                        untrackedQuantity: "1",
                        costUsd: "50",
                        entryPriceUsd: "50",
                    },
                ],
                notices: [Proto.ProfitAndLossNotice.MARK_UNAVAILABLE],
            }),
            formatPublicId("account", 42n),
        );

        await expect(
            service.get({ window: "days_7", product: "spot", symbolId: 3 }),
        ).resolves.toEqual({
            windowStart: 1_700_000_000_000,
            asOf: 1_700_000_100_000,
            markTime: 1_700_000_060_000,
            pnlUsd: null,
            realizedPnlUsd: "-1.5",
            unrealizedPnlChangeUsd: null,
            unrealizedPnlUsd: null,
            feesUsd: "0.25",
            volumeUsd: "100",
            products: [
                { product: "spot", realizedPnlUsd: "-1.5", feesUsd: "0.25", volumeUsd: "100" },
            ],
            markets: [
                {
                    symbolId: 3,
                    product: "spot",
                    realizedPnlUsd: "-1.5",
                    feesUsd: "0.25",
                    volumeUsd: "100",
                    tradeCount: "2",
                },
            ],
            holdings: [
                {
                    assetId: 5,
                    positionQuantity: "2",
                    untrackedQuantity: "1",
                    costUsd: "50",
                    entryPriceUsd: "50",
                    markPriceUsd: null,
                    unrealizedPnlUsd: null,
                },
            ],
            notices: ["mark_unavailable"],
        });

        const call = transport.lastCall();
        expect(call?.method.name).toBe("GetProfitAndLoss");
        expect(call?.message).toEqual({
            subaccountId: 42n,
            window: Proto.ProfitAndLossWindow.DAYS_7,
            product: Proto.ProfitAndLossProduct.SPOT,
            symbolId: 3,
        });
    });

    it("lists daily PnL with millisecond bounds sent as timestamps", async () => {
        const { transport, service } = serviceWith(
            create(Proto.ListDailyProfitAndLossResponseSchema, {
                days: [
                    {
                        day: ts(1_763_596_800),
                        pnlUsd: "4",
                        realizedPnlUsd: "3",
                        unrealizedPnlAtCloseUsd: "1",
                        feesUsd: "0.1",
                        volumeUsd: "40",
                        tradeCount: 7n,
                        startEquityUsd: "1000",
                        endEquityUsd: "1004",
                        netFlowUsd: "0",
                        closedTradeCount: 4n,
                        winningTradeCount: 3n,
                        untrackedClosedTradeCount: 0n,
                        preCoverageClosedTradeCount: 0n,
                        unvaluedClosedTradeCount: 1n,
                        winRatePct: "75",
                        maxDrawdownPct: "-1.25",
                        sharpe: "1.8",
                        sharpeDays: 14,
                    },
                ],
                nextPageToken: "next",
                asOf: ts(1_763_683_200),
                closedTradesAsOf: ts(1_763_683_100),
            }),
        );

        await expect(
            service.listDaily({
                account: "main",
                startTime: 1_763_596_800_000,
                endTime: 1_763_683_200_000,
                limit: 10,
            }),
        ).resolves.toEqual({
            days: [
                {
                    day: 1_763_596_800_000,
                    pnlUsd: "4",
                    realizedPnlUsd: "3",
                    unrealizedPnlAtCloseUsd: "1",
                    feesUsd: "0.1",
                    volumeUsd: "40",
                    tradeCount: "7",
                    notices: [],
                    startEquityUsd: "1000",
                    endEquityUsd: "1004",
                    netFlowUsd: "0",
                    closedTradeCount: "4",
                    winningTradeCount: "3",
                    untrackedClosedTradeCount: "0",
                    preCoverageClosedTradeCount: "0",
                    unvaluedClosedTradeCount: "1",
                    winRatePct: "75",
                    maxDrawdownPct: "-1.25",
                    sharpe: "1.8",
                    sharpeDays: 14,
                },
            ],
            nextPageToken: "next",
            asOf: 1_763_683_200_000,
            closedTradesAsOf: 1_763_683_100_000,
        });

        const call = transport.lastCall();
        expect(call?.method.name).toBe("ListDailyProfitAndLoss");
        expect(call?.message).toEqual({
            startTime: { seconds: 1_763_596_800n, nanos: 0 },
            endTime: { seconds: 1_763_683_200n, nanos: 0 },
            limit: 10,
        });
    });

    it("gets trading statistics for an explicit subaccount and nulls omitted closed-sell fields", async () => {
        const { transport, service } = serviceWith(
            create(Proto.GetTradingStatisticsResponseSchema, {
                windowStart: ts(1_700_000_000),
                asOf: ts(1_700_000_100),
                tradeCount: 12n,
                volumeUsd: "500",
                feesUsd: "1",
                realizedPnlUsd: "9",
                notices: [
                    Proto.ProfitAndLossNotice.SHARPE_INSUFFICIENT_DAYS,
                    Proto.ProfitAndLossNotice.CLOSED_TRADE_COVERAGE_UNAVAILABLE,
                    Proto.ProfitAndLossNotice.CLOSED_TRADES_PENDING_PUBLICATION,
                ],
                returnPct: "9.95",
                maxDrawdownPct: "0",
                returnDays: 2,
                sharpeDays: 2,
            }),
        );

        await expect(
            service.getTradingStatistics({
                account: { subaccountId: formatPublicId("account", 7n) },
                window: "days_30",
            }),
        ).resolves.toEqual({
            windowStart: 1_700_000_000_000,
            asOf: 1_700_000_100_000,
            tradeCount: "12",
            volumeUsd: "500",
            feesUsd: "1",
            realizedPnlUsd: "9",
            notices: [
                "sharpe_insufficient_days",
                "closed_trade_coverage_unavailable",
                "closed_trades_pending_publication",
            ],
            returnPct: "9.95",
            maxDrawdownPct: "0",
            sharpe: null,
            returnDays: 2,
            closedTradeCount: null,
            winningTradeCount: null,
            untrackedClosedTradeCount: null,
            preCoverageClosedTradeCount: null,
            unvaluedClosedTradeCount: null,
            winRatePct: null,
            bestClosedTradePnlUsd: null,
            worstClosedTradePnlUsd: null,
            closedTradesAsOf: null,
            coverageStartTime: null,
            sharpeDays: 2,
        });

        const call = transport.lastCall();
        expect(call?.method.name).toBe("GetTradingStatistics");
        expect(call?.message).toEqual({
            subaccountId: 7n,
            period: { case: "window", value: Proto.ProfitAndLossWindow.DAYS_30 },
        });
    });

    it("gets trading statistics for an explicit UTC range and decodes completed-sell statistics", async () => {
        const { transport, service } = serviceWith(
            create(Proto.GetTradingStatisticsResponseSchema, {
                windowStart: ts(1_763_596_800),
                asOf: ts(1_763_769_600),
                tradeCount: 20n,
                volumeUsd: "1200",
                feesUsd: "2.4",
                realizedPnlUsd: "45.6",
                returnPct: "4.56",
                maxDrawdownPct: "-0.8",
                sharpe: "2.1",
                returnDays: 2,
                closedTradeCount: 5n,
                winningTradeCount: 4n,
                untrackedClosedTradeCount: 0n,
                preCoverageClosedTradeCount: 1n,
                unvaluedClosedTradeCount: 0n,
                winRatePct: "80",
                bestClosedTradePnlUsd: "25.5",
                worstClosedTradePnlUsd: "-4.2",
                closedTradesAsOf: ts(1_763_769_500),
                coverageStartTime: ts(1_763_683_200),
                sharpeDays: 14,
            }),
        );

        await expect(
            service.getTradingStatistics({
                range: {
                    startTime: 1_763_596_800_000,
                    endTime: 1_763_769_600_000,
                },
                symbolId: 3,
            }),
        ).resolves.toEqual({
            windowStart: 1_763_596_800_000,
            asOf: 1_763_769_600_000,
            tradeCount: "20",
            volumeUsd: "1200",
            feesUsd: "2.4",
            realizedPnlUsd: "45.6",
            notices: [],
            returnPct: "4.56",
            maxDrawdownPct: "-0.8",
            sharpe: "2.1",
            returnDays: 2,
            closedTradeCount: "5",
            winningTradeCount: "4",
            untrackedClosedTradeCount: "0",
            preCoverageClosedTradeCount: "1",
            unvaluedClosedTradeCount: "0",
            winRatePct: "80",
            bestClosedTradePnlUsd: "25.5",
            worstClosedTradePnlUsd: "-4.2",
            closedTradesAsOf: 1_763_769_500_000,
            coverageStartTime: 1_763_683_200_000,
            sharpeDays: 14,
        });

        const call = transport.lastCall();
        expect(call?.method.name).toBe("GetTradingStatistics");
        expect(call?.message).toEqual({
            period: {
                case: "range",
                value: create(Proto.TradingStatisticsRangeSchema, {
                    startTime: ts(1_763_596_800),
                    endTime: ts(1_763_769_600),
                }),
            },
            symbolId: 3,
        });
    });

    it("rejects invalid TradingStatisticsRange boundaries and ambiguous period selectors", async () => {
        const { service } = serviceWith(create(Proto.GetTradingStatisticsResponseSchema, {}));

        await expect(
            service.getTradingStatistics({
                range: { startTime: 1_763_596_800_001 },
            }),
        ).rejects.toThrow("range.startTime must be at 00:00 UTC");
        await expect(
            service.getTradingStatistics({
                range: { startTime: 1_763_596_800_000, endTime: 1_763_683_200_001 },
            }),
        ).rejects.toThrow("range.endTime must be at 00:00 UTC");
        await expect(
            service.getTradingStatistics({
                range: { startTime: 1_763_683_200_000, endTime: 1_763_683_200_000 },
            }),
        ).rejects.toThrow("range.endTime must be after range.startTime");
        await expect(
            service.getTradingStatistics({
                range: { startTime: -86_400_000 },
            }),
        ).rejects.toThrow("range.startTime must be >= 0");
        await expect(
            service.getTradingStatistics({
                range: { startTime: 253_402_300_800_000 },
            }),
        ).rejects.toThrow("range.startTime exceeds the protobuf Timestamp range");
        await expect(
            service.getTradingStatistics({
                range: { startTime: 0, endTime: 253_402_300_800_000 },
            }),
        ).rejects.toThrow("range.endTime exceeds the protobuf Timestamp range");
        await expect(
            service.getTradingStatistics({
                range: { startTime: 8.64e22 },
            }),
        ).rejects.toThrow();
        await expect(
            service.getTradingStatistics({
                window: "days_7",
                range: { startTime: 1_763_596_800_000 },
            } as unknown as Parameters<ProfitAndLossService["getTradingStatistics"]>[0]),
        ).rejects.toThrow();

        // Bounds at 1970-01-01T00:00:00Z and 9999-12-31T00:00:00Z pass validation and serialize to protobuf JSON.
        const maxDay = Date.UTC(9999, 11, 31);
        const { transport, service: validService } = serviceWith(
            create(Proto.GetTradingStatisticsResponseSchema, {
                windowStart: ts(0),
                asOf: ts(1_763_769_600),
            }),
        );
        await validService.getTradingStatistics({
            range: { startTime: 0, endTime: maxDay },
        });
        const wireReq = create(
            Proto.GetTradingStatisticsRequestSchema,
            transport.lastCall()?.message as never,
        );
        expect(toJson(Proto.GetTradingStatisticsRequestSchema, wireReq)).toMatchObject({
            range: {
                startTime: "1970-01-01T00:00:00Z",
                endTime: "9999-12-31T00:00:00Z",
            },
        });
    });

    it("decodes sharpe_zero_variance with null sharpe and independent holding markPriceUsd", async () => {
        const stats = serviceWith(
            create(Proto.GetTradingStatisticsResponseSchema, {
                windowStart: ts(1_700_000_000),
                asOf: ts(1_700_000_100),
                tradeCount: 3n,
                volumeUsd: "100",
                feesUsd: "0",
                realizedPnlUsd: "0",
                notices: [Proto.ProfitAndLossNotice.SHARPE_ZERO_VARIANCE],
                sharpeDays: 7,
            }),
        );
        await expect(
            stats.service.getTradingStatistics({ window: "days_7" }),
        ).resolves.toMatchObject({
            notices: ["sharpe_zero_variance"],
            sharpe: null,
            sharpeDays: 7,
        });

        const pnl = serviceWith(
            create(Proto.GetProfitAndLossResponseSchema, {
                windowStart: ts(1_700_000_000),
                asOf: ts(1_700_000_100),
                markTime: ts(1_700_000_060),
                realizedPnlUsd: "0",
                feesUsd: "0",
                volumeUsd: "0",
                holdings: [
                    {
                        assetId: 5,
                        positionQuantity: "2",
                        untrackedQuantity: "2",
                        markPriceUsd: "55.25",
                    },
                ],
                notices: [Proto.ProfitAndLossNotice.QUANTITY_SHORTFALL],
            }),
        );
        await expect(pnl.service.get({ window: "days_7" })).resolves.toMatchObject({
            holdings: [
                {
                    assetId: 5,
                    markPriceUsd: "55.25",
                    unrealizedPnlUsd: null,
                    costUsd: "",
                    entryPriceUsd: null,
                },
            ],
        });
    });
});
