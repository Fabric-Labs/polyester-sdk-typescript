import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as ProtoRead from "../../gen/orders/v1/orders_read_pb.js";
import * as ProtoWrite from "../../gen/orders/v1/orders_pb.js";
import * as PrivateWs from "../../gen/privatews/v1/private_ws_pb.js";
import { AccountCode, TransferCode } from "../../gen/ledger/v1/catalog_pb.js";
import {
    CatalogLookupError,
    CatalogNotReadyError,
    type ClientCatalog,
    type EnrichedPairConfig,
} from "../../catalogs/index.js";
import { createCatalogSdkScales } from "../../shared/decimal-surface.js";
import { AUTH_STEP_UP_HEADER_NAME } from "../../shared/request-options.js";
import { createErrorMappingTransport } from "../../shared/connect-error-mapping.js";
import {
    ConfigurationError,
    InternalServerError,
    ServiceUnavailableError,
    TimeoutError,
    ValidationError,
} from "../../shared/errors.js";
import { createTestCatalog } from "../../testing/catalog.js";
import {
    realtimeClientStub,
    rejectingUnaryTransport,
    unaryTransport,
    unaryTransportByMethod,
} from "../../testing/service-harness.js";
import { formatPublicId } from "../../utils/public-id.js";
import type { SubaccountResolver } from "../subaccount-resolver.js";
import { OrdersService } from "./orders.js";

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

function testScales() {
    const catalog = createTestCatalog({ pairs: [btcUsdt] });
    return createCatalogSdkScales(() => catalog);
}

/** Scales whose catalog lists pair 999 only after a refresh. */
function scalesListingPairOnRefresh() {
    let catalog = createTestCatalog({ pairs: [btcUsdt] });
    const refresh = vi.fn(async () => {
        catalog = createTestCatalog({
            pairs: [btcUsdt, { ...btcUsdt, symbolId: 999, symbol: "BTC-USDT2" }],
        });
        return await catalog.ensureReady();
    });
    const scales = createCatalogSdkScales(() => ({ ...catalog, refresh }) as ClientCatalog);
    return { scales, refresh };
}

const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function protoOrder(
    overrides: MessageInitShape<typeof ProtoRead.OrderSchema> = {},
): ProtoRead.Order {
    return create(ProtoRead.OrderSchema, {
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
        rejectReason: ProtoWrite.ErrorCode.UNSPECIFIED,
        cancelReason: ProtoRead.CancelReason.UNSPECIFIED,
        marketClientRefPriceTicks: 0n,
        marketMaxSlippageTicks: 0n,
        marketMaxSlippageBps: 0,
        version: 3,
        batchRequestId: 0n,
        ...overrides,
    });
}

describe("OrdersService", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it("normalizes read requests, resolver defaults, and forwards signals", async () => {
        const controller = new AbortController();
        const resolver: SubaccountResolver = {
            getDefaultSubaccountId: () => formatPublicId("account", 11n),
        };
        const transport = unaryTransportByMethod({
            getOpenOrders: {
                orders: [protoOrder({ orderId: 11n })],
                nextPageToken: "open-next",
            },
            getOrderHistory: {
                orders: [protoOrder({ orderId: 13n })],
                nextPageToken: "history-next",
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            resolver,
            testScales(),
        );

        const cases = [
            {
                name: "listOpen",
                call: () =>
                    service.listOpen(
                        {
                            symbolId: [1],
                            triggerId: formatPublicId("trigger", 22n),
                            side: "buy",
                            limit: 25,
                            pageToken: " cursor ",
                            includeAttachedRiskState: true,
                        },
                        { signal: controller.signal },
                    ),
                expectedMethod: "getOpenOrders",
                expectedMessage: {
                    subaccountId: 11n,
                    symbolId: [1],
                    triggerId: 22n,
                    side: ProtoWrite.Side.BUY,
                    limit: 25,
                    pageToken: "cursor",
                    includeAttachedRisk: true,
                    includeAttachedRiskState: true,
                },
                expectedNextPageToken: "open-next",
            },
            {
                name: "listHistory",
                call: () =>
                    service.listHistory(
                        {
                            account: "main",
                            triggerId: formatPublicId("trigger", 22n),
                            status: "filled",
                            startTsNs: " 100 ",
                            endTsNs: "200",
                        },
                        { signal: controller.signal },
                    ),
                expectedMethod: "getOrderHistory",
                expectedMessage: {
                    status: ProtoRead.OrderStatus.FILLED,
                    triggerId: 22n,
                    startTsNs: 100n,
                    endTsNs: 200n,
                    includeAttachedRisk: true,
                    includeAttachedRiskState: false,
                },
                expectedNextPageToken: "history-next",
            },
        ];

        for (const testCase of cases) {
            const result = await testCase.call();
            const captured = transport.calls.find(
                (call) => call.method.localName === testCase.expectedMethod,
            );

            expect(result.nextPageToken).toBe(testCase.expectedNextPageToken);
            expect(result.orders).toHaveLength(1);
            expect(result.orders[0]?.symbolId).toBe(1);
            expect(captured?.method.localName).toBe(testCase.expectedMethod);
            expect(captured).toMatchObject({
                signal: controller.signal,
                message: testCase.expectedMessage,
            });
        }

        expect(
            transport.calls.find((call) => call.method.localName === "getOrderHistory")?.message,
        ).not.toHaveProperty("subaccountId");
    });

    it("does not dispatch create after its deadline passes during a cold catalog wait", async () => {
        vi.useFakeTimers();
        try {
            const transport = unaryTransportByMethod({ createOrder: { orderId: 11n } });
            const ready = new Promise<void>((resolve) => setTimeout(resolve, 1_000));
            const service = new OrdersService(
                { authApi: transport.transport },
                realtimeClientStub().realtime,
                undefined,
                { ...testScales(), ready: () => ready },
            );
            const input = {
                account: { subaccountId: formatPublicId("account", 11n) },
                symbolId: 1,
                side: "buy",
                qty: "0.1",
                execution: { type: "limit_gtc", price: "60" },
            } as const;

            const outcome = expect(
                service.create(input, { timeoutMs: 100 }),
            ).rejects.toBeInstanceOf(TimeoutError);
            await vi.advanceTimersByTimeAsync(100);
            await outcome;
            await vi.advanceTimersByTimeAsync(1_000);
            expect(transport.unary).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    it("places create on the account active when called, not one switched to during the catalog wait", async () => {
        let active = formatPublicId("account", 101n);
        let markReady!: () => void;
        const ready = new Promise<void>((resolve) => (markReady = resolve));
        const transport = unaryTransportByMethod({ createOrder: { orderId: 11n } });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            { getDefaultSubaccountId: () => active },
            { ...testScales(), ready: () => ready },
        );

        const created = service.create({
            symbolId: 1,
            side: "buy",
            qty: "0.1",
            execution: { type: "limit_gtc", price: "60" },
        });
        active = formatPublicId("account", 202n);
        markReady();
        // Only the outgoing request matters; the stub reply is not a full CreateOrderResponse.
        await created.catch(() => undefined);

        expect(transport.lastCall()?.message).toMatchObject({ subaccountId: 101n });
    });

    it("accepts exact zero-padded decimals and forwards scaled integers and mutation options", async () => {
        const controller = new AbortController();
        const transport = unaryTransportByMethod({
            createOrder: {
                orderId: 11n,
                clientOrderId: "client-1",
                acceptedAt: { seconds: 1n, nanos: 250_000_000 },
                acceptedAtTsNs: 1_250_000_000n,
                resolvedBaseQtyScaled: 150_000_000n,
                submittedMaxQuoteDebitScaled: 125_500_000n,
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.create(
                {
                    account: { subaccountId: formatPublicId("account", 11n) },
                    symbolId: 1,
                    side: "buy",
                    qty: "1.500000000",
                    execution: {
                        type: "limit_gtc",
                        price: "100.2500000000",
                        postOnly: true,
                    },
                    clientOrderId: "client-1",
                    feeAsset: "base",
                    selfTradePreventionMode: "expire_both",
                },
                { signal: controller.signal, stepUpToken: " fresh-token " },
            ),
        ).resolves.toMatchObject({
            clientOrderId: "client-1",
            acceptedAt: 1_250,
            acceptedAtNs: "1250000000",
            resolvedBaseQty: "1.5",
            submittedMaxQuoteDebit: "125.5",
        });

        const captured = transport.lastCall();
        expect(captured?.method.localName).toBe("createOrder");
        expect(captured?.signal).toBe(controller.signal);
        expect(new Headers(captured?.headers).get(AUTH_STEP_UP_HEADER_NAME)).toBe("fresh-token");
        expect(captured?.message).toMatchObject({
            subaccountId: 11n,
            order: {
                symbolId: 1,
                side: ProtoWrite.Side.BUY,
                sizing: {
                    case: "baseQtyScaled",
                    value: 150_000_000n,
                },
                execution: {
                    case: "limitGtc",
                    value: {
                        priceTicks: 100_250_000_000n,
                        postOnly: true,
                    },
                },
                clientOrderId: "client-1",
                feeAsset: ProtoWrite.FeeAsset.BASE,
                selfTradePreventionMode: ProtoWrite.SelfTradePreventionMode.EXPIRE_BOTH,
            },
        });
    });

    it("sends GTD expiry timestamps and rejects out-of-range expiries before transport", async () => {
        const transport = unaryTransportByMethod({
            createOrder: {
                orderId: 11n,
                clientOrderId: "",
                acceptedAtTsNs: 0n,
                resolvedBaseQtyScaled: 50_000_000n,
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );
        const expireAt = 1_758_024_000_001;
        await service.create({
            symbolId: 1,
            side: "buy",
            qty: "0.5",
            execution: { type: "limit_gtd", price: "100.25", expireAt },
        });
        expect(transport.lastCall()).toMatchObject({
            method: { localName: "createOrder" },
            message: {
                order: {
                    execution: {
                        case: "limitGtd",
                        value: {
                            priceTicks: 100_250_000_000n,
                            expireAt: { seconds: 1_758_024_000n, nanos: 1_000_000 },
                        },
                    },
                },
            },
        });

        await expect(
            service.create({
                symbolId: 1,
                side: "buy",
                qty: "0.5",
                execution: { type: "limit_gtd", price: "100", expireAt: 9_223_372_036_855 },
            }),
        ).rejects.toThrow();
        expect(transport.unary).toHaveBeenCalledTimes(1);
    });

    it("previews max-quote BUY sizing without creating an order", async () => {
        const transport = unaryTransportByMethod({
            previewOrder: {
                resolvedBaseQtyScaled: 50_000_000n,
                protectedPriceBoundTicks: 100_250_000_000n,
                evaluatedAt: { seconds: 1n, nanos: 250_000_000 },
                admissible: true,
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.preview({
                symbolId: 1,
                side: "buy",
                maxQuoteDebit: "125.5",
                execution: { type: "market_ioc" },
                feeAsset: "base",
            }),
        ).resolves.toMatchObject({
            resolvedBaseQty: "0.5",
            protectedPriceBound: "100.25",
            evaluatedAt: 1_250,
            admissible: true,
        });
        expect(transport.lastCall()).toMatchObject({
            method: { localName: "previewOrder" },
            message: {
                order: {
                    sizing: {
                        case: "maxQuoteDebitScaled",
                        value: 125_500_000n,
                    },
                    feeAsset: ProtoWrite.FeeAsset.BASE,
                },
            },
        });
    });

    it("names the failing field when an order intent union fails", async () => {
        const transport = unaryTransportByMethod({});
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.batchCreate({
                symbolId: 1,
                items: [
                    {
                        side: "buy",
                        qty: "0.0005",
                        execution: { type: "limit_gtc", price: "64000" },
                    },
                ],
            } as never),
        ).rejects.toThrow(
            'items.0.symbolId: Invalid key: Expected "symbolId" but received undefined',
        );
        await expect(
            service.create({
                symbolId: 1,
                side: "buy",
                qty: "0.0005",
                execution: { type: "limit_gtc", price: "64000", clientRefPrice: "64000" },
            } as never),
        ).rejects.toThrow(
            'execution.clientRefPrice: Invalid key: Expected never but received "clientRefPrice"',
        );
        expect(transport.unary).not.toHaveBeenCalled();
    });

    it("names unknown top-level keys and keeps field-named messages on batch inputs", async () => {
        const transport = unaryTransportByMethod({});
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.batchCreate({
                symbolId: 1,
                items: [
                    {
                        symbolId: 1,
                        side: "buy",
                        qty: "0.0005",
                        execution: { type: "limit_gtc", price: "64000" },
                    },
                ],
            } as never),
        ).rejects.toThrow('symbolId: Invalid key: Expected never but received "symbolId"');
        await expect(
            service.batchReplace({
                symbolId: 1,
                items: [{ orderId: formatPublicId("order", 0n), newQty: "0.25" }],
            }),
        ).rejects.toThrow(/^items\.orderId must be greater than zero$/);
        expect(transport.unary).not.toHaveBeenCalled();
    });

    it("rejects create inputs with excess decimal precision before calling the backend", async () => {
        const transport = unaryTransportByMethod({});
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.create({
                symbolId: 1,
                side: "buy",
                qty: "1.500000001",
                execution: { type: "limit_gtc", price: "100" },
            }),
        ).rejects.toThrow("qty supports at most 8 decimal places");
        await expect(
            service.create({
                symbolId: 1,
                side: "buy",
                qty: "0.5",
                execution: { type: "limit_gtc", price: "100.0000000001" },
            }),
        ).rejects.toThrow("execution.price supports at most 9 decimal places");
        expect(transport.unary).not.toHaveBeenCalled();
    });

    it("sends dryRun and decodes the dry-run result", async () => {
        const dryRunResult = create(ProtoWrite.DryRunResultSchema, {
            admissible: true,
            evaluatedAt: { seconds: 1_700_000_000n, nanos: 0 },
            holds: [
                { assetId: 2, reserve: "5", feeReserve: "0.01", release: "0", feeRelease: "0" },
            ],
            orders: [{ orderId: 22n, effect: ProtoWrite.DryRunOrderEffect_Effect.AMENDED }],
            triggers: [
                {
                    triggerId: 0n,
                    effect: ProtoWrite.DryRunTriggerEffect_Effect.INSTALLED,
                    leg: ProtoWrite.DryRunTriggerEffect_Leg.STOP_LOSS,
                    replacesTriggerId: 9n,
                },
                { triggerId: 8n, effect: ProtoWrite.DryRunTriggerEffect_Effect.ENDS },
            ],
            endedOrderListIds: [7n],
            unplacedLegs: [
                {
                    leg: ProtoWrite.DryRunTriggerEffect_Leg.STOP_LOSS,
                    code: ProtoWrite.ErrorCode.INSUFFICIENT_MARGIN,
                },
            ],
            marketChecks: [
                {
                    kind: ProtoWrite.MarketCheck_Kind.PRICE_BAND,
                    result: ProtoWrite.MarketCheck_Result.PASSED,
                    priceTicks: 101_500_000_000n,
                    observedAt: { seconds: 1_700_000_000n, nanos: 0 },
                },
                {
                    kind: ProtoWrite.MarketCheck_Kind.POST_ONLY_CROSS,
                    result: ProtoWrite.MarketCheck_Result.NOT_CHECKED,
                },
            ],
            modifyAction: ProtoWrite.ModifyActionTaken.AMENDED,
        });
        const transport = unaryTransportByMethod({
            modifyOrder: create(ProtoWrite.ModifyOrderResponseSchema, {
                actionTaken: ProtoWrite.ModifyActionTaken.AMENDED,
                oldOrderId: 22n,
                finalOrderId: 22n,
                code: "dry_run",
                tsNs: 1_000_000n,
                dryRunResult,
            }),
            cancelOrder: create(ProtoWrite.CancelOrderResponseSchema, {
                status: ProtoWrite.CancelOrderResponse_Status.ACCEPTED,
                orderId: 22n,
                tsNs: 1_000_000n,
                dryRunResult: {
                    admissible: false,
                    rejection: { code: ProtoWrite.ErrorCode.NOT_FOUND },
                    evaluatedAt: { seconds: 1n, nanos: 0 },
                },
            }),
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        const modified = await service.modify({
            orderId: formatPublicId("order", 22n),
            symbolId: 1,
            requestId: "modify-dry",
            newQty: "0.25",
            dryRun: true,
        });
        expect(modified.dryRunResult).toEqual({
            admissible: true,
            rejection: undefined,
            evaluatedAt: 1_700_000_000_000,
            holds: [
                { assetId: 2, reserve: "5", feeReserve: "0.01", release: "0", feeRelease: "0" },
            ],
            orders: [{ orderId: formatPublicId("order", 22n), effect: "amended" }],
            triggers: [
                {
                    triggerId: undefined,
                    effect: "installed",
                    leg: "stop_loss",
                    ifUnfilled: false,
                    pauseKept: false,
                    replacesTriggerId: formatPublicId("trigger", 9n),
                },
                {
                    triggerId: formatPublicId("trigger", 8n),
                    effect: "ends",
                    leg: undefined,
                    ifUnfilled: false,
                    pauseKept: false,
                    replacesTriggerId: undefined,
                },
            ],
            endedOrderListIds: [formatPublicId("orderList", 7n)],
            unplacedLegs: [{ leg: "stop_loss", code: "INSUFFICIENT_MARGIN" }],
            marketChecks: [
                {
                    kind: "price_band",
                    result: "passed",
                    observedAt: 1_700_000_000_000,
                    price: "101.5",
                },
                { kind: "post_only_cross", result: "not_checked", observedAt: undefined },
            ],
            replaysEarlierRequest: false,
            modifyAction: "amended",
        });

        const canceled = await service.cancel({
            orderId: formatPublicId("order", 22n),
            symbolId: 1,
            dryRun: true,
        });
        expect(canceled.dryRunResult).toMatchObject({
            admissible: false,
            rejection: { code: "NOT_FOUND" },
        });

        for (const method of ["modifyOrder", "cancelOrder"]) {
            expect(
                transport.calls.find((call) => call.method.localName === method)?.message,
            ).toMatchObject({ dryRun: true });
        }
    });

    it("normalizes cancel and modify mutation payloads", async () => {
        const transport = unaryTransportByMethod({
            cancelOrder: {
                status: ProtoWrite.CancelOrderResponse_Status.ACCEPTED,
                orderId: 22n,
                tsNs: 1_786_023_715_943_284_847n,
            },
            modifyOrder: {
                actionTaken: ProtoWrite.ModifyActionTaken.AMENDED,
                oldOrderId: 22n,
                finalOrderId: 22n,
                code: "ok",
                tsNs: 1_786_023_715_905_284_847n,
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.cancel({
                orderId: formatPublicId("order", 22n),
                symbolId: 1,
                account: { subaccountId: formatPublicId("account", 11n) },
            }),
        ).resolves.toMatchObject({
            status: "accepted",
            ts: 1_786_023_715_943,
            tsNs: "1786023715943284847",
        });
        await expect(
            service.cancel({
                clientOrderId: "client-1",
                symbolId: 1,
                account: { subaccountId: formatPublicId("account", 11n) },
            }),
        ).resolves.toMatchObject({
            status: "accepted",
            ts: 1_786_023_715_943,
            tsNs: "1786023715943284847",
        });
        await expect(
            service.modify({
                clientOrderId: "client-1",
                symbolId: 1,
                requestId: "modify-1",
                newQty: "0.25",
                behavior: "amend_only",
            }),
        ).resolves.toMatchObject({
            actionTaken: "amended",
            code: "ok",
            ts: 1_786_023_715_905,
            tsNs: "1786023715905284847",
        });

        const cancelRequests = transport.calls.filter(
            (call) => call.method.localName === "cancelOrder",
        );
        expect(cancelRequests[0]?.message).toMatchObject({
            key: {
                case: "orderId",
                value: 22n,
            },
            symbolId: 1,
            subaccountId: 11n,
        });
        expect(cancelRequests[1]?.message).toMatchObject({
            key: {
                case: "clientOrderId",
                value: "client-1",
            },
            symbolId: 1,
            subaccountId: 11n,
        });
        const modifyMessage = transport.calls.find(
            (call) => call.method.localName === "modifyOrder",
        )?.message;
        expect(modifyMessage).toMatchObject({
            key: {
                case: "clientOrderId",
                value: "client-1",
            },
            requestId: "modify-1",
            newQtyScaled: 25_000_000n,
            behavior: ProtoWrite.ModifyBehavior.AMEND_ONLY,
            newClientOrderId: "",
            symbolId: 1,
        });
    });

    it("generates a request ID for cancelAll when omitted", async () => {
        vi.stubGlobal("crypto", { randomUUID: () => "generated-request-id" });
        const transport = unaryTransportByMethod({
            cancelAllOrders: {
                status: ProtoWrite.CancelAllOrdersResponse_Status.SUBMITTED,
                matchedOrders: 2,
                submittedCancels: 2,
                failedCancels: 0,
                tsNs: 1_000_000n,
                cancelledOrders: [
                    { orderId: 7n, clientOrderId: "client-7" },
                    { orderId: 9n, clientOrderId: "" },
                ],
                totalCancelled: 2,
                truncated: false,
                listingStatus: ProtoWrite.CancelAllOrdersResponse_ListingStatus.INCLUDED,
                matchedTriggers: 3,
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(service.cancelAll({ symbolIds: [1], includeTriggers: true })).resolves.toEqual(
            {
                status: "submitted",
                matchedOrders: 2,
                submittedCancels: 2,
                failedCancels: 0,
                ts: 1,
                tsNs: "1000000",
                canceledOrders: [
                    { orderId: formatPublicId("order", 7n), clientOrderId: "client-7" },
                    { orderId: formatPublicId("order", 9n), clientOrderId: "" },
                ],
                totalCanceled: 2,
                truncated: false,
                listingStatus: "included",
                matchedTriggers: 3,
            },
        );

        const request = transport.lastCall()?.message;
        expect(request).toMatchObject({
            symbolIds: [1],
            includeTriggers: true,
        });
        expect(request?.requestId).toBe("generated-request-id");
    });

    it("uses secure random bytes when randomUUID is unavailable", async () => {
        vi.stubGlobal("crypto", {
            getRandomValues: (bytes: Uint8Array) => {
                bytes.fill(0xab);
                return bytes;
            },
        });
        const transport = unaryTransportByMethod({
            cancelAllOrders: {
                status: ProtoWrite.CancelAllOrdersResponse_Status.SUBMITTED,
                matchedOrders: 0,
                submittedCancels: 0,
                failedCancels: 0,
                tsNs: 1_000_000n,
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await service.cancelAll({ symbolIds: [1] });

        expect(transport.lastCall()?.message.requestId).toBe("abababababababababababababababab");
    });

    it("rejects generated request IDs when secure randomness is unavailable", async () => {
        vi.stubGlobal("crypto", undefined);
        const transport = unaryTransportByMethod({});
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(service.cancelAll({ symbolIds: [1] })).rejects.toThrow(ConfigurationError);
        expect(transport.unary).not.toHaveBeenCalled();
    });

    it("preserves a caller-provided request ID for cancelAll", async () => {
        vi.stubGlobal("crypto", undefined);
        const transport = unaryTransportByMethod({
            cancelAllOrders: {
                status: ProtoWrite.CancelAllOrdersResponse_Status.SUBMITTED,
                matchedOrders: 0,
                submittedCancels: 0,
                failedCancels: 0,
                tsNs: 1_000_000n,
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await service.cancelAll({ symbolIds: [1, 2], requestId: "retry-cancel-all-1" });

        const request = transport.lastCall()?.message;
        expect(request?.requestId).toBe("retry-cancel-all-1");
        expect(request?.symbolIds).toEqual([1, 2]);
    });

    it("exposes batch create with shared account scope and decimal item conversion", async () => {
        const controller = new AbortController();
        const transport = unaryTransportByMethod({
            batchCreateOrders: {
                results: [
                    {
                        clientOrderId: "order-a",
                        outcome: {
                            case: "accepted",
                            value: {
                                orderId: 11n,
                                resolvedBaseQtyScaled: 50_000_000n,
                                submittedMaxQuoteDebitScaled: 125_500_000n,
                            },
                        },
                    },
                ],
                acceptedCount: 1,
                rejectedCount: 0,
                tsNs: 1_000_000_123n,
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.batchCreate(
                {
                    account: { subaccountId: formatPublicId("account", 11n) },
                    requestId: "batch-create-1",
                    items: [
                        {
                            symbolId: 1,
                            side: "buy",
                            qty: "0.5",
                            execution: { type: "limit_gtc", price: "100.25" },
                            clientOrderId: "order-a",
                        },
                    ],
                },
                { signal: controller.signal, stepUpToken: " fresh-token " },
            ),
        ).resolves.toMatchObject({
            results: [
                {
                    status: "accepted",
                    clientOrderId: "order-a",
                    resolvedBaseQty: "0.5",
                    submittedMaxQuoteDebit: "125.5",
                },
            ],
            acceptedCount: 1,
            rejectedCount: 0,
            ts: 1_000,
            tsNs: "1000000123",
        });

        const call = transport.lastCall();
        expect(call?.method.localName).toBe("batchCreateOrders");
        expect(call?.signal).toBe(controller.signal);
        expect(new Headers(call?.headers).get(AUTH_STEP_UP_HEADER_NAME)).toBe("fresh-token");
        expect(call?.message).toMatchObject({
            subaccountId: 11n,
            requestId: "batch-create-1",
            items: [
                {
                    symbolId: 1,
                    sizing: {
                        case: "baseQtyScaled",
                        value: 50_000_000n,
                    },
                    execution: {
                        case: "limitGtc",
                        value: { priceTicks: 100_250_000_000n },
                    },
                },
            ],
        });
    });

    it("exposes batch-replace admission and durable status APIs", async () => {
        const transport = unaryTransportByMethod({
            batchReplaceOrders: {
                batchRequestId: 21n,
                status: ProtoWrite.BatchReplaceAdmissionStatus.ADMITTED,
                results: [
                    {
                        itemIndex: 0,
                        status: ProtoWrite.BatchReplaceItemAdmissionStatus.ADMITTED,
                        oldOrderId: 11n,
                        replacementOrderId: 12n,
                        actionTaken: ProtoWrite.ModifyActionTaken.REPLACED,
                        clientOrderId: "order-a-v2",
                        code: "",
                    },
                ],
                acceptedCount: 1,
                rejectedCount: 0,
                acceptedTsNs: 2_000_000_123n,
            },
            getBatchReplaceStatus: {
                batchRequestId: 21n,
                admissionStatus: ProtoWrite.BatchReplaceAdmissionStatus.ADMITTED,
                items: [
                    {
                        itemIndex: 0,
                        phase: ProtoRead.BatchReplacePhase.WORKING,
                        oldOrderId: 11n,
                        replacementOrderId: 12n,
                        actionTaken: ProtoWrite.ModifyActionTaken.REPLACED,
                        orderStatus: ProtoRead.OrderStatus.WORKING,
                        code: "",
                        updatedTsNs: 3_000_000_456n,
                    },
                ],
                acceptedCount: 1,
                rejectedCount: 0,
                acceptedTsNs: 2_000_000_123n,
                updatedTsNs: 3_000_000_456n,
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.batchReplace({
                account: { subaccountId: formatPublicId("account", 11n) },
                symbolId: 1,
                requestId: "batch-replace-1",
                items: [
                    {
                        clientOrderId: "order-a",
                        newQty: "0.25",
                        newClientOrderId: "order-a-v2",
                    },
                ],
            }),
        ).resolves.toMatchObject({
            batchRequestId: formatPublicId("batchRequest", 21n),
            status: "admitted",
            results: [{ itemIndex: 0, status: "admitted", actionTaken: "replaced" }],
            acceptedTsNs: "2000000123",
        });

        expect(transport.lastCall()).toMatchObject({
            method: { localName: "batchReplaceOrders" },
            message: {
                subaccountId: 11n,
                symbolId: 1,
                requestId: "batch-replace-1",
                items: [
                    {
                        key: { case: "clientOrderId", value: "order-a" },
                        newQtyScaled: 25_000_000n,
                        newClientOrderId: "order-a-v2",
                    },
                ],
            },
        });

        await expect(
            service.getBatchReplaceStatus({
                account: { subaccountId: formatPublicId("account", 11n) },
                batchRequestId: formatPublicId("batchRequest", 21n),
            }),
        ).resolves.toMatchObject({
            batchRequestId: formatPublicId("batchRequest", 21n),
            admissionStatus: "admitted",
            items: [
                { itemIndex: 0, phase: "working", orderStatus: "working", actionTaken: "replaced" },
            ],
            acceptedTsNs: "2000000123",
            updatedTsNs: "3000000456",
        });
        expect(transport.lastCall()).toMatchObject({
            method: { localName: "getBatchReplaceStatus" },
            message: { subaccountId: 11n, batchRequestId: 21n },
        });
    });

    it.each([22n, 23n, 0n])(
        "rejects getBatchReplaceStatus replies naming batch %s instead of requested batch 21",
        async (returnedBatchRequestId) => {
            const transport = unaryTransportByMethod({
                getBatchReplaceStatus: {
                    batchRequestId: returnedBatchRequestId,
                    admissionStatus: ProtoWrite.BatchReplaceAdmissionStatus.ADMITTED,
                    items: [
                        {
                            itemIndex: 0,
                            phase: ProtoRead.BatchReplacePhase.WORKING,
                            oldOrderId: 11n,
                            replacementOrderId: 12n,
                            actionTaken: ProtoWrite.ModifyActionTaken.REPLACED,
                            orderStatus: ProtoRead.OrderStatus.WORKING,
                            code: "",
                            updatedTsNs: 3_000_000_456n,
                        },
                    ],
                    acceptedCount: 1,
                    rejectedCount: 0,
                    acceptedTsNs: 2_000_000_123n,
                    updatedTsNs: 3_000_000_456n,
                },
            });
            const service = new OrdersService(
                { authApi: transport.transport },
                realtimeClientStub().realtime,
                undefined,
                testScales(),
            );

            await expect(
                service.getBatchReplaceStatus({
                    batchRequestId: formatPublicId("batchRequest", 21n),
                }),
            ).rejects.toBeInstanceOf(InternalServerError);
        },
    );

    it("reads modify order results across in-flight, applied, and rejected phases", async () => {
        const transport = unaryTransport((call) => {
            const req = call.message as ProtoRead.GetModifyOrderResultRequest;
            if (req.requestId === "mod-in-flight") {
                return {
                    requestId: "mod-in-flight",
                    phase: ProtoRead.ModifyOrderResultPhase.IN_FLIGHT,
                };
            }
            if (req.requestId === "mod-rejected") {
                return {
                    requestId: "mod-rejected",
                    phase: ProtoRead.ModifyOrderResultPhase.ANSWERED,
                    result: {
                        actionTaken: ProtoWrite.ModifyActionTaken.MODIFY_ACTION_UNSPECIFIED,
                        oldOrderId: 0n,
                        finalOrderId: 0n,
                        code: "ORDER_NOT_FOUND",
                        tsNs: 4_000_000_789n,
                    },
                };
            }
            return {
                requestId: "mod-applied",
                phase: ProtoRead.ModifyOrderResultPhase.ANSWERED,
                result: {
                    actionTaken: ProtoWrite.ModifyActionTaken.REPLACED,
                    oldOrderId: 11n,
                    finalOrderId: 12n,
                    code: "",
                    takeProfitTriggerId: 31n,
                    stopLossTriggerId: 32n,
                    trailingStopTriggerId: 33n,
                    tsNs: 3_000_000_456n,
                },
            };
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.getModifyOrderResult({
                account: { subaccountId: formatPublicId("account", 11n) },
                requestId: "mod-in-flight",
            }),
        ).resolves.toEqual({
            requestId: "mod-in-flight",
            phase: "in_flight",
            result: undefined,
        });
        expect(transport.lastCall()).toMatchObject({
            method: { localName: "getModifyOrderResult" },
            message: { subaccountId: 11n, requestId: "mod-in-flight" },
        });

        await expect(service.getModifyOrderResult({ requestId: "mod-applied" })).resolves.toEqual({
            requestId: "mod-applied",
            phase: "answered",
            result: {
                actionTaken: "replaced",
                oldOrderId: formatPublicId("order", 11n),
                finalOrderId: formatPublicId("order", 12n),
                code: "",
                takeProfitTriggerId: formatPublicId("trigger", 31n),
                stopLossTriggerId: formatPublicId("trigger", 32n),
                trailingStopTriggerId: formatPublicId("trigger", 33n),
                ts: 3_000,
                tsNs: "3000000456",
            },
        });

        await expect(service.getModifyOrderResult({ requestId: "mod-rejected" })).resolves.toEqual({
            requestId: "mod-rejected",
            phase: "answered",
            result: {
                actionTaken: "unspecified",
                oldOrderId: undefined,
                finalOrderId: undefined,
                code: "ORDER_NOT_FOUND",
                takeProfitTriggerId: undefined,
                stopLossTriggerId: undefined,
                trailingStopTriggerId: undefined,
                ts: 4_000,
                tsNs: "4000000789",
            },
        });
    });

    it.each(["local-modify-b", "local-modify-c", ""])(
        "rejects getModifyOrderResult replies naming requestId %j instead of requested local-modify-a",
        async (returnedRequestId) => {
            const transport = unaryTransportByMethod({
                getModifyOrderResult: {
                    requestId: returnedRequestId,
                    phase: ProtoRead.ModifyOrderResultPhase.ANSWERED,
                    result: {
                        actionTaken: ProtoWrite.ModifyActionTaken.REPLACED,
                        oldOrderId: 11n,
                        finalOrderId: 12n,
                        code: "",
                        tsNs: 3_000_000_456n,
                    },
                },
            });
            const service = new OrdersService(
                { authApi: transport.transport },
                realtimeClientStub().realtime,
                undefined,
                testScales(),
            );

            await expect(
                service.getModifyOrderResult({ requestId: "local-modify-a" }),
            ).rejects.toBeInstanceOf(InternalServerError);
        },
    );

    it("passes lineageId filter on listOpen and listHistory", async () => {
        const transport = unaryTransportByMethod({
            getOpenOrders: { orders: [], nextPageToken: "" },
            getOrderHistory: { orders: [], nextPageToken: "" },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await service.listOpen({ lineageId: formatPublicId("order", 77n) });
        expect(transport.lastCall()).toMatchObject({
            method: { localName: "getOpenOrders" },
            message: { lineageId: 77n },
        });

        await service.listHistory({ lineageId: formatPublicId("order", 77n), endTsNs: "0" });
        expect(transport.lastCall()).toMatchObject({
            method: { localName: "getOrderHistory" },
            message: { lineageId: 77n, endTsNs: 0n },
        });

        await expect(service.getModifyOrderResult({ requestId: "" })).rejects.toBeInstanceOf(
            ValidationError,
        );
        await expect(service.listOpen({ lineageId: "not-base58!!!" })).rejects.toBeInstanceOf(
            ValidationError,
        );
    });

    it("accepts empty newClientOrderId as omission on modify and batchReplace", async () => {
        const transport = unaryTransportByMethod({
            modifyOrder: {
                actionTaken: ProtoWrite.ModifyActionTaken.AMENDED,
                oldOrderId: 11n,
                finalOrderId: 11n,
                code: "",
                tsNs: 1_000_000n,
            },
            batchReplaceOrders: {
                batchRequestId: 21n,
                status: ProtoWrite.BatchReplaceAdmissionStatus.ADMITTED,
                results: [
                    {
                        itemIndex: 0,
                        status: ProtoWrite.BatchReplaceItemAdmissionStatus.ADMITTED,
                        oldOrderId: 11n,
                        replacementOrderId: 12n,
                        actionTaken: ProtoWrite.ModifyActionTaken.REPLACED,
                        clientOrderId: "",
                        code: "",
                    },
                ],
                acceptedCount: 1,
                rejectedCount: 0,
                acceptedTsNs: 1_000_000n,
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await service.modify({
            orderId: formatPublicId("order", 11n),
            symbolId: 1,
            newQty: "0.25",
            newClientOrderId: "",
        });
        expect(transport.lastCall()).toMatchObject({
            method: { localName: "modifyOrder" },
            message: { newClientOrderId: "" },
        });

        await service.batchReplace({
            symbolId: 1,
            items: [
                { orderId: formatPublicId("order", 11n), newQty: "0.25", newClientOrderId: "" },
            ],
        });
        expect(transport.lastCall()).toMatchObject({
            method: { localName: "batchReplaceOrders" },
            message: { items: [{ newClientOrderId: "" }] },
        });
    });

    it("returns a batch replace item refused for its price in results instead of throwing", async () => {
        const transport = unaryTransportByMethod({
            batchReplaceOrders: {
                batchRequestId: 21n,
                status: ProtoWrite.BatchReplaceAdmissionStatus.PARTIALLY_ADMITTED,
                results: [
                    {
                        itemIndex: 0,
                        status: ProtoWrite.BatchReplaceItemAdmissionStatus.ADMITTED,
                        oldOrderId: 11n,
                        replacementOrderId: 12n,
                        actionTaken: ProtoWrite.ModifyActionTaken.REPLACED,
                        clientOrderId: "a",
                        code: "",
                    },
                    {
                        itemIndex: 1,
                        status: ProtoWrite.BatchReplaceItemAdmissionStatus.REJECTED,
                        oldOrderId: 13n,
                        replacementOrderId: 0n,
                        actionTaken: ProtoWrite.ModifyActionTaken.MODIFY_ACTION_UNSPECIFIED,
                        clientOrderId: "b",
                        code: "PRICE_TICK_SIZE",
                        error: {
                            code: ProtoWrite.ErrorCode.PRICE_TICK_SIZE,
                            violations: [
                                {
                                    fieldPath: "new_price_ticks",
                                    ruleId: "PRICE_TICK_SIZE",
                                    message: "price must align with the tick size",
                                },
                            ],
                        },
                    },
                ],
                acceptedCount: 1,
                rejectedCount: 1,
                acceptedTsNs: 2_000_000_123n,
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.batchReplace({
                symbolId: 1,
                items: [
                    { clientOrderId: "a", newPrice: "100" },
                    { clientOrderId: "b", newPrice: "100.0000001" },
                ],
            }),
        ).resolves.toMatchObject({
            status: "partially_admitted",
            results: [
                { itemIndex: 0, status: "admitted" },
                {
                    itemIndex: 1,
                    status: "rejected",
                    code: "PRICE_TICK_SIZE",
                    error: {
                        code: "PRICE_TICK_SIZE",
                        violations: [{ fieldPath: "new_price_ticks" }],
                    },
                },
            ],
        });
    });

    it("exposes batch cancel with exactly-one-key item encoding", async () => {
        const transport = unaryTransportByMethod({
            batchCancelOrders: {
                results: [
                    {
                        status: ProtoWrite.BatchCancelResultItem_Status.ACCEPTED,
                        orderId: 11n,
                        clientOrderId: "",
                        code: "",
                    },
                    {
                        status: ProtoWrite.BatchCancelResultItem_Status.REJECTED,
                        orderId: 0n,
                        clientOrderId: "order-b",
                        code: "ORDER_NOT_FOUND",
                    },
                ],
                acceptedCount: 1,
                rejectedCount: 1,
                tsNs: 3_000_000_123n,
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.batchCancel({
                requestId: "batch-cancel-1",
                items: [
                    { orderId: formatPublicId("order", 11n), symbolId: 1 },
                    { clientOrderId: "order-b" },
                ],
            }),
        ).resolves.toMatchObject({
            results: [
                { status: "accepted" },
                {
                    status: "rejected",
                    orderId: undefined,
                    clientOrderId: "order-b",
                    code: "ORDER_NOT_FOUND",
                },
            ],
            acceptedCount: 1,
            rejectedCount: 1,
            tsNs: "3000000123",
        });

        expect(transport.lastCall()).toMatchObject({
            method: { localName: "batchCancelOrders" },
            message: {
                requestId: "batch-cancel-1",
                items: [{ orderId: 11n, symbolId: 1 }, { clientOrderId: "order-b" }],
            },
        });
    });

    it("exposes cancelAllAfter and generates its wire-required request ID", async () => {
        vi.stubGlobal("crypto", { randomUUID: () => "test-request-id" });
        const resolver: SubaccountResolver = {
            getDefaultSubaccountId: () => formatPublicId("account", 11n),
        };
        const transport = unaryTransportByMethod({
            cancelAllAfter: {
                status: ProtoWrite.CancelAllAfterResponse_Status.ARMED,
                effectiveTimeoutSec: 15,
                expiresAtTsNs: 20_000_000_456n,
                tsNs: 5_000_000_123n,
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            resolver,
            testScales(),
        );

        await expect(
            service.cancelAllAfter({
                timeoutSec: 15,
                symbolId: 1,
                side: "sell",
            }),
        ).resolves.toEqual({
            status: "armed",
            effectiveTimeoutSec: 15,
            expiresAt: 20_000,
            expiresAtNs: "20000000456",
            ts: 5_000,
            tsNs: "5000000123",
        });

        const call = transport.lastCall();
        expect(call?.method.localName).toBe("cancelAllAfter");
        expect(call?.message).toMatchObject({
            subaccountId: 11n,
            timeoutSec: 15,
            symbolId: 1,
            side: ProtoWrite.Side.SELL,
        });
        expect(call?.message.requestId).toEqual(expect.any(String));
    });

    it("rejects a batch response that omits per-item outcomes", async () => {
        vi.stubGlobal("crypto", { randomUUID: () => "test-request-id" });
        const transport = unaryTransportByMethod({
            batchCancelOrders: {
                results: [],
                acceptedCount: 0,
                rejectedCount: 0,
                tsNs: 1_000_000n,
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.batchCancel({ items: [{ orderId: formatPublicId("order", 11n) }] }),
        ).rejects.toThrow("batchCancel returned 0 results for 1 requested items");
    });

    it("returns null when get order details response omits the order", async () => {
        const transport = unaryTransportByMethod({ getOrder: {} });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(service.getDetails({ clientOrderId: "client-1" })).resolves.toBeNull();

        const request = transport.lastCall()?.message;
        expect(request).toMatchObject({
            includeAttachedRisk: true,
            includeAttachedRiskState: true,
            key: {
                case: "clientOrderId",
                value: "client-1",
            },
        });
    });

    it("reads a refused batch replacement's successor, which has no pair, without a catalog lookup", async () => {
        const transport = unaryTransportByMethod({
            getOrder: {
                order: create(ProtoRead.OrderSchema, {
                    orderId: 77n,
                    status: ProtoRead.OrderStatus.REJECTED,
                    version: 1,
                    batchRequestId: 5n,
                }),
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        const details = await service.getDetails({ orderId: formatPublicId("order", 77n) });

        expect(details?.order).toMatchObject({
            orderId: formatPublicId("order", 77n),
            symbolId: 0,
            status: "rejected",
            totalQty: "0",
            price: "0",
            batchRequestId: formatPublicId("batchRequest", 5n),
        });
    });

    it("serializes bounded execution-history detail requests", async () => {
        const controller = new AbortController();
        const transport = unaryTransportByMethod({ getOrder: {} });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.getDetails(
                {
                    orderId: formatPublicId("order", 11n),
                    includeExecutionHistory: true,
                    limit: 1_000,
                    pageToken: " execution-cursor ",
                },
                { signal: controller.signal },
            ),
        ).resolves.toBeNull();

        expect(transport.lastCall()).toMatchObject({
            signal: controller.signal,
            message: {
                key: { case: "orderId", value: 11n },
                includeExecutionHistory: true,
                limit: 1_000,
                pageToken: "execution-cursor",
                includeAttachedRisk: true,
                includeAttachedRiskState: true,
            },
        });
    });

    it("rejects invalid or state-only execution-history pagination before requesting", async () => {
        const transport = unaryTransportByMethod({ getOrder: {} });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );
        const orderId = formatPublicId("order", 11n);

        await expect(service.getDetails({ orderId, limit: 0 })).rejects.toThrow();
        await expect(service.getDetails({ orderId, limit: 1_001 })).rejects.toThrow();
        await expect(
            service.getDetails({ orderId, includeExecutionHistory: false, pageToken: "cursor" }),
        ).rejects.toThrow(
            "limit and pageToken must be omitted when includeExecutionHistory is false",
        );
        expect(transport.unary).not.toHaveBeenCalled();
    });

    it("returns null when the backend reports that the order was not found", async () => {
        const service = new OrdersService(
            {
                authApi: rejectingUnaryTransport(new ConnectError("order not found", Code.Unknown)),
            },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.getDetails({ orderId: formatPublicId("order", 11n) }),
        ).resolves.toBeNull();
    });

    it("returns null for a NotFound status without an error detail", async () => {
        const service = new OrdersService(
            { authApi: rejectingUnaryTransport(new ConnectError("missing", Code.NotFound)) },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.getDetails({ orderId: formatPublicId("order", 11n) }),
        ).resolves.toBeNull();
    });

    it("throws a not-found with an error detail, which names the subaccount and not the order", async () => {
        const refused = new ConnectError("subaccount not found", Code.NotFound, undefined, [
            {
                desc: ProtoWrite.ErrorDetailSchema,
                value: create(ProtoWrite.ErrorDetailSchema, {
                    code: ProtoWrite.ErrorCode.NOT_FOUND,
                }),
            },
        ]);
        const service = new OrdersService(
            { authApi: createErrorMappingTransport(rejectingUnaryTransport(refused)) },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.getDetails({ orderId: formatPublicId("order", 11n) }),
        ).rejects.toMatchObject({
            name: "ResourceNotFoundError",
            detail: { service: "orders", code: "NOT_FOUND" },
        });
    });

    it("preserves unrelated get order failures", async () => {
        const service = new OrdersService(
            {
                authApi: rejectingUnaryTransport(
                    new ConnectError("database unavailable", Code.Unknown),
                ),
            },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(service.getDetails({ orderId: formatPublicId("order", 11n) })).rejects.toThrow(
            "database unavailable",
        );
    });

    it("throws a retryable ServiceUnavailableError, not null, for an order not readable yet", async () => {
        const rejecting = rejectingUnaryTransport(
            new ConnectError("order not readable yet", Code.Unavailable),
        );
        const service = new OrdersService(
            { authApi: createErrorMappingTransport(rejecting) },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(service.getDetails({ clientOrderId: "client-1" })).rejects.toBeInstanceOf(
            ServiceUnavailableError,
        );
        expect(rejecting.unary).toHaveBeenCalledTimes(1);
    });

    it.each([
        [
            "typed UNAVAILABLE saying order not found",
            new ConnectError("order not found", Code.Unavailable, undefined, [
                {
                    desc: ProtoWrite.ErrorDetailSchema,
                    value: create(ProtoWrite.ErrorDetailSchema, {
                        code: ProtoWrite.ErrorCode.UNAVAILABLE,
                    }),
                },
            ]),
            ServiceUnavailableError,
        ],
        [
            "plain UNAVAILABLE saying order not found",
            new ConnectError("order not found", Code.Unavailable),
            ServiceUnavailableError,
        ],
        [
            "DEADLINE_EXCEEDED saying order not found",
            new ConnectError("order not found", Code.DeadlineExceeded),
            TimeoutError,
        ],
        [
            "INTERNAL saying order not found",
            new ConnectError("order not found", Code.Internal),
            InternalServerError,
        ],
    ])("does not collapse %s into null", async (_label, error, ExpectedError) => {
        const rejecting = rejectingUnaryTransport(error);
        const service = new OrdersService(
            { authApi: createErrorMappingTransport(rejecting) },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(service.getDetails({ clientOrderId: "client-1" })).rejects.toBeInstanceOf(
            ExpectedError,
        );
        expect(rejecting.unary).toHaveBeenCalledTimes(1);
    });

    it("parses populated order details responses to decimal strings", async () => {
        const transport = unaryTransportByMethod({
            getOrder: {
                order: protoOrder({
                    status: ProtoRead.OrderStatus.FILLED,
                    lineage: create(ProtoRead.OrderLineageSchema, { id: 7n, generation: 2 }),
                }),
                trades: [
                    {
                        orderId: 11n,
                        symbolId: 1,
                        matchId: 5n,
                        side: ProtoWrite.Side.BUY,
                        liquidity: ProtoRead.Fill_Role.MAKER,
                        priceTicks: 100_000_000_000n,
                        qtyScaled: 50_000_000n,
                        feeAmountE18: { hi: 0n, lo: 1_250_000_000_000_000n },
                        feeAsset: ProtoWrite.FeeAsset.QUOTE,
                        referralShareAmountE18: { hi: 0n, lo: 250_000_000_000_000n },
                        tsNs: 1_000_000n,
                        feeIsRebate: true,
                        lineage: { id: 7n, generation: 1 },
                    },
                ],
                transfers: [
                    {
                        txId: "tx-1",
                        matchId: 5n,
                        symbolId: 1,
                        assetId: 1,
                        amountE18: { hi: 0n, lo: 1_500_000_000_000_000_000n },
                        isDebit: false,
                        transferCode: TransferCode.INTERNAL_TRANSFER,
                        accountCode: AccountCode.TRADING,
                        tsNs: 1_000_000n,
                    },
                ],
                nextPageToken: "execution-next",
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.getDetails({ orderId: formatPublicId("order", 11n) }),
        ).resolves.toMatchObject({
            order: {
                clientOrderId: "client-1",
                symbolId: 1,
                status: "filled",
                totalQty: "1",
                price: "100",
                lineage: { id: formatPublicId("order", 7n), generation: 2 },
            },
            trades: [
                expect.objectContaining({
                    orderId: formatPublicId("order", 11n),
                    matchId: "5",
                    fee: "0.00125",
                    referralShare: "0.00025",
                    feeIsRebate: true,
                    lineage: { id: formatPublicId("order", 7n), generation: 1 },
                }),
            ],
            transfers: [
                expect.objectContaining({
                    txId: "tx-1",
                    assetId: 1,
                    symbolId: 1,
                    // BTC (ledgerId 1) quantityScale 8: 150000000n -> "1.5".
                    amount: "1.5",
                }),
            ],
            nextPageToken: "execution-next",
        });
    });

    it("creates and cancels linked order lists", async () => {
        const transport = unaryTransportByMethod({
            createOrderList: create(ProtoWrite.CreateOrderListResponseSchema, {
                orderListId: 7n,
                clientListId: "plan-73",
                symbolId: 1,
                workingOrderId: 11n,
                acceptedAtTsNs: 1_250_000_000n,
            }),
            cancelOrderList: create(ProtoWrite.CancelOrderListResponseSchema, {
                orderListId: 7n,
                revision: 3,
                phase: ProtoWrite.OrderListPhase.LIST_CANCELED,
                drained: false,
                workingOrderId: 11n,
                symbolId: 1,
                updatedAtTsNs: 2_000_000_000n,
                clientListId: "plan-73",
            }),
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.createOrderList({
                account: "main",
                symbolId: 1,
                clientListId: "plan-73",
                working: { side: "buy", qty: "0.01", price: "1" },
                pendingOrder: {
                    side: "sell",
                    qty: "0.01",
                    price: "1.1",
                    postOnly: true,
                    feeAsset: "quote",
                },
                selfTradePreventionMode: "expire_taker",
            }),
        ).resolves.toEqual({
            orderListId: formatPublicId("orderList", 7n),
            clientListId: "plan-73",
            symbolId: 1,
            workingOrderId: formatPublicId("order", 11n),
            acceptedAt: 1_250,
            acceptedAtNs: "1250000000",
        });
        expect(transport.lastCall()?.message).toEqual({
            symbolId: 1,
            clientListId: "plan-73",
            working: {
                side: ProtoWrite.Side.BUY,
                baseQtyScaled: 1_000_000n,
                priceTicks: 1_000_000_000n,
                postOnly: false,
            },
            pending: {
                case: "pendingOrder",
                value: {
                    side: ProtoWrite.Side.SELL,
                    baseQtyScaled: 1_000_000n,
                    priceTicks: 1_100_000_000n,
                    postOnly: true,
                    feeAsset: ProtoWrite.FeeAsset.QUOTE,
                },
            },
            stpMode: ProtoWrite.SelfTradePreventionMode.EXPIRE_TAKER,
        });

        // OTOCO: the pending member is a take-profit and stop-loss OCO.
        await service.createOrderList({
            symbolId: 1,
            clientListId: "plan-74",
            working: { side: "buy", qty: "0.01", price: "1" },
            pendingOco: {
                side: "sell",
                qty: "0.01",
                takeProfit: { triggerPrice: "1.2", execution: { type: "market_ioc" } },
                stopLoss: {
                    triggerPrice: "0.9",
                    execution: { type: "limit_gtc", price: "0.89" },
                },
            },
        });
        expect(transport.lastCall()?.message).toMatchObject({
            clientListId: "plan-74",
            pending: {
                case: "pendingOco",
                value: {
                    side: ProtoWrite.Side.SELL,
                    baseQtyScaled: 1_000_000n,
                    takeProfit: {
                        triggerPriceTicks: 1_200_000_000n,
                        child: { execution: { case: "marketIoc" } },
                    },
                    stopLoss: {
                        triggerPriceTicks: 900_000_000n,
                        child: {
                            execution: { case: "limitGtc", value: { priceTicks: 890_000_000n } },
                        },
                    },
                },
            },
        });

        // Exactly one pending member.
        await expect(
            service.createOrderList({
                symbolId: 1,
                working: { side: "buy", qty: "0.01", price: "1" },
            }),
        ).rejects.toBeInstanceOf(ValidationError);

        // The idempotency key is generated when omitted.
        await service.createOrderList({
            symbolId: 1,
            working: { side: "buy", qty: "0.01", price: "1" },
            pendingOrder: { side: "sell", qty: "0.01", price: "1.1" },
        });
        expect(transport.lastCall()?.message).toMatchObject({
            clientListId: expect.stringMatching(/.+/),
        });

        await expect(
            service.cancelOrderList({
                account: "main",
                orderListId: formatPublicId("orderList", 7n),
            }),
        ).resolves.toEqual({
            orderListId: formatPublicId("orderList", 7n),
            revision: 3,
            phase: "canceled",
            drained: false,
            workingOrderId: formatPublicId("order", 11n),
            symbolId: 1,
            updatedAt: 2_000,
            updatedAtNs: "2000000000",
            clientListId: "plan-73",
        });
        expect(transport.lastCall()?.message).toEqual({ orderListId: 7n });
    });

    it("reads order lists by ID or client key and pages through them", async () => {
        const list = create(ProtoRead.OrderListSchema, {
            orderListId: 7n,
            clientListId: "plan-73",
            symbolId: 1,
            createdAtTsNs: 1_000_000_000n,
            updatedAtTsNs: 2_000_000_000n,
            revision: 2,
            phase: ProtoWrite.OrderListPhase.PENDING_SUBMITTED,
            working: {
                side: ProtoWrite.Side.BUY,
                baseQtyScaled: 1_000_000n,
                priceTicks: 1_000_000_000n,
                feeAsset: ProtoWrite.FeeAsset.QUOTE,
            },
            pending: {
                case: "pendingOrder",
                value: {
                    side: ProtoWrite.Side.SELL,
                    baseQtyScaled: 1_000_000n,
                    priceTicks: 1_100_000_000n,
                    postOnly: true,
                    feeAsset: ProtoWrite.FeeAsset.QUOTE,
                },
            },
            workingOrderId: 11n,
            pendingOrderId: 12n,
            stpMode: ProtoWrite.SelfTradePreventionMode.EXPIRE_MAKER,
            fundingPolicy: ProtoRead.OrderListFundingPolicy.ON_ACTIVATION,
        });
        const otoco = create(ProtoRead.OrderListSchema, {
            orderListId: 9n,
            symbolId: 1,
            phase: ProtoWrite.OrderListPhase.PENDING_SUBMITTED,
            workingOrderId: 14n,
            pending: {
                case: "pendingOco",
                value: {
                    side: ProtoWrite.Side.SELL,
                    baseQtyScaled: 1_000_000n,
                    takeProfit: {
                        triggerPriceTicks: 1_200_000_000n,
                        child: { execution: { case: "marketIoc", value: {} } },
                    },
                    stopLoss: {
                        triggerPriceTicks: 900_000_000n,
                        child: {
                            execution: { case: "limitGtc", value: { priceTicks: 890_000_000n } },
                        },
                    },
                },
            },
            takeProfitTriggerId: 21n,
            stopLossTriggerId: 22n,
        });
        const failed = create(ProtoRead.OrderListSchema, {
            orderListId: 8n,
            symbolId: 1,
            phase: ProtoWrite.OrderListPhase.LIST_FAILED,
            workingOrderId: 13n,
            failure: ProtoWrite.ErrorCode.ORDER_LIST_NOT_SUPPORTED,
            failureStage: ProtoRead.OrderListFailureStage.LIST_ACTIVATION_REFUSED,
        });
        const transport = unaryTransportByMethod({
            getOrderList: create(ProtoRead.GetOrderListResponseSchema, { orderList: list }),
            listOrderLists: create(ProtoRead.ListOrderListsResponseSchema, {
                orderLists: [list, failed, otoco],
                nextPageToken: "next",
            }),
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(service.getOrderList({ clientListId: "plan-73" })).resolves.toEqual({
            orderListId: formatPublicId("orderList", 7n),
            clientListId: "plan-73",
            symbolId: 1,
            createdAt: 1_000,
            createdAtNs: "1000000000",
            updatedAt: 2_000,
            updatedAtNs: "2000000000",
            revision: 2,
            phase: "pending_submitted",
            drained: false,
            working: { side: "buy", qty: "0.01", price: "1", postOnly: false, feeAsset: "quote" },
            pendingOrder: {
                side: "sell",
                qty: "0.01",
                price: "1.1",
                postOnly: true,
                feeAsset: "quote",
            },
            pendingOco: null,
            workingOrderId: formatPublicId("order", 11n),
            pendingOrderId: formatPublicId("order", 12n),
            takeProfitTriggerId: undefined,
            stopLossTriggerId: undefined,
            selfTradePreventionMode: "expire_maker",
            failure: undefined,
            failureStage: undefined,
            canceledByCancelAll: false,
            fundingPolicy: "on_activation",
        });
        expect(transport.lastCall()?.message).toEqual({
            selector: { case: "clientListId", value: "plan-73" },
        });
        await service.getOrderList({ orderListId: formatPublicId("orderList", 7n) });
        expect(transport.lastCall()?.message).toEqual({
            selector: { case: "orderListId", value: 7n },
        });
        await expect(service.getOrderList({})).rejects.toBeInstanceOf(ValidationError);

        const page = await service.listOrderLists({
            symbolId: 1,
            phase: "failed",
            openOnly: true,
            startTime: 1_700_000_000_000,
            limit: 50,
            pageToken: "tok",
        });
        expect(transport.lastCall()?.message).toMatchObject({
            symbolId: 1,
            phase: ProtoWrite.OrderListPhase.LIST_FAILED,
            openOnly: true,
            startTime: { seconds: 1_700_000_000n, nanos: 0 },
            limit: 50,
            pageToken: "tok",
        });
        expect(page.nextPageToken).toBe("next");
        expect(page.orderLists[1]).toMatchObject({
            orderListId: formatPublicId("orderList", 8n),
            phase: "failed",
            pendingOrder: null,
            pendingOrderId: undefined,
            failure: "ORDER_LIST_NOT_SUPPORTED",
            failureStage: "activation_refused",
        });
        expect(page.orderLists[2]).toMatchObject({
            pendingOrder: null,
            pendingOco: {
                side: "sell",
                qty: "0.01",
                takeProfit: {
                    triggerPrice: "1.2",
                    execution: { type: "market_ioc" },
                    triggerPriceSource: "unspecified",
                },
                stopLoss: {
                    triggerPrice: "0.9",
                    execution: { type: "limit_gtc", price: "0.89" },
                },
            },
            pendingOrderId: undefined,
            takeProfitTriggerId: formatPublicId("trigger", 21n),
            stopLossTriggerId: formatPublicId("trigger", 22n),
        });
    });

    it("returns null when no order list matches", async () => {
        const service = new OrdersService(
            { authApi: rejectingUnaryTransport(new ConnectError("missing", Code.NotFound)) },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.getOrderList({ orderListId: formatPublicId("orderList", 7n) }),
        ).resolves.toBeNull();
    });

    it("streams order list revisions, held in order while the catalog refreshes", async () => {
        const { scales } = scalesListingPairOnRefresh();
        const realtime = realtimeClientStub();
        const service = new OrdersService(
            { authApi: unaryTransportByMethod({}).transport },
            realtime.realtime,
            undefined,
            scales,
        );
        const accountId = formatPublicId("account", 42n);
        const calls: unknown[] = [];
        const onError = vi.fn();
        service.subscribeOrderLists({
            accountId,
            onEvent: (list) => calls.push([list.orderListId, list.symbolId, list.revision]),
            onOpen: () => calls.push(["open"]),
            onClose: () => calls.push(["close"]),
            onError,
        });

        expect(realtime.params?.channel).toBe(`private:spot:order-lists:${accountId}:proto`);
        expect(realtime.params?.schema).toBe(ProtoRead.OrderListSchema);
        const list = (orderListId: bigint, symbolId: number, revision: number) =>
            create(ProtoRead.OrderListSchema, {
                orderListId,
                symbolId,
                revision,
                phase: ProtoWrite.OrderListPhase.WAITING_WORKING,
                working: { side: ProtoWrite.Side.BUY, baseQtyScaled: 1_000_000n, priceTicks: 1n },
            });
        realtime.params?.onConnected?.();
        await flushAsync(); // let the catalog ready gate open

        realtime.params?.onPublication(list(7n, 1, 1));
        realtime.params?.onPublication(list(8n, 999, 1)); // listed only after a refresh
        realtime.params?.onPublication(list(7n, 1, 2));
        realtime.params?.onPublication(list(9n, 777, 1)); // never listed
        realtime.params?.onDisconnected?.();
        await flushAsync();
        await flushAsync();

        expect(calls).toEqual([
            ["open"],
            [formatPublicId("orderList", 7n), 1, 1],
            [formatPublicId("orderList", 8n), 999, 1],
            [formatPublicId("orderList", 7n), 1, 2],
            ["close"],
        ]);
        expect(onError).toHaveBeenCalledTimes(1);
        expect(() => service.subscribeOrderLists({ accountId: "42", onEvent: vi.fn() })).toThrow(
            ValidationError,
        );
    });

    it("reads an order's list membership on details and order pages", async () => {
        const member = protoOrder({
            orderList: { orderListId: 7n, role: ProtoRead.OrderListRole.LIST_PENDING },
        });
        const transport = unaryTransportByMethod({
            getOrder: { order: member, trades: [], transfers: [], nextPageToken: "" },
            getOpenOrders: { orders: [member, protoOrder()], nextPageToken: "" },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );
        const membership = { orderListId: formatPublicId("orderList", 7n), role: "pending" };

        const details = await service.getDetails({ orderId: formatPublicId("order", 11n) });
        expect(details?.order.orderList).toEqual(membership);
        const open = await service.listOpen();
        expect(open.orders[0]?.orderList).toEqual(membership);
        expect(open.orders[1]).not.toHaveProperty("orderList");
    });

    it("keeps orders without lineage metadata compatible with older responses", async () => {
        const transport = unaryTransportByMethod({
            getOrder: { order: protoOrder(), trades: [], transfers: [], nextPageToken: "" },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        const details = await service.getDetails({ orderId: formatPublicId("order", 11n) });

        expect(details?.order).not.toHaveProperty("lineage");
        expect(details).toMatchObject({ trades: [], transfers: [], nextPageToken: "" });
    });

    it("streams account orders over the private WebSocket", async () => {
        const realtime = realtimeClientStub();
        const service = new OrdersService(
            { authApi: unaryTransportByMethod({}).transport },
            realtime.realtime,
            undefined,
            testScales(),
        );
        const accountId = formatPublicId("account", 42n);
        const onEvent = vi.fn();
        const onSnapshot = vi.fn();
        const onRemoved = vi.fn();
        const onStale = vi.fn();
        const onReady = vi.fn();
        const onOpen = vi.fn();
        const onClose = vi.fn();

        const unsubscribe = service.subscribe({
            accountId,
            onEvent,
            onSnapshot,
            onRemoved,
            onStale,
            onReady,
            onOpen,
            onClose,
        });

        const params = realtime.privateOrdersParams!;
        expect(params.accountId).toBe(accountId);
        params.onConnected?.();
        params.onEvent({ type: "snapshot", orders: [protoOrder({ version: 0 })] });
        params.onEvent({ type: "ready" });
        params.onEvent({
            type: "unit",
            unit: create(PrivateWs.UnitSchema, {
                orders: [
                    protoOrder({
                        status: ProtoRead.OrderStatus.FILLED,
                        lineage: create(ProtoRead.OrderLineageSchema, { id: 7n, generation: 2 }),
                    }),
                ],
                removedOrderIds: [12n],
            }),
        });
        params.onEvent({ type: "stale", stale: true });
        params.onEvent({ type: "stale", stale: true, orderIds: [12n] });
        params.onDisconnected?.();
        await flushAsync();

        expect(onOpen).toHaveBeenCalledOnce();
        expect(onSnapshot).toHaveBeenCalledWith([expect.objectContaining({ version: 0 })]);
        expect(onEvent).toHaveBeenCalledOnce();
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                clientOrderId: "client-1",
                status: "filled",
                totalQty: "1",
                price: "100",
                lineage: { id: formatPublicId("order", 7n), generation: 2 },
            }),
        );
        expect(onRemoved).toHaveBeenCalledWith([formatPublicId("order", 12n)]);
        expect(onStale).toHaveBeenNthCalledWith(1, true, undefined);
        expect(onStale).toHaveBeenNthCalledWith(2, true, [formatPublicId("order", 12n)]);
        expect(onReady).toHaveBeenCalledOnce();
        expect(onClose).toHaveBeenCalledOnce();

        unsubscribe();
        expect(realtime.unsubscribe).toHaveBeenCalledOnce();
    });

    it("sends snapshot orders to onEvent when onSnapshot is omitted", async () => {
        const realtime = realtimeClientStub();
        const service = new OrdersService(
            { authApi: unaryTransportByMethod({}).transport },
            realtime.realtime,
            undefined,
            testScales(),
        );
        const onEvent = vi.fn();
        const onError = vi.fn();
        service.subscribe({ accountId: formatPublicId("account", 42n), onEvent, onError });

        realtime.privateOrdersParams!.onEvent({
            type: "snapshot",
            orders: [
                protoOrder({ orderId: 1n }),
                protoOrder({ orderId: 3n, status: 999 as ProtoRead.OrderStatus }),
            ],
        });
        await flushAsync();

        expect(onError).not.toHaveBeenCalled();
        expect(onEvent.mock.calls.map(([order]) => [order.orderId, order.status])).toEqual([
            [formatPublicId("order", 1n), "working"],
            [formatPublicId("order", 3n), "unspecified"],
        ]);
    });

    it("reports orders missing from a resync snapshot as removed when onSnapshot is omitted", async () => {
        const realtime = realtimeClientStub();
        const service = new OrdersService(
            { authApi: unaryTransportByMethod({}).transport },
            realtime.realtime,
            undefined,
            testScales(),
        );
        const onRemoved = vi.fn();
        service.subscribe({
            accountId: formatPublicId("account", 42n),
            onEvent: vi.fn(),
            onRemoved,
        });
        const params = realtime.privateOrdersParams!;

        params.onEvent({
            type: "snapshot",
            orders: [protoOrder({ orderId: 1n }), protoOrder({ orderId: 2n })],
        });
        params.onEvent({
            type: "unit",
            unit: create(PrivateWs.UnitSchema, { orders: [protoOrder({ orderId: 3n })] }),
        });
        params.onEvent({
            type: "snapshot",
            orders: [protoOrder({ orderId: 2n }), protoOrder({ orderId: 3n })],
        });
        await flushAsync();

        expect(onRemoved.mock.calls).toEqual([[[formatPublicId("order", 1n)]]]);
    });

    it.each(["unit", "snapshot"] as const)(
        "calls no onRemoved after the consumer unsubscribes inside onEvent (%s)",
        async (kind) => {
            const realtime = realtimeClientStub();
            const service = new OrdersService(
                { authApi: unaryTransportByMethod({}).transport },
                realtime.realtime,
                undefined,
                testScales(),
            );
            const calls: string[] = [];
            let armed = kind === "unit";
            const stop = service.subscribe({
                accountId: formatPublicId("account", 3n),
                onEvent: (o) => {
                    calls.push(`event ${o.orderId}`);
                    if (armed) stop();
                },
                onRemoved: (ids) => calls.push(`removed ${ids}`),
            });
            const params = realtime.privateOrdersParams!;
            const order7 = protoOrder({ orderId: 7n, version: 2 });
            if (kind === "unit") {
                params.onEvent({
                    type: "unit",
                    unit: create(PrivateWs.UnitSchema, { orders: [order7], removedOrderIds: [9n] }),
                });
            } else {
                params.onEvent({ type: "snapshot", orders: [protoOrder({ orderId: 9n }), order7] });
                await flushAsync();
                calls.length = 0;
                armed = true;
                params.onEvent({ type: "snapshot", orders: [order7] });
            }
            await flushAsync();

            expect(calls).toEqual([`event ${formatPublicId("order", 7n)}`]);
        },
    );

    it("refreshes the catalog once for an unknown pair in reads, then throws if it is still unknown", async () => {
        const { scales, refresh } = scalesListingPairOnRefresh();
        const transport = unaryTransportByMethod({
            getOpenOrders: {
                orders: [protoOrder({ orderId: 1n }), protoOrder({ orderId: 2n, symbolId: 999 })],
                nextPageToken: "",
            },
            getOrderHistory: {
                orders: [protoOrder({ orderId: 3n, symbolId: 777 })],
                nextPageToken: "",
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            scales,
        );

        const open = await service.listOpen();
        expect(open.orders.map((order) => order.symbolId)).toEqual([1, 999]);
        // Within the refresh interval, a miss reuses the last refresh instead of fetching again.
        await expect(service.listHistory()).rejects.toBeInstanceOf(CatalogLookupError);
        expect(refresh).toHaveBeenCalledOnce();
    });

    it("holds the order stream in order while the catalog refreshes for a newly listed pair", async () => {
        const { scales } = scalesListingPairOnRefresh();
        const realtime = realtimeClientStub();
        const service = new OrdersService(
            { authApi: unaryTransportByMethod({}).transport },
            realtime.realtime,
            undefined,
            scales,
        );
        const calls: unknown[] = [];
        const onError = vi.fn();
        service.subscribe({
            accountId: formatPublicId("account", 42n),
            onEvent: (order) => calls.push(["event", order.orderId]),
            onRemoved: (ids) => calls.push(["removed", ids]),
            onReady: () => calls.push(["ready"]),
            onClose: () => calls.push(["close"]),
            onError,
        });
        const params = realtime.privateOrdersParams!;
        await flushAsync(); // let the catalog ready gate open

        params.onEvent({
            type: "unit",
            unit: create(PrivateWs.UnitSchema, {
                orders: [
                    protoOrder({ orderId: 1n }),
                    protoOrder({ orderId: 2n, symbolId: 999 }),
                    protoOrder({ orderId: 3n, symbolId: 777 }),
                ],
            }),
        });
        params.onEvent({
            type: "unit",
            unit: create(PrivateWs.UnitSchema, { removedOrderIds: [2n] }),
        });
        params.onEvent({ type: "ready" });
        params.onDisconnected?.();
        await flushAsync();

        expect(calls).toEqual([
            ["event", formatPublicId("order", 1n)],
            ["event", formatPublicId("order", 2n)],
            ["removed", [formatPublicId("order", 2n)]],
            ["ready"],
            ["close"],
        ]);
        expect(onError).toHaveBeenCalledOnce();
        expect(onError.mock.calls[0]![0].error).toBeInstanceOf(CatalogLookupError);
    });

    it("maps unknown order statuses to unspecified in reads", async () => {
        const transport = unaryTransportByMethod({
            getOpenOrders: {
                orders: [protoOrder({ status: 999 as ProtoRead.OrderStatus })],
                nextPageToken: "",
            },
        });
        const service = new OrdersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(service.listOpen()).resolves.toMatchObject({
            orders: [{ status: "unspecified" }],
        });
    });

    it("rejects account IDs that are not base58 public IDs", () => {
        const realtime = realtimeClientStub();
        const service = new OrdersService(
            { authApi: unaryTransportByMethod({}).transport },
            realtime.realtime,
            undefined,
            testScales(),
        );

        expect(() => service.subscribe({ accountId: "account-1", onEvent: vi.fn() })).toThrow(
            ValidationError,
        );
        expect(realtime.privateOrdersParams).toBeUndefined();
    });

    it("closes instead of silently dropping order transitions after readiness overflow", () => {
        const readiness = new Promise<void>(() => {});
        const scales = { ...testScales(), ready: () => readiness };
        const realtime = realtimeClientStub();
        const service = new OrdersService(
            { authApi: unaryTransportByMethod({}).transport },
            realtime.realtime,
            undefined,
            scales,
        );
        const onEvent = vi.fn();
        const onClose = vi.fn();
        const onError = vi.fn();

        service.subscribe({ accountId: formatPublicId("account", 42n), onEvent, onClose, onError });
        for (let index = 0; index < 1_025; index++) {
            realtime.privateOrdersParams!.onEvent({
                type: "unit",
                unit: create(PrivateWs.UnitSchema, { orders: [protoOrder({ version: index })] }),
            });
        }

        expect(onEvent).not.toHaveBeenCalled();
        expect(onError).toHaveBeenCalledWith(
            expect.objectContaining({
                channel: `private:spot:orders:${formatPublicId("account", 42n)}`,
                type: "publication_handler",
                error: expect.any(CatalogNotReadyError),
            }),
        );
        expect(realtime.unsubscribe).toHaveBeenCalledOnce();
        expect(onClose).toHaveBeenCalledOnce();
    });
});

it("cancels queued order lifecycle callbacks on private disconnect", async () => {
    const { scales } = scalesListingPairOnRefresh();
    const realtime = realtimeClientStub();
    const service = new OrdersService(
        { authApi: unaryTransportByMethod({}).transport },
        realtime.realtime,
        undefined,
        scales,
    );
    const callback = vi.fn();
    service.subscribe({
        accountId: formatPublicId("account", 42n),
        onEvent: callback,
        onReady: callback,
        onOpen: callback,
        onStale: callback,
    });
    const params = realtime.privateOrdersParams!;
    await flushAsync();
    params.onEvent({ type: "snapshot", orders: [protoOrder({ symbolId: 999 })] });
    params.onConnected?.();
    params.onEvent({ type: "ready" });
    params.onEvent({ type: "stale", stale: true });
    params.onDropped?.();
    await flushAsync();
    expect(callback).not.toHaveBeenCalled();
});
