import { create } from "@bufbuild/protobuf";
import { describe, expect, it, vi } from "vitest";
import * as Proto from "../../gen/chain/zipper/v1/zipper_pb.js";
import type { SdkScales } from "../../shared/decimal-surface.js";
import { realtimeClientStub, unaryTransport } from "../../testing/service-harness.js";
import { ZipperService } from "./zipper.js";

const testScales = {
    ready: async () => {},
    price: () => 6,
    baseQty: () => 6,
    quoteAmount: () => 6,
    ledgerAmount: () => 6,
    zippedAssetAmount: () => 6,
    marketDataVolume: () => 6,
    referencePrice: () => 6,
} satisfies SdkScales;

const AVAILABLE = Proto.SupplyStatus.AVAILABLE;

const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function supplyConfig(supplyQ: bigint) {
    return {
        chains: [],
        assets: [
            {
                asset: "USDT",
                ledgerId: 1,
                name: "Tether",
                icon: "",
                quantityScale: 6,
                quantityDisplayDecimals: 6,
                variants: [{ zippedAssetId: 1001, chainId: 1, supplyQ, supplyStatus: AVAILABLE }],
                uAssetId: "u-usdt",
            },
        ],
        contracts: [],
        tsSec: 100n,
    };
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((nextResolve, nextReject) => {
        resolve = nextResolve;
        reject = nextReject;
    });
    return { promise, resolve, reject };
}

describe("ZipperService", () => {
    it("parses deposit/withdraw config and propagates read call options", async () => {
        const transport = unaryTransport({
            chains: [
                {
                    chainId: 8453,
                    code: "base",
                    name: "Base",
                    nativeCurrencySymbol: "ETH",
                    explorerUrl: "https://basescan.org",
                    icon: "base.svg",
                    requiredConfirmations: 2,
                    confirmationTimeSeconds: 4,
                    minAddressLength: 42,
                    maxAddressLength: 42,
                },
            ],
            assets: [
                {
                    asset: "USDC",
                    ledgerId: 1,
                    name: "USD Coin",
                    icon: "usdc.svg",
                    quantityScale: 6,
                    quantityDisplayDecimals: 2,
                    variants: [
                        {
                            zippedAssetId: 100,
                            chainId: 8453,
                            isNativeAsset: false,
                            networkFee: "0.25",
                            networkFeeTsSec: 10n,
                            sourceAddress: "0x1111111111111111111111111111111111111111",
                            sourceDecimals: 6,
                            ztokenAddress: "0x2222222222222222222222222222222222222222",
                            ztokenDecimals: 18,
                            depositMinAmount: "1",
                            withdrawMinAmount: "2",
                            supplyQ: 12_345_678n,
                            supplyStatus: AVAILABLE,
                        },
                    ],
                },
            ],
            contracts: [{ name: "Gateway", address: "0x3333333333333333333333333333333333333333" }],
            tsSec: 100n,
        });
        const service = new ZipperService({ publicApi: transport.transport });
        const signal = new AbortController().signal;

        await expect(service.getDepositWithdrawConfig({ signal })).resolves.toMatchObject({
            tsMs: 100000,
            chains: [{ chainId: 8453, nativeChainId: "", isCaseSensitive: false }],
            assets: [
                {
                    asset: "USDC",
                    variants: [
                        {
                            zippedAssetId: 100,
                            networkFeeTsSec: 10,
                            supply: "12.345678",
                            sourceToken: {
                                address: "0x1111111111111111111111111111111111111111",
                                decimals: 6,
                            },
                            zToken: {
                                address: "0x2222222222222222222222222222222222222222",
                                decimals: 18,
                            },
                        },
                    ],
                },
            ],
            contracts: [
                {
                    name: "Gateway",
                    address: "0x3333333333333333333333333333333333333333",
                    type: "",
                    description: "",
                    version: 0,
                },
            ],
        });
        expect(transport.lastCall()?.message).toEqual({});
        expect(transport.lastCall()?.signal).toBe(signal);
    });

    it("emits an initial supply snapshot before parsing live updates", async () => {
        const realtime = realtimeClientStub();
        const onEvent = vi.fn();
        const onOpen = vi.fn();
        const onError = vi.fn();
        const service = new ZipperService(
            { publicApi: unaryTransport(supplyConfig(10_000_000n)).transport },
            realtime.realtime,
            testScales,
        );

        const unsubscribe = service.subscribeZippedAssetSupply({
            onEvent,
            onOpen,
            onError,
        });

        expect(realtime.params?.channel).toBe("public:chain:zipped-asset:supply:proto");
        expect(realtime.params?.schema).toBe(Proto.ZippedAssetSupplyBatchSchema);

        realtime.params?.onConnected?.();
        await flushAsync();
        expect(onEvent).toHaveBeenLastCalledWith({
            updates: [{ zippedAssetId: 1001, supply: "10", status: "available" }],
        });

        realtime.params?.onPublication(
            create(Proto.ZippedAssetSupplyBatchSchema, {
                updates: [{ zippedAssetId: 1001, supplyQ: 123_456_789n, status: AVAILABLE }],
            }),
        );
        await flushAsync();

        expect(onOpen).toHaveBeenCalledTimes(1);
        expect(onEvent).toHaveBeenLastCalledWith({
            updates: [{ zippedAssetId: 1001, supply: "123.456789", status: "available" }],
        });

        unsubscribe();
        expect(realtime.connectProtoChannel.mock.results[0]?.value).toHaveBeenCalledTimes(1);
    });

    it("leaves out routes whose supply is unknown and keeps a stale supply's read time", async () => {
        const config = supplyConfig(10_000_000n);
        config.assets[0]?.variants.push({
            zippedAssetId: 1002,
            chainId: 1,
            supplyQ: 0n,
            supplyStatus: Proto.SupplyStatus.MISSING,
        });
        const realtime = realtimeClientStub();
        const onEvent = vi.fn();
        const service = new ZipperService(
            { publicApi: unaryTransport(config).transport },
            realtime.realtime,
            testScales,
        );

        service.subscribeZippedAssetSupply({ onEvent });
        realtime.params?.onConnected?.();
        await flushAsync();
        expect(onEvent).toHaveBeenLastCalledWith({
            updates: [{ zippedAssetId: 1001, supply: "10", status: "available" }],
        });

        realtime.params?.onPublication(
            create(Proto.ZippedAssetSupplyBatchSchema, {
                updates: [
                    {
                        zippedAssetId: 1001,
                        supplyQ: 10_000_000n,
                        status: Proto.SupplyStatus.STALE,
                        observedAt: { seconds: 1_700_000_000n },
                    },
                    { zippedAssetId: 1002, supplyQ: 0n },
                ],
            }),
        );
        await flushAsync();

        expect(onEvent).toHaveBeenLastCalledWith({
            updates: [
                {
                    zippedAssetId: 1001,
                    supply: "10",
                    status: "stale",
                    observedAt: 1_700_000_000_000,
                },
            ],
        });
    });

    it("buffers live supply updates until the initial snapshot resolves", async () => {
        const snapshot = deferred<Record<string, unknown>>();
        const realtime = realtimeClientStub();
        const onEvent = vi.fn();
        const service = new ZipperService(
            { publicApi: unaryTransport(() => snapshot.promise).transport },
            realtime.realtime,
            testScales,
        );

        service.subscribeZippedAssetSupply({ onEvent });
        realtime.params?.onConnected?.();
        realtime.params?.onPublication(
            create(Proto.ZippedAssetSupplyBatchSchema, {
                updates: [{ zippedAssetId: 1001, supplyQ: 20_000_000n, status: AVAILABLE }],
            }),
        );

        expect(onEvent).not.toHaveBeenCalled();
        snapshot.resolve(supplyConfig(10_000_000n));
        await flushAsync();

        expect(onEvent).toHaveBeenCalledOnce();
        expect(onEvent).toHaveBeenCalledWith({
            updates: [{ zippedAssetId: 1001, supply: "20", status: "available" }],
        });
    });

    it("retains a keyed supply update through more than 200 unrelated buffered batches", async () => {
        const snapshot = deferred<Record<string, unknown>>();
        const realtime = realtimeClientStub();
        const onEvent = vi.fn();
        const service = new ZipperService(
            { publicApi: unaryTransport(() => snapshot.promise).transport },
            realtime.realtime,
            testScales,
        );

        service.subscribeZippedAssetSupply({ onEvent });
        realtime.params?.onConnected?.();
        realtime.params?.onPublication(
            create(Proto.ZippedAssetSupplyBatchSchema, {
                updates: [{ zippedAssetId: 1001, supplyQ: 10_000_000n, status: AVAILABLE }],
            }),
        );
        for (let index = 1; index <= 200; index++) {
            realtime.params?.onPublication(
                create(Proto.ZippedAssetSupplyBatchSchema, {
                    updates: [{ zippedAssetId: 1002, supplyQ: BigInt(index), status: AVAILABLE }],
                }),
            );
        }

        snapshot.resolve(supplyConfig(0n));
        await flushAsync();

        expect(onEvent).toHaveBeenCalledOnce();
        expect(onEvent).toHaveBeenCalledWith({
            updates: expect.arrayContaining([
                { zippedAssetId: 1001, supply: "10", status: "available" },
            ]),
        });
    });

    it("refetches the supply snapshot when the channel resubscribes after transport loss", async () => {
        const transport = unaryTransport((_call, index) =>
            supplyConfig(index === 0 ? 10_000_000n : 20_000_000n),
        );
        const realtime = realtimeClientStub();
        const onEvent = vi.fn();
        const onClose = vi.fn();
        const service = new ZipperService(
            { publicApi: transport.transport },
            realtime.realtime,
            testScales,
        );

        service.subscribeZippedAssetSupply({ onEvent, onClose });
        realtime.params?.onConnected?.();
        await flushAsync();
        expect(onEvent).toHaveBeenLastCalledWith({
            updates: [{ zippedAssetId: 1001, supply: "10", status: "available" }],
        });

        realtime.params?.onConnected?.();
        await flushAsync();

        expect(onClose).not.toHaveBeenCalled();
        expect(transport.unary).toHaveBeenCalledTimes(2);
        expect(onEvent).toHaveBeenLastCalledWith({
            updates: [{ zippedAssetId: 1001, supply: "20", status: "available" }],
        });
    });

    it("continues delivering publications when the initial snapshot fails", async () => {
        const snapshot = deferred<Record<string, unknown>>();
        const realtime = realtimeClientStub();
        const onEvent = vi.fn();
        const onError = vi.fn();
        const service = new ZipperService(
            { publicApi: unaryTransport(() => snapshot.promise).transport },
            realtime.realtime,
            testScales,
        );

        const unsubscribe = service.subscribeZippedAssetSupply({ onEvent, onError });
        realtime.params?.onConnected?.();
        snapshot.reject(new Error("snapshot unavailable"));
        await flushAsync();

        realtime.params?.onPublication(
            create(Proto.ZippedAssetSupplyBatchSchema, {
                updates: [{ zippedAssetId: 1001, supplyQ: 20_000_000n, status: AVAILABLE }],
            }),
        );
        await flushAsync();

        expect(onError).toHaveBeenCalledWith(
            expect.objectContaining({
                channel: "public:chain:zipped-asset:supply:proto",
                type: "snapshot",
            }),
        );
        expect(onEvent).toHaveBeenCalledWith({
            updates: [{ zippedAssetId: 1001, supply: "20", status: "available" }],
        });

        unsubscribe();
    });

    it("does not enter live mode when catalog readiness fails", async () => {
        const realtime = realtimeClientStub();
        const onEvent = vi.fn();
        const onError = vi.fn();
        const scales = {
            ...testScales,
            ready: async () => {
                throw new Error("catalog unavailable");
            },
        };
        const service = new ZipperService(
            { publicApi: unaryTransport(supplyConfig(10_000_000n)).transport },
            realtime.realtime,
            scales,
        );

        const unsubscribe = service.subscribeZippedAssetSupply({ onEvent, onError });
        realtime.params?.onConnected?.();
        await flushAsync();
        realtime.params?.onPublication(
            create(Proto.ZippedAssetSupplyBatchSchema, {
                updates: [{ zippedAssetId: 1001, supplyQ: 20_000_000n, status: AVAILABLE }],
            }),
        );

        expect(onError).toHaveBeenCalledWith(
            expect.objectContaining({
                channel: "public:chain:zipped-asset:supply:proto",
                type: "snapshot",
            }),
        );
        expect(onEvent).not.toHaveBeenCalled();
        unsubscribe();
    });

    it("routes malformed supply publications to onError", async () => {
        const realtime = realtimeClientStub();
        const onEvent = vi.fn();
        const onError = vi.fn();
        const service = new ZipperService(
            { publicApi: unaryTransport(supplyConfig(10_000_000n)).transport },
            realtime.realtime,
            testScales,
        );

        service.subscribeZippedAssetSupply({ onEvent, onError });
        realtime.params?.onConnected?.();
        await flushAsync();
        onEvent.mockClear();
        onError.mockClear();
        realtime.params?.onPublication({
            updates: [{ zippedAssetId: 1001, supplyQ: "bad" }],
        } as never);
        await flushAsync();

        expect(onEvent).not.toHaveBeenCalled();
        expect(onError).toHaveBeenCalledWith({
            channel: "public:chain:zipped-asset:supply:proto",
            type: "publication_handler",
            error: expect.objectContaining({ message: expect.any(String) }),
        });
    });

    it("keeps newer snapshot supply over an older buffered update while applying equal-time and newer updates", async () => {
        const snapshot = deferred<Record<string, unknown>>();
        const realtime = realtimeClientStub();
        const onEvent = vi.fn();
        const service = new ZipperService(
            { publicApi: unaryTransport(() => snapshot.promise).transport },
            realtime.realtime,
            testScales,
        );

        const unsubscribe = service.subscribeZippedAssetSupply({ onEvent });
        try {
            realtime.params?.onConnected?.();
            realtime.params?.onPublication(
                create(Proto.ZippedAssetSupplyBatchSchema, {
                    updates: [
                        // Strictly older observation: must not regress snapshot's available 2.5.
                        {
                            zippedAssetId: 1001,
                            supplyQ: 1_300_000n,
                            status: Proto.SupplyStatus.STALE,
                            observedAt: { seconds: 1_700_000_080n, nanos: 0 },
                        },
                        // Equal-time status transition: should apply.
                        {
                            zippedAssetId: 1002,
                            supplyQ: 4_000_000n,
                            status: Proto.SupplyStatus.STALE,
                            observedAt: { seconds: 1_700_000_100n, nanos: 0 },
                        },
                        // Newer observation: should apply.
                        {
                            zippedAssetId: 1003,
                            supplyQ: 9_000_000n,
                            status: AVAILABLE,
                            observedAt: { seconds: 1_700_000_120n, nanos: 0 },
                        },
                    ],
                }),
            );

            snapshot.resolve({
                chains: [],
                assets: [
                    {
                        asset: "USDT",
                        ledgerId: 1,
                        name: "Tether",
                        icon: "",
                        quantityScale: 6,
                        quantityDisplayDecimals: 6,
                        variants: [
                            {
                                zippedAssetId: 1001,
                                chainId: 1,
                                supplyQ: 2_500_000n,
                                supplyStatus: AVAILABLE,
                                supplyObservedAt: { seconds: 1_700_000_100n, nanos: 0 },
                            },
                            {
                                zippedAssetId: 1002,
                                chainId: 2,
                                supplyQ: 4_000_000n,
                                supplyStatus: AVAILABLE,
                                supplyObservedAt: { seconds: 1_700_000_100n, nanos: 0 },
                            },
                            {
                                zippedAssetId: 1003,
                                chainId: 3,
                                supplyQ: 5_000_000n,
                                supplyStatus: AVAILABLE,
                                supplyObservedAt: { seconds: 1_700_000_100n, nanos: 0 },
                            },
                        ],
                        uAssetId: "u-usdt",
                    },
                ],
                contracts: [],
                tsSec: 100n,
            });
            await flushAsync();

            expect(onEvent).toHaveBeenCalledOnce();
            expect(onEvent).toHaveBeenCalledWith({
                updates: [
                    {
                        zippedAssetId: 1001,
                        supply: "2.5",
                        status: "available",
                        observedAt: 1_700_000_100_000,
                    },
                    {
                        zippedAssetId: 1002,
                        supply: "4",
                        status: "stale",
                        observedAt: 1_700_000_100_000,
                    },
                    {
                        zippedAssetId: 1003,
                        supply: "9",
                        status: "available",
                        observedAt: 1_700_000_120_000,
                    },
                ],
            });
        } finally {
            unsubscribe();
        }
    });
});
