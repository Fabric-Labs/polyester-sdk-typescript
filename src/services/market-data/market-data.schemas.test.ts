import { describe, expect, it } from "vitest";
import * as v from "valibot";
import * as Proto from "../../gen/marketdata/v1/marketdata_pb.js";
import type { EnrichedPairConfig } from "../../catalogs/index.js";
import { createCatalogSdkScales } from "../../shared/decimal-surface.js";
import { createTestCatalog } from "../../testing/catalog.js";
import {
    createGetMarketTradesInputSchema,
    createMarketTradeSchema,
    SpotConfigSchema,
} from "./market-data.schemas.js";

const btc = {
    symbol: "BTC",
    ledgerId: 1,
    name: "Bitcoin",
    quantityDisplayDecimals: 8,
    quantityScale: 8,
};
const usdt = {
    symbol: "USDT",
    ledgerId: 2,
    name: "Tether",
    quantityDisplayDecimals: 2,
    quantityScale: 6,
};

const btcUsdt: EnrichedPairConfig = {
    symbolId: 101,
    symbol: "BTC-USDT",
    baseAsset: btc,
    quoteAsset: usdt,
    tickSize: "0.000001",
    stepSize: "0.00000001",
    minNotionalQuote: "1",
    minQtyBase: "0.00000001",
    allowBuyFeeFromBase: false,
    defaultMarketSlippagePctBuy: 0,
    defaultMarketSlippagePctSell: 0,
    maxClientRefDriftPct: 0,
    listingAt: null,
    delistingAt: null,
    status: "enabled",
};

function testScales() {
    const catalog = createTestCatalog({ pairs: [btcUsdt] });
    return createCatalogSdkScales(() => catalog);
}

describe("market data schemas", () => {
    it("maps market trade filters to proto request fields", () => {
        const schema = createGetMarketTradesInputSchema();

        const input = v.parse(schema, {
            symbolId: 101,
            side: "sell",
            startTsNs: " 1700000000123456789 ",
            endTsNs: "1700000001123456789",
            limit: 50,
        });

        expect(input).toEqual({
            symbolId: 101,
            side: Proto.SideFilter.SELL,
            startTime: { seconds: 1_700_000_000n, nanos: 123_456_789 },
            endTime: { seconds: 1_700_000_001n, nanos: 123_456_789 },
            limit: 50,
            pageToken: "",
        });
    });

    it("accepts numeric trade limits and rejects invalid limits", () => {
        const schema = createGetMarketTradesInputSchema();

        expect(v.parse(schema, { symbolId: 101, limit: 3 })).toMatchObject({ limit: 3 });
        expect(() => v.parse(schema, { symbolId: 101, limit: "3" })).toThrow();
        expect(() => v.parse(schema, { symbolId: 101, limit: 0 })).toThrow();
        expect(() => v.parse(schema, { symbolId: 101, limit: -1 })).toThrow();
    });

    it("omits absent optional trade filters", () => {
        const schema = createGetMarketTradesInputSchema();

        const input = v.parse(schema, { symbolId: 101 });

        expect(input).toEqual({
            symbolId: 101,
            side: undefined,
            startTime: undefined,
            endTime: undefined,
            limit: undefined,
            pageToken: "",
        });
    });

    it("rejects invalid trade filter inputs", () => {
        const schema = createGetMarketTradesInputSchema();
        const cases = [
            { symbolId: 0 },
            { symbolId: 101, side: "both" },
            { symbolId: 101, startTsNs: "not-a-ts" },
            { symbolId: 101, startTsNs: "1_000" },
            { symbolId: 101, endTsNs: "12.3" },
            { symbolId: 101, startTime: 1_700_000_000_000 },
        ];

        for (const input of cases) {
            expect(() => v.parse(schema, input)).toThrow();
        }
    });

    it("parses public trades into decimal price and quantity strings", () => {
        const schema = createMarketTradeSchema(testScales());

        const trade = v.parse(schema, {
            symbolId: 101,
            firstTradeId: 21n,
            lastTradeId: 22n,
            aggressorSide: 2,
            tradeType: 1,
            priceTicks: 1_234_567_000n,
            qtyScaled: 123_456_789n,
            tsNs: 1_700_000_000_000_000_000n,
        });

        expect(trade).toMatchObject({
            symbolId: 101,
            firstTradeId: "21",
            lastTradeId: "22",
            aggressorSide: "sell",
            tradeType: "continuous",
            qty: "1.23456789",
            price: "1.234567",
            tsMs: 1_700_000_000_000,
        });
    });

    it("rejects public trades for symbols unknown to the catalog", () => {
        const schema = createMarketTradeSchema(testScales());

        expect(() =>
            v.parse(schema, {
                symbolId: 999,
                firstTradeId: 22n,
                lastTradeId: 22n,
                aggressorSide: 2,
                tradeType: 1,
                priceTicks: 1n,
                qtyScaled: 1n,
                tsNs: 0n,
            }),
        ).toThrow(/symbolId not found: 999/);
    });

    it("parses spot config defaults and timestamp fields", () => {
        const config = v.parse(SpotConfigSchema, {
            assets: [
                {
                    asset: "BTC",
                    ledgerId: 1,
                    name: "Bitcoin",
                    quantityDisplayDecimals: 8,
                    quantityScale: 8,
                    marketDataVolumeScale: 4,
                    includedInEquity: false,
                },
            ],
            pairs: [
                {
                    symbolId: 101,
                    symbol: "BTC-USDT",
                    baseAsset: "BTC",
                    quoteAsset: "USDT",
                    tickSize: "0.000001",
                    stepSize: "0.00000001",
                    minNotionalQuote: "1",
                    minQtyBase: "0.00000001",
                    allowBuyFeeFromBase: false,
                    baseQuantityScale: 8,
                    quoteQuantityScale: 6,
                    referencePriceScale: 8,
                    listingAt: { seconds: 1_700_000_000n, nanos: 0 },
                    status: Proto.PairStatus.ENABLED,
                },
            ],
            tsSec: 123n,
        });

        expect(config.assets[0]).toEqual({
            symbol: "BTC",
            ledgerId: 1,
            name: "Bitcoin",
            quantityDisplayDecimals: 8,
            quantityScale: 8,
            marketDataVolumeScale: 4,
            includedInEquity: false,
        });
        expect(config.pairs[0]).toMatchObject({
            symbolId: 101,
            referencePriceScale: 8,
            defaultMarketSlippagePctBuy: 0,
            defaultMarketSlippagePctSell: 0,
            maxClientRefDriftPct: 0,
            listingAt: 1_700_000_000_000,
            status: "enabled",
        });
        expect(config.tsSec).toBe(123);
    });

    it("bounds market-data scales to 0..18 and defaults absent scales to 0", () => {
        const asset = {
            asset: "BTC",
            ledgerId: 1,
            name: "Bitcoin",
            quantityDisplayDecimals: 8,
            quantityScale: 8,
        };
        const pair = {
            symbolId: 101,
            symbol: "BTC-USDT",
            baseAsset: "BTC",
            quoteAsset: "USDT",
            tickSize: "0.000001",
            stepSize: "0.00000001",
            minNotionalQuote: "1",
            minQtyBase: "0.00000001",
            allowBuyFeeFromBase: false,
            baseQuantityScale: 8,
            quoteQuantityScale: 6,
            status: Proto.PairStatus.ENABLED,
        };
        const parse = (assets: unknown[], pairs: unknown[]) =>
            v.parse(SpotConfigSchema, { assets, pairs, tsSec: 0n });

        expect(parse([asset], [pair])).toMatchObject({
            assets: [{ marketDataVolumeScale: 0 }],
            pairs: [{ referencePriceScale: 0 }],
        });
        // Absent means unknown, so the key stays absent rather than defaulting to false.
        expect(parse([asset], [pair]).assets[0]).not.toHaveProperty("includedInEquity");
        expect(parse([{ ...asset, marketDataVolumeScale: 18 }], [])).toMatchObject({
            assets: [{ marketDataVolumeScale: 18 }],
        });
        expect(() => parse([{ ...asset, marketDataVolumeScale: 19 }], [])).toThrow();
        expect(() => parse([{ ...asset, marketDataVolumeScale: -1 }], [])).toThrow();
        expect(() => parse([{ ...asset, marketDataVolumeScale: 1.5 }], [])).toThrow();
        expect(() => parse([asset], [{ ...pair, referencePriceScale: 19 }])).toThrow();
    });

    it("parses published order limits and rejects malformed ones", () => {
        const pair = {
            symbolId: 101,
            symbol: "BTC-USDT",
            baseAsset: "BTC",
            quoteAsset: "USDT",
            tickSize: "0.000001",
            stepSize: "0.00000001",
            minNotionalQuote: "1",
            minQtyBase: "0.00000001",
            allowBuyFeeFromBase: false,
            baseQuantityScale: 8,
            quoteQuantityScale: 6,
            status: Proto.PairStatus.ENABLED,
        };
        const parse = (pairs: unknown[], maxOpenOrdersTotal?: number) =>
            v.parse(SpotConfigSchema, { assets: [], pairs, maxOpenOrdersTotal, tsSec: 0n });

        const config = parse(
            [
                {
                    ...pair,
                    maxLimitQtyBase: "100",
                    maxMarketQtyBase: "25.5",
                    maxOrderNotionalQuote: "1000000",
                    maxMarketNotionalQuote: "250000.5",
                    maxOpenOrdersPerPair: 200,
                },
                { ...pair, symbolId: 102 },
            ],
            1000,
        );

        expect(config).toMatchObject({
            maxOpenOrdersTotal: 1000,
            pairs: [
                {
                    maxLimitQtyBase: "100",
                    maxMarketQtyBase: "25.5",
                    maxOrderNotionalQuote: "1000000",
                    maxMarketNotionalQuote: "250000.5",
                    maxOpenOrdersPerPair: 200,
                },
                { maxOpenOrdersPerPair: 0 },
            ],
        });
        expect(config.pairs[1]).not.toHaveProperty("maxLimitQtyBase");
        expect(config.pairs[1]).not.toHaveProperty("maxMarketQtyBase");
        expect(config.pairs[1]).not.toHaveProperty("maxOrderNotionalQuote");
        expect(config.pairs[1]).not.toHaveProperty("maxMarketNotionalQuote");
        expect(() => parse([{ ...pair, maxLimitQtyBase: "-1" }])).toThrow();
        expect(() => parse([{ ...pair, maxOrderNotionalQuote: "1e6" }])).toThrow();
        expect(() => parse([{ ...pair, maxMarketNotionalQuote: "-5" }])).toThrow();
        expect(() => parse([{ ...pair, maxMarketNotionalQuote: "" }])).toThrow();
        expect(() => parse([{ ...pair, maxOpenOrdersPerPair: -1 }])).toThrow();
        expect(() => parse([], 1.5)).toThrow();
    });

    it("parses a pair's price band as uint32 numbers and leaves it absent when there is none", () => {
        const pair = {
            symbolId: 101,
            symbol: "BTC-USDT",
            baseAsset: "BTC",
            quoteAsset: "USDT",
            tickSize: "0.000001",
            stepSize: "0.00000001",
            minNotionalQuote: "1",
            minQtyBase: "0.00000001",
            allowBuyFeeFromBase: false,
            baseQuantityScale: 8,
            quoteQuantityScale: 6,
            status: Proto.PairStatus.ENABLED,
        };
        const parse = (pairs: unknown[]) =>
            v.parse(SpotConfigSchema, { assets: [], pairs, tsSec: 0n }).pairs;
        const priceBand = { lowerBps: 500, upperBps: 4_294_967_295, referenceWindowMs: 0 };

        expect(parse([{ ...pair, priceBand }])[0]?.priceBand).toEqual(priceBand);
        expect(parse([pair])[0]).not.toHaveProperty("priceBand");
        expect(() =>
            parse([{ ...pair, priceBand: { ...priceBand, upperBps: 4_294_967_296 } }]),
        ).toThrow();
        expect(() => parse([{ ...pair, priceBand: { ...priceBand, lowerBps: -1 } }])).toThrow();
        expect(() => parse([{ ...pair, priceBand: { ...priceBand, lowerBps: 1.5 } }])).toThrow();
    });
});
