import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Proto from "../../gen/marketdata/v1/marketdata_pb.js";
import { CatalogLookupError } from "../../catalogs/types.js";
import { createErrorMappingTransport } from "../../shared/connect-error-mapping.js";
import { createCatalogSdkScales } from "../../shared/decimal-surface.js";
import { ValidationError } from "../../shared/errors.js";
import { createTestCatalog } from "../../testing/catalog.js";
import {
    realtimeClientStub,
    rejectingUnaryTransport,
    unaryTransport,
} from "../../testing/service-harness.js";
import { CandlesService } from "./candles.js";

const BTC = {
    symbol: "BTC",
    ledgerId: 1,
    name: "Bitcoin",
    quantityDisplayDecimals: 5,
    quantityScale: 8,
};

const USDT = {
    symbol: "USDT",
    ledgerId: 2,
    name: "Tether",
    quantityDisplayDecimals: 2,
    quantityScale: 6,
};

const BTC_USDT = {
    symbolId: 101,
    symbol: "BTC-USDT",
    baseAsset: "BTC",
    quoteAsset: "USDT",
    tickSize: "0.01",
    stepSize: "0.0001",
    minNotionalQuote: "10",
    minQtyBase: "0.0001",
    allowBuyFeeFromBase: false,
    defaultMarketSlippagePctBuy: 1,
    defaultMarketSlippagePctSell: 1,
    maxClientRefDriftPct: 1,
    baseQuantityScale: 8,
    quoteQuantityScale: 6,
    status: "enabled",
} as const;

function testScales() {
    return createCatalogSdkScales(() =>
        createTestCatalog({ assets: [BTC, USDT], pairs: [BTC_USDT] }),
    );
}

async function flushMicrotasks(): Promise<void> {
    for (let i = 0; i < 16; i++) {
        await Promise.resolve();
    }
}

const candlePoint = {
    tsSec: 100n,
    open: 1_234_000_000n,
    high: 1_235_000_000n,
    low: 1_233_000_000n,
    close: 1_234_567_000n,
    volume: 123_456_789n,
    quoteVolume: "152415.677625363",
    isClosed: true,
};

describe("CandlesService", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("normalizes list inputs to the candle proto request and parses decimal rows", async () => {
        const controller = new AbortController();
        const transport = unaryTransport({
            symbolId: 101,
            timeframe: Proto.Timeframe.MIN_5,
            candles: [candlePoint],
        });
        const service = new CandlesService(
            { publicApi: transport.transport },
            realtimeClientStub().realtime,
            testScales(),
        );

        const candles = await service.list(
            {
                symbolId: 101,
                timeframe: "5m",
                limit: 25,
                includeIncomplete: true,
                startTsSec: 100,
                endTsSec: 200,
            },
            { signal: controller.signal },
        );

        expect(transport.lastCall()?.message).toMatchObject({
            symbolId: 101,
            timeframe: Proto.Timeframe.MIN_5,
            limit: 25,
            includeIncomplete: true,
            includeReference: false,
            startTime: { seconds: 100n, nanos: 0 },
            endTime: { seconds: 200n, nanos: 0 },
        });
        expect(transport.lastCall()?.signal).toBe(controller.signal);
        expect(candles).toEqual({
            candles: [
                {
                    symbolId: 101,
                    timeframe: "5m",
                    time: 100,
                    open: "1.234",
                    high: "1.235",
                    low: "1.233",
                    close: "1.234567",
                    volume: "1.23456789",
                    quoteVolume: "152415.677625363",
                    isClosed: true,
                },
            ],
            reference: [],
            nextPageToken: "",
        });
    });

    it("returns reference candles at the reference price scale and the next page token", async () => {
        const transport = unaryTransport({
            symbolId: 101,
            timeframe: Proto.Timeframe.MIN_1,
            candles: [candlePoint],
            referenceCandles: [{ ...candlePoint, tsSec: 40n, close: 123_456_789n }],
            nextPageToken: "older",
        });
        const service = new CandlesService(
            { publicApi: transport.transport },
            realtimeClientStub().realtime,
            createCatalogSdkScales(() =>
                createTestCatalog({
                    assets: [BTC, USDT],
                    pairs: [{ ...BTC_USDT, referencePriceScale: 8 }],
                }),
            ),
        );

        const page = await service.list({
            symbolId: 101,
            timeframe: "1m",
            includeReference: true,
            pageToken: "p1",
        });

        expect(transport.lastCall()?.message).toMatchObject({
            includeReference: true,
            pageToken: "p1",
        });
        expect(page.candles[0]).toMatchObject({ time: 100, close: "1.234567" });
        expect(page.reference).toEqual([
            expect.objectContaining({ time: 40, close: "1.23456789", isClosed: true }),
        ]);
        expect(page.nextPageToken).toBe("older");
    });

    it("returns an empty list when the candle response omits repeated rows", async () => {
        const transport = unaryTransport({
            symbolId: 101,
            timeframe: Proto.Timeframe.MIN_1,
        });
        const service = new CandlesService(
            { publicApi: transport.transport },
            realtimeClientStub().realtime,
            testScales(),
        );

        await expect(service.list({ symbolId: 101, timeframe: "1m" })).resolves.toEqual({
            candles: [],
            reference: [],
            nextPageToken: "",
        });
    });

    it("rejects unknown filter keys before sending candle requests", async () => {
        const transport = unaryTransport({
            symbolId: 101,
            timeframe: Proto.Timeframe.MIN_1,
        });
        const service = new CandlesService(
            { publicApi: transport.transport },
            realtimeClientStub().realtime,
            testScales(),
        );
        const badInput = {
            symbolId: 101,
            timeframe: "1m",
            startTime: 100,
        } as never;

        await expect(service.list(badInput)).rejects.toThrow(ValidationError);
        await expect(service.listColumnar(badInput)).rejects.toThrow(ValidationError);
        await expect(service.listColumnarInts(badInput)).rejects.toThrow(ValidationError);
        expect(transport.lastCall()).toBeUndefined();
    });

    it("rejects candle responses for unknown symbol ids during parse", async () => {
        const transport = unaryTransport({
            symbolId: 999,
            timeframe: Proto.Timeframe.MIN_1,
            candles: [candlePoint],
        });
        const service = new CandlesService(
            { publicApi: transport.transport },
            realtimeClientStub().realtime,
            testScales(),
        );

        await expect(service.list({ symbolId: 999, timeframe: "1m" })).rejects.toThrow(
            CatalogLookupError,
        );
    });

    describe.each(["listColumnar", "listColumnarInts"] as const)("%s", (method) => {
        const input = { symbolId: 101, timeframe: "1h", includeReference: true } as const;
        const columns = {
            symbolId: 101,
            timeframe: Proto.Timeframe.HOUR_1,
            tsSec: [100n, 200n, 300n],
            open: [1n, 2n, 3n],
            high: [1n, 2n, 3n],
            low: [1n, 2n, 3n],
            close: [1n, 2n, 3n],
            volume: [1n, 2n, 3n],
            quoteVolume: ["1", "2", "3"],
            isClosed: [true, true, false],
            referenceTsSec: [90n],
            referenceOpen: [1n],
            referenceHigh: [1n],
            referenceLow: [1n],
            referenceClose: [1n],
            referenceVolume: [1n],
        };

        function read(overrides: Partial<typeof columns>) {
            const response = create(Proto.GetCandlesColumnsResponseSchema, {
                ...columns,
                ...overrides,
            });
            const service = new CandlesService(
                { publicApi: unaryTransport(response).transport },
                realtimeClientStub().realtime,
                testScales(),
            );
            return service[method](input);
        }

        it("allows independent reference timestamps and empty legacy columns", async () => {
            await expect(read({ quoteVolume: [], isClosed: [] })).resolves.toMatchObject({
                close: ["0.000000001", "0.000000002", "0.000000003"],
                reference: { close: ["0.000000001"] },
            });
        });

        it.each([
            { close: [1n] },
            { volume: [1n, 2n, 3n, 4n] },
            { quoteVolume: ["1"] },
            { isClosed: [true] },
            { referenceClose: [1n, 2n, 3n] },
            { referenceVolume: [] },
            { referenceTsSec: [] },
        ])("rejects misaligned columns %o", async (overrides) => {
            await expect(read(overrides)).rejects.toBeInstanceOf(ValidationError);
        });
    });

    it("rejects index price candles missing their source column", async () => {
        const response = create(Proto.GetIndexPriceCandlesResponseSchema, {
            symbolId: 101,
            timeframe: Proto.Timeframe.HOUR_1,
            tsSec: [100n],
            open: [1n],
            high: [1n],
            low: [1n],
            close: [1n],
        });
        const service = new CandlesService(
            { publicApi: unaryTransport(response).transport },
            realtimeClientStub().realtime,
            testScales(),
        );
        await expect(
            service.listIndexPrice({ symbolId: 101, timeframe: "1h" }),
        ).rejects.toBeInstanceOf(ValidationError);
    });

    it("parses decimal columnar responses and preserves optional reference series", async () => {
        const transport = unaryTransport({
            symbolId: 101,
            timeframe: Proto.Timeframe.HOUR_1,
            tsSec: [100n],
            open: [1_000_000_000n],
            high: [1_500_000_000n],
            low: [900_000_000n],
            close: [1_250_000_000n],
            volume: [100_000_000n],
            quoteVolume: ["125000000"],
            isClosed: [true],
            referenceTsSec: [90n],
            referenceOpen: [2_000_000_000n],
            referenceHigh: [2_500_000_000n],
            referenceLow: [1_900_000_000n],
            referenceClose: [2_250_000_000n],
            referenceVolume: [200_000_000n],
        });
        const service = new CandlesService(
            { publicApi: transport.transport },
            realtimeClientStub().realtime,
            testScales(),
        );

        const columnar = await service.listColumnar({
            symbolId: 101,
            timeframe: "1h",
            includeReference: true,
        });

        expect(transport.lastCall()?.message).toMatchObject({
            symbolId: 101,
            timeframe: Proto.Timeframe.HOUR_1,
            includeReference: true,
        });
        expect(columnar).toEqual({
            symbolId: 101,
            timeframe: "1h",
            time: [100],
            open: ["1"],
            high: ["1.5"],
            low: ["0.9"],
            close: ["1.25"],
            volume: ["1"],
            quoteVolume: ["125000000"],
            isClosed: [true],
            nextPageToken: "",
            reference: {
                time: [90],
                open: ["2"],
                high: ["2.5"],
                low: ["1.9"],
                close: ["2.25"],
                volume: ["2"],
            },
        });
    });

    it("scales volume by marketDataVolumeScale and reference prices by referencePriceScale", async () => {
        const transport = unaryTransport({
            symbolId: 101,
            timeframe: Proto.Timeframe.HOUR_1,
            tsSec: [100n],
            open: [1_000_000_000n],
            high: [1_500_000_000n],
            low: [900_000_000n],
            close: [1_250_000_000n],
            volume: [12_345n],
            quoteVolume: ["1"],
            referenceTsSec: [90n],
            referenceOpen: [200_000_000n],
            referenceHigh: [250_000_000n],
            referenceLow: [190_000_000n],
            referenceClose: [225_000_000n],
            referenceVolume: [20_000n],
        });
        const scales = createCatalogSdkScales(() =>
            createTestCatalog({
                assets: [{ ...BTC, marketDataVolumeScale: 4 }, USDT],
                pairs: [{ ...BTC_USDT, referencePriceScale: 8 }],
            }),
        );
        const service = new CandlesService(
            { publicApi: transport.transport },
            realtimeClientStub().realtime,
            scales,
        );

        const columnar = await service.listColumnar({
            symbolId: 101,
            timeframe: "1h",
            includeReference: true,
        });

        expect(columnar).toMatchObject({
            open: ["1"],
            close: ["1.25"],
            volume: ["1.2345"],
            reference: {
                open: ["2"],
                high: ["2.5"],
                low: ["1.9"],
                close: ["2.25"],
                volume: ["2"],
            },
        });
    });

    it("pages index price candles and scales both series by referencePriceScale", async () => {
        const transport = unaryTransport({
            symbolId: 101,
            timeframe: Proto.Timeframe.HOUR_1,
            tsSec: [7200n, 3600n],
            open: [200_000_000n, 190_000_000n],
            high: [250_000_000n, 200_000_000n],
            low: [190_000_000n, 180_000_000n],
            close: [225_000_000n, 195_000_000n],
            source: [Proto.IndexPriceCandleSource.INDEX, Proto.IndexPriceCandleSource.REFERENCE],
            nextPageToken: "older",
        });
        const scales = createCatalogSdkScales(() =>
            createTestCatalog({
                assets: [BTC, USDT],
                pairs: [{ ...BTC_USDT, referencePriceScale: 8 }],
            }),
        );
        const service = new CandlesService(
            { publicApi: transport.transport },
            realtimeClientStub().realtime,
            scales,
        );

        await expect(
            service.listIndexPrice({
                symbolId: 101,
                timeframe: "1h",
                startTsSec: 3600,
                pageToken: "p",
            }),
        ).resolves.toEqual({
            symbolId: 101,
            timeframe: "1h",
            time: [7200, 3600],
            open: ["2", "1.9"],
            high: ["2.5", "2"],
            low: ["1.9", "1.8"],
            close: ["2.25", "1.95"],
            source: ["index", "reference"],
            nextPageToken: "older",
        });
        expect(transport.lastCall()?.message).toMatchObject({
            symbolId: 101,
            timeframe: Proto.Timeframe.HOUR_1,
            startTime: { seconds: 3600n, nanos: 0 },
            pageToken: "p",
        });
        await expect(
            // @ts-expect-error -- 1s has no index price candles
            service.listIndexPrice({ symbolId: 101, timeframe: "1s" }),
        ).rejects.toBeInstanceOf(ValidationError);
    });

    it("surfaces a refused page token's code and reason through the transport", async () => {
        const service = new CandlesService(
            {
                publicApi: createErrorMappingTransport(
                    rejectingUnaryTransport(
                        new ConnectError("PAGE_TOKEN_INVALID", Code.InvalidArgument, undefined, [
                            {
                                desc: Proto.ErrorDetailSchema,
                                value: create(Proto.ErrorDetailSchema, {
                                    code: Proto.ErrorCode.PAGE_TOKEN_INVALID,
                                    reason: "bad page_token",
                                }),
                            },
                        ]),
                    ),
                ),
            },
            realtimeClientStub().realtime,
            testScales(),
        );

        const error = await service
            .listIndexPrice({ symbolId: 101, timeframe: "1m", pageToken: "bogus" })
            .catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(ValidationError);
        expect(error).toMatchObject({
            message: "bad page_token",
            detail: {
                service: "market_data",
                code: "PAGE_TOKEN_INVALID",
                reason: "bad page_token",
            },
        });
    });

    it("parses integer columnar responses and defaults missing reference arrays to null", async () => {
        const transport = unaryTransport({
            symbolId: 101,
            timeframe: Proto.Timeframe.SEC_1,
            tsSec: [100n],
            open: [1_000n],
            high: [2_000n],
            low: [3_000n],
            close: [4_000n],
            volume: [5n],
            quoteVolume: ["0.00002"],
        });
        const service = new CandlesService(
            { publicApi: transport.transport },
            realtimeClientStub().realtime,
            testScales(),
        );

        const columnar = await service.listColumnarInts({ symbolId: 101, timeframe: "1s" });

        expect(columnar).toEqual({
            symbolId: 101,
            timeframe: "1s",
            tsSec: [100],
            open: ["0.000001"],
            high: ["0.000002"],
            low: ["0.000003"],
            close: ["0.000004"],
            volume: ["0.00000005"],
            quoteVolume: ["0.00002"],
            isClosed: [],
            nextPageToken: "",
            reference: null,
        });
    });

    it("maps unmapped backend timeframes to unspecified", async () => {
        const transport = unaryTransport({
            symbolId: 101,
            timeframe: 999 as Proto.Timeframe,
            candles: [candlePoint],
        });
        const service = new CandlesService(
            { publicApi: transport.transport },
            realtimeClientStub().realtime,
            testScales(),
        );

        await expect(service.list({ symbolId: 101, timeframe: "1m" })).resolves.toMatchObject({
            candles: [{ timeframe: "unspecified" }],
        });
    });

    it("wires row candle subscriptions and parses point publications", async () => {
        const realtime = realtimeClientStub();
        const onEvent = vi.fn();
        const onOpen = vi.fn();
        const onClose = vi.fn();
        const onError = vi.fn();
        const service = new CandlesService(
            { publicApi: unaryTransport({}).transport },
            realtime.realtime,
            testScales(),
        );

        const unsubscribe = service.subscribe({
            symbolId: 101,
            timeframe: "1m",
            onEvent,
            onOpen,
            onClose,
            onError,
        });

        expect(realtime.params?.channel).toBe("public:spot:market:candles:1m:101:proto");
        expect(realtime.params?.schema).toBe(Proto.CandlePointSchema);

        realtime.params?.onConnected?.();
        realtime.params?.onDisconnected?.();
        const error = { channel: "c", type: "decode", error: new Error("bad") };
        realtime.params?.onError?.(error);
        realtime.params?.onPublication(create(Proto.CandlePointSchema, candlePoint));
        await flushMicrotasks();

        expect(onOpen).toHaveBeenCalledTimes(1);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith(error);
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                symbolId: 101,
                timeframe: "1m",
                close: "1.234567",
                volume: "1.23456789",
                quoteVolume: "152415.677625363",
            }),
        );

        unsubscribe();
        expect(realtime.connectProtoChannel.mock.results[0]?.value).toHaveBeenCalledTimes(1);
    });

    it("wires integer candle subscriptions and emits decimal payloads", async () => {
        const realtime = realtimeClientStub();
        const onEvent = vi.fn();
        const service = new CandlesService(
            { publicApi: unaryTransport({}).transport },
            realtime.realtime,
            testScales(),
        );

        service.subscribeInts({ symbolId: 101, timeframe: "1s", onEvent });
        realtime.params?.onPublication(create(Proto.CandlePointSchema, candlePoint));
        await flushMicrotasks();

        expect(realtime.params?.channel).toBe("public:spot:market:candles:1s:101:proto");
        expect(onEvent).toHaveBeenCalledWith({
            symbolId: 101,
            timeframe: "1s",
            time: 100,
            open: "1.234",
            high: "1.235",
            low: "1.233",
            close: "1.234567",
            volume: "1.23456789",
            quoteVolume: "152415.677625363",
            isClosed: true,
        });
    });

    it("queues publications arriving before scales are ready and flushes them in order", async () => {
        const realtime = realtimeClientStub();
        const onEvent = vi.fn();
        const service = new CandlesService(
            { publicApi: unaryTransport({}).transport },
            realtime.realtime,
            testScales(),
        );

        service.subscribe({ symbolId: 101, timeframe: "1m", onEvent });
        realtime.params?.onPublication(create(Proto.CandlePointSchema, candlePoint));
        realtime.params?.onPublication(
            create(Proto.CandlePointSchema, { ...candlePoint, close: 1_300_000_000n }),
        );

        expect(onEvent).not.toHaveBeenCalled();
        await flushMicrotasks();

        expect(onEvent).toHaveBeenCalledTimes(2);
        expect(onEvent.mock.calls[0]?.[0]).toMatchObject({ close: "1.234567" });
        expect(onEvent.mock.calls[1]?.[0]).toMatchObject({ close: "1.3" });
    });

    it("validates subscription params before connecting realtime", () => {
        const realtime = realtimeClientStub();
        const service = new CandlesService(
            { publicApi: unaryTransport({}).transport },
            realtime.realtime,
            testScales(),
        );
        const cases = [
            () => service.subscribe({ symbolId: 0, timeframe: "1m", onEvent: vi.fn() }),
            () =>
                service.subscribeInts({
                    symbolId: 101,
                    timeframe: "2m" as never,
                    onEvent: vi.fn(),
                }),
        ];

        for (const subscribe of cases) {
            expect(subscribe).toThrow();
        }
        expect(realtime.connectProtoChannel).not.toHaveBeenCalled();
    });

    it("routes candles that fail to format to the subscription error callback", async () => {
        const realtime = realtimeClientStub();
        const onEvent = vi.fn();
        const onError = vi.fn();
        const service = new CandlesService(
            { publicApi: unaryTransport({}).transport },
            realtime.realtime,
            testScales(),
        );

        // A symbol missing from the catalog has no volume scale.
        service.subscribe({ symbolId: 999, timeframe: "1m", onEvent, onError });

        realtime.params?.onPublication(candlePoint as never);
        await flushMicrotasks();

        expect(onEvent).not.toHaveBeenCalled();
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError.mock.calls[0]?.[0]).toMatchObject({
            channel: "public:spot:market:candles:1m:999:proto",
            type: "publication_handler",
        });
        expect(onError.mock.calls[0]?.[0].error.message).toMatch(/999/);
    });

    it("reports throwing onOpen and onClose with subscribed_handler and unsubscribed_handler", async () => {
        const realtime = realtimeClientStub();
        const onError = vi.fn();
        const service = new CandlesService(
            { publicApi: unaryTransport({}).transport },
            realtime.realtime,
            testScales(),
        );

        service.subscribe({
            symbolId: 101,
            timeframe: "1m",
            onEvent: vi.fn(),
            onOpen: () => {
                throw new Error("candles open boom");
            },
            onClose: () => {
                throw new Error("candles close boom");
            },
            onError,
        });

        realtime.params?.onConnected?.();
        realtime.params?.onDisconnected?.();
        await flushMicrotasks();

        expect(onError.mock.calls.map(([ctx]) => [ctx.type, ctx.error.message])).toEqual([
            ["subscribed_handler", "candles open boom"],
            ["unsubscribed_handler", "candles close boom"],
        ]);
    });
});

it.each(["subscribe", "subscribeInts"] as const)(
    "%s checks quiet markets before opening",
    async (method) => {
        for (const symbolId of [101, 999]) {
            const realtime = realtimeClientStub();
            const scales = testScales();
            const refresh = vi.fn(async () => {});
            scales.refreshAfterMiss = refresh;
            const service = new CandlesService(
                { publicApi: unaryTransport({}).transport },
                realtime.realtime,
                scales,
            );
            const onOpen = vi.fn(),
                onError = vi.fn();
            const stop = service[method]({
                symbolId,
                timeframe: "1m",
                onEvent: vi.fn(),
                onOpen,
                onError,
            });
            realtime.params?.onConnected?.();
            await flushMicrotasks();
            expect(onOpen).toHaveBeenCalledTimes(symbolId === 101 ? 1 : 0);
            expect(refresh).toHaveBeenCalledTimes(symbolId === 101 ? 0 : 1);
            if (symbolId === 999) {
                expect(onError.mock.calls[0]?.[0].error).toBeInstanceOf(CatalogLookupError);
                expect(realtime.unsubscribe).toHaveBeenCalledOnce();
            } else expect(onError).not.toHaveBeenCalled();
            stop();
        }
    },
);
