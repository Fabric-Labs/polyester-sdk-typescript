import { create } from "@bufbuild/protobuf";
import { describe, expect, expectTypeOf, it } from "vitest";
import * as v from "valibot";
import * as ProtoRead from "../../gen/orders/v1/orders_read_pb.js";
import * as ProtoWrite from "../../gen/orders/v1/orders_pb.js";
import { AccountCode, TransferCode } from "../../gen/ledger/v1/catalog_pb.js";
import { CatalogConversionError, type EnrichedPairConfig } from "../../catalogs/index.js";
import { createCatalogSdkScales } from "../../shared/decimal-surface.js";
import { ValidationError } from "../../shared/errors.js";
import { createTestCatalog } from "../../testing/catalog.js";
import { parse } from "../../shared/validation.js";
import {
    PROTOBUF_INT32_MAX,
    PROTOBUF_INT64_MAX,
    PROTOBUF_UINT32_MAX,
} from "../../shared/wire-bounds.js";
import { formatPublicId } from "../../utils/public-id.js";
import { formatOrder } from "./orders-output.schemas.js";
import {
    BaseOrdersFilterInputSchema,
    BatchCancelOrdersInputSchema,
    CancelAllOrdersInputSchema,
    CancelOrderInputSchema,
    createBatchCreateOrdersInputSchema,
    createBatchReplaceOrdersInputSchema,
    createCreateOrderResultSchema,
    createModifyOrderInputSchema,
    createNewOrderInputSchema,
    createOrderSchema,
    createOrderTransferSchema,
    createPreviewOrderResultSchema,
    GetOrderDetailsInputSchema,
    type ModifyOrderInput,
    type NewOrderInput,
    OpenOrdersInputSchema,
    OrderErrorDetailSchema,
    OrderHistoryInputSchema,
} from "./orders.schemas.js";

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
    symbolId: 1,
    symbol: "BTC-USDT",
    baseAsset: btc,
    quoteAsset: usdt,
    tickSize: "0.000001",
    stepSize: "0.00000001",
    minNotionalQuote: "1",
    minQtyBase: "0.00000001",
    allowBuyFeeFromBase: true,
    defaultMarketSlippagePctBuy: 0,
    defaultMarketSlippagePctSell: 0,
    maxClientRefDriftPct: 0,
    listingAt: null,
    delistingAt: null,
    status: "enabled",
};

function testScales(pair: EnrichedPairConfig = btcUsdt) {
    const catalog = createTestCatalog({ pairs: [pair] });
    return createCatalogSdkScales(() => catalog);
}

type AssertNewOrderInput<T extends NewOrderInput> = T;
type AssertModifyOrderInput<T extends ModifyOrderInput> = T;

type _ValidNewOrderWithAttachedRisk = AssertNewOrderInput<{
    symbolId: number;
    side: "buy";
    qty: string;
    execution: {
        type: "limit_gtc";
        price: string;
    };
    risk: {
        takeProfit: {
            triggerPrice: string;
            execution: {
                type: "market_ioc";
            };
        };
        trailingStop: {
            trailingDistance: {
                kind: "distance";
                distance: string;
            };
        };
    };
}>;

// @ts-expect-error OCO requires take-profit and exactly one stop leg
type _InvalidNewOrderWithSingleLegOco = AssertNewOrderInput<{
    symbolId: number;
    side: "buy";
    qty: string;
    execution: {
        type: "limit_gtc";
        price: string;
    };
    risk: {
        takeProfit: {
            triggerPrice: string;
            execution: {
                type: "market_ioc";
            };
        };
        oco: true;
    };
}>;

// @ts-expect-error new order risk policies must include at least one leg
type _InvalidNewOrderWithEmptyRisk = AssertNewOrderInput<{
    symbolId: number;
    side: "buy";
    qty: string;
    execution: {
        type: "limit_gtc";
        price: string;
    };
    risk: {};
}>;

// @ts-expect-error stopLoss and trailingStop are mutually exclusive stop legs
type _InvalidNewOrderWithBothStopLegs = AssertNewOrderInput<{
    symbolId: number;
    side: "buy";
    qty: string;
    execution: {
        type: "limit_gtc";
        price: string;
    };
    risk: {
        stopLoss: {
            triggerPrice: string;
            execution: {
                type: "market_ioc";
            };
        };
        trailingStop: {
            trailingDistance: {
                kind: "distance";
                distance: string;
            };
        };
    };
}>;

type _ValidModifyByOrderIdWithPrice = AssertModifyOrderInput<{
    orderId: string;
    symbolId: number;
    newPrice: string;
}>;

type _ValidModifyByClientOrderIdWithRisk = AssertModifyOrderInput<{
    clientOrderId: string;
    symbolId: number;
    risk: {
        takeProfit: {
            triggerPrice: string;
            execution: {
                type: "market_ioc";
            };
        };
    };
}>;

type _ValidModifyWithClearRisk = AssertModifyOrderInput<{
    clientOrderId: string;
    symbolId: number;
    clearRisk: true;
}>;

// @ts-expect-error modify requires a symbol ID
type _InvalidModifyWithoutSymbolId = AssertModifyOrderInput<{
    orderId: string;
    newPrice: string;
}>;

// @ts-expect-error modify requires exactly one order key
type _InvalidModifyWithoutOrderKey = AssertModifyOrderInput<{
    symbolId: number;
    newQty: string;
}>;

// @ts-expect-error modify accepts orderId or clientOrderId, not both
type _InvalidModifyWithBothOrderKeys = AssertModifyOrderInput<{
    orderId: string;
    clientOrderId: string;
    symbolId: number;
    newQty: string;
}>;

// @ts-expect-error modify requires at least one patch field
type _InvalidModifyWithoutPatch = AssertModifyOrderInput<{
    orderId: string;
    symbolId: number;
}>;

// @ts-expect-error risk and clearRisk are mutually exclusive
type _InvalidModifyWithRiskAndClearRisk = AssertModifyOrderInput<{
    orderId: string;
    symbolId: number;
    risk: {
        takeProfit: {
            triggerPrice: string;
        };
    };
    clearRisk: true;
}>;

// @ts-expect-error risk patches must include at least one leg
type _InvalidModifyWithEmptyRisk = AssertModifyOrderInput<{
    orderId: string;
    symbolId: number;
    risk: {};
}>;

// @ts-expect-error stopLoss and trailingStop are mutually exclusive stop legs
type _InvalidModifyWithBothStopLegs = AssertModifyOrderInput<{
    orderId: string;
    symbolId: number;
    risk: {
        stopLoss: {
            triggerPrice: string;
        };
        trailingStop: {
            trailingDistance: {
                kind: "distance";
                distance: string;
            };
        };
    };
}>;

describe("OrderHistoryInputSchema", () => {
    it("parses supplied trigger and timestamp filters", () => {
        const input = v.parse(OrderHistoryInputSchema, {
            triggerId: formatPublicId("trigger", 22n),
            startTsNs: " 100 ",
            endTsNs: "200",
        });

        expect(input.triggerId).toBe(22n);
        expect(input.startTsNs).toBe(100n);
        expect(input.endTsNs).toBe(200n);
    });

    it("omits absent trigger and timestamp filters", () => {
        const input = v.parse(OrderHistoryInputSchema, {});

        expect(input.triggerId).toBeUndefined();
        expect(input.startTsNs).toBeUndefined();
        expect(input.endTsNs).toBeUndefined();
    });

    it("accepts lowercase status filters only", () => {
        for (const [status, expected] of [
            ["filled", ProtoRead.OrderStatus.FILLED],
            ["canceled", ProtoRead.OrderStatus.CANCELED],
            ["rejected", ProtoRead.OrderStatus.REJECTED],
        ] as const) {
            expect(v.parse(OrderHistoryInputSchema, { status }).status).toBe(expected);
        }
        expect(() => v.parse(OrderHistoryInputSchema, { status: "FILLED" })).toThrow();
    });

    it("rejects invalid supplied trigger and timestamp filters", () => {
        expect(() => v.parse(OrderHistoryInputSchema, { triggerId: "invalid-0" })).toThrow();
        expect(() => v.parse(OrderHistoryInputSchema, { startTsNs: "not-a-ts" })).toThrow();
        expect(() => v.parse(OrderHistoryInputSchema, { endTsNs: "12.3" })).toThrow();
    });
});

describe("BaseOrdersFilterInputSchema", () => {
    it("uses the bounded symbol ID schema for every list filter item", () => {
        expect(
            v.parse(BaseOrdersFilterInputSchema, { symbolId: [PROTOBUF_UINT32_MAX] }).symbolId,
        ).toEqual([PROTOBUF_UINT32_MAX]);
        expect(() => v.parse(BaseOrdersFilterInputSchema, { symbolId: [-1.5] })).toThrow();
        expect(() => v.parse(BaseOrdersFilterInputSchema, { symbolId: [0] })).toThrow();
        expect(() => v.parse(BaseOrdersFilterInputSchema, { symbolId: [Number.NaN] })).toThrow();
    });

    it("rejects a page limit outside 1-1000 before it reaches the wire encoder", () => {
        for (const schema of [OpenOrdersInputSchema, OrderHistoryInputSchema]) {
            expect(v.parse(schema, { limit: 1 }).limit).toBe(1);
            expect(v.parse(schema, { limit: 1000 }).limit).toBe(1000);
            for (const limit of [-1, 0, 2.5, 1001]) {
                expect(() => v.parse(schema, { limit })).toThrow();
            }
        }
    });
});

describe("CancelAllOrdersInputSchema", () => {
    it("uses the shared order request ID format", () => {
        expect(v.parse(CancelAllOrdersInputSchema, { requestId: "Az09._:/-" }).requestId).toBe(
            "Az09._:/-",
        );
        expect(() =>
            v.parse(CancelAllOrdersInputSchema, { requestId: "not a valid key!!!" }),
        ).toThrow("requestId has an invalid format");
        expect(() => v.parse(CancelAllOrdersInputSchema, { requestId: " Az09 " })).toThrow(
            "requestId has an invalid format",
        );
    });

    it("accepts the uint32 symbol ID ceiling and rejects invalid IDs", () => {
        expect(
            v.parse(CancelAllOrdersInputSchema, { symbolIds: [PROTOBUF_UINT32_MAX] }).symbolIds,
        ).toEqual([PROTOBUF_UINT32_MAX]);
        expect(() => v.parse(CancelAllOrdersInputSchema, { symbolIds: [0] })).toThrow();
        expect(() =>
            v.parse(CancelAllOrdersInputSchema, { symbolIds: [PROTOBUF_UINT32_MAX + 1] }),
        ).toThrow();
        expect(() => v.parse(CancelAllOrdersInputSchema, { symbol: "BTC-USDT" })).toThrow();
    });

    it("maps bounded multi-symbol filters and preserves all-symbol cancellation", () => {
        expect(v.parse(CancelAllOrdersInputSchema, {}).symbolIds).toEqual([]);
        expect(v.parse(CancelAllOrdersInputSchema, { symbolIds: [] }).symbolIds).toEqual([]);
        const symbolIds = [1, PROTOBUF_UINT32_MAX, 1];
        expect(v.parse(CancelAllOrdersInputSchema, { symbolIds }).symbolIds).toEqual(symbolIds);
        expect(
            v.parse(CancelAllOrdersInputSchema, { symbolIds: Array(100).fill(1) }).symbolIds,
        ).toHaveLength(100);
        for (const input of [
            { symbolIds: [0] },
            { symbolIds: [PROTOBUF_UINT32_MAX + 1] },
            { symbolIds: Array(101).fill(1) },
            { symbolId: 1 },
            { symbolId: 1, symbolIds: [] },
        ])
            expect(() => v.parse(CancelAllOrdersInputSchema, input)).toThrow();
    });

    it("rejects the removed maxOrders cap", () => {
        expect(() =>
            v.parse(CancelAllOrdersInputSchema, {
                dryRun: true,
                maxOrders: 10,
                requestId: "cancel-all-1",
            }),
        ).toThrow();
    });
});

describe("NewOrderInputSchema", () => {
    it("accepts the uint32 symbol ID ceiling and rejects invalid IDs", () => {
        const schema = createNewOrderInputSchema(
            testScales({ ...btcUsdt, symbolId: PROTOBUF_UINT32_MAX }),
        );
        const order = {
            side: "buy",
            qty: "0.5",
            execution: { type: "market_ioc" },
        } as const;

        expect(v.parse(schema, { ...order, symbolId: PROTOBUF_UINT32_MAX }).order.symbolId).toBe(
            PROTOBUF_UINT32_MAX,
        );
        expect(() => v.parse(schema, { ...order, symbolId: 0 })).toThrow();
        expect(() => v.parse(schema, { ...order, symbolId: PROTOBUF_UINT32_MAX + 1 })).toThrow();
        expect(() => v.parse(schema, { ...order, symbol: "BTC-USDT" })).toThrow();
    });

    it("refuses a padded or blank clientOrderId instead of trimming it", () => {
        const schema = createNewOrderInputSchema(testScales());
        const order = {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: { type: "market_ioc" },
        } as const;

        for (const clientOrderId of [" abc ", "   "]) {
            expect(() => v.parse(schema, { ...order, clientOrderId })).toThrow(
                "clientOrderId has an invalid format",
            );
        }
        expect(v.parse(schema, order).order.clientOrderId).toBeUndefined();
    });

    it("converts decimal limit and market order fields to wire scaled integers", () => {
        const schema = createNewOrderInputSchema(testScales());

        const cases = [
            {
                name: "limit",
                input: {
                    account: { subaccountId: formatPublicId("account", 11n) },
                    symbolId: 1,
                    side: "buy",
                    qty: "0.5",
                    execution: {
                        type: "limit_gtc",
                        price: "100.25",
                    },
                    clientOrderId: "client-1",
                    feeAsset: "base",
                },
                expected: {
                    subaccountId: 11n,
                    order: {
                        symbolId: 1,
                        side: ProtoWrite.Side.BUY,
                        sizing: {
                            case: "baseQtyScaled",
                            value: 50_000_000n,
                        },
                        execution: {
                            case: "limitGtc",
                            value: {
                                priceTicks: 100_250_000_000n,
                                postOnly: false,
                            },
                        },
                        clientOrderId: "client-1",
                        feeAsset: ProtoWrite.FeeAsset.BASE,
                    },
                },
            },
            {
                name: "market",
                input: {
                    symbolId: 1,
                    side: "sell",
                    qty: "0.25",
                    execution: {
                        type: "market_ioc",
                        maxSlippage: { kind: "bps", bps: 150 },
                        clientRefPrice: "99.5",
                    },
                },
                expected: {
                    order: {
                        side: ProtoWrite.Side.SELL,
                        sizing: {
                            case: "baseQtyScaled",
                            value: 25_000_000n,
                        },
                        execution: {
                            case: "marketIoc",
                            value: {
                                maxSlippage: {
                                    case: "maxSlippageBps",
                                    value: 150,
                                },
                                clientRefPriceTicks: 99_500_000_000n,
                            },
                        },
                    },
                },
            },
        ];

        for (const testCase of cases) {
            expect(v.parse(schema, testCase.input)).toMatchObject(testCase.expected);
        }

        const defaultedInput = v.parse(schema, {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: {
                type: "limit_gtc",
                price: "100",
            },
        });

        expect(defaultedInput.order.feeAsset).toBe(ProtoWrite.FeeAsset.QUOTE);
        expect(defaultedInput.order.selfTradePreventionMode).toBeUndefined();
    });

    it("encodes GTD limits with the exact timestamp contract and int64 range", () => {
        const schema = createNewOrderInputSchema(testScales());
        const gtd = (expireAt: number) =>
            v.parse(schema, {
                symbolId: 1,
                side: "buy",
                qty: "0.5",
                execution: { type: "limit_gtd", price: "100.25", postOnly: true, expireAt },
            }).order.execution;

        expect(gtd(1_758_024_000_000)).toMatchObject({
            case: "limitGtd",
            value: {
                priceTicks: 100_250_000_000n,
                postOnly: true,
                expireAt: { seconds: 1_758_024_000n, nanos: 0 },
            },
        });
        expect(gtd(-9_223_372_036_854)).toMatchObject({
            value: { expireAt: { seconds: -9_223_372_037n, nanos: 146_000_000 } },
        });
        expect(gtd(9_223_372_036_854).case).toBe("limitGtd");
        expect(() => gtd(-9_223_372_036_855)).toThrow();
        expect(() => gtd(9_223_372_036_855)).toThrow();
        expect(() => gtd(1.5)).toThrow();
    });

    it("accepts the int64 price ceiling and rejects one tick above it", () => {
        const schema = createNewOrderInputSchema(testScales());
        const order = {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
        } as const;

        expect(
            v.parse(schema, {
                ...order,
                execution: { type: "limit_gtc", price: "9223372036.854775807" },
            }).order.execution,
        ).toMatchObject({ value: { priceTicks: 9_223_372_036_854_775_807n } });
        expect(() =>
            v.parse(schema, {
                ...order,
                execution: { type: "limit_gtc", price: "9223372036.854775808" },
            }),
        ).toThrow(CatalogConversionError);
        expect(() =>
            v.parse(schema, {
                ...order,
                execution: { type: "limit_gtc", price: "9223372036.854775808" },
            }),
        ).toThrow("execution.price exceeds the maximum supported value");
    });

    it("accepts the int64 quantity ceiling and rejects one tick above it", () => {
        const schema = createNewOrderInputSchema(testScales());
        const order = {
            symbolId: 1,
            side: "buy",
            execution: { type: "market_ioc" },
        } as const;

        expect(v.parse(schema, { ...order, qty: "92233720368.54775807" }).order.sizing).toEqual({
            case: "baseQtyScaled",
            value: 9_223_372_036_854_775_807n,
        });
        expect(() => v.parse(schema, { ...order, qty: "92233720368.54775808" })).toThrow(
            CatalogConversionError,
        );
        expect(() => v.parse(schema, { ...order, qty: "92233720368.54775808" })).toThrow(
            "qty exceeds the maximum supported value",
        );
    });

    it("accepts the int64 risk trigger ceiling and rejects one tick above it", () => {
        const schema = createNewOrderInputSchema(testScales());
        const order = {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: { type: "market_ioc" },
        } as const;

        expect(
            v.parse(schema, {
                ...order,
                risk: {
                    takeProfit: {
                        triggerPrice: "9223372036.854775807",
                        execution: { type: "market_ioc" },
                    },
                },
            }).order.attachedRisk?.takeProfit?.triggerPriceTicks,
        ).toBe(9_223_372_036_854_775_807n);
        expect(() =>
            v.parse(schema, {
                ...order,
                risk: {
                    takeProfit: {
                        triggerPrice: "9223372036.854775808",
                        execution: { type: "market_ioc" },
                    },
                },
            }),
        ).toThrow(CatalogConversionError);
        expect(() =>
            v.parse(schema, {
                ...order,
                risk: {
                    takeProfit: {
                        triggerPrice: "9223372036.854775808",
                        execution: { type: "market_ioc" },
                    },
                },
            }),
        ).toThrow("takeProfit.triggerPrice exceeds the maximum supported value");
    });

    it.each([
        ["market_ioc", { type: "market_ioc" }],
        ["limit_ioc", { type: "limit_ioc", price: "100.25" }],
    ] as const)("encodes BUY %s max-quote sizing", (_name, execution) => {
        const output = v.parse(createNewOrderInputSchema(testScales()), {
            symbolId: 1,
            side: "buy",
            maxQuoteDebit: "125.5",
            execution,
        });

        expect(output.order.sizing).toEqual({
            case: "maxQuoteDebitScaled",
            value: 125_500_000n,
        });
    });

    it("requires exactly one sizing mode and restricts max-quote sizing to BUY IOC orders", () => {
        const schema = createNewOrderInputSchema(testScales());
        const eligibleOrder = {
            symbolId: 1,
            side: "buy",
            execution: { type: "market_ioc" },
        };

        expect(() => v.parse(schema, eligibleOrder)).toThrow();
        expect(() =>
            v.parse(schema, { ...eligibleOrder, qty: "0.5", maxQuoteDebit: "125" }),
        ).toThrow();
        expect(() =>
            v.parse(schema, {
                ...eligibleOrder,
                side: "sell",
                maxQuoteDebit: "125",
            }),
        ).toThrow("maxQuoteDebit is supported only for BUY market IOC and BUY limit IOC orders");
        expect(() =>
            v.parse(schema, {
                ...eligibleOrder,
                execution: { type: "limit_gtc", price: "100" },
                maxQuoteDebit: "125",
            }),
        ).toThrow("maxQuoteDebit is supported only for BUY market IOC and BUY limit IOC orders");
        expect(() => v.parse(schema, { ...eligibleOrder, maxQuoteDebit: "0" })).toThrow(
            "maxQuoteDebit must be greater than 0",
        );
        expect(() => v.parse(schema, { ...eligibleOrder, maxQuoteDebit: "1.0000001" })).toThrow(
            "maxQuoteDebit supports at most 6 decimal places",
        );
    });

    it.each([
        ["market_ioc", { type: "market_ioc" }],
        ["limit_ioc", { type: "limit_ioc", price: "100.25" }],
    ] as const)("encodes SELL %s quote-proceeds sizing", (_name, execution) => {
        const output = v.parse(createNewOrderInputSchema(testScales()), {
            symbolId: 1,
            side: "sell",
            quoteProceeds: "100.5",
            execution,
        });

        expect(output.order.sizing).toEqual({ case: "quoteProceedsScaled", value: 100_500_000n });
    });

    it("restricts quote-proceeds sizing to SELL IOC orders without attached risk or a peg", () => {
        const schema = createNewOrderInputSchema(testScales());
        const sell = {
            symbolId: 1,
            side: "sell",
            quoteProceeds: "100",
            execution: { type: "market_ioc" },
        };
        const sellOnly =
            "quoteProceeds is supported only for SELL market IOC and SELL limit IOC orders";

        expect(() => v.parse(schema, { ...sell, side: "buy" })).toThrow(sellOnly);
        for (const execution of [
            { type: "limit_gtc", price: "100" },
            { type: "limit_gtd", price: "100", expireAt: 1_758_024_000_000 },
            { type: "limit_fok", price: "100" },
        ]) {
            expect(() => v.parse(schema, { ...sell, execution })).toThrow(sellOnly);
        }
        expect(() =>
            v.parse(schema, {
                ...sell,
                risk: { stopLoss: { triggerPrice: "120", execution: { type: "market_ioc" } } },
            }),
        ).toThrow("quoteProceeds cannot be combined with attached risk");
        expect(() =>
            v.parse(schema, {
                ...sell,
                execution: { type: "limit_ioc", price: "100" },
                peg: { reference: "best_ask" },
            }),
        ).toThrow("peg requires qty sizing, a limit execution and no attached risk");
        expect(() => v.parse(schema, { ...sell, qty: "0.5" })).toThrow();
        expect(() => v.parse(schema, { ...sell, maxQuoteDebit: "100" })).toThrow();
        expect(() => v.parse(schema, { ...sell, quoteProceeds: "0" })).toThrow(
            "quoteProceeds must be greater than 0",
        );
        expect(() => v.parse(schema, { ...sell, quoteProceeds: "1.0000001" })).toThrow(
            "quoteProceeds supports at most 6 decimal places",
        );
    });

    it("encodes a static peg with signed 64-bit offsets and keeps the limit price bound", () => {
        const schema = createNewOrderInputSchema(testScales());
        const buy = {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: { type: "limit_gtc", price: "100.25" },
        };
        // The SDK parser surfaces the nested sizing-union issue that v.parse only summarizes.
        const peg = (input: object) => parse(schema, { ...buy, peg: input }).order;

        expect(peg({ reference: "best_bid" })).toMatchObject({
            execution: { case: "limitGtc", value: { priceTicks: 100_250_000_000n } },
            peg: { reference: ProtoWrite.PegReference.BEST_BID, offsetIncrements: 0n },
        });
        expect(peg({ reference: "best_ask", offsetIncrements: -3 }).peg).toMatchObject({
            reference: ProtoWrite.PegReference.BEST_ASK,
            offsetIncrements: -3n,
        });
        expect(
            peg({ reference: "best_bid", offsetIncrements: -PROTOBUF_INT64_MAX - 1n }).peg,
        ).toMatchObject({
            offsetIncrements: -9_223_372_036_854_775_808n,
        });
        expect(
            peg({ reference: "best_bid", offsetIncrements: PROTOBUF_INT64_MAX }).peg,
        ).toMatchObject({
            offsetIncrements: PROTOBUF_INT64_MAX,
        });
        expect(v.parse(schema, buy).order.peg).toBeUndefined();

        expect(() =>
            peg({ reference: "best_bid", offsetIncrements: PROTOBUF_INT64_MAX + 1n }),
        ).toThrow("peg.offsetIncrements must fit a signed 64-bit integer");
        expect(() =>
            peg({ reference: "best_bid", offsetIncrements: -PROTOBUF_INT64_MAX - 2n }),
        ).toThrow("peg.offsetIncrements must fit a signed 64-bit integer");
        expect(() => peg({ reference: "best_bid", offsetIncrements: 1.5 })).toThrow();
        expect(() => peg({ reference: "best_bid", offsetIncrements: 2 ** 53 })).toThrow();
        expect(() => peg({ reference: "best_bid", offsetTicks: -1 })).toThrow();
        expect(() => peg({ reference: "BEST_BID" })).toThrow();
        expect(() => peg({})).toThrow();
    });

    it("rejects a peg on market execution, quote sizing or attached risk", () => {
        const schema = createNewOrderInputSchema(testScales());
        const message = "peg requires qty sizing, a limit execution and no attached risk";
        const buy = {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: { type: "limit_gtc", price: "100" },
            peg: { reference: "best_bid" },
        };

        expect(() => v.parse(schema, { ...buy, execution: { type: "market_ioc" } })).toThrow(
            message,
        );
        expect(() =>
            v.parse(schema, {
                ...buy,
                qty: undefined,
                maxQuoteDebit: "100",
                execution: { type: "limit_ioc", price: "100" },
            }),
        ).toThrow(message);
        expect(() =>
            v.parse(schema, {
                ...buy,
                risk: { takeProfit: { triggerPrice: "120", execution: { type: "market_ioc" } } },
            }),
        ).toThrow(message);
        for (const type of ["limit_ioc", "limit_fok"] as const) {
            expect(
                v.parse(schema, { ...buy, execution: { type, price: "100" } }).order.peg,
            ).toBeDefined();
        }
    });

    it.each([
        ["limit_gtc", "limitGtc", {}],
        ["limit_gtd", "limitGtd", { expireAt: 1_758_024_000_000 }],
    ] as const)("encodes an iceberg display on %s", (type, expectedCase, extra) => {
        const output = v.parse(createNewOrderInputSchema(testScales()), {
            symbolId: 1,
            side: "buy",
            qty: "1",
            execution: { type, price: "100", displayQty: "0.1", ...extra },
        });

        expect(output.order.execution).toMatchObject({
            case: expectedCase,
            value: { priceTicks: 100_000_000_000n, displayQtyScaled: 10_000_000n },
        });
        expect(output.order.execution).not.toHaveProperty("displayQty");
    });

    it("bounds an iceberg display below qty and to at most 100 parts", () => {
        const schema = createNewOrderInputSchema(testScales());
        const iceberg = (qty: string, displayQty: string) =>
            v.parse(schema, {
                symbolId: 1,
                side: "buy",
                qty,
                execution: { type: "limit_gtc", price: "100", displayQty },
            }).order.execution.value;
        const bound = "execution.displayQty must be below qty and at least qty divided by 100";

        // 1.00000001 / 100 rounds up to 0.01000001.
        expect(iceberg("1.00000001", "0.01000001")).toMatchObject({ displayQtyScaled: 1_000_001n });
        expect(iceberg("1", "0.99999999")).toMatchObject({ displayQtyScaled: 99_999_999n });
        expect(() => iceberg("1.00000001", "0.01")).toThrow(bound);
        expect(() => iceberg("1", "1")).toThrow(bound);
        expect(() => iceberg("1", "2")).toThrow(bound);
        expect(() => iceberg("1", "0")).toThrow("execution.displayQty must be greater than 0");
        expect(() => iceberg("1", "0.000000001")).toThrow(
            "execution.displayQty supports at most 8 decimal places",
        );
    });

    it("rejects an iceberg display on IOC, FOK, market or attached-risk orders", () => {
        const schema = createNewOrderInputSchema(testScales());
        const buy = { symbolId: 1, side: "buy", qty: "1" };

        for (const execution of [
            { type: "limit_ioc", price: "100", displayQty: "0.1" },
            { type: "limit_fok", price: "100", displayQty: "0.1" },
            { type: "market_ioc", displayQty: "0.1" },
        ]) {
            expect(() => v.parse(schema, { ...buy, execution })).toThrow();
        }
        expect(() =>
            v.parse(schema, {
                ...buy,
                execution: { type: "limit_gtc", price: "100", displayQty: "0.1" },
                risk: { takeProfit: { triggerPrice: "120", execution: { type: "market_ioc" } } },
            }),
        ).toThrow("execution.displayQty cannot be combined with attached risk");
    });

    it("sends DECREMENT self-trade prevention, with or without attached risk", () => {
        const schema = createNewOrderInputSchema(testScales());
        const order = {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: { type: "limit_gtc", price: "100" },
            selfTradePreventionMode: "decrement",
        };

        expect(v.parse(schema, order).order.selfTradePreventionMode).toBe(
            ProtoWrite.SelfTradePreventionMode.DECREMENT,
        );
        expect(
            v.parse(schema, {
                ...order,
                risk: { stopLoss: { triggerPrice: "90", execution: { type: "market_ioc" } } },
            }).order.selfTradePreventionMode,
        ).toBe(ProtoWrite.SelfTradePreventionMode.DECREMENT);
        expect(() => v.parse(schema, { ...order, selfTradePreventionMode: "DECREMENT" })).toThrow();
    });

    it("allows base fees only on BUY orders", () => {
        const schema = createNewOrderInputSchema(testScales());

        expect(
            v.parse(schema, {
                symbolId: 1,
                side: "buy",
                qty: "0.5",
                execution: { type: "market_ioc" },
                feeAsset: "base",
            }).order.feeAsset,
        ).toBe(ProtoWrite.FeeAsset.BASE);
        expect(() =>
            v.parse(schema, {
                symbolId: 1,
                side: "sell",
                qty: "0.5",
                execution: { type: "market_ioc" },
                feeAsset: "base",
            }),
        ).toThrow("SELL orders must use the quote fee asset");
    });

    it("rejects execution fields that do not belong to the selected variant", () => {
        const schema = createNewOrderInputSchema(testScales());

        expect(() =>
            v.parse(schema, {
                symbolId: 1,
                side: "buy",
                qty: "0.5",
                execution: {
                    type: "limit_gtc",
                    price: "100",
                    maxSlippage: { kind: "bps", bps: 10 },
                },
            }),
        ).toThrow();
    });

    it.each([
        ["limit_ioc", "limitIoc"],
        ["limit_fok", "limitFok"],
    ] as const)("encodes %s as the matching protobuf execution", (type, expectedCase) => {
        const output = v.parse(createNewOrderInputSchema(testScales()), {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: { type, price: "100.25" },
        });

        expect(output.order.execution).toMatchObject({
            case: expectedCase,
            value: { priceTicks: 100_250_000_000n },
        });
    });

    it("converts decimal attached risk legs to wire scaled integers", () => {
        const schema = createNewOrderInputSchema(testScales());

        const input = v.parse(schema, {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: { type: "limit_gtc", price: "100" },
            risk: {
                takeProfit: {
                    triggerPrice: "101.5",
                    execution: { type: "limit_gtc", price: "102.25" },
                },
                stopLoss: {
                    triggerPrice: "95",
                    execution: { type: "market_ioc" },
                },
                oco: true,
            },
        });

        expect(input.order.attachedRisk).toMatchObject({
            takeProfit: {
                triggerPriceTicks: 101_500_000_000n,
                child: {
                    execution: {
                        case: "limitGtc",
                        value: { priceTicks: 102_250_000_000n },
                    },
                },
            },
            stopLeg: {
                case: "stopLoss",
                value: {
                    triggerPriceTicks: 95_000_000_000n,
                    child: {
                        execution: {
                            case: "marketIoc",
                            value: {},
                        },
                    },
                },
            },
            oco: true,
        });
    });

    it("normalizes attached trailing risk with decimal distance and slippage variants", () => {
        const schema = createNewOrderInputSchema(testScales());

        const input = v.parse(schema, {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: { type: "limit_gtc", price: "100" },
            risk: {
                trailingStop: {
                    trailingDistance: { kind: "distance", distance: "0.5" },
                    maxSlippage: { kind: "bps", bps: 25 },
                    activationPrice: "99",
                },
            },
        });

        expect(input.order.attachedRisk).toMatchObject({
            stopLeg: {
                case: "trailingStop",
                value: {
                    trailingDistance: { case: "trailingDistanceTicks", value: 500_000_000n },
                    maxSlippage: { case: "maxSlippageBps", value: 25 },
                    activationPriceTicks: 99_000_000_000n,
                },
            },
        });

        const slippageInput = v.parse(schema, {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: { type: "limit_gtc", price: "100" },
            risk: {
                trailingStop: {
                    trailingDistance: { kind: "distance", distance: "0.5" },
                    maxSlippage: { kind: "slippage", slippage: "0.25" },
                },
            },
        });

        expect(slippageInput.order.attachedRisk).toMatchObject({
            stopLeg: {
                case: "trailingStop",
                value: {
                    maxSlippage: { case: "maxSlippageTicks", value: 250_000_000n },
                },
            },
        });
    });

    it("caps bps slippage below 10,000 on a market sell and any attached trailing stop", () => {
        const schema = createNewOrderInputSchema(testScales());
        const withTrailingBps = (side: "buy" | "sell", bps: number) => ({
            symbolId: 1,
            side,
            qty: "0.5",
            execution: { type: "limit_gtc", price: "100" },
            risk: {
                trailingStop: {
                    trailingDistance: { kind: "distance", distance: "0.5" },
                    maxSlippage: { kind: "bps", bps },
                    ...(side === "sell" ? { limitPrice: "110" } : {}),
                },
            },
        });
        const marketWithBps = (side: "buy" | "sell", bps: number) => ({
            symbolId: 1,
            side,
            qty: "0.5",
            execution: { type: "market_ioc", maxSlippage: { kind: "bps", bps } },
        });

        // A buy's attached trailing stop sells and a sell's buys; both take 1 to 9999.
        for (const side of ["buy", "sell"] as const) {
            expect(v.parse(schema, withTrailingBps(side, 9_999)).order.attachedRisk).toMatchObject({
                stopLeg: { value: { maxSlippage: { case: "maxSlippageBps", value: 9_999 } } },
            });
            expect(() => v.parse(schema, withTrailingBps(side, 10_000))).toThrow(
                "trailingStop.maxSlippageBps must be between 1 and 9999",
            );
        }

        expect(v.parse(schema, marketWithBps("sell", 9_999)).order.execution).toMatchObject({
            value: { maxSlippage: { case: "maxSlippageBps", value: 9_999 } },
        });
        expect(() => v.parse(schema, marketWithBps("sell", 10_000))).toThrow(
            "maxSlippageBps must be between 1 and 9999 for a market order that sells",
        );
        expect(v.parse(schema, marketWithBps("buy", 10_000)).order.execution).toMatchObject({
            value: { maxSlippage: { case: "maxSlippageBps", value: 10_000 } },
        });
    });

    it("sends a selling order's attached trailing stop buy-back limit price", () => {
        const schema = createNewOrderInputSchema(testScales());
        const order = (side: "buy" | "sell", trailingStop: object) =>
            v.parse(schema, {
                symbolId: 1,
                side,
                qty: "0.5",
                execution: { type: "limit_gtc", price: "100" },
                risk: {
                    trailingStop: { trailingDistance: { kind: "bps", bps: 50 }, ...trailingStop },
                },
            }).order.attachedRisk;

        expect(order("sell", { limitPrice: "105.5", activationPrice: "101" })).toMatchObject({
            stopLeg: {
                case: "trailingStop",
                value: {
                    limitPriceTicks: 105_500_000_000n,
                    activationPriceTicks: 101_000_000_000n,
                },
            },
        });
        expect(order("buy", {})).toMatchObject({
            stopLeg: { case: "trailingStop", value: { limitPriceTicks: 0n } },
        });
        expect(() => order("sell", {})).toThrow(
            "risk.trailingStop.limitPrice is required when the order sells and must be unset when it buys",
        );
        expect(() => order("buy", { limitPrice: "105" })).toThrow(
            "risk.trailingStop.limitPrice is required when the order sells and must be unset when it buys",
        );
        expect(() => order("sell", { limitPrice: "0" })).toThrow();
        expect(() => order("sell", { limitPrice: "100", activationPrice: "101" })).toThrow(
            "trailingStop.limitPrice must be at least trailingStop.activationPrice",
        );
    });

    it("sends an attached leg's trigger price source and rejects the unsupported mark price", () => {
        const schema = createNewOrderInputSchema(testScales());
        const order = (risk: object) =>
            v.parse(schema, {
                symbolId: 1,
                side: "buy",
                qty: "0.5",
                execution: { type: "limit_gtc", price: "100" },
                risk,
            }).order.attachedRisk;
        const takeProfit = { triggerPrice: "101", execution: { type: "market_ioc" } };

        // Omitted leaves the wire default, which watches the last price.
        expect(order({ takeProfit })?.takeProfit?.triggerPriceSource).toBeUndefined();
        expect(
            order({
                takeProfit: { ...takeProfit, triggerPriceSource: "index" },
                trailingStop: {
                    trailingDistance: { kind: "bps", bps: 50 },
                    triggerPriceSource: "last",
                },
            }),
        ).toMatchObject({
            takeProfit: { triggerPriceSource: ProtoWrite.TriggerPriceSource.INDEX_PRICE },
            stopLeg: {
                case: "trailingStop",
                value: { triggerPriceSource: ProtoWrite.TriggerPriceSource.LAST_PRICE },
            },
        });
        expect(() => order({ stopLoss: { ...takeProfit, triggerPriceSource: "mark" } })).toThrow();
    });

    it("rejects OCO for a single attached risk leg", () => {
        const schema = createNewOrderInputSchema(testScales());
        const baseOrder = {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: { type: "limit_gtc", price: "100" },
        } as const;
        const singleLegRisks = [
            {
                takeProfit: {
                    triggerPrice: "101",
                    execution: { type: "market_ioc" },
                },
                oco: true,
            },
            {
                stopLoss: {
                    triggerPrice: "95",
                    execution: { type: "market_ioc" },
                },
                oco: true,
            },
            {
                trailingStop: {
                    trailingDistance: { kind: "bps", bps: 100 },
                },
                oco: true,
            },
        ] as const;

        for (const risk of singleLegRisks) {
            expect(() => v.parse(schema, { ...baseOrder, risk })).toThrow();
        }
    });

    it("rejects unknown attached trailing risk variants and excess precision", () => {
        const schema = createNewOrderInputSchema(testScales());
        const baseOrder = {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: { type: "limit_gtc", price: "100" },
        };

        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                risk: {
                    trailingStop: {
                        trailingDistance: { kind: "none" },
                    },
                },
            }),
        ).toThrow();
        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                risk: {
                    trailingStop: {
                        trailingDistance: {
                            kind: "bps",
                            bps: (PROTOBUF_INT32_MAX + 1n).toString(),
                        },
                    },
                },
            }),
        ).toThrow();
        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                risk: {
                    trailingStop: {
                        trailingDistance: { kind: "ticks", ticks: "10" },
                    },
                },
            }),
        ).toThrow();
        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                risk: {
                    trailingStop: {
                        trailingDistance: { kind: "percent", percent: "1.5" },
                    },
                },
            }),
        ).toThrow();
        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                risk: {
                    trailingStop: {
                        trailingDistance: { kind: "distance", distance: "0.5" },
                        maxSlippage: { kind: "ticks", ticks: 10 },
                    },
                },
            }),
        ).toThrow();
        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                risk: {
                    trailingStop: {
                        trailingDistance: { kind: "distance", distance: "0.0000000001" },
                    },
                },
            }),
        ).toThrow("trailingStop.trailingDistance.distance supports at most 9 decimal places");
        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                risk: {
                    trailingStop: {
                        trailingDistance: { kind: "distance", distance: "0.5" },
                        maxSlippage: { kind: "slippage", slippage: "9223372036.854775808" },
                    },
                },
            }),
        ).toThrow("trailingStop.maxSlippage.slippage exceeds the maximum supported value");
    });

    it("converts decimal market max slippage and rejects oversized values", () => {
        const schema = createNewOrderInputSchema(testScales());
        const baseOrder = {
            symbolId: 1,
            side: "sell",
            qty: "0.25",
            execution: { type: "market_ioc" },
        };

        const input = v.parse(schema, {
            ...baseOrder,
            execution: {
                type: "market_ioc",
                maxSlippage: { kind: "slippage", slippage: "0.25" },
            },
        });

        expect(input.order.execution).toMatchObject({
            case: "marketIoc",
            value: {
                maxSlippage: {
                    case: "maxSlippageTicks",
                    value: 250_000_000n,
                },
            },
        });

        expect(
            v.parse(schema, {
                ...baseOrder,
                execution: {
                    type: "market_ioc",
                    maxSlippage: { kind: "slippage", slippage: "9223372036.854775807" },
                },
            }).order.execution,
        ).toMatchObject({
            value: {
                maxSlippage: {
                    case: "maxSlippageTicks",
                    value: PROTOBUF_INT64_MAX,
                },
            },
        });
        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                execution: {
                    type: "market_ioc",
                    maxSlippage: { kind: "slippage", slippage: "9223372036.854775808" },
                },
            }),
        ).toThrow("execution.maxSlippage.slippage");

        for (const bps of [0, 0.5, "0.5", 0.9, "0.9", -0.5, "-0.5"]) {
            expect(() =>
                v.parse(schema, {
                    ...baseOrder,
                    execution: {
                        type: "market_ioc",
                        maxSlippage: { kind: "bps", bps },
                    },
                }),
            ).toThrow();
        }

        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                execution: {
                    type: "market_ioc",
                    maxSlippage: { kind: "bps", bps: 1.5 },
                },
            }),
        ).toThrow("execution.maxSlippageBps must be between 1 and 10000");

        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                execution: {
                    type: "market_ioc",
                    maxSlippage: { kind: "slippage", slippage: "9223372036.854775808" },
                },
            }),
        ).toThrow("execution.maxSlippage.slippage exceeds the maximum supported value");
        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                execution: {
                    type: "market_ioc",
                    maxSlippage: { kind: "ticks", ticks: 10 },
                },
            }),
        ).toThrow();
        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                execution: {
                    type: "market_ioc",
                    maxSlippage: { kind: "bps", bps: 10_001 },
                },
            }),
        ).toThrow("execution.maxSlippageBps must be between 1 and 10000");
    });

    it("rejects invalid decimal quantity and accepts decimal prices", () => {
        const schema = createNewOrderInputSchema(testScales());
        const baseOrder = {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: { type: "limit_gtc", price: "100" },
        } satisfies NewOrderInput;

        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                qty: "0.000000015",
            }),
        ).toThrow("qty supports at most 8 decimal places");
        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                qty: "0",
            }),
        ).toThrow("qty must be greater than 0");
        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                qty: "not-a-number",
            }),
        ).toThrow("qty must be a non-negative decimal number");
        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                execution: { type: "limit_gtc", price: "100.0000000001" },
            }),
        ).toThrow("execution.price supports at most 9 decimal places");
        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                execution: { type: "limit_gtc", price: "100.001" },
            }),
        ).not.toThrow();
    });

    it("rejects invalid attached risk states", () => {
        const schema = createNewOrderInputSchema(testScales());

        const baseOrder = {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: { type: "limit_gtc", price: "100" },
        };

        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                risk: {},
            }),
        ).toThrow();
        expect(() =>
            v.parse(schema, {
                ...baseOrder,
                risk: {
                    stopLoss: {
                        triggerPrice: "95",
                    },
                    trailingStop: {
                        trailingDistance: {
                            kind: "distance",
                            distance: "0.5",
                        },
                    },
                },
            }),
        ).toThrow();
    });
});

describe("create result and preview schemas", () => {
    it("exposes millisecond and exact nanosecond admission timestamps", () => {
        expect(
            v.parse(createCreateOrderResultSchema(testScales(), 1), {
                orderId: 11n,
                clientOrderId: "client-1",
                acceptedAt: { seconds: 1n, nanos: 250_000_000 },
                acceptedAtTsNs: 1_250_000_000n,
                resolvedBaseQtyScaled: 50_000_000n,
                submittedMaxQuoteDebitScaled: 125_500_000n,
            }),
        ).toMatchObject({
            acceptedAt: 1_250,
            acceptedAtNs: "1250000000",
            resolvedBaseQty: "0.5",
            submittedMaxQuoteDebit: "125.5",
        });
    });

    it("echoes a quote-proceeds SELL's submitted target in the quote scale", () => {
        const result = v.parse(createCreateOrderResultSchema(testScales(), 1), {
            orderId: 11n,
            clientOrderId: "",
            acceptedAtTsNs: 1_250_000_000n,
            resolvedBaseQtyScaled: 50_000_000n,
            submittedQuoteProceedsScaled: 100_500_000n,
        });

        expect(result).toMatchObject({ resolvedBaseQty: "0.5", submittedQuoteProceeds: "100.5" });
        expect(result).not.toHaveProperty("submittedMaxQuoteDebit");
    });

    it("derives acceptedAt from nanoseconds when the protobuf timestamp is absent", () => {
        expect(
            v.parse(createCreateOrderResultSchema(testScales(), 1), {
                orderId: 11n,
                clientOrderId: "",
                acceptedAtTsNs: 1_250_000_000n,
                resolvedBaseQtyScaled: 50_000_000n,
            }),
        ).toMatchObject({
            acceptedAt: 1_250,
            acceptedAtNs: "1250000000",
            resolvedBaseQty: "0.5",
        });
    });

    it("normalizes truthful preview admission fields", () => {
        const result = v.parse(createPreviewOrderResultSchema(testScales(), 1), {
            resolvedBaseQtyScaled: 50_000_000n,
            protectedPriceBoundTicks: 100_250_000_000n,
            evaluatedAt: { seconds: 1n, nanos: 250_000_000 },
            admissible: true,
        });

        expect(result).toEqual({
            resolvedBaseQty: "0.5",
            protectedPriceBound: "100.25",
            evaluatedAt: 1_250,
            admissible: true,
            rejection: undefined,
        });
        expectTypeOf(result.evaluatedAt).toEqualTypeOf<number>();
    });

    it("keeps unresolved preview values absent", () => {
        expect(
            v.parse(createPreviewOrderResultSchema(testScales(), 1), {
                admissible: false,
                evaluatedAt: { seconds: 1n, nanos: 250_000_000 },
                rejection: {
                    code: ProtoWrite.ErrorCode.BAD_QTY,
                    violations: [
                        {
                            fieldPath: "order.base_qty_scaled",
                            ruleId: "positive",
                            message: "Quantity must be positive.",
                        },
                    ],
                },
            }),
        ).toEqual({
            admissible: false,
            rejection: {
                code: "BAD_QTY",
                violations: [
                    {
                        fieldPath: "order.base_qty_scaled",
                        ruleId: "positive",
                        message: "Quantity must be positive.",
                    },
                ],
            },
            evaluatedAt: 1_250,
        });
    });

    it("keeps a preview refused with a code newer than this build", () => {
        expect(
            v.parse(createPreviewOrderResultSchema(testScales(), 1), {
                admissible: false,
                evaluatedAt: { seconds: 1n, nanos: 0 },
                rejection: { code: 9_999, violations: [] },
            }),
        ).toEqual({
            admissible: false,
            rejection: { code: "UNSPECIFIED", violations: [] },
            evaluatedAt: 1_000,
        });
    });

    it("requires an evaluation timestamp when preview values are unresolved", () => {
        expect(() =>
            v.parse(createPreviewOrderResultSchema(testScales(), 1), {
                admissible: false,
                rejection: {
                    code: ProtoWrite.ErrorCode.BAD_QTY,
                    violations: [],
                },
            }),
        ).toThrow();
    });
});

describe("ModifyOrderInputSchema", () => {
    it("requires one order key and at least one patch field", () => {
        const schema = createModifyOrderInputSchema(testScales());

        expect(() =>
            v.parse(schema, {
                orderId: formatPublicId("order", 11n),
                clientOrderId: "client-1",
                symbolId: 1,
                newQty: "0.5",
            }),
        ).toThrow();
        expect(() =>
            v.parse(schema, {
                orderId: formatPublicId("order", 11n),
                symbolId: 1,
            }),
        ).toThrow();
    });

    it("requires a positive symbol ID", () => {
        const schema = createModifyOrderInputSchema(testScales());

        expect(() =>
            v.parse(schema, {
                clientOrderId: "client-1",
                newPrice: "101.25",
            }),
        ).toThrow();
        expect(() =>
            v.parse(schema, {
                clientOrderId: "client-1",
                symbolId: 0,
                newPrice: "101.25",
            }),
        ).toThrow();
        expect(
            v.parse(schema, {
                clientOrderId: "client-1",
                symbolId: PROTOBUF_UINT32_MAX,
                newPrice: "101.25",
            }).symbolId,
        ).toBe(PROTOBUF_UINT32_MAX);
        expect(() =>
            v.parse(schema, {
                clientOrderId: "client-1",
                symbolId: PROTOBUF_UINT32_MAX + 1,
                newPrice: "101.25",
            }),
        ).toThrow();
    });

    it("converts client-order patches and clear-risk requests", () => {
        const schema = createModifyOrderInputSchema(testScales());

        const patch = v.parse(schema, {
            clientOrderId: "client-1",
            symbolId: 1,
            newPrice: "101.25",
            clearRisk: true,
        });

        expect(patch).toMatchObject({
            key: { case: "clientOrderId", value: "client-1" },
            newPriceTicks: 101_250_000_000n,
            newAttachedRisk: {},
            behavior: ProtoWrite.ModifyBehavior.AMEND_OR_REPLACE,
            symbolId: 1,
        });
    });

    it("accepts lowercase behaviors only", () => {
        const schema = createModifyOrderInputSchema(testScales());
        const base = { orderId: formatPublicId("order", 11n), symbolId: 1, newQty: "0.5" };

        for (const [behavior, expected] of [
            ["amend_or_replace", ProtoWrite.ModifyBehavior.AMEND_OR_REPLACE],
            ["amend_only", ProtoWrite.ModifyBehavior.AMEND_ONLY],
            ["replace_only", ProtoWrite.ModifyBehavior.REPLACE_ONLY],
        ] as const) {
            expect(v.parse(schema, { ...base, behavior }).behavior).toBe(expected);
        }
        expect(() => v.parse(schema, { ...base, behavior: "AMEND_ONLY" })).toThrow();
    });

    it("rejects invalid decimal new quantity when present", () => {
        const schema = createModifyOrderInputSchema(testScales());

        expect(() =>
            v.parse(schema, {
                clientOrderId: "client-1",
                symbolId: 1,
                newQty: "0.000000015",
            }),
        ).toThrow("newQty supports at most 8 decimal places");
        expect(() =>
            v.parse(schema, {
                clientOrderId: "client-1",
                symbolId: 1,
                newQty: "0",
            }),
        ).toThrow("newQty must be greater than 0");
        expect(() =>
            v.parse(schema, {
                clientOrderId: "client-1",
                symbolId: 1,
                newQty: "0.5",
                newPrice: "100.001",
            }),
        ).not.toThrow();
    });

    it("passes an attached trailing stop's limit price through, leaving the side rule to the server", () => {
        const schema = createModifyOrderInputSchema(testScales());

        expect(
            v.parse(schema, {
                clientOrderId: "client-1",
                symbolId: 1,
                risk: {
                    trailingStop: {
                        trailingDistance: { kind: "bps", bps: 50 },
                        limitPrice: "105",
                    },
                },
            }),
        ).toMatchObject({
            newAttachedRisk: {
                stopLeg: { case: "trailingStop", value: { limitPriceTicks: 105_000_000_000n } },
            },
        });
    });

    it("rejects invalid risk patch states", () => {
        const schema = createModifyOrderInputSchema(testScales());

        expect(() =>
            v.parse(schema, {
                orderId: formatPublicId("order", 11n),
                symbolId: 1,
                risk: {},
            }),
        ).toThrow();
        expect(() =>
            v.parse(schema, {
                orderId: formatPublicId("order", 11n),
                symbolId: 1,
                risk: {
                    takeProfit: {
                        triggerPrice: "105",
                    },
                },
                clearRisk: true,
                abc: 123,
            }),
        ).toThrow();
        expect(() =>
            v.parse(schema, {
                orderId: formatPublicId("order", 11n),
                symbolId: 1,
                risk: {
                    stopLoss: {
                        triggerPrice: "95",
                    },
                    trailingStop: {
                        trailingDistance: {
                            kind: "distance",
                            distance: "0.5",
                        },
                    },
                },
            }),
        ).toThrow();
    });

    it("converts decimal risk patches to wire scaled integers", () => {
        const schema = createModifyOrderInputSchema(testScales());

        const patch = v.parse(schema, {
            orderId: formatPublicId("order", 11n),
            symbolId: 1,
            risk: {
                takeProfit: {
                    triggerPrice: "105",
                    execution: { type: "limit_gtc", price: "105.5" },
                },
            },
        });

        expect(patch.newAttachedRisk).toMatchObject({
            takeProfit: {
                triggerPriceTicks: 105_000_000_000n,
                child: {
                    execution: {
                        case: "limitGtc",
                        value: { priceTicks: 105_500_000_000n },
                    },
                },
            },
        });
    });
});

describe("CancelOrderInputSchema", () => {
    it("normalizes order id and client order id keys", () => {
        expect(
            v.parse(CancelOrderInputSchema, { orderId: formatPublicId("order", 11n) }),
        ).toMatchObject({
            key: { case: "orderId", value: 11n },
        });
        expect(v.parse(CancelOrderInputSchema, { clientOrderId: "client-1" })).toMatchObject({
            key: { case: "clientOrderId", value: "client-1" },
        });
        for (const clientOrderId of [" client-1 ", "   "]) {
            expect(() => v.parse(CancelOrderInputSchema, { clientOrderId })).toThrow();
        }
        expect(formatPublicId("order", 58n)).toBe("ord_21");
        expect(
            v.parse(CancelOrderInputSchema, { orderId: formatPublicId("order", 58n) }),
        ).toMatchObject({
            key: { case: "orderId", value: 58n },
        });
    });

    it("requires exactly one cancel key", () => {
        expect(() => v.parse(CancelOrderInputSchema, {})).toThrow();
        expect(() =>
            v.parse(CancelOrderInputSchema, {
                orderId: formatPublicId("order", 11n),
                clientOrderId: "client-1",
            }),
        ).toThrow();
    });

    it("enforces public ID and symbol wire contracts", () => {
        expect(() =>
            v.parse(CancelOrderInputSchema, { orderId: formatPublicId("order", 0n) }),
        ).toThrow("orderId must be greater than zero");
        expect(() =>
            v.parse(CancelOrderInputSchema, {
                clientOrderId: "界".repeat(72),
            }),
        ).toThrow();
        expect(() =>
            v.parse(CancelOrderInputSchema, {
                orderId: formatPublicId("order", 11n),
                symbolId: -1.5,
            }),
        ).toThrow();
    });
});

describe("GetOrderDetailsInputSchema", () => {
    it.each([0, -1, 1.5, 1001, Infinity, NaN])("rejects execution page limit %s", (limit) => {
        expect(() =>
            v.parse(GetOrderDetailsInputSchema, { orderId: formatPublicId("order", 11n), limit }),
        ).toThrow();
    });

    it.each([1, 1000])("accepts execution page limit %s", (limit) => {
        expect(
            v.parse(GetOrderDetailsInputSchema, { orderId: formatPublicId("order", 11n), limit })
                .limit,
        ).toBe(limit);
    });

    it("preserves state-only polling and rejects pagination with disabled history", () => {
        const input = { orderId: formatPublicId("order", 11n), includeExecutionHistory: false };
        expect(v.parse(GetOrderDetailsInputSchema, input).includeExecutionHistory).toBe(false);
        for (const pagination of [{ limit: 1 }, { pageToken: "next" }, { pageToken: "" }]) {
            expect(() =>
                v.parse(GetOrderDetailsInputSchema, { ...input, ...pagination }),
            ).toThrow();
        }
    });

    it("uses the same bounded keys as order mutations", () => {
        expect(
            v.parse(GetOrderDetailsInputSchema, { orderId: formatPublicId("order", 11n) }).key,
        ).toEqual({
            case: "orderId",
            value: 11n,
        });
        expect(() =>
            v.parse(GetOrderDetailsInputSchema, { clientOrderId: "界".repeat(72) }),
        ).toThrow();
        expect(() =>
            v.parse(GetOrderDetailsInputSchema, { orderId: formatPublicId("order", 0n) }),
        ).toThrow();
    });
});

describe("OrderSchema", () => {
    function rawOrder(overrides: Record<string, unknown> = {}) {
        return {
            orderId: 11n,
            symbolId: 1,
            clientOrderId: "client-1",
            side: ProtoWrite.Side.BUY,
            status: ProtoRead.OrderStatus.WORKING,
            orderType: ProtoWrite.OrderType.LIMIT,
            timeInForce: ProtoWrite.TimeInForce.GTC,
            selfTradePreventionMode: ProtoWrite.SelfTradePreventionMode.EXPIRE_MAKER,
            feeAsset: ProtoWrite.FeeAsset.QUOTE,
            postOnly: false,
            origQtyScaled: 100_000_000n,
            cumQtyScaled: 0n,
            leavesQtyScaled: 100_000_000n,
            avgPriceTicks: 0n,
            priceTicks: 100_000_000_000n,
            createdTsNs: 1_000_000n,
            terminalTsNs: 0n,
            rejectReason: 0,
            cancelReason: 0,
            marketClientRefPriceTicks: 0n,
            marketMaxSlippageTicks: 0n,
            marketMaxSlippageBps: 0,
            version: 3,
            batchRequestId: 0n,
            ...overrides,
        };
    }

    it("keeps exact nanosecond timestamps beside the millisecond ones", () => {
        const schema = createOrderSchema(testScales());
        const terminal = (terminalTsNs: bigint) =>
            rawOrder({
                status: ProtoRead.OrderStatus.FILLED,
                createdTsNs: 1_795_722_522_000_000_001n,
                terminalTsNs,
            });
        const a = terminal(1_795_722_522_464_500_266n);
        const b = terminal(1_795_722_522_464_497_036n);
        for (const format of [
            (o: ReturnType<typeof rawOrder>) => v.parse(schema, o),
            (o: ReturnType<typeof rawOrder>) =>
                formatOrder(testScales(), create(ProtoRead.OrderSchema, o)),
        ]) {
            expect(format(a)).toMatchObject({
                createdTs: 1_795_722_522_000,
                createdTsNs: "1795722522000000001",
                terminalTs: 1_795_722_522_464,
                terminalTsNs: "1795722522464500266",
            });
            expect(format(b)).toMatchObject({
                terminalTs: 1_795_722_522_464,
                terminalTsNs: "1795722522464497036",
            });
            expect(format(rawOrder())).toMatchObject({ terminalTs: 0, terminalTsNs: "0" });
        }
    });

    it("names why a rejected or canceled order ended and omits both reasons otherwise", () => {
        const schema = createOrderSchema(testScales());

        const working = v.parse(schema, rawOrder());
        expect(working).not.toHaveProperty("rejectReason");
        expect(working).not.toHaveProperty("cancelReason");
        expect(
            v.parse(
                schema,
                rawOrder({
                    status: ProtoRead.OrderStatus.REJECTED,
                    rejectReason: ProtoWrite.ErrorCode.TWAP_CAPACITY_REACHED,
                }),
            ),
        ).toMatchObject({ status: "rejected", rejectReason: "TWAP_CAPACITY_REACHED" });
        expect(
            v.parse(
                schema,
                rawOrder({
                    status: ProtoRead.OrderStatus.CANCELED,
                    cancelReason: ProtoRead.CancelReason.STP_EXPIRE_MAKER,
                }),
            ),
        ).toMatchObject({ status: "canceled", cancelReason: "stp_expire_maker" });
        expect(
            v.parse(
                schema,
                rawOrder({
                    status: ProtoRead.OrderStatus.CANCELED,
                    cancelReason: ProtoRead.CancelReason.MARKET_HALTED,
                }),
            ),
        ).toMatchObject({ status: "canceled", cancelReason: "market_halted" });
        expect(
            v.parse(
                schema,
                rawOrder({
                    status: ProtoRead.OrderStatus.CANCELED,
                    cancelReason: ProtoRead.CancelReason.ATTACHED_EXIT_FIRED,
                }),
            ),
        ).toMatchObject({ status: "canceled", cancelReason: "attached_exit_fired" });
        for (const [cancelReason, label] of [
            [ProtoRead.CancelReason.STP_DECREMENT, "stp_decrement"],
            [ProtoRead.CancelReason.PRICE_BAND, "price_band"],
            [ProtoRead.CancelReason.CANCEL_ON_DISCONNECT, "cancel_on_disconnect"],
            [ProtoRead.CancelReason.LIQUIDATION, "liquidation"],
            [ProtoRead.CancelReason.BORROW_PAUSED, "borrow_paused"],
            [ProtoRead.CancelReason.MARGIN_GUARD, "margin_guard"],
        ] as const) {
            expect(
                v.parse(schema, rawOrder({ status: ProtoRead.OrderStatus.CANCELED, cancelReason })),
            ).toMatchObject({ cancelReason: label });
        }
    });

    it("decodes the DECREMENT self-trade prevention mode", () => {
        const order = v.parse(
            createOrderSchema(testScales()),
            rawOrder({ selfTradePreventionMode: ProtoWrite.SelfTradePreventionMode.DECREMENT }),
        );

        expect(order.selfTradePreventionMode).toBe("decrement");
    });

    it("exposes an iceberg's display and hidden quantities and omits them on plain orders", () => {
        const schema = createOrderSchema(testScales());

        expect(
            v.parse(
                schema,
                rawOrder({
                    leavesQtyScaled: 90_000_000n,
                    displayQtyScaled: 10_000_000n,
                    hiddenQtyScaled: 80_000_000n,
                }),
            ),
        ).toMatchObject({ leavesQty: "0.9", displayQty: "0.1", hiddenQty: "0.8" });
        const plain = v.parse(schema, rawOrder({ displayQtyScaled: 0n, hiddenQtyScaled: 0n }));
        expect(plain).not.toHaveProperty("displayQty");
        expect(plain).not.toHaveProperty("hiddenQty");
    });

    it("exposes a quote-proceeds SELL's submitted target in the quote scale", () => {
        const schema = createOrderSchema(testScales());

        expect(
            v.parse(schema, rawOrder({ submittedQuoteProceedsScaled: 100_500_000n })),
        ).toMatchObject({ submittedQuoteProceeds: "100.5" });
        expect(v.parse(schema, rawOrder())).not.toHaveProperty("submittedQuoteProceeds");
    });

    it("reads reasons newer than this build as a generic refusal or cancel", () => {
        const order = v.parse(
            createOrderSchema(testScales()),
            rawOrder({
                status: ProtoRead.OrderStatus.REJECTED,
                rejectReason: 999,
                cancelReason: 999,
            }),
        );

        expect(order).toMatchObject({ rejectReason: "UNSPECIFIED", cancelReason: "unspecified" });
    });

    it("exposes the current accepted total quantity after modifies", () => {
        const schema = createOrderSchema(testScales());

        const order = v.parse(
            schema,
            rawOrder({
                origQtyScaled: 125_000_000n,
                cumQtyScaled: 50_000_000n,
                leavesQtyScaled: 75_000_000n,
                avgPriceTicks: 100_250_000_000n,
            }),
        );

        expect(order).toMatchObject({
            totalQty: "1.25",
            cumQty: "0.5",
            leavesQty: "0.75",
            avgPx: "100.25",
            price: "100",
            version: 3,
        });
        expect(order).not.toHaveProperty("origQty");
        expect(order.marketClientRefPrice).toBeUndefined();
    });

    it.each([
        [
            "base-quantity STP decrement with no fill",
            {
                status: ProtoRead.OrderStatus.CANCELED,
                cancelReason: ProtoRead.CancelReason.STP_DECREMENT,
                origQtyScaled: 0n,
                cumQtyScaled: 0n,
                leavesQtyScaled: 0n,
            },
            { status: "canceled", cancelReason: "stp_decrement" },
        ],
        [
            "modify to at or below filled quantity with no fill",
            {
                status: ProtoRead.OrderStatus.CANCELED,
                cancelReason: ProtoRead.CancelReason.QTY_AT_OR_BELOW_FILLED,
                origQtyScaled: 0n,
                cumQtyScaled: 0n,
                leavesQtyScaled: 0n,
            },
            { status: "canceled", cancelReason: "qty_at_or_below_filled" },
        ],
        [
            "refused batch replacement placeholder",
            {
                symbolId: 0,
                status: ProtoRead.OrderStatus.REJECTED,
                origQtyScaled: 0n,
                cumQtyScaled: 0n,
                leavesQtyScaled: 0n,
            },
            { symbolId: 0, status: "rejected" },
        ],
    ])("decodes zero origQtyScaled as totalQty '0' for %s", (_label, overrides, expected) => {
        const scales = testScales();
        const schema = createOrderSchema(scales);
        const message = create(ProtoRead.OrderSchema, rawOrder(overrides));

        const parsed = v.parse(schema, message);
        const formatted = formatOrder(scales, message);

        for (const order of [parsed, formatted]) {
            expect(order).toMatchObject({
                ...expected,
                totalQty: "0",
                cumQty: "0",
                leavesQty: "0",
            });
        }
    });

    it("reads exact execution totals without a float", () => {
        const schema = createOrderSchema(testScales());

        const order = v.parse(
            schema,
            rawOrder({
                cumQtyScaled: 4_148_504n,
                avgPriceTicks: 2_908n,
                avgPriceE18: { hi: 0n, lo: 2_908_714_285_714n },
                cumNotional: { hi: 17n, lo: 7_963_446_064_217_622_528n },
                feeTotal: {
                    amountE18: { hi: 0n, lo: 964_674_285_951_840_000n },
                    isRebate: false,
                    qtyScaled: 4_148_504n,
                },
            }),
        );

        expect(order).toMatchObject({
            cumQty: "0.04148504",
            avgPx: "0.000002908714285714",
            cumQuote: "3215.5809531728",
            feeTotal: { amount: "0.96467428595184", isRebate: false, qty: "0.04148504" },
        });

        const unfilled = v.parse(schema, rawOrder({ avgPriceTicks: 100_250_000_000n }));
        expect(unfilled).toMatchObject({ avgPx: "100.25", cumQuote: "0" });
        expect(unfilled).not.toHaveProperty("feeTotal");
    });

    it("accepts unset wire versions and rejects non-integers", () => {
        const schema = createOrderSchema(testScales());

        expect(v.parse(schema, rawOrder({ version: 0 })).version).toBe(0);
        expect(() => v.parse(schema, rawOrder({ version: 1.5 }))).toThrow();
    });

    it("emits the market client reference price only when set", () => {
        const schema = createOrderSchema(testScales());

        const order = v.parse(schema, rawOrder({ marketClientRefPriceTicks: 99_500_000_000n }));

        expect(order.marketClientRefPrice).toBe("99.5");
    });

    it("exposes GTD expiry in milliseconds and omits it for other orders", () => {
        const schema = createOrderSchema(testScales());

        expect(
            v.parse(
                schema,
                rawOrder({
                    timeInForce: ProtoWrite.TimeInForce.GTD,
                    expireAt: { seconds: 20n, nanos: 123_456_789 },
                }),
            ),
        ).toMatchObject({ timeInForce: "gtd", expireAt: 20_123 });
        expect(v.parse(schema, rawOrder())).not.toHaveProperty("expireAt");
    });

    it("exposes batch identity and submitted max-quote sizing when present", () => {
        const order = v.parse(
            createOrderSchema(testScales()),
            rawOrder({
                batchRequestId: 22n,
                submittedMaxQuoteDebitScaled: 125_500_000n,
            }),
        );

        expect(order).toMatchObject({
            batchRequestId: formatPublicId("batchRequest", 22n),
            submittedMaxQuoteDebit: "125.5",
        });
    });

    it("decodes order status through the codec", () => {
        const schema = createOrderSchema(testScales());

        const order = v.parse(schema, rawOrder({ status: ProtoRead.OrderStatus.FILLED }));

        expect(order.status).toBe("filled");
    });

    it("keeps the derived partial status for working orders with fills", () => {
        const schema = createOrderSchema(testScales());

        const order = v.parse(schema, rawOrder({ cumQtyScaled: 50_000_000n }));

        expect(order.status).toBe("partial");
    });

    it("exposes the inherited replacement fill quantity, defaulting to zero", () => {
        const schema = createOrderSchema(testScales());

        expect(v.parse(schema, rawOrder()).inheritedCumQty).toBe("0");
        expect(
            v.parse(
                schema,
                rawOrder({ cumQtyScaled: 50_000_000n, inheritedCumQtyScaled: 20_000_000n }),
            ).inheritedCumQty,
        ).toBe("0.2");
    });

    it("decodes attached risk legs to explicit execution variants", () => {
        const schema = createOrderSchema(testScales());

        const order = v.parse(
            schema,
            rawOrder({
                attachedRisk: {
                    takeProfit: {
                        policy: {
                            triggerPriceTicks: 101_000_000_000n,
                            child: {
                                execution: {
                                    case: "limitGtc",
                                    value: {
                                        priceTicks: 102_500_000_000n,
                                    },
                                },
                            },
                        },
                        state: {
                            status: ProtoRead.AttachedRiskLegState_Status.COMPLETED,
                            armedTsNs: 1_000_000_123n,
                            terminalTsNs: 2_000_000_456n,
                            triggerId: 33n,
                            childOrderId: 44n,
                        },
                    },
                    stopLoss: {
                        policy: {
                            triggerPriceTicks: 95_000_000_000n,
                            child: {
                                execution: {
                                    case: "marketIoc",
                                    value: {},
                                },
                            },
                        },
                        state: {
                            status: ProtoRead.AttachedRiskLegState_Status.ARMED,
                            armedTsNs: 1_500_000_000n,
                            terminalTsNs: 0n,
                            triggerId: 55n,
                        },
                    },
                    trailingStop: {
                        policy: {
                            trailingDistance: { case: "trailingDistanceBps", value: 50 },
                            maxSlippage: { case: undefined, value: undefined },
                            activationPriceTicks: 0n,
                            triggerPriceSource: ProtoWrite.TriggerPriceSource.INDEX_PRICE,
                        },
                    },
                    oco: false,
                },
            }),
        );

        expect(order.attachedRisk?.takeProfit).toMatchObject({
            triggerPrice: "101",
            execution: {
                type: "limit_gtc",
                price: "102.5",
            },
            state: {
                status: "completed",
                armedTs: 1_000,
                armedTsNs: "1000000123",
                terminalTs: 2_000,
                terminalTsNs: "2000000456",
                triggerId: formatPublicId("trigger", 33n),
                childOrderId: formatPublicId("order", 44n),
            },
        });
        expect(order.attachedRisk?.stopLoss).toMatchObject({
            triggerPrice: "95",
            execution: {
                type: "market_ioc",
            },
            state: {
                status: "armed",
                armedTs: 1_500,
                terminalTs: undefined,
                triggerId: formatPublicId("trigger", 55n),
            },
        });
        expect(order.attachedRisk?.trailingStop).toMatchObject({
            trailingDistance: { kind: "bps", bps: 50 },
            triggerPriceSource: "index",
        });
        expect(order.attachedRisk?.stopLoss?.triggerPriceSource).toBe("unspecified");
    });

    it("decodes a selling order's trailing stop buy-back limit price so it survives a modify", () => {
        const schema = createOrderSchema(testScales());
        const trailingStopOf = (side: ProtoWrite.Side, limitPriceTicks: bigint) =>
            v.parse(
                schema,
                rawOrder({
                    side,
                    attachedRisk: {
                        trailingStop: {
                            policy: {
                                trailingDistance: { case: "trailingDistanceBps", value: 50 },
                                maxSlippage: { case: undefined, value: undefined },
                                activationPriceTicks: 101_000_000_000n,
                                limitPriceTicks,
                                triggerPriceSource: ProtoWrite.TriggerPriceSource.LAST_PRICE,
                            },
                        },
                        oco: false,
                    },
                }),
            ).attachedRisk?.trailingStop;

        const sell = trailingStopOf(ProtoWrite.Side.SELL, 105_500_000_000n);
        expect(sell).toMatchObject({ activationPrice: "101", limitPrice: "105.5" });
        expect(trailingStopOf(ProtoWrite.Side.BUY, 0n)?.limitPrice).toBeUndefined();

        const modify = v.parse(createModifyOrderInputSchema(testScales()), {
            orderId: formatPublicId("order", 11n),
            symbolId: 1,
            risk: {
                trailingStop: {
                    trailingDistance: sell!.trailingDistance,
                    activationPrice: sell!.activationPrice,
                    limitPrice: sell!.limitPrice,
                    triggerPriceSource: "last",
                },
            },
        });
        expect(modify.newAttachedRisk?.stopLeg).toMatchObject({
            case: "trailingStop",
            value: { limitPriceTicks: 105_500_000_000n },
        });
    });

    it("omits attached risk containing only not-configured states", () => {
        const schema = createOrderSchema(testScales());
        const notConfiguredState = {
            status: ProtoRead.AttachedRiskLegState_Status.NOT_CONFIGURED,
            armedTsNs: 0n,
            terminalTsNs: 0n,
        };

        const order = v.parse(
            schema,
            rawOrder({
                attachedRisk: {
                    takeProfit: { state: notConfiguredState },
                    stopLoss: { state: notConfiguredState },
                    trailingStop: { state: notConfiguredState },
                    oco: false,
                },
            }),
        );

        expect(order.attachedRisk).toBeUndefined();
    });

    it("omits a not-configured leg while preserving configured legs", () => {
        const schema = createOrderSchema(testScales());

        const order = v.parse(
            schema,
            rawOrder({
                attachedRisk: {
                    takeProfit: {
                        state: {
                            status: ProtoRead.AttachedRiskLegState_Status.NOT_CONFIGURED,
                            armedTsNs: 0n,
                            terminalTsNs: 0n,
                        },
                    },
                    stopLoss: {
                        state: {
                            status: ProtoRead.AttachedRiskLegState_Status.ARMED,
                            armedTsNs: 1_000_000_000n,
                            terminalTsNs: 0n,
                        },
                    },
                    trailingStop: {
                        state: {
                            status: ProtoRead.AttachedRiskLegState_Status.CREATED,
                            armedTsNs: 0n,
                            terminalTsNs: 0n,
                        },
                    },
                    oco: false,
                },
            }),
        );

        expect(order.attachedRisk?.takeProfit).toBeUndefined();
        expect(order.attachedRisk?.stopLoss?.state?.status).toBe("armed");
        expect(order.attachedRisk?.trailingStop?.state?.status).toBe("created");
    });

    it("decodes attached trailing risk to decimal distance and slippage variants", () => {
        const schema = createOrderSchema(testScales());

        const order = v.parse(
            schema,
            rawOrder({
                attachedRisk: {
                    trailingStop: {
                        policy: {
                            trailingDistance: {
                                case: "trailingDistanceTicks",
                                value: 500_000_000n,
                            },
                            maxSlippage: { case: "maxSlippageTicks", value: 250_000_000n },
                            activationPriceTicks: 99_000_000_000n,
                        },
                    },
                    oco: false,
                },
            }),
        );

        expect(order.attachedRisk?.trailingStop).toMatchObject({
            trailingDistance: { kind: "distance", distance: "0.5" },
            maxSlippage: { kind: "slippage", slippage: "0.25" },
            activationPrice: "99",
        });

        const unsetActivation = v.parse(
            schema,
            rawOrder({
                attachedRisk: {
                    trailingStop: {
                        policy: {
                            trailingDistance: { case: "trailingDistanceBps", value: 50 },
                            maxSlippage: { case: undefined, value: undefined },
                            activationPriceTicks: 0n,
                        },
                    },
                    oco: false,
                },
            }),
        );

        expect(unsetActivation.attachedRisk?.trailingStop).toMatchObject({
            trailingDistance: { kind: "bps", bps: 50 },
        });
        expect(unsetActivation.attachedRisk?.trailingStop?.maxSlippage).toBeUndefined();
        expect(unsetActivation.attachedRisk?.trailingStop?.activationPrice).toBeUndefined();
    });

    it("decodes market max slippage ticks to a decimal slippage variant", () => {
        const schema = createOrderSchema(testScales());

        const ticksOrder = v.parse(schema, rawOrder({ marketMaxSlippageTicks: 250_000_000n }));
        expect(ticksOrder.marketMaxSlippage).toEqual({ kind: "slippage", slippage: "0.25" });

        const bpsOrder = v.parse(schema, rawOrder({ marketMaxSlippageBps: 25 }));
        expect(bpsOrder.marketMaxSlippage).toEqual({ kind: "bps", bps: 25 });
    });

    it("rejects orders whose symbol is unknown to the catalog", () => {
        const schema = createOrderSchema(testScales());

        expect(() => v.parse(schema, rawOrder({ symbolId: 999 }))).toThrow(
            /symbolId not found: 999/,
        );
    });

    it("preserves unspecified order status values", () => {
        const schema = createOrderSchema(testScales());

        expect(
            v.parse(schema, rawOrder({ status: ProtoRead.OrderStatus.ORDER_STATUS_UNSPECIFIED })),
        ).toMatchObject({ status: "unspecified" });
    });

    it("preserves unspecified backend enum values", () => {
        const schema = createOrderSchema(testScales());

        expect(v.parse(schema, rawOrder({ side: ProtoWrite.Side.SIDE_UNSPECIFIED }))).toMatchObject(
            { side: "unspecified" },
        );
    });
});

describe("OrderTransferSchema", () => {
    it("converts the u128 transfer amount with the ledger asset scale", () => {
        const schema = createOrderTransferSchema();

        const transfer = v.parse(schema, {
            txId: "tx-1",
            symbolId: 1,
            matchId: 5n,
            assetId: 1,
            amountE18: { hi: 0n, lo: 1_500_000_000_000_000_000n },
            isDebit: false,
            transferCode: TransferCode.INTERNAL_TRANSFER,
            accountCode: AccountCode.TRADING,
            tsNs: 1_000_001n,
        });

        expect(transfer).toMatchObject({
            txId: "tx-1",
            symbolId: 1,
            matchId: "5",
            assetId: 1,
            isDebit: false,
            amount: "1.5",
            timestamp: 1,
            tsNs: "1000001",
        });
    });

    it("preserves match ids beyond Number's safe integer range", () => {
        const schema = createOrderTransferSchema();

        const transfer = v.parse(schema, {
            txId: "tx-large-match",
            symbolId: 1,
            matchId: 9_007_199_254_740_993n,
            assetId: 1,
            amountE18: { hi: 0n, lo: 1n },
            isDebit: false,
            transferCode: TransferCode.INTERNAL_TRANSFER,
            accountCode: AccountCode.TRADING,
            tsNs: 0n,
        });

        expect(transfer.matchId).toBe("9007199254740993");
    });

    it("decodes retained trading-withdraw request fees", () => {
        const schema = createOrderTransferSchema();

        const transfer = v.parse(schema, {
            txId: "tx-2",
            symbolId: 1,
            matchId: 6n,
            assetId: 1,
            amountE18: { hi: 0n, lo: 1n },
            isDebit: true,
            transferCode: TransferCode.TRADING_WITHDRAW_REQUEST_FEE,
            accountCode: AccountCode.TRADING,
            tsNs: 1_000_000n,
        });

        expect(transfer.type).toBe("trading_withdraw_request_fee");
    });

    it("keeps the number of transfer codes this build does not name", () => {
        const schema = createOrderTransferSchema();
        // 65000 is synthetic: no backend defines it.
        const types = [65000, TransferCode.TRANSFER_CODE_UNSPECIFIED].map(
            (transferCode) =>
                v.parse(schema, {
                    txId: "",
                    symbolId: 1,
                    matchId: 7n,
                    assetId: 1,
                    amountE18: { hi: 0n, lo: 1n },
                    isDebit: true,
                    transferCode,
                    accountCode: AccountCode.TRADING,
                    tsNs: 0n,
                }).type,
        );

        expect(types).toEqual(["code_65000", "unspecified"]);
    });

    it("refuses the reserved trg: prefix on new client order IDs while allowing it for lookup, cancel, targets, and retention", () => {
        const scales = testScales();
        const createSchema = createNewOrderInputSchema(scales);
        const modifySchema = createModifyOrderInputSchema(scales);
        const batchReplaceSchema = createBatchReplaceOrdersInputSchema(scales);

        expect(() =>
            parse(createSchema, {
                symbolId: 1,
                side: "buy",
                qty: "1",
                execution: { type: "limit_gtc", price: "100" },
                clientOrderId: "trg:opaque-1",
            }),
        ).toThrow(/trg:/);

        // Assigning a new `trg:` ID to an order with a different clientOrderId is rejected locally.
        expect(() =>
            parse(modifySchema, {
                symbolId: 1,
                clientOrderId: "user-order-1",
                newPrice: "101",
                newClientOrderId: "trg:replacement",
            }),
        ).toThrow(/trg:/);

        expect(() =>
            parse(modifySchema, {
                symbolId: 1,
                clientOrderId: "trg:opaque-name-1",
                newPrice: "101",
                newClientOrderId: "trg:opaque-name-2",
            }),
        ).toThrow(/trg:/);

        expect(() =>
            parse(batchReplaceSchema, {
                symbolId: 1,
                items: [
                    {
                        clientOrderId: "user-order-1",
                        newPrice: "101",
                        newClientOrderId: "trg:replacement",
                    },
                ],
            }),
        ).toThrow(/trg:/);

        // Trigger-placed orders carry opaque `trg:` names that must work for lookup, cancel, targeting,
        // and explicit retention during modify / batchReplace (including when targeted by physical orderId).
        const triggerClientOrderId = "trg:opaque-name-1";
        expect(
            parse(modifySchema, {
                symbolId: 1,
                clientOrderId: triggerClientOrderId,
                newPrice: "101",
                newClientOrderId: triggerClientOrderId,
            }).newClientOrderId,
        ).toBe(triggerClientOrderId);
        expect(
            parse(modifySchema, {
                symbolId: 1,
                orderId: formatPublicId("order", 10n),
                newPrice: "101",
                newClientOrderId: triggerClientOrderId,
            }).newClientOrderId,
        ).toBe(triggerClientOrderId);
        expect(
            parse(batchReplaceSchema, {
                symbolId: 1,
                items: [
                    {
                        clientOrderId: triggerClientOrderId,
                        newPrice: "101",
                        newClientOrderId: triggerClientOrderId,
                    },
                    {
                        orderId: formatPublicId("order", 10n),
                        newPrice: "102",
                        newClientOrderId: triggerClientOrderId,
                    },
                ],
            }).items.map((item) => item.newClientOrderId),
        ).toEqual([triggerClientOrderId, triggerClientOrderId]);
        expect(
            parse(GetOrderDetailsInputSchema, { clientOrderId: triggerClientOrderId }).key,
        ).toEqual({ case: "clientOrderId", value: triggerClientOrderId });
        expect(parse(CancelOrderInputSchema, { clientOrderId: triggerClientOrderId }).key).toEqual({
            case: "clientOrderId",
            value: triggerClientOrderId,
        });
        expect(
            parse(BatchCancelOrdersInputSchema, {
                items: [{ clientOrderId: triggerClientOrderId }],
            }).items[0],
        ).toEqual({ clientOrderId: triggerClientOrderId, symbolId: undefined });
        expect(
            parse(modifySchema, {
                symbolId: 1,
                clientOrderId: triggerClientOrderId,
                newPrice: "101",
            }).key,
        ).toEqual({ case: "clientOrderId", value: triggerClientOrderId });
        expect(
            parse(batchReplaceSchema, {
                symbolId: 1,
                items: [{ clientOrderId: triggerClientOrderId, newPrice: "101" }],
            }).items[0]?.key,
        ).toEqual({ case: "clientOrderId", value: triggerClientOrderId });
    });

    it("decodes OrderTriggerType.POV and POV error detail codes", () => {
        const orderSchema = createOrderSchema(testScales());
        const order = v.parse(
            orderSchema,
            create(ProtoRead.OrderSchema, {
                orderId: 55n,
                symbolId: 1,
                clientOrderId: "trg:opaque-pov-slice",
                side: ProtoWrite.Side.BUY,
                status: ProtoRead.OrderStatus.FILLED,
                orderType: ProtoWrite.OrderType.LIMIT,
                timeInForce: ProtoWrite.TimeInForce.IOC,
                origin: {
                    scope: ProtoRead.OrderOriginScope.STANDALONE_TRIGGER,
                    triggerType: ProtoRead.OrderTriggerType.POV,
                    triggerId: 12n,
                    childSeq: 3,
                },
            }),
        );
        expect(order.origin).toMatchObject({
            scope: "standalone_trigger",
            triggerType: "pov",
            triggerId: formatPublicId("trigger", 12n),
            childSeq: 3,
        });

        for (const [wireCode, name] of [
            [ProtoWrite.ErrorCode.POV_RATE_INVALID, "POV_RATE_INVALID"],
            [ProtoWrite.ErrorCode.POV_DURATION_INVALID, "POV_DURATION_INVALID"],
            [ProtoWrite.ErrorCode.POV_LIMIT_PRICE_REQUIRED, "POV_LIMIT_PRICE_REQUIRED"],
        ] as const) {
            expect(
                v.parse(
                    OrderErrorDetailSchema,
                    create(ProtoWrite.ErrorDetailSchema, { code: wireCode }),
                ).code,
            ).toBe(name);
        }
    });

    it("decodes OrderOriginScope.SWAP with a public swapId", () => {
        const orderSchema = createOrderSchema(testScales());
        const order = v.parse(
            orderSchema,
            create(ProtoRead.OrderSchema, {
                orderId: 56n,
                symbolId: 1,
                side: ProtoWrite.Side.SELL,
                status: ProtoRead.OrderStatus.FILLED,
                orderType: ProtoWrite.OrderType.MARKET,
                timeInForce: ProtoWrite.TimeInForce.IOC,
                origin: {
                    scope: ProtoRead.OrderOriginScope.SWAP,
                    swapId: 88n,
                },
            }),
        );
        expect(order.origin).toMatchObject({
            scope: "swap",
            swapId: formatPublicId("swap", 88n),
        });
    });

    it("rejects explicitly blank lineageId and triggerId filters instead of dropping them", () => {
        for (const schema of [OpenOrdersInputSchema, OrderHistoryInputSchema]) {
            for (const blank of ["", " \t "]) {
                expect(() => parse(schema, { lineageId: blank })).toThrow(ValidationError);
                expect(() => parse(schema, { triggerId: blank })).toThrow(ValidationError);
            }
            const omitted = parse(schema, {});
            expect(omitted.lineageId).toBeUndefined();
            expect(omitted.triggerId).toBeUndefined();
        }
    });

    it("omits MarketIoc.clientRefPriceTicks when clientRefPrice is omitted", () => {
        const schema = createNewOrderInputSchema(testScales());
        const encoded = v.parse(schema, {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: { type: "market_ioc" },
        });
        expect(encoded.order?.execution?.case).toBe("marketIoc");
        if (encoded.order?.execution?.case === "marketIoc") {
            expect(encoded.order.execution.value.clientRefPriceTicks).toBeUndefined();
        }
    });

    it("encodes integratorFee on order intents, enforces 1..500 bounds, and forbids combining with risk", () => {
        const schema = createNewOrderInputSchema(testScales());
        const integratorId = formatPublicId("account", 77n);
        const encoded = v.parse(schema, {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: { type: "limit_gtc", price: "100" },
            integratorFee: { integratorId, feeRateTenthBps: 25 },
        });
        expect(encoded.order?.integratorFee).toMatchObject({
            integratorId: 77n,
            feeRateTenthBps: 25,
        });

        expect(() =>
            v.parse(schema, {
                symbolId: 1,
                side: "buy",
                qty: "0.5",
                execution: { type: "limit_gtc", price: "100" },
                integratorFee: { integratorId, feeRateTenthBps: 501 },
            }),
        ).toThrow();

        expect(() =>
            v.parse(schema, {
                symbolId: 1,
                side: "buy",
                qty: "0.5",
                execution: { type: "limit_gtc", price: "100" },
                integratorFee: { integratorId, feeRateTenthBps: 25 },
                risk: {
                    takeProfit: { triggerPrice: "120", execution: { type: "market_ioc" } },
                },
            }),
        ).toThrow("integratorFee cannot be combined with attached risk");
    });

    // preview takes the same input schema as create.
    it("sends allowBorrow on create and batch items only when set, and forbids combining with risk", () => {
        const order = {
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: { type: "limit_gtc", price: "100" },
        } as const;
        const risk = { takeProfit: { triggerPrice: "120", execution: { type: "market_ioc" } } };
        const newOrder = createNewOrderInputSchema(testScales());
        // Through the wire type, so a dropped or misplaced field shows.
        const sentOnCreate = (input: object) =>
            create(
                ProtoWrite.CreateOrderRequestSchema,
                v.parse(newOrder, { ...order, ...input } as never),
            ).order?.allowBorrow;

        expect(sentOnCreate({ allowBorrow: true })).toBe(true);
        expect(sentOnCreate({ allowBorrow: false })).toBe(false);
        expect(sentOnCreate({})).toBe(false);

        const batch = v.parse(createBatchCreateOrdersInputSchema(testScales()), {
            requestId: "batch-1",
            items: [{ ...order, allowBorrow: true }, order],
        });
        expect(
            create(ProtoWrite.BatchCreateOrdersRequestSchema, batch).items.map(
                (item) => item.allowBorrow,
            ),
        ).toEqual([true, false]);

        expect(() => sentOnCreate({ allowBorrow: true, risk })).toThrow(
            "allowBorrow cannot be combined with attached risk",
        );
        expect(sentOnCreate({ allowBorrow: false, risk })).toBe(false);
    });

    it("decodes stpReducedQty only when stpReducedQuantity is present on Order", () => {
        const orderSchema = createOrderSchema(testScales());
        const base = {
            orderId: 57n,
            symbolId: 1,
            side: ProtoWrite.Side.BUY,
            status: ProtoRead.OrderStatus.FILLED,
            orderType: ProtoWrite.OrderType.LIMIT,
            timeInForce: ProtoWrite.TimeInForce.GTC,
        };
        const absent = v.parse(orderSchema, create(ProtoRead.OrderSchema, base));
        expect(absent.stpReducedQty).toBeUndefined();

        const zero = v.parse(
            orderSchema,
            create(ProtoRead.OrderSchema, { ...base, stpReducedQuantity: 0n }),
        );
        expect(zero.stpReducedQty).toBe("0");

        const reduced = v.parse(
            orderSchema,
            create(ProtoRead.OrderSchema, { ...base, stpReducedQuantity: 25_000_000n }),
        );
        expect(reduced.stpReducedQty).toBe("0.25");
    });
});
