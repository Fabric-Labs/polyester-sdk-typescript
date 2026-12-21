import { create } from "@bufbuild/protobuf";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as ProtoOrders from "../../gen/orders/v1/orders_pb.js";
import * as ProtoRead from "../../gen/orders/v1/orders_read_pb.js";
import { AccountCode, TransferCode } from "../../gen/ledger/v1/catalog_pb.js";
import type { EnrichedPairConfig } from "../../catalogs/index.js";
import { RealtimeClient } from "../../realtime/client.js";
import { createCatalogSdkScales } from "../../shared/decimal-surface.js";
import { AuthenticationError, ValidationError } from "../../shared/errors.js";
import { createTestCatalog } from "../../testing/catalog.js";
import {
    realtimeClientStub,
    subaccountResolverStub,
    unaryTransport,
} from "../../testing/service-harness.js";
import { formatPublicId } from "../../utils/public-id.js";
import { TradesService } from "./trades.js";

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

const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const userTrade = {
    orderId: 2n,
    symbolId: 101,
    side: ProtoOrders.Side.SELL,
    liquidity: ProtoRead.Fill_Role.MAKER,
    feeAsset: ProtoOrders.FeeAsset.QUOTE,
    qtyScaled: 123_456_789n,
    priceTicks: 1_234_567_000n,
    feeAmountE18: { hi: 0n, lo: 1_000_000_000_000_000n },
    referralShareAmountE18: { hi: 0n, lo: 250_000_000_000_000n },
    feeIsRebate: false,
    tsNs: 1_700_000_000_000_000_000n,
    matchId: 22n,
};

describe("TradesService", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("normalizes list filters, resolver defaults, signal, and parses trades to decimal strings", async () => {
        const controller = new AbortController();
        const transport = unaryTransport({ trades: [userTrade], nextPageToken: "next-page" });
        const service = new TradesService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            subaccountResolverStub(formatPublicId("account", 12n)),
            testScales(),
        );

        const result = await service.list(
            {
                symbolId: 101,
                side: "sell",
                startTsNs: "100",
                endTsNs: "200",
                limit: 10,
                pageToken: " next ",
                afterMatchId: "21",
            },
            { signal: controller.signal },
        );

        expect(transport.lastCall()?.message).toEqual({
            subaccountId: 12n,
            symbolId: 101,
            side: ProtoOrders.Side.SELL,
            startTsNs: 100n,
            endTsNs: 200n,
            limit: 10,
            pageToken: "next",
            afterMatchId: 21n,
        });
        expect(transport.lastCall()?.signal).toBe(controller.signal);
        expect(result).toEqual({
            nextPageToken: "next-page",
            trades: [
                expect.objectContaining({
                    orderId: formatPublicId("order", 2n),
                    symbolId: 101,
                    sideLabel: "sell",
                    liquidityLabel: "maker",
                    feeAsset: "quote",
                    qty: "1.23456789",
                    price: "1.234567",
                    fee: "0.001",
                    referralShare: "0.00025",
                    feeIsRebate: false,
                    tsNs: "1700000000000000000",
                    tsMs: 1_700_000_000_000,
                    matchId: "22",
                }),
            ],
            transfers: [],
        });
    });

    it("serializes lineage execution filters and projects transfers", async () => {
        const transport = unaryTransport({
            trades: [{ ...userTrade, lineage: { id: 7n, generation: 2 } }],
            transfers: [
                {
                    txId: "tx-1",
                    matchId: 22n,
                    symbolId: 101,
                    assetId: 1,
                    amountE18: { hi: 0n, lo: 1_500_000_000_000_000_000n },
                    isDebit: false,
                    transferCode: TransferCode.INTERNAL_TRANSFER,
                    accountCode: AccountCode.TRADING,
                    tsNs: 1_000_000n,
                },
            ],
            nextPageToken: "next-page",
        });
        const service = new TradesService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        const result = await service.list({
            lineageId: formatPublicId("order", 7n),
            throughGeneration: 2,
            includeTransfers: true,
        });

        expect(transport.lastCall()?.message).toEqual({
            executionScope: { case: "lineageId", value: 7n },
            throughGeneration: 2,
            includeTransfers: true,
        });
        expect(result).toMatchObject({
            nextPageToken: "next-page",
            trades: [
                expect.objectContaining({
                    lineage: { id: formatPublicId("order", 7n), generation: 2 },
                }),
            ],
            transfers: [
                expect.objectContaining({
                    txId: "tx-1",
                    matchId: "22",
                    symbolId: 101,
                    amount: "1.5",
                }),
            ],
        });
    });

    it("serializes a physical-order execution scope", async () => {
        const transport = unaryTransport({ trades: [], transfers: [], nextPageToken: "" });
        const service = new TradesService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await service.list({ orderId: formatPublicId("order", 2n) });

        expect(transport.lastCall()?.message).toEqual({
            executionScope: { case: "orderId", value: 2n },
        });
    });

    it("decodes base-asset fees from their exact E18 amount", async () => {
        const transport = unaryTransport({
            trades: [{ ...userTrade, feeAsset: ProtoOrders.FeeAsset.BASE }],
            nextPageToken: "",
        });
        const service = new TradesService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        const result = await service.list();

        expect(result.trades[0]).toMatchObject({
            feeAsset: "base",
            fee: "0.001",
        });
        expect(result.transfers).toEqual([]);
    });

    it("omits undefined list fields and lets explicit main scope force root scope", async () => {
        const transport = unaryTransport({ trades: [], nextPageToken: "" });
        const service = new TradesService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            subaccountResolverStub(formatPublicId("account", 12n)),
            testScales(),
        );

        await expect(service.list({ account: "main", symbolId: 101 })).resolves.toEqual({
            trades: [],
            transfers: [],
            nextPageToken: "",
        });

        const message = transport.lastCall()?.message as Record<string, unknown>;
        expect(message).toEqual({ symbolId: 101 });
        expect(Object.hasOwn(message, "subaccountId")).toBe(false);
    });

    it("rejects afterMatchId without a symbolId before any request", async () => {
        const transport = unaryTransport({ trades: [], nextPageToken: "" });
        const service = new TradesService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );
        const rule = /symbolId is required when afterMatchId is set/;

        await expect(
            // @ts-expect-error afterMatchId requires symbolId
            service.list({ afterMatchId: "10" }),
        ).rejects.toThrow(ValidationError);
        await expect(
            // @ts-expect-error afterMatchId requires symbolId
            service.list({ afterMatchId: "10" }),
        ).rejects.toThrow(rule);
        expect(transport.unary).not.toHaveBeenCalled();
    });

    it("rejects a symbolId that is not a positive integer without blaming afterMatchId", async () => {
        const transport = unaryTransport({ trades: [], nextPageToken: "" });
        const service = new TradesService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );
        for (const symbolId of [0, -1, 1.5, "1" as unknown as number]) {
            for (const cursor of [{}, { afterMatchId: "10" }]) {
                const error = await service.list({ ...cursor, symbolId }).catch((e: unknown) => e);
                expect(error).toBeInstanceOf(ValidationError);
                expect((error as Error).message).not.toMatch(/afterMatchId/);
            }
        }
        expect(transport.unary).not.toHaveBeenCalled();
    });

    it("rejects an afterMatchId that is not a positive integer with ValidationError", async () => {
        const transport = unaryTransport({ trades: [], nextPageToken: "" });
        const service = new TradesService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );
        for (const afterMatchId of ["abc", "-1"]) {
            const error = await service
                .list({ symbolId: 1, afterMatchId })
                .catch((e: unknown) => e);
            expect(error).toBeInstanceOf(ValidationError);
            expect((error as Error).message).toBe("afterMatchId must be a positive integer");
        }
        expect(transport.unary).not.toHaveBeenCalled();
    });

    it("sends afterMatchId together with a positive symbolId", async () => {
        const transport = unaryTransport({ trades: [], nextPageToken: "" });
        const service = new TradesService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await service.list({ afterMatchId: "10", symbolId: 3 });

        expect(transport.lastCall()?.message).toEqual({
            symbolId: 3,
            afterMatchId: 10n,
        });
    });

    it("keeps browsing without a cursor working with and without a symbolId", async () => {
        const transport = unaryTransport({ trades: [], nextPageToken: "" });
        const service = new TradesService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await service.list({ symbolId: 3 });
        expect(transport.lastCall()?.message).toEqual({ symbolId: 3 });

        await service.list({});
        expect(transport.lastCall()?.message).toEqual({});
    });

    it("maps unmapped backend side values to unspecified", async () => {
        const transport = unaryTransport({
            trades: [{ ...userTrade, side: 999 as ProtoOrders.Side }],
            nextPageToken: "",
        });
        const service = new TradesService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(service.list()).resolves.toMatchObject({
            trades: [expect.objectContaining({ sideLabel: "unspecified" })],
        });
    });

    it("rejects user trades whose symbol is unknown to the catalog", async () => {
        const transport = unaryTransport({
            trades: [{ ...userTrade, symbolId: 999 }],
            nextPageToken: "",
        });
        const service = new TradesService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(service.list()).rejects.toThrow(/symbolId not found: 999/);
    });

    it("wires private trade subscriptions and parses publications", async () => {
        const realtime = realtimeClientStub();
        const onEvent = vi.fn();
        const onOpen = vi.fn();
        const onClose = vi.fn();
        const onError = vi.fn();
        const service = new TradesService(
            { authApi: unaryTransport({}).transport },
            realtime.realtime,
            undefined,
            testScales(),
        );

        const accountId = formatPublicId("account", 1n);
        const unsubscribe = service.subscribe({
            accountId,
            onEvent,
            onOpen,
            onClose,
            onError,
        });

        expect(realtime.params?.channel).toBe(`private:spot:trades:${accountId}:proto`);
        expect(realtime.params?.schema).toBe(ProtoRead.UserTradeBatchSchema);

        realtime.params?.onConnected?.();
        realtime.params?.onDisconnected?.();
        const error = { channel: "c", type: "decode", error: new Error("bad") };
        realtime.params?.onError?.(error);
        realtime.params?.onPublication(
            create(ProtoRead.UserTradeBatchSchema, {
                events: [{ ...userTrade, lineage: { id: 7n, generation: 2 } }],
            }),
        );
        await flushAsync();

        expect(onOpen).toHaveBeenCalledTimes(1);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith(error);
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                orderId: formatPublicId("order", 2n),
                sideLabel: "sell",
                liquidityLabel: "maker",
                feeAsset: "quote",
                qty: "1.23456789",
                price: "1.234567",
                fee: "0.001",
                referralShare: "0.00025",
                feeIsRebate: false,
                tsNs: "1700000000000000000",
                lineage: { id: formatPublicId("order", 7n), generation: 2 },
            }),
        );

        unsubscribe();
        expect(realtime.connectProtoChannel.mock.results[0]?.value).toHaveBeenCalledTimes(1);
    });

    it("throws when a private subscription has neither authentication nor an error observer", () => {
        const service = new TradesService(
            { authApi: unaryTransport({}).transport },
            new RealtimeClient({
                wsUrl: "wss://stream.example.test",
                tokenEndpoint: "https://api.example.test/v1/rt/token",
                subscribeEndpoint: "https://api.example.test/v1/rt/subscribe",
                privateWsUrl: "wss://api.example.test/v1/ws/private",
            }),
            undefined,
            testScales(),
        );

        expect(() =>
            service.subscribe({
                accountId: formatPublicId("account", 1n),
                onEvent: vi.fn(),
            }),
        ).toThrow(AuthenticationError);
    });

    it("queues publications until scales are ready and flushes them in order", async () => {
        const realtime = realtimeClientStub();
        const onEvent = vi.fn();
        const service = new TradesService(
            { authApi: unaryTransport({}).transport },
            realtime.realtime,
            undefined,
            testScales(),
        );

        service.subscribe({ accountId: formatPublicId("account", 1n), onEvent });

        // Published synchronously after subscribing — before catalog readiness
        // resolves — so both must queue and then flush in arrival and array order.
        realtime.params?.onPublication(
            create(ProtoRead.UserTradeBatchSchema, {
                events: [userTrade, { ...userTrade, matchId: 23n }],
            }),
        );
        realtime.params?.onPublication(
            create(ProtoRead.UserTradeBatchSchema, { events: [{ ...userTrade, matchId: 24n }] }),
        );
        expect(onEvent).not.toHaveBeenCalled();

        await flushAsync();

        expect(onEvent).toHaveBeenCalledTimes(3);
        expect(onEvent.mock.calls[0]?.[0]).toMatchObject({ matchId: "22" });
        expect(onEvent.mock.calls[1]?.[0]).toMatchObject({ matchId: "23" });
        expect(onEvent.mock.calls[2]?.[0]).toMatchObject({ matchId: "24" });
    });

    it("delivers trade publications with unmapped enums as unspecified", async () => {
        const realtime = realtimeClientStub();
        const onEvent = vi.fn();
        const onError = vi.fn();
        const service = new TradesService(
            { authApi: unaryTransport({}).transport },
            realtime.realtime,
            undefined,
            testScales(),
        );

        service.subscribe({ accountId: formatPublicId("account", 1n), onEvent, onError });

        realtime.params?.onPublication(
            create(ProtoRead.UserTradeBatchSchema, {
                events: [{ ...userTrade, side: 999 as ProtoOrders.Side }],
            }),
        );
        await flushAsync();

        expect(onError).not.toHaveBeenCalled();
        expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ sideLabel: "unspecified" }));
    });
});

it("orders close and reopen behind a catalog miss", async () => {
    const scales = testScales();
    const original = scales.baseQty;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
        release = resolve;
    });
    scales.baseQty = () => {
        throw new Error("missing pair");
    };
    scales.refreshAfterMiss = async () => {
        await pending;
        scales.baseQty = original;
    };
    const realtime = realtimeClientStub();
    const service = new TradesService(
        { authApi: unaryTransport({}).transport },
        realtime.realtime,
        undefined,
        scales,
    );
    const seen: string[] = [];
    service.subscribe({
        accountId: formatPublicId("account", 1n),
        onOpen: () => seen.push("open"),
        onEvent: () => seen.push("event"),
        onClose: () => seen.push("close"),
    });
    const params = realtime.params!;
    params.onConnected?.();
    params.onPublication(create(ProtoRead.UserTradeBatchSchema, { events: [userTrade] }));
    params.onDisconnected?.();
    params.onConnected?.();
    await flushAsync();
    expect(seen).toEqual(["open"]);
    release();
    await flushAsync();
    expect(seen).toEqual(["open", "event", "close", "open"]);
});
