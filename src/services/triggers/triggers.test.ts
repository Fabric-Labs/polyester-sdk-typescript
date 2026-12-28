import { afterEach, describe, expect, it, vi } from "vitest";
import { create } from "@bufbuild/protobuf";
import * as ProtoOrders from "../../gen/orders/v1/orders_pb.js";
import * as Proto from "../../gen/triggers/v1/triggers_pb.js";
import type { EnrichedPairConfig } from "../../catalogs/index.js";
import { createCatalogSdkScales } from "../../shared/decimal-surface.js";
import { ValidationError } from "../../shared/errors.js";
import { AUTH_STEP_UP_HEADER_NAME } from "../../shared/request-options.js";
import { createTestCatalog } from "../../testing/catalog.js";
import { formatPublicId } from "../../utils/public-id.js";
import { realtimeClientStub, unaryTransportByMethod } from "../../testing/service-harness.js";
import type { SubaccountResolver } from "../subaccount-resolver.js";
import { TriggersService } from "./triggers.js";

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

const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function trigger(overrides: Partial<Proto.Trigger> = {}): Proto.Trigger {
    return {
        triggerId: 11n,
        subaccountId: 22n,
        symbolId: 1,
        status: Proto.TriggerStatus.STATUS_ARMED,
        qtyScaled: 50_000_000n,
        feeAsset: ProtoOrders.FeeAsset.QUOTE,
        selfTradePreventionMode: ProtoOrders.SelfTradePreventionMode.EXPIRE_MAKER,
        configuration: {
            case: "stopLoss",
            value: {
                triggerPriceTicks: 100_000_000_000n,
                side: ProtoOrders.Side.SELL,
                child: {
                    execution: {
                        case: "limitGtc",
                        value: {
                            priceTicks: 99_500_000_000n,
                            postOnly: false,
                        },
                    },
                },
            },
        },
        runtimeDetails: {
            case: "stop",
            value: {
                triggerPriceTicks: 100_000_000_000n,
                triggerPriceSource: ProtoOrders.TriggerPriceSource.LAST_PRICE,
                triggerDirection: ProtoOrders.TriggerDirection.BELOW,
            },
        },
        clientTriggerId: "trigger-client-1",
        terminalReason: { case: undefined },
        version: 1,
        ...overrides,
    } as Proto.Trigger;
}

function triggerEvent(overrides: Partial<Proto.TriggerEvent> = {}): Proto.TriggerEvent {
    return {
        triggerId: 11n,
        subaccountId: 22n,
        symbolId: 1,
        triggerType: Proto.TriggerType.STOP_LOSS,
        eventType: Proto.TriggerEventType.EVENT_FIRED,
        tsNs: 1_700_000_000_123_456_789n,
        childSeq: 1,
        childOrderId: 33n,
        firePriceTicks: 100_000_000_000n,
        terminalReason: { case: undefined },
        ...overrides,
    } as Proto.TriggerEvent;
}

const createResult = {
    triggerId: 11n,
    clientTriggerId: "trigger-client-1",
    acceptedAt: { seconds: 1n, nanos: 250_000_000 },
    acceptedAtTsNs: 1_250_000_000n,
};

describe("TriggersService", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("builds nested trigger intents for every admitted execution variant", async () => {
        const cases: {
            name: string;
            input: Parameters<TriggersService["create"]>[0];
            expectedStrategy: Record<string, unknown>;
        }[] = [
            {
                name: "stop-loss market IOC",
                input: {
                    account: { subaccountId: formatPublicId("account", 11n) },
                    triggerType: "stop_loss",
                    symbolId: 1,
                    side: "sell",
                    qty: "0.5",
                    triggerPrice: "100",
                    execution: { type: "market_ioc" },
                    clientTriggerId: "trigger-client-1",
                },
                expectedStrategy: {
                    case: "stopLoss",
                    value: {
                        triggerPriceTicks: 100_000_000_000n,
                        side: ProtoOrders.Side.SELL,
                        child: { execution: { case: "marketIoc" } },
                    },
                },
            },
            {
                name: "stop-loss limit GTC",
                input: {
                    triggerType: "stop_loss",
                    symbolId: 1,
                    side: "sell",
                    qty: "0.25",
                    triggerPrice: "99",
                    execution: { type: "limit_gtc", price: "98.5", postOnly: true },
                    clientTriggerId: "trigger-client-2",
                },
                expectedStrategy: {
                    case: "stopLoss",
                    value: {
                        triggerPriceTicks: 99_000_000_000n,
                        side: ProtoOrders.Side.SELL,
                        child: {
                            execution: {
                                case: "limitGtc",
                                value: { priceTicks: 98_500_000_000n, postOnly: true },
                            },
                        },
                    },
                },
            },
            {
                name: "take-profit limit IOC",
                input: {
                    triggerType: "take_profit",
                    symbolId: 1,
                    side: "sell",
                    qty: "0.25",
                    triggerPrice: "101",
                    execution: { type: "limit_ioc", price: "100.5" },
                    clientTriggerId: "trigger-client-3",
                },
                expectedStrategy: {
                    case: "takeProfit",
                    value: {
                        triggerPriceTicks: 101_000_000_000n,
                        side: ProtoOrders.Side.SELL,
                        child: {
                            execution: {
                                case: "limitIoc",
                                value: { priceTicks: 100_500_000_000n },
                            },
                        },
                    },
                },
            },
            {
                name: "take-profit limit FOK",
                input: {
                    triggerType: "take_profit",
                    symbolId: 1,
                    side: "buy",
                    qty: "0.25",
                    triggerPrice: "101",
                    execution: { type: "limit_fok", price: "101.5" },
                    feeAsset: "base",
                    selfTradePreventionMode: "expire_both",
                    clientTriggerId: "trigger-client-4",
                },
                expectedStrategy: {
                    case: "takeProfit",
                    value: {
                        triggerPriceTicks: 101_000_000_000n,
                        side: ProtoOrders.Side.BUY,
                        child: {
                            execution: {
                                case: "limitFok",
                                value: { priceTicks: 101_500_000_000n },
                            },
                        },
                    },
                },
            },
            {
                name: "trailing stop",
                input: {
                    triggerType: "trailing_stop",
                    symbolId: 1,
                    qty: "0.25",
                    trailingDistance: { kind: "bps", bps: 150 },
                    activationPrice: "99",
                    maxSlippage: { kind: "slippage", slippage: "0.25" },
                    clientTriggerId: "trigger-client-5",
                },
                expectedStrategy: {
                    case: "trailingStop",
                    value: {
                        side: ProtoOrders.Side.SELL,
                        trailingDistance: { case: "trailingDistanceBps", value: 150 },
                        activationPriceTicks: 99_000_000_000n,
                        maxSlippage: { case: "maxSlippageTicks", value: 250_000_000n },
                    },
                },
            },
            {
                name: "TWAP market IOC",
                input: {
                    triggerType: "twap",
                    symbolId: 1,
                    side: "buy",
                    qty: "1",
                    durationMs: "60000",
                    sliceIntervalMs: 5000,
                    execution: {
                        type: "market_ioc",
                        maxSlippage: { kind: "slippage", slippage: "0.25" },
                    },
                    clientTriggerId: "trigger-client-6",
                },
                expectedStrategy: {
                    case: "twap",
                    value: {
                        side: ProtoOrders.Side.BUY,
                        durationMs: 60_000n,
                        sliceIntervalMs: 5_000n,
                        execution: {
                            case: "marketIoc",
                            value: {
                                maxSlippage: { case: "maxSlippageTicks", value: 250_000_000n },
                            },
                        },
                    },
                },
            },
            {
                name: "TWAP limit GTC",
                input: {
                    triggerType: "twap",
                    symbolId: 1,
                    side: "sell",
                    qty: "1",
                    durationMs: 60_000,
                    sliceIntervalMs: 5_000,
                    execution: { type: "limit_gtc", price: "100.25" },
                    clientTriggerId: "trigger-client-7",
                },
                expectedStrategy: {
                    case: "twap",
                    value: {
                        side: ProtoOrders.Side.SELL,
                        durationMs: 60_000n,
                        sliceIntervalMs: 5_000n,
                        execution: {
                            case: "limitGtc",
                            value: { priceTicks: 100_250_000_000n },
                        },
                    },
                },
            },
            {
                name: "ladder",
                input: {
                    triggerType: "ladder",
                    symbolId: 1,
                    side: "buy",
                    qty: "1",
                    priceMin: "99",
                    priceMax: "101",
                    levels: "5",
                    postOnly: true,
                    clientTriggerId: "trigger-client-8",
                },
                expectedStrategy: {
                    case: "ladder",
                    value: {
                        side: ProtoOrders.Side.BUY,
                        prices: {
                            case: "range",
                            value: {
                                priceMinTicks: 99_000_000_000n,
                                priceMaxTicks: 101_000_000_000n,
                                levels: 5,
                            },
                        },
                        sizeDistribution: Proto.LadderDistribution.EVEN,
                        weightsBps: [],
                        postOnly: true,
                    },
                },
            },
        ];

        for (const testCase of cases) {
            const transport = unaryTransportByMethod({ createTrigger: createResult });
            const service = new TriggersService(
                { authApi: transport.transport },
                realtimeClientStub().realtime,
                undefined,
                testScales(),
            );

            await expect(service.create(testCase.input)).resolves.toMatchObject({
                clientTriggerId: "trigger-client-1",
                acceptedAt: 1_250,
                acceptedAtNs: "1250000000",
            });
            expect(transport.lastCall()).toMatchObject({
                method: { localName: "createTrigger" },
                message: {
                    trigger: {
                        symbolId: 1,
                        qtyScaled: expect.any(BigInt),
                        clientTriggerId: expect.stringMatching(/^trigger-client-/),
                        strategy: testCase.expectedStrategy,
                    },
                },
            });
        }

        expect(cases).toHaveLength(8);
    });

    it("names the failing rule when a TWAP slice interval exceeds its duration", async () => {
        const transport = unaryTransportByMethod({ createTrigger: createResult });
        const service = new TriggersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.create({
                triggerType: "twap",
                symbolId: 1,
                side: "buy",
                qty: "1",
                durationMs: 1_000,
                sliceIntervalMs: 5_000,
                execution: { type: "limit_gtc", price: "100" },
            }),
        ).rejects.toThrow("sliceIntervalMs cannot exceed durationMs");
        expect(transport.calls).toHaveLength(0);
    });

    it("rejects trailing distance above 10000 bps before transport", async () => {
        const transport = unaryTransportByMethod({ createTrigger: createResult });
        const service = new TriggersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.create({
                triggerType: "trailing_stop",
                symbolId: 1,
                qty: "0.25",
                trailingDistance: {
                    kind: "bps",
                    bps: 10_001,
                },
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(transport.calls).toHaveLength(0);
    });

    it("rejects trigger maxSlippage above 10000 bps before transport", async () => {
        const transport = unaryTransportByMethod({ createTrigger: createResult });
        const service = new TriggersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.create({
                triggerType: "trailing_stop",
                symbolId: 1,
                qty: "0.25",
                trailingDistance: { kind: "bps", bps: 150 },
                maxSlippage: { kind: "bps", bps: 10_001 },
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(transport.calls).toHaveLength(0);
    });

    it("normalizes reads and returns configuration separately from runtime state", async () => {
        const controller = new AbortController();
        const resolver: SubaccountResolver = {
            getDefaultSubaccountId: () => formatPublicId("account", 11n),
        };
        const transport = unaryTransportByMethod({
            getTrigger: {},
            listTriggers: {
                triggers: [trigger()],
                nextPageToken: "next-page",
            },
            listTriggerEvents: { events: [triggerEvent()], nextPageToken: "event-page" },
        });
        const service = new TriggersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            resolver,
            testScales(),
        );

        await expect(
            service.get({ triggerId: formatPublicId("trigger", 22n), account: "main" }),
        ).resolves.toBeNull();
        await expect(
            service.list(
                {
                    parentOrderId: formatPublicId("order", 33n),
                    symbolId: 1,
                    status: ["armed", "paused", "canceled"],
                    triggerType: "twap",
                },
                { signal: controller.signal },
            ),
        ).resolves.toMatchObject({
            nextPageToken: "next-page",
            triggers: [
                {
                    clientTriggerId: "trigger-client-1",
                    status: "armed",
                    qty: "0.5",
                    configuration: {
                        type: "stop_loss",
                        side: "sell",
                        triggerPrice: "100",
                        execution: {
                            type: "limit_gtc",
                            price: "99.5",
                            postOnly: false,
                        },
                    },
                    runtimeDetails: { case: "stop", triggerPrice: "100" },
                },
            ],
        });
        await expect(
            service.listEvents({
                triggerId: formatPublicId("trigger", 22n),
                limit: 2,
                eventType: "fired",
            }),
        ).resolves.toMatchObject({
            nextPageToken: "event-page",
            events: [
                {
                    eventType: "fired",
                    firePrice: "100",
                    cancelReason: undefined,
                    failureReason: undefined,
                },
            ],
        });

        expect(
            transport.calls.find((call) => call.method.localName === "getTrigger")?.message,
        ).toEqual({ triggerId: 22n });
        expect(
            transport.calls.find((call) => call.method.localName === "listTriggers"),
        ).toMatchObject({
            signal: controller.signal,
            message: {
                subaccountId: 11n,
                parentOrderId: 33n,
                symbolId: 1,
                status: [
                    Proto.TriggerStatus.STATUS_ARMED,
                    Proto.TriggerStatus.STATUS_PAUSED,
                    Proto.TriggerStatus.STATUS_CANCELED,
                ],
                triggerType: Proto.TriggerType.TWAP,
                limit: 50,
                pageToken: "",
            },
        });
        expect(
            transport.calls.find((call) => call.method.localName === "listTriggerEvents")?.message,
        ).toEqual({
            triggerId: 22n,
            subaccountId: 11n,
            limit: 2,
            eventType: Proto.TriggerEventType.EVENT_FIRED,
            pageToken: "",
        });
    });

    it("converts a trigger message from another API exactly like a listed trigger", async () => {
        const message = create(Proto.TriggerSchema, trigger());
        const service = new TriggersService(
            {
                authApi: unaryTransportByMethod({
                    listTriggers: { triggers: [message], nextPageToken: "" },
                }).transport,
            },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        const { triggers } = await service.list();
        await expect(service.fromProto(message)).resolves.toEqual(triggers[0]);
        await expect(service.fromProto(message)).resolves.toMatchObject({
            triggerId: formatPublicId("trigger", 11n),
            qty: "0.5",
            configuration: { type: "stop_loss", triggerPrice: "100" },
        });
        await expect(
            service.fromProto(create(Proto.TriggerSchema, trigger({ symbolId: 999 }))),
        ).rejects.toThrow(/symbolId not found: 999/);
    });

    it("fails loudly when a listed trigger needs a symbol absent from the catalog", async () => {
        const service = new TriggersService(
            {
                authApi: unaryTransportByMethod({
                    listTriggers: {
                        triggers: [trigger(), trigger({ triggerId: 12n, symbolId: 999 })],
                        nextPageToken: "",
                    },
                }).transport,
            },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(service.list()).rejects.toThrow(/symbolId not found: 999/);
    });

    it("preserves conditional triggers whose response omits child execution", async () => {
        const childlessTrigger = trigger({
            configuration: {
                case: "stopLoss",
                value: create(Proto.ConditionalTriggerSchema, {
                    triggerPriceTicks: 100_000_000_000n,
                    side: ProtoOrders.Side.SELL,
                }),
            },
        });
        const service = new TriggersService(
            {
                authApi: unaryTransportByMethod({
                    listTriggers: { triggers: [childlessTrigger], nextPageToken: "" },
                }).transport,
            },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(service.list()).resolves.toMatchObject({
            triggers: [
                {
                    triggerId: formatPublicId("trigger", 11n),
                    configuration: {
                        type: "stop_loss",
                        side: "sell",
                        triggerPrice: "100",
                        execution: { type: "unspecified" },
                    },
                },
            ],
        });
    });

    it("lists historical trailing stops without a fixed trigger direction", async () => {
        const trailing = trigger({
            status: Proto.TriggerStatus.STATUS_CANCELED,
            configuration: {
                case: "trailingStop",
                value: create(Proto.TrailingStopTriggerSchema, {
                    side: ProtoOrders.Side.SELL,
                    trailingDistance: { case: "trailingDistanceBps", value: 200 },
                    activationPriceTicks: 0n,
                    maxSlippage: { case: undefined },
                }),
            },
            runtimeDetails: {
                case: "trailing",
                value: create(Proto.TrailingDetailsSchema, {
                    trailingDistanceTicks: 0n,
                    activationPriceTicks: 0n,
                    peakPriceTicks: 100_500_000_000n,
                    troughPriceTicks: 0n,
                    trailingDistanceBps: 200,
                    maxSlippageTicks: 0n,
                    maxSlippageBps: 0,
                    triggerPriceSource: ProtoOrders.TriggerPriceSource.LAST_PRICE,
                    triggerDirection: ProtoOrders.TriggerDirection.TRIGGER_DIRECTION_UNSPECIFIED,
                }),
            },
        });
        const transport = unaryTransportByMethod({
            listTriggers: { triggers: [trigger(), trailing], nextPageToken: "" },
        });
        const service = new TriggersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(service.list()).resolves.toMatchObject({
            triggers: [
                {
                    configuration: { type: "stop_loss" },
                    runtimeDetails: { case: "stop", triggerPrice: "100" },
                },
                {
                    status: "canceled",
                    configuration: {
                        type: "trailing_stop",
                        side: "sell",
                        trailingDistance: { kind: "bps", bps: 200 },
                    },
                    runtimeDetails: {
                        case: "trailing",
                        trailingDistanceBps: 200,
                        triggerDirection: "unspecified",
                    },
                },
            ],
        });
    });

    it("normalizes cancel, modify, pause, and resume mutations", async () => {
        const transport = unaryTransportByMethod({
            cancelTrigger: {
                triggerId: 22n,
                status: Proto.TriggerStatus.STATUS_CANCELED,
                tsNs: 1_000_123n,
            },
            modifyTrigger: {
                triggerId: 22n,
                status: Proto.TriggerStatus.STATUS_ARMED,
                tsNs: 2_000_234n,
            },
            pauseTrigger: {
                triggerId: 22n,
                status: Proto.TriggerStatus.STATUS_PAUSED,
                tsNs: 3_000_345n,
            },
            resumeTrigger: {
                triggerId: 22n,
                status: Proto.TriggerStatus.STATUS_RUNNING,
                tsNs: 4_000_456n,
            },
        });
        const service = new TriggersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.cancel(
                {
                    triggerId: formatPublicId("trigger", 22n),
                    account: { subaccountId: formatPublicId("account", 11n) },
                },
                { stepUpToken: " fresh " },
            ),
        ).resolves.toMatchObject({ status: "canceled", ts: 1, tsNs: "1000123" });
        await expect(
            service.modify({
                triggerId: formatPublicId("trigger", 22n),
                symbolId: 1,
                account: { subaccountId: formatPublicId("account", 11n) },
                triggerPrice: "101.25",
                activationPrice: { kind: "none" },
                maxSlippage: { kind: "none" },
            }),
        ).resolves.toMatchObject({ status: "armed", ts: 2, tsNs: "2000234" });
        await expect(
            service.pause({
                triggerId: formatPublicId("trigger", 22n),
                account: { subaccountId: formatPublicId("account", 11n) },
            }),
        ).resolves.toMatchObject({ status: "paused", ts: 3, tsNs: "3000345" });
        await expect(
            service.resume({
                triggerId: formatPublicId("trigger", 22n),
                symbolId: 1,
                account: { subaccountId: formatPublicId("account", 11n) },
            }),
        ).resolves.toMatchObject({ status: "running", ts: 4, tsNs: "4000456" });

        expect(new Headers(transport.calls[0]?.headers).get(AUTH_STEP_UP_HEADER_NAME)).toBe(
            "fresh",
        );
        expect(
            transport.calls.find((call) => call.method.localName === "cancelTrigger")?.message,
        ).toEqual({ triggerId: 22n, subaccountId: 11n });
        expect(
            transport.calls.find((call) => call.method.localName === "modifyTrigger")?.message,
        ).toMatchObject({
            triggerId: 22n,
            symbolId: 1,
            subaccountId: 11n,
            triggerPriceTicks: 101_250_000_000n,
            trailingDistance: { case: undefined, value: undefined },
            activationPriceTicks: 0n,
            maxSlippage: { case: "maxSlippageTicks", value: 0n },
        });
        expect(
            transport.calls.find((call) => call.method.localName === "pauseTrigger")?.message,
        ).toEqual({ triggerId: 22n, subaccountId: 11n });
        expect(
            transport.calls.find((call) => call.method.localName === "resumeTrigger")?.message,
        ).toEqual({ triggerId: 22n, symbolId: 1, subaccountId: 11n });
    });

    it("sends dryRun on trigger controls and decodes the dry-run result", async () => {
        const dryRunResult = create(ProtoOrders.DryRunResultSchema, {
            admissible: true,
            evaluatedAt: { seconds: 1n, nanos: 0 },
            triggers: [
                {
                    triggerId: 22n,
                    effect: ProtoOrders.DryRunTriggerEffect_Effect.PAUSED,
                    pauseKept: true,
                },
                {
                    triggerId: 23n,
                    effect: ProtoOrders.DryRunTriggerEffect_Effect.RESUMED,
                    triggerPriceTicks: 67_000_500_000_000n,
                    selfTradePreventionMode: ProtoOrders.SelfTradePreventionMode.EXPIRE_MAKER,
                },
                {
                    triggerId: 24n,
                    effect: ProtoOrders.DryRunTriggerEffect_Effect.ENDS_BELOW_MINIMUM,
                },
            ],
        });
        const transport = unaryTransportByMethod({
            pauseTrigger: create(Proto.PauseTriggerResponseSchema, {
                triggerId: 22n,
                status: Proto.TriggerStatus.STATUS_ARMED,
                tsNs: 1_000_000n,
                dryRunResult,
            }),
            cancelOco: create(Proto.CancelOcoResponseSchema, {
                orderListId: 7n,
                status: Proto.TriggerStatus.STATUS_ARMED,
                tsNs: 1_000_000n,
                dryRunResult: { admissible: true, evaluatedAt: { seconds: 1n, nanos: 0 } },
            }),
        });
        const service = new TriggersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        const paused = await service.pause({
            triggerId: formatPublicId("trigger", 22n),
            dryRun: true,
        });
        expect(paused.dryRunResult?.triggers).toEqual([
            {
                triggerId: formatPublicId("trigger", 22n),
                effect: "paused",
                leg: undefined,
                ifUnfilled: false,
                pauseKept: true,
                replacesTriggerId: undefined,
                triggerPrice: undefined,
                selfTradePreventionMode: undefined,
            },
            expect.objectContaining({
                effect: "resumed",
                triggerPrice: "67000.5",
                selfTradePreventionMode: "expire_maker",
            }),
            expect.objectContaining({ effect: "ends_below_minimum" }),
        ]);
        await expect(
            service.cancelOco({ orderListId: formatPublicId("orderList", 7n), dryRun: true }),
        ).resolves.toMatchObject({ dryRunResult: { admissible: true } });

        for (const method of ["pauseTrigger", "cancelOco"]) {
            expect(
                transport.calls.find((call) => call.method.localName === method)?.message,
            ).toMatchObject({ dryRun: true });
        }
        // get takes no dryRun.
        await expect(
            service.get({ triggerId: formatPublicId("trigger", 22n), dryRun: true } as never),
        ).rejects.toBeInstanceOf(ValidationError);
    });

    it("cancels all matching triggers with a generated request ID", async () => {
        const transport = unaryTransportByMethod({
            cancelAllTriggers: {
                status: Proto.CancelAllTriggersResponse_Status.DRY_RUN,
                matchedTriggers: 3,
                tsNs: 4_000_000n,
            },
        });
        const service = new TriggersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.cancelAll({
                symbolIds: [1],
                side: "sell",
                triggerTypes: ["stop_loss", "twap", "pov"],
                dryRun: true,
                account: { subaccountId: formatPublicId("account", 11n) },
            }),
        ).resolves.toEqual({ status: "dry_run", matchedTriggers: 3, ts: 4, tsNs: "4000000" });

        const request = transport.calls.find(
            (call) => call.method.localName === "cancelAllTriggers",
        )?.message as Proto.CancelAllTriggersRequest | undefined;
        expect(request).toMatchObject({
            symbolIds: [1],
            side: ProtoOrders.Side.SELL,
            triggerTypes: [
                Proto.TriggerType.STOP_LOSS,
                Proto.TriggerType.TWAP,
                Proto.TriggerType.POV,
            ],
            dryRun: true,
            subaccountId: 11n,
        });
        expect(request?.requestId).toMatch(/^[A-Za-z0-9-]{32,36}$/);
    });

    it("creates and cancels OCOs and batch-cancels triggers with a generated request ID", async () => {
        const transport = unaryTransportByMethod({
            createOco: {
                orderListId: 70n,
                clientListId: "my-oco-1",
                takeProfitTriggerId: 71n,
                stopLossTriggerId: 72n,
                acceptedAtTsNs: 1_250_000_000n,
            },
            cancelOco: {
                orderListId: 70n,
                status: Proto.TriggerStatus.STATUS_CANCELED,
                tsNs: 2_000_000n,
            },
            batchCancelTriggers: {
                results: [
                    {
                        status: Proto.BatchCancelTriggersResultItem_Status.ACCEPTED,
                        triggerId: 71n,
                        code: "",
                    },
                    {
                        status: Proto.BatchCancelTriggersResultItem_Status.REJECTED,
                        triggerId: 72n,
                        code: "TRIGGER_STATUS_INVALID",
                    },
                ],
                acceptedCount: 1,
                rejectedCount: 1,
                tsNs: 3_000_000n,
            },
        });
        const service = new TriggersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.createOco({
                symbolId: 1,
                side: "sell",
                qty: "0.5",
                clientListId: "my-oco-1",
                takeProfit: {
                    triggerPrice: "110",
                    execution: { type: "limit_gtc", price: "109.5" },
                },
                stopLoss: { triggerPrice: "90", execution: { type: "market_ioc" } },
            }),
        ).resolves.toEqual({
            orderListId: formatPublicId("orderList", 70n),
            clientListId: "my-oco-1",
            takeProfitTriggerId: formatPublicId("trigger", 71n),
            stopLossTriggerId: formatPublicId("trigger", 72n),
            acceptedAt: 1_250,
            acceptedAtNs: "1250000000",
        });
        await expect(
            service.cancelOco({
                orderListId: formatPublicId("orderList", 70n),
                account: { subaccountId: formatPublicId("account", 11n) },
            }),
        ).resolves.toEqual({
            orderListId: formatPublicId("orderList", 70n),
            status: "canceled",
            ts: 2,
            tsNs: "2000000",
        });
        await expect(
            service.batchCancel({
                triggerIds: [formatPublicId("trigger", 71n), formatPublicId("trigger", 72n)],
            }),
        ).resolves.toMatchObject({
            results: [
                { status: "accepted", triggerId: formatPublicId("trigger", 71n), code: "" },
                {
                    status: "rejected",
                    triggerId: formatPublicId("trigger", 72n),
                    code: "TRIGGER_STATUS_INVALID",
                },
            ],
            acceptedCount: 1,
            rejectedCount: 1,
            tsNs: "3000000",
        });

        expect(
            transport.calls.find((call) => call.method.localName === "createOco")?.message,
        ).toMatchObject({
            oco: {
                symbolId: 1,
                side: ProtoOrders.Side.SELL,
                qtyScaled: 50_000_000n,
                clientListId: "my-oco-1",
                takeProfit: {
                    triggerPriceTicks: 110_000_000_000n,
                    child: {
                        execution: { case: "limitGtc", value: { priceTicks: 109_500_000_000n } },
                    },
                },
                stopLoss: {
                    triggerPriceTicks: 90_000_000_000n,
                    child: { execution: { case: "marketIoc" } },
                },
            },
        });
        expect(
            transport.calls.find((call) => call.method.localName === "cancelOco")?.message,
        ).toEqual({ orderListId: 70n, subaccountId: 11n });
        const batchRequest = transport.calls.find(
            (call) => call.method.localName === "batchCancelTriggers",
        )?.message as Proto.BatchCancelTriggersRequest | undefined;
        expect(batchRequest?.triggerIds).toEqual([71n, 72n]);
        expect(batchRequest?.requestId).toMatch(/^[A-Za-z0-9-]{32,36}$/);

        const short = new TriggersService(
            {
                authApi: unaryTransportByMethod({
                    batchCancelTriggers: {
                        results: [],
                        acceptedCount: 0,
                        rejectedCount: 0,
                        tsNs: 0n,
                    },
                }).transport,
            },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );
        await expect(
            short.batchCancel({
                requestId: "retry-1",
                triggerIds: [formatPublicId("trigger", 71n)],
            }),
        ).rejects.toThrow("batchCancel returned 0 results for 1 requested triggers.");
    });

    it("uses private trigger channels and parses trigger publications", async () => {
        const realtime = realtimeClientStub();
        const service = new TriggersService(
            { authApi: unaryTransportByMethod({}).transport },
            realtime.realtime,
            undefined,
            testScales(),
        );
        const onEvent = vi.fn();
        const onOpen = vi.fn();
        const onClose = vi.fn();
        const onError = vi.fn();

        const unsubscribe = service.subscribe({
            accountId: formatPublicId("account", 1n),
            onEvent,
            onOpen,
            onClose,
            onError,
        });

        expect(realtime.params?.channel).toBe(
            `private:spot:triggers:${formatPublicId("account", 1n)}:proto`,
        );
        expect(realtime.params?.schema).toBe(Proto.TriggerSchema);
        realtime.params?.onConnected?.();
        realtime.params?.onDisconnected?.();
        realtime.params?.onError?.({
            channel: "channel",
            type: "transport",
            error: new Error("boom"),
        });
        realtime.params?.onPublication(trigger());
        await flushAsync();

        expect(onOpen).toHaveBeenCalledTimes(1);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith({
            channel: "channel",
            type: "transport",
            error: new Error("boom"),
        });
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                clientTriggerId: "trigger-client-1",
                symbolId: 1,
                status: "armed",
                qty: "0.5",
                configuration: expect.objectContaining({ type: "stop_loss" }),
                runtimeDetails: expect.objectContaining({ case: "stop" }),
            }),
        );

        realtime.params?.onPublication(trigger({ status: 999 as Proto.TriggerStatus }));
        await flushAsync();

        expect(onEvent).toHaveBeenCalledTimes(2);
        expect(onEvent.mock.calls[1]?.[0]).toMatchObject({ status: "unspecified" });

        unsubscribe();
        expect(realtime.unsubscribe).toHaveBeenCalledTimes(1);
    });

    it("uses private trigger event channels and parses event publications", async () => {
        const realtime = realtimeClientStub();
        const service = new TriggersService(
            { authApi: unaryTransportByMethod({}).transport },
            realtime.realtime,
            undefined,
            testScales(),
        );
        const onEvent = vi.fn();
        const onError = vi.fn();

        service.subscribeEvents({
            accountId: formatPublicId("account", 1n),
            onEvent,
            onError,
        });

        expect(realtime.params?.channel).toBe(
            `private:spot:triggers:events:${formatPublicId("account", 1n)}:proto`,
        );
        expect(realtime.params?.schema).toBe(Proto.TriggerEventBatchSchema);
        realtime.params?.onPublication(
            create(Proto.TriggerEventBatchSchema, { events: [triggerEvent()] }),
        );
        await flushAsync();

        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                eventType: "fired",
                symbolId: 1,
                firePrice: "100",
                tsNs: "1700000000123456789",
            }),
        );

        realtime.params?.onPublication(
            create(Proto.TriggerEventBatchSchema, {
                events: [triggerEvent({ eventType: 999 as Proto.TriggerEventType })],
            }),
        );
        await flushAsync();

        expect(onError).not.toHaveBeenCalled();
        expect(onEvent).toHaveBeenCalledTimes(2);
        expect(onEvent.mock.calls[1]?.[0]).toMatchObject({ eventType: "unspecified" });
    });

    it("does not call onError after the event handler unsubscribes and then throws", async () => {
        const realtime = realtimeClientStub();
        const service = new TriggersService(
            { authApi: unaryTransportByMethod({}).transport },
            realtime.realtime,
            undefined,
            testScales(),
        );
        const onError = vi.fn();
        const onEvent = vi.fn(() => {
            stop();
            throw new Error("handler fixture");
        });
        const stop = service.subscribeEvents({
            accountId: formatPublicId("account", 1n),
            onEvent,
            onError,
        });

        realtime.params?.onPublication(
            create(Proto.TriggerEventBatchSchema, { events: [triggerEvent(), triggerEvent()] }),
        );
        await flushAsync();

        expect(onEvent).toHaveBeenCalledOnce();
        expect(onError).not.toHaveBeenCalled();
    });

    it("stops the rest of an event batch when the handler disconnects realtime", async () => {
        const realtime = realtimeClientStub();
        const service = new TriggersService(
            { authApi: unaryTransportByMethod({}).transport },
            realtime.realtime,
            undefined,
            testScales(),
        );
        const onEvent = vi.fn(() => realtime.params?.onDropped?.());
        service.subscribeEvents({ accountId: formatPublicId("account", 1n), onEvent });

        realtime.params?.onPublication(
            create(Proto.TriggerEventBatchSchema, { events: [triggerEvent(), triggerEvent()] }),
        );
        await flushAsync();

        expect(onEvent).toHaveBeenCalledOnce();
    });

    it("rejects invalid create input and maps unknown trigger status to unspecified", async () => {
        const transport = unaryTransportByMethod({
            getTrigger: {
                trigger: trigger({ status: 999 as Proto.TriggerStatus }),
            },
        });
        const service = new TriggersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
            testScales(),
        );

        await expect(
            service.create({
                triggerType: "twap",
                symbolId: 1,
                side: "buy",
                qty: "1",
                durationMs: 500,
                sliceIntervalMs: 100,
                execution: { type: "market_ioc" },
            }),
        ).rejects.toThrow();
        expect(transport.unary).not.toHaveBeenCalled();

        await expect(
            service.get({ triggerId: formatPublicId("trigger", 22n) }),
        ).resolves.toMatchObject({
            status: "unspecified",
        });
    });
});

it.each([
    Proto.BatchCancelTriggersResultItem_Status.ACCEPTED,
    Proto.BatchCancelTriggersResultItem_Status.REJECTED,
])("rejects inverted batch cancel counts for status %i", async (status) => {
    const acceptedCount = status === Proto.BatchCancelTriggersResultItem_Status.ACCEPTED ? 0 : 1;
    const transport = unaryTransportByMethod({
        batchCancelTriggers: {
            results: [
                { status, triggerId: 71n, code: acceptedCount ? "TRIGGER_STATUS_INVALID" : "" },
            ],
            acceptedCount,
            rejectedCount: 1 - acceptedCount,
            tsNs: 1n,
        },
    });
    const service = new TriggersService(
        { authApi: transport.transport },
        realtimeClientStub().realtime,
        undefined,
        testScales(),
    );
    await expect(
        service.batchCancel({ triggerIds: [formatPublicId("trigger", 71n)] }),
    ).rejects.toThrow(/counts/);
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
    const service = new TriggersService(
        { authApi: unaryTransportByMethod({}).transport },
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
    params.onPublication(trigger());
    params.onDisconnected?.();
    params.onConnected?.();
    await flushAsync();
    expect(seen).toEqual(["open"]);
    release();
    await flushAsync();
    expect(seen).toEqual(["open", "event", "close", "open"]);
});
