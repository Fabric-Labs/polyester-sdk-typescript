import { afterEach, describe, expect, it, vi } from "vitest";
import { create, toBinary } from "@bufbuild/protobuf";
import { getPublicKeyAsync, verifyAsync } from "@noble/ed25519";
import { bytesToHex, recoverMessageAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { POLYESTER_DEVNET_ENVIRONMENT } from "../../environment.js";
import * as Proto from "../../gen/chain/withdraw/v1/withdraw_pb.js";
import {
    OutcomeUnknownError,
    ServiceUnavailableError,
    StepUpRequiredError,
    TimeoutError,
    ValidationError,
    WithdrawDeadlineExpiredError,
} from "../../shared/errors.js";
import { AUTH_STEP_UP_HEADER_NAME } from "../../shared/request-options.js";
import { createCatalogSdkScales } from "../../shared/decimal-surface.js";
import { createTestCatalog } from "../../testing/catalog.js";

const catalogTradingGatewayAddress = "0xD3fecf5D39131e23b6B0f872cA0a21c8A5a30932" as const;
import {
    subaccountResolverStub,
    unaryTransport,
    unaryTransportByMethod,
} from "../../testing/service-harness.js";
import { formatPublicId } from "../../utils/public-id.js";
import { toU128 } from "../../utils/u128.js";
import { TradingWithdrawsService, type TradingWithdrawWalletSigner } from "./trading-withdraws.js";

const signingConfig = {
    chainId: POLYESTER_DEVNET_ENVIRONMENT.chain.id,
    tradingGatewayAddress: POLYESTER_DEVNET_ENVIRONMENT.contracts.tradingGatewayAddress,
};

const validWalletSignature = `0x${"11".repeat(64)}1b` as const;

const apiKeySecret = new Uint8Array(32).fill(7);
const apiKeyAuth = {
    kind: "api-key-ed25519",
    getKeyId: () => "key-1",
    getSecretKey: () => apiKeySecret,
} as const;

const usdc = {
    symbol: "USDC",
    ledgerId: 1,
    name: "USD Coin",
    quantityDisplayDecimals: 2,
    quantityScale: 6,
};

function testScales() {
    const catalog = createTestCatalog({ assets: [usdc] });
    return createCatalogSdkScales(() => catalog);
}

describe("TradingWithdrawsService", () => {
    it("validates an external destination and forwards request options", async () => {
        const controller = new AbortController();
        const transport = unaryTransportByMethod({
            validateWithdrawDestination: {
                valid: true,
                code: Proto.WithdrawDestinationValidationCode.VALID,
                message: "Destination is valid.",
                canonicalDestinationAddress: "0xabc123",
            },
        });
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            undefined,
            signingConfig,
            testScales(),
        );

        await expect(
            service.validateDestination(
                {
                    destinationChainId: 10_009,
                    destinationAddress: " rAddress:123 ",
                },
                { signal: controller.signal },
            ),
        ).resolves.toEqual({
            valid: true,
            code: "valid",
            message: "Destination is valid.",
            canonicalDestinationAddress: "0xabc123",
        });

        const captured = transport.lastCall();
        expect(captured?.method.localName).toBe("validateWithdrawDestination");
        expect(captured?.message).toEqual({
            destinationChainId: 10_009n,
            destinationAddress: "rAddress:123",
        });
        expect(captured?.signal).toBe(controller.signal);
    });

    it("reads smart account wallet balances and unreadable assets for the resolved account", async () => {
        const transport = unaryTransportByMethod({
            getWalletBalances: {
                smartAccountAddress: "0xwallet",
                balances: [
                    {
                        zippedAssetId: 12,
                        unifiedAssetId: 1,
                        chainId: 8453,
                        ztokenAddress: "0xztoken",
                        amountE18: toU128(1_500_000_000_000_000_001n),
                    },
                ],
                unavailableAssets: [
                    {
                        zippedAssetId: 13,
                        unifiedAssetId: 2,
                        chainId: 8453,
                        ztokenAddress: "0xother",
                        reason: Proto.WalletAssetUnavailableReason.READ_FAILED,
                    },
                ],
            },
        });
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            { getDefaultSubaccountId: () => formatPublicId("account", 42n) },
            signingConfig,
            testScales(),
        );

        await expect(service.getWalletBalances()).resolves.toEqual({
            smartAccountAddress: "0xwallet",
            balances: [
                {
                    zippedAssetId: 12,
                    unifiedAssetId: 1,
                    chainId: 8453,
                    ztokenAddress: "0xztoken",
                    amount: "1.500000000000000001",
                },
            ],
            unavailableAssets: [
                {
                    zippedAssetId: 13,
                    unifiedAssetId: 2,
                    chainId: 8453,
                    ztokenAddress: "0xother",
                    reason: "read_failed",
                },
            ],
        });
        expect(transport.lastCall()?.message).toEqual({ subaccountId: 42n });

        await service.getWalletBalances({ account: "main" });
        expect(transport.lastCall()?.message).toEqual({});
    });

    it("rejects malformed destination-validation responses", async () => {
        const transport = unaryTransportByMethod({
            validateWithdrawDestination: {
                valid: false,
                code: Proto.WithdrawDestinationValidationCode.VALID,
                message: "Inconsistent response.",
                canonicalDestinationAddress: "",
            },
        });
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            undefined,
            signingConfig,
            testScales(),
        );

        await expect(
            service.validateDestination({
                destinationChainId: 10_009,
                destinationAddress: "rAddress:123",
            }),
        ).rejects.toThrow();
    });

    it("counts a cold catalog wait against timeoutMs and sends only the time left", async () => {
        vi.useFakeTimers();
        try {
            const transport = unaryTransportByMethod({
                createTradingWithdraw: { intentId: "intent-1" },
            });
            const scales = testScales();
            const loadCatalog = (ms: number) => ({
                ...scales,
                ready: () => new Promise<void>((resolve) => setTimeout(resolve, ms)),
            });
            const withdraw = (ms: number) =>
                new TradingWithdrawsService(
                    { authApi: transport.transport },
                    undefined,
                    signingConfig,
                    loadCatalog(ms),
                    undefined,
                    apiKeyAuth,
                ).createToFunding(
                    {
                        assetId: 1,
                        quantity: "100",
                        destinationAddress: "funding",
                        idempotencyKey: "withdraw-deadline",
                    },
                    { timeoutMs: 300 },
                );

            const late = expect(withdraw(700)).rejects.toBeInstanceOf(TimeoutError);
            await vi.advanceTimersByTimeAsync(700);
            await late;
            expect(transport.unary).not.toHaveBeenCalled();

            const onTime = withdraw(100);
            await vi.advanceTimersByTimeAsync(100);
            await expect(onTime).resolves.toEqual({ intentId: "intent-1" });
            expect(transport.lastCall()?.timeoutMs).toBe(200);
        } finally {
            vi.useRealTimers();
        }
    });

    it("builds API-key-signed withdraw requests from decimal quantities and forwards mutation options", async () => {
        const controller = new AbortController();
        const transport = unaryTransportByMethod({
            createTradingWithdraw: { intentId: "intent-1" },
        });
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            undefined,
            signingConfig,
            testScales(),
            undefined,
            apiKeyAuth,
        );

        await expect(
            service.createToFunding(
                {
                    assetId: 1,
                    quantity: "100",
                    destinationAddress: " funding ",
                    idempotencyKey: "withdraw-1",
                },
                { signal: controller.signal, stepUpToken: " fresh-token " },
            ),
        ).resolves.toEqual({ intentId: "intent-1" });

        const captured = transport.lastCall();
        const payload = (captured?.message as { payload?: Proto.TradingWithdrawIntentPayload })
            ?.payload;
        expect(captured?.method.localName).toBe("createTradingWithdraw");
        expect(captured?.signal).toBe(controller.signal);
        expect(new Headers(captured?.headers).get(AUTH_STEP_UP_HEADER_NAME)).toBe("fresh-token");
        const signature = (captured?.message as { payloadSignature?: Uint8Array })
            ?.payloadSignature;
        const signedBytes = toBinary(
            Proto.TradingWithdrawIntentPayloadSchema,
            create(Proto.TradingWithdrawIntentPayloadSchema, payload),
        );
        await expect(
            verifyAsync(signature!, signedBytes, await getPublicKeyAsync(apiKeySecret)),
        ).resolves.toBe(true);
        expect(payload).toMatchObject({
            action: Proto.TradingWithdrawAction.TO_FUNDING,
            assetId: 1,
            destinationChainId: 0n,
            // "100" at the E18 ledger scale (100e18 = 1e20, which overflows lo).
            amountE18: {
                hi: 100_000_000_000_000_000_000n >> 64n,
                lo: 100_000_000_000_000_000_000n & ((1n << 64n) - 1n),
            },
            destinationAddress: "funding",
            idempotencyKey: "withdraw-1",
        });
        expect(payload?.deadlineTsSec).toBeGreaterThanOrEqual(
            BigInt(Math.floor(Date.now() / 1000)),
        );
        expect(payload?.nonce).toBeDefined();
    });

    it("omits subaccountId for root-account wallet withdraws", async () => {
        let message: string | undefined;
        const transport = unaryTransportByMethod({
            createWalletTradingWithdraw: { intentId: "intent-1" },
        });
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            undefined,
            signingConfig,
            testScales(),
        );

        await expect(
            service.createToFunding({
                account: "main",
                assetId: 1,
                quantity: "100",
                destinationAddress: " funding ",
                idempotencyKey: "withdraw-1",
                walletSigner: {
                    signerWallet: "0x1111111111111111111111111111111111111111",
                    accountId: formatPublicId("account", 1n),
                    signMessage: vi.fn(async (value): Promise<`0x${string}`> => {
                        message = value;
                        return validWalletSignature;
                    }),
                },
            }),
        ).resolves.toEqual({ intentId: "intent-1" });

        expect(message).toContain("Action: TO_FUNDING\n");
        expect(message).toContain("Account ID: 1\nTarget Account ID: 1\n");
        expect(message).toContain("Destination Chain ID: 0\n");
        expect(message).toContain("Destination: funding\n");
        expect(message).toContain("Idempotency Key: withdraw-1");

        const captured = transport.lastCall();
        expect(captured?.message).not.toHaveProperty("subaccountId");
    });

    it("prefers catalog trading gateway metadata for wallet messages", async () => {
        let message: string | undefined;
        const transport = unaryTransportByMethod({
            createWalletTradingWithdraw: { intentId: "intent-1" },
        });
        const catalog = createTestCatalog({
            zipper: {
                chains: [],
                assets: [],
                contracts: [
                    {
                        name: "tradingGateway",
                        address: catalogTradingGatewayAddress,
                        type: "trading",
                        description: "",
                        version: 1,
                    },
                ],
                tsMs: 0,
            },
        });
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            undefined,
            signingConfig,
            testScales(),
            catalog,
        );

        await service.createToFunding({
            account: "main",
            assetId: 1,
            quantity: "100",
            idempotencyKey: "withdraw-1",
            walletSigner: {
                signerWallet: "0x1111111111111111111111111111111111111111",
                accountId: formatPublicId("account", 1n),
                signMessage: vi.fn(async (value): Promise<`0x${string}`> => {
                    message = value;
                    return validWalletSignature;
                }),
            },
        });

        expect(message).toContain(
            `Verifying Contract: ${catalogTradingGatewayAddress.toLowerCase()}\n`,
        );
    });

    it("uses environment signing config for wallet messages and wallet requests", async () => {
        let message: string | undefined;
        const transport = unaryTransportByMethod({
            createWalletTradingWithdraw: { intentId: "intent-1" },
        });
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            undefined,
            signingConfig,
            testScales(),
        );

        await expect(
            service.createToFunding({
                account: { subaccountId: formatPublicId("account", 2n) },
                assetId: 1,
                quantity: "100",
                destinationAddress: "funding",
                idempotencyKey: "withdraw-1",
                walletSigner: {
                    signerWallet: " 0x1111111111111111111111111111111111111111 ",
                    accountId: formatPublicId("account", 1n),
                    signMessage: vi.fn(async (value): Promise<`0x${string}`> => {
                        message = value;
                        return validWalletSignature;
                    }),
                },
            }),
        ).resolves.toEqual({ intentId: "intent-1" });

        expect(message).toContain("Environment: polyester\n");
        expect(message).toContain("Signer Wallet: 0x1111111111111111111111111111111111111111\n");
        expect(message).toContain("Target Account ID: 2\n");
        expect(message).toContain("Amount E18: 100000000000000000000\n");
        expect(message).toContain(`Polyester Chain ID: ${POLYESTER_DEVNET_ENVIRONMENT.chain.id}\n`);
        expect(message).toContain(
            `Verifying Contract: ${POLYESTER_DEVNET_ENVIRONMENT.contracts.tradingGatewayAddress.toLowerCase()}\n`,
        );
        const captured = transport.lastCall();
        expect(captured?.method.localName).toBe("createWalletTradingWithdraw");
        expect(captured?.message).toMatchObject({
            subaccountId: 2n,
            signerWallet: "0x1111111111111111111111111111111111111111",
            payloadSignature: new Uint8Array([...Array.from({ length: 64 }, () => 0x11), 0x1b]),
        });
    });

    it("signs the service message with EIP-191 and forwards the recoverable signature", async () => {
        const account = privateKeyToAccount(`0x${"00".repeat(31)}01`);
        let signedMessage: string | undefined;
        const transport = unaryTransportByMethod({
            createWalletTradingWithdraw: { intentId: "intent-1" },
        });
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            undefined,
            signingConfig,
            testScales(),
        );

        await service.createToFunding({
            account: "main",
            assetId: 1,
            quantity: "100",
            destinationAddress: "funding",
            idempotencyKey: "withdraw-1",
            walletSigner: {
                signerWallet: account.address,
                accountId: formatPublicId("account", 1n),
                signMessage: async (message) => {
                    signedMessage = message;
                    return account.signMessage({ message });
                },
            },
        });

        const payloadSignature = (
            transport.lastCall()?.message as {
                payloadSignature?: Uint8Array;
            }
        )?.payloadSignature;
        expect(signedMessage).toBeDefined();
        expect(payloadSignature).toHaveLength(65);
        await expect(
            recoverMessageAddress({
                message: signedMessage!,
                signature: bytesToHex(payloadSignature!),
            }),
        ).resolves.toBe(account.address);
    });

    it("signs one Trading-to-Funding batch and resubmits it unchanged", async () => {
        const account = privateKeyToAccount(
            "0x4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318",
        );
        let signedMessage: string | undefined;
        const transport = unaryTransportByMethod({
            createWalletTradingToFundingBatch: {
                batchId: "twb_1",
                legs: [
                    {
                        legIndex: 0,
                        intentId: "intent-0",
                        assetId: 1,
                        amountE18: toU128(100n * 10n ** 18n),
                        destinationAddress: "",
                    },
                    {
                        legIndex: 1,
                        intentId: "intent-1",
                        assetId: 1,
                        amountE18: toU128(5n * 10n ** 17n),
                        destinationAddress: "0xBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBb",
                    },
                ],
            },
        });
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            undefined,
            signingConfig,
            testScales(),
        );

        const prepared = await service.prepareToFundingBatch({
            account: { subaccountId: formatPublicId("account", 2n) },
            legs: [
                { assetId: 1, quantity: "100" },
                {
                    assetId: 1,
                    quantity: "0.5",
                    destinationAddress: " 0xBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBb ",
                },
            ],
            idempotencyKey: "bulk-1",
            deadline: new Date(1_900_000_000_000),
            walletSigner: {
                signerWallet: account.address,
                accountId: formatPublicId("account", 1n),
                signMessage: async (message) => {
                    signedMessage = message;
                    return account.signMessage({ message });
                },
            },
        });
        await expect(prepared.submit()).resolves.toEqual({
            batchId: "twb_1",
            legs: [
                {
                    legIndex: 0,
                    intentId: "intent-0",
                    assetId: 1,
                    amount: "100",
                    destinationAddress: "",
                },
                {
                    legIndex: 1,
                    intentId: "intent-1",
                    assetId: 1,
                    amount: "0.5",
                    destinationAddress: "0xBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBb",
                },
            ],
        });
        await prepared.submit({ stepUpToken: "step-up" });

        const [first, second] = transport.calls;
        expect(first?.method.name).toBe("CreateWalletTradingToFundingBatch");
        expect(second?.message).toEqual(first?.message);
        expect(new Headers(second?.headers).get(AUTH_STEP_UP_HEADER_NAME)).toBe("step-up");
        const request = first?.message as Proto.CreateWalletTradingToFundingBatchRequest;
        expect(request).toMatchObject({
            subaccountId: 2n,
            deadlineTsSec: 1_900_000_000n,
            idempotencyKey: "bulk-1",
            signerWallet: account.address.toLowerCase(),
            legs: [
                { assetId: 1, amountE18: toU128(100n * 10n ** 18n), destinationAddress: "" },
                {
                    assetId: 1,
                    amountE18: toU128(5n * 10n ** 17n),
                    destinationAddress: "0xBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBb",
                },
            ],
        });
        expect(prepared.deadline).toEqual(new Date(1_900_000_000_000));
        expect(signedMessage).toContain("Target Account ID: 2\n");
        expect(signedMessage).toContain(
            "Leg 2 of 2\nAsset ID: 1\nAmount E18: 500000000000000000\nDestination: 0xBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBb",
        );
        await expect(
            recoverMessageAddress({
                message: signedMessage!,
                signature: bytesToHex(request.payloadSignature),
            }),
        ).resolves.toBe(account.address);
    });

    it("rejects an empty batch or one over 100 legs before signing and accepts 100 legs", async () => {
        const signMessage = vi.fn().mockResolvedValue(`0x${"11".repeat(64)}1b`);
        const transport = unaryTransportByMethod({
            createWalletTradingToFundingBatch: {
                batchId: "batch-100",
                legs: Array.from({ length: 100 }, (_, legIndex) => ({
                    legIndex,
                    intentId: `intent-${legIndex}`,
                    assetId: 1,
                    amountE18: { hi: 0n, lo: 1_000_000_000_000_000_000n },
                    destinationAddress: "",
                })),
            },
        });
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            undefined,
            signingConfig,
            testScales(),
        );
        const walletSigner = {
            signerWallet: "0x1111111111111111111111111111111111111111",
            accountId: formatPublicId("account", 1n),
            signMessage,
        };
        for (const legs of [
            [],
            Array.from({ length: 101 }, () => ({ assetId: 1, quantity: "1" })),
        ]) {
            await expect(
                service.createToFundingBatch({ legs, idempotencyKey: "k", walletSigner }),
            ).rejects.toThrow();
        }
        expect(signMessage).not.toHaveBeenCalled();

        const result = await service.createToFundingBatch({
            legs: Array.from({ length: 100 }, () => ({ assetId: 1, quantity: "1" })),
            idempotencyKey: "k-100",
            walletSigner,
        });
        expect(result.batchId).toBe("batch-100");
        expect(result.legs).toHaveLength(100);
        expect(signMessage).toHaveBeenCalledTimes(1);
    });

    it("builds wallet-signed external-chain withdraw requests", async () => {
        let message: string | undefined;
        const transport = unaryTransportByMethod({
            createWalletTradingWithdraw: { intentId: "intent-external-1" },
        });
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            undefined,
            signingConfig,
            testScales(),
        );

        await expect(
            service.createToExternalChain({
                account: { subaccountId: formatPublicId("account", 2n) },
                assetId: 1,
                quantity: "1.25",
                destinationChainId: 10_009,
                destinationAddress: " rAddress:123 ",
                idempotencyKey: "withdraw-external-1",
                walletSigner: {
                    signerWallet: "0x1111111111111111111111111111111111111111",
                    accountId: formatPublicId("account", 1n),
                    signMessage: vi.fn(async (value): Promise<`0x${string}`> => {
                        message = value;
                        return validWalletSignature;
                    }),
                },
            }),
        ).resolves.toEqual({ intentId: "intent-external-1" });

        expect(message).toContain("Action: TO_EXTERNAL_CHAIN\n");
        expect(message).toContain("Target Account ID: 2\n");
        expect(message).toContain("Destination Chain ID: 10009\n");
        expect(message).toContain("Amount E18: 1250000000000000000\n");
        expect(message).toContain("Destination: rAddress:123\n");
        expect(message).toContain("Idempotency Key: withdraw-external-1");

        const captured = transport.lastCall();
        const payload = (captured?.message as { payload?: Proto.TradingWithdrawIntentPayload })
            ?.payload;
        expect(captured?.method.localName).toBe("createWalletTradingWithdraw");
        expect(payload).toMatchObject({
            action: Proto.TradingWithdrawAction.TO_EXTERNAL_CHAIN,
            assetId: 1,
            destinationChainId: 10_009n,
            destinationAddress: "rAddress:123",
            idempotencyKey: "withdraw-external-1",
        });
    });

    it.each([
        {
            name: "Funding",
            prepare: (
                service: TradingWithdrawsService,
                signMessage: TradingWithdrawWalletSigner["signMessage"],
            ) =>
                service.prepareToFunding({
                    account: "main",
                    assetId: 1,
                    quantity: "10",
                    destinationAddress: "funding",
                    idempotencyKey: "withdraw-funding",
                    walletSigner: {
                        signerWallet: "0x1111111111111111111111111111111111111111",
                        accountId: formatPublicId("account", 1n),
                        signMessage,
                    },
                }),
        },
        {
            name: "external-chain",
            prepare: (
                service: TradingWithdrawsService,
                signMessage: TradingWithdrawWalletSigner["signMessage"],
            ) =>
                service.prepareToExternalChain({
                    account: "main",
                    assetId: 1,
                    quantity: "10",
                    destinationChainId: 10_009,
                    destinationAddress: "rAddress:123",
                    idempotencyKey: "withdraw-external",
                    walletSigner: {
                        signerWallet: "0x1111111111111111111111111111111111111111",
                        accountId: formatPublicId("account", 1n),
                        signMessage,
                    },
                }),
        },
    ])("replays the exact prepared $name wallet request after step-up", async ({ prepare }) => {
        const transport = unaryTransport((_call, index) => {
            if (index === 0) throw new StepUpRequiredError("Fresh verification required.");
            return { intentId: "intent-1" };
        });
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            undefined,
            signingConfig,
            testScales(),
        );
        const signMessage = vi.fn(async (): Promise<`0x${string}`> => validWalletSignature);
        const prepared = await prepare(service, signMessage);

        await expect(prepared.submit()).rejects.toBeInstanceOf(StepUpRequiredError);
        await expect(prepared.submit({ stepUpToken: "fresh-token" })).resolves.toEqual({
            intentId: "intent-1",
        });

        expect(signMessage).toHaveBeenCalledOnce();
        expect(transport.calls).toHaveLength(2);
        expect(transport.calls[1]?.message).toEqual(transport.calls[0]?.message);
        expect(new Headers(transport.calls[0]?.headers).get(AUTH_STEP_UP_HEADER_NAME)).toBeNull();
        expect(new Headers(transport.calls[1]?.headers).get(AUTH_STEP_UP_HEADER_NAME)).toBe(
            "fresh-token",
        );
    });

    describe("deadline", () => {
        afterEach(() => {
            vi.useRealTimers();
        });

        it("builds a five-minute deadline and resends an accepted withdraw unchanged past it", async () => {
            vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-03T12:00:00Z") });
            const transport = unaryTransportByMethod({
                createTradingWithdraw: { intentId: "intent-1" },
            });
            const service = new TradingWithdrawsService(
                { authApi: transport.transport },
                undefined,
                signingConfig,
                testScales(),
                undefined,
                apiKeyAuth,
            );

            const prepared = await service.prepareToFunding({
                assetId: 1,
                quantity: "10",
                destinationAddress: "funding",
                idempotencyKey: "withdraw-deadline",
            });
            const deadlineMs = Date.parse("2026-10-03T12:05:00Z");
            expect(prepared.deadline.getTime()).toBe(deadlineMs);
            expect(prepared.isExpired()).toBe(false);

            await expect(prepared.submit()).resolves.toEqual({ intentId: "intent-1" });
            const payload = (
                transport.lastCall()?.message as { payload?: Proto.TradingWithdrawIntentPayload }
            )?.payload;
            expect(payload?.deadlineTsSec).toBe(BigInt(deadlineMs / 1000));

            vi.setSystemTime(new Date("2026-10-03T12:05:00Z"));
            expect(prepared.isExpired()).toBe(true);
            await expect(prepared.submit({ stepUpToken: "late" })).resolves.toEqual({
                intentId: "intent-1",
            });
            // A new deadline under the same key would be refused as another request.
            expect(transport.calls[1]?.message).toEqual(transport.calls[0]?.message);
        });

        it.each([
            ["a timeout", new TimeoutError("timed out")],
            ["an unavailable service", new ServiceUnavailableError("unavailable")],
            ["an unknown outcome", new OutcomeUnknownError("conflict")],
        ])("resends the identical request past the deadline after %s", async (_case, failure) => {
            vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-03T12:00:00Z") });
            const answers = [
                failure,
                // Refuses this submission only: the first may still have been accepted.
                new StepUpRequiredError("Fresh verification required."),
                new WithdrawDeadlineExpiredError("expired"),
            ];
            const transport = unaryTransport((_call, index) => {
                if (answers[index]) throw answers[index];
                return { intentId: "intent-1" };
            });
            const service = new TradingWithdrawsService(
                { authApi: transport.transport },
                undefined,
                signingConfig,
                testScales(),
                undefined,
                apiKeyAuth,
            );
            const prepared = await service.prepareToFunding({
                assetId: 1,
                quantity: "10",
                destinationAddress: "funding",
                idempotencyKey: "withdraw-unknown",
            });

            await expect(prepared.submit()).rejects.toBe(failure);
            vi.setSystemTime(new Date("2026-10-03T12:07:00Z"));
            await expect(prepared.submit()).rejects.toBeInstanceOf(StepUpRequiredError);
            await expect(prepared.submit()).rejects.toBeInstanceOf(WithdrawDeadlineExpiredError);
            // Expired proves that the key holds no withdrawal, so it is signed again.
            await expect(prepared.submit()).resolves.toEqual({ intentId: "intent-1" });

            const requests = transport.calls.map(
                (call) => call.message as Proto.CreateTradingWithdrawRequest,
            );
            expect(requests[1]).toEqual(requests[0]);
            expect(requests[2]).toEqual(requests[0]);
            expect(requests[3]?.payload?.idempotencyKey).toBe("withdraw-unknown");
            expect(requests[3]?.payload?.deadlineTsSec).toBe(
                BigInt(Date.parse("2026-10-03T12:12:00Z") / 1000),
            );
            expect(requests[3]?.payload?.nonce).not.toEqual(requests[0]?.payload?.nonce);
            expect(requests[3]?.payloadSignature).not.toEqual(requests[0]?.payloadSignature);
        });

        it("exposes the signed deadline so callers can re-prepare a stale withdraw", async () => {
            vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") });
            const transport = unaryTransport(() => ({ intentId: "intent-1" }));
            const service = new TradingWithdrawsService(
                { authApi: transport.transport },
                undefined,
                signingConfig,
                testScales(),
                undefined,
                apiKeyAuth,
            );
            const prepared = await service.prepareToFunding({
                account: "main",
                assetId: 1,
                quantity: "10",
                idempotencyKey: "withdraw-deadline",
            });

            expect(prepared.deadline).toEqual(new Date("2026-01-01T00:05:00Z"));
            expect(prepared.isExpired()).toBe(false);
            await vi.advanceTimersByTimeAsync(3 * 60_000);
            expect(prepared.isExpired()).toBe(false);
            await vi.advanceTimersByTimeAsync(60_000);
            expect(prepared.isExpired()).toBe(true);

            await prepared.submit();
            const request = transport.lastCall()?.message as Proto.CreateTradingWithdrawRequest;
            expect(request.payload?.deadlineTsSec).toBe(BigInt(prepared.deadline.getTime() / 1000));
        });

        it("signs a fresh deadline when a wallet withdraw is resubmitted after a slow step-up", async () => {
            vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-03T10:50:23Z") });
            const transport = unaryTransport((_call, index) => {
                if (index === 0) throw new StepUpRequiredError("Fresh verification required.");
                return { intentId: "intent-1" };
            });
            const service = new TradingWithdrawsService(
                { authApi: transport.transport },
                undefined,
                signingConfig,
                testScales(),
            );
            const signMessage = vi.fn(async (): Promise<`0x${string}`> => validWalletSignature);
            const prepared = await service.prepareToFunding({
                account: "main",
                assetId: 1,
                quantity: "10",
                destinationAddress: "funding",
                idempotencyKey: "withdraw-step-up",
                walletSigner: {
                    signerWallet: "0x1111111111111111111111111111111111111111",
                    accountId: formatPublicId("account", 1n),
                    signMessage,
                },
            });
            await expect(prepared.submit()).rejects.toBeInstanceOf(StepUpRequiredError);

            // MFA takes almost five minutes; the 10:55:23 deadline is under a minute away.
            vi.setSystemTime(new Date("2026-10-03T10:55:19Z"));
            expect(prepared.isExpired()).toBe(true);
            await expect(prepared.submit({ stepUpToken: "fresh-token" })).resolves.toEqual({
                intentId: "intent-1",
            });

            expect(signMessage).toHaveBeenCalledTimes(2);
            const [first, retry] = transport.calls.map(
                (call) => call.message as Proto.CreateWalletTradingWithdrawRequest,
            );
            expect(first?.payload?.deadlineTsSec).toBe(
                BigInt(Date.parse("2026-10-03T10:55:23Z") / 1000),
            );
            expect(retry?.payload?.deadlineTsSec).toBe(
                BigInt(Date.parse("2026-10-03T11:00:19Z") / 1000),
            );
            expect(retry?.payload?.nonce).not.toEqual(first?.payload?.nonce);
            expect(retry?.payload?.idempotencyKey).toBe("withdraw-step-up");
            expect(prepared.deadline).toEqual(new Date("2026-10-03T11:00:19Z"));
            expect(prepared.isExpired()).toBe(false);
        });

        it("signs a caller-supplied deadline", async () => {
            const transport = unaryTransportByMethod({
                createTradingWithdraw: { intentId: "intent-1" },
            });
            const service = new TradingWithdrawsService(
                { authApi: transport.transport },
                undefined,
                signingConfig,
                testScales(),
                undefined,
                apiKeyAuth,
            );
            const deadline = new Date(Date.now() + 15 * 60_000 + 500);

            const prepared = await service.prepareToFunding({
                assetId: 1,
                quantity: "10",
                destinationAddress: "funding",
                idempotencyKey: "withdraw-deadline",
                deadline,
            });
            const deadlineSec = Math.floor(deadline.getTime() / 1000);
            expect(prepared.deadline.getTime()).toBe(deadlineSec * 1000);
            await prepared.submit();
            const payload = (
                transport.lastCall()?.message as { payload?: Proto.TradingWithdrawIntentPayload }
            )?.payload;
            expect(payload?.deadlineTsSec).toBe(BigInt(deadlineSec));
        });
    });

    it("rejects quantities that are invalid, non-positive, or too precise before transport", async () => {
        const transport = unaryTransportByMethod({});
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            undefined,
            signingConfig,
            testScales(),
        );
        const base = {
            assetId: 1,
            idempotencyKey: "withdraw-1",
        };

        await expect(
            service.createToFunding({ ...base, quantity: "not-a-number" }),
        ).rejects.toThrow(/quantity must be a non-negative decimal number/);
        await expect(service.createToFunding({ ...base, quantity: "0" })).rejects.toThrow(
            /quantity must be greater than 0/,
        );
        await expect(
            service.createToFunding({ ...base, quantity: "1.0000000000000000001" }),
        ).rejects.toThrow(/quantity supports at most 18 decimal places/);
        expect(transport.unary).not.toHaveBeenCalled();
    });

    it("refuses a subaccount scope on API-key withdraws instead of dropping it", async () => {
        const transport = unaryTransportByMethod({
            createTradingWithdraw: { intentId: "intent-1" },
        });
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            subaccountResolverStub(formatPublicId("account", 77n)),
            signingConfig,
            testScales(),
            undefined,
            apiKeyAuth,
        );
        const input = {
            assetId: 1,
            quantity: "1",
            idempotencyKey: "withdraw-1",
        };

        await expect(
            service.prepareToFunding({
                ...input,
                account: { subaccountId: formatPublicId("account", 42n) },
            }),
        ).rejects.toThrow(/cannot target a subaccount/);
        await expect(
            service.prepareToExternalChain({
                ...input,
                destinationChainId: 8453,
                destinationAddress: "0x2222222222222222222222222222222222222222",
            }),
        ).rejects.toThrow(/cannot target a subaccount/);
        expect(transport.unary).not.toHaveBeenCalled();

        await expect(service.createToFunding({ ...input, account: "main" })).resolves.toEqual({
            intentId: "intent-1",
        });
    });

    it("rejects requests without either a wallet signer or API-key auth before transport", async () => {
        const transport = unaryTransportByMethod({});
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            undefined,
            signingConfig,
            testScales(),
        );

        await expect(
            service.createToFunding({
                assetId: 1,
                quantity: "100",
                idempotencyKey: "withdraw-1",
            }),
        ).rejects.toThrow("Trading withdraw requires a wallet signer or API-key auth.");
        expect(transport.unary).not.toHaveBeenCalled();
    });

    it.each([
        {
            name: "embedded control in destination",
            destinationAddress: "funding\u0000",
        },
        { name: "line feed in destination", destinationAddress: "funding\nnext" },
        {
            name: "carriage return in destination",
            destinationAddress: "funding\rnext",
        },
        { name: "tab in destination", destinationAddress: "funding\tnext" },
        {
            name: "C1 control in destination",
            destinationAddress: "funding\u0085next",
        },
        {
            name: "unpaired surrogate in destination",
            destinationAddress: "funding\ud800",
        },
        {
            name: "embedded control in idempotency key",
            idempotencyKey: "withdraw\u0001",
        },
        { name: "line feed in idempotency key", idempotencyKey: "withdraw\nnext" },
        {
            name: "carriage return in idempotency key",
            idempotencyKey: "withdraw\rnext",
        },
        { name: "tab in idempotency key", idempotencyKey: "withdraw\tnext" },
        {
            name: "C1 control in idempotency key",
            idempotencyKey: "withdraw\u0085next",
        },
        {
            name: "unpaired surrogate in idempotency key",
            idempotencyKey: "withdraw\ud800",
        },
    ])(
        "rejects a wallet request with $name before signing or transport",
        async ({ name: _, ...input }) => {
            const transport = unaryTransportByMethod({});
            const signMessage = vi.fn(async (): Promise<`0x${string}`> => validWalletSignature);
            const service = new TradingWithdrawsService(
                { authApi: transport.transport },
                undefined,
                signingConfig,
                testScales(),
            );

            await expect(
                service.createToFunding({
                    account: "main",
                    assetId: 1,
                    quantity: "100",
                    destinationAddress: "funding",
                    idempotencyKey: "withdraw-1",
                    ...input,
                    walletSigner: {
                        signerWallet: "0x1111111111111111111111111111111111111111",
                        accountId: formatPublicId("account", 1n),
                        signMessage,
                    },
                }),
            ).rejects.toThrow(/valid UTF-8 without control characters|unpaired Unicode surrogates/);

            expect(signMessage).not.toHaveBeenCalled();
            expect(transport.unary).not.toHaveBeenCalled();
        },
    );

    it.each([
        {
            name: "malformed signer wallet",
            signerWallet: "not-an-address",
            signature: validWalletSignature,
        },
        {
            name: "short signature",
            signerWallet: "0x1111111111111111111111111111111111111111",
            signature: "0x1234",
        },
        {
            name: "signature with invalid recovery id",
            signerWallet: "0x1111111111111111111111111111111111111111",
            signature: `0x${"11".repeat(64)}02`,
        },
    ])("rejects $name before transport", async ({ signerWallet, signature }) => {
        const transport = unaryTransportByMethod({});
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            undefined,
            signingConfig,
            testScales(),
        );

        await expect(
            service.createToFunding({
                account: "main",
                assetId: 1,
                quantity: "100",
                idempotencyKey: "withdraw-1",
                walletSigner: {
                    signerWallet,
                    accountId: formatPublicId("account", 1n),
                    signMessage: vi.fn(
                        async (): Promise<`0x${string}`> => signature as `0x${string}`,
                    ),
                },
            }),
        ).rejects.toThrow();

        expect(transport.unary).not.toHaveBeenCalled();
    });

    it.each(["00", "01", "1b", "1c"])(
        "accepts a 65-byte wallet signature with recovery byte 0x%s",
        async (recoveryByte) => {
            const transport = unaryTransportByMethod({
                createWalletTradingWithdraw: { intentId: "intent-1" },
            });
            const service = new TradingWithdrawsService(
                { authApi: transport.transport },
                undefined,
                signingConfig,
                testScales(),
            );
            const signature = `0x${"11".repeat(64)}${recoveryByte}` as `0x${string}`;

            await expect(
                service.createToFunding({
                    account: "main",
                    assetId: 1,
                    quantity: "100",
                    idempotencyKey: "withdraw-1",
                    walletSigner: {
                        signerWallet: "0x1111111111111111111111111111111111111111",
                        accountId: formatPublicId("account", 1n),
                        signMessage: vi.fn(async (): Promise<`0x${string}`> => signature),
                    },
                }),
            ).resolves.toEqual({ intentId: "intent-1" });

            expect(
                (transport.lastCall()?.message as { payloadSignature?: Uint8Array })
                    ?.payloadSignature,
            ).toEqual(
                new Uint8Array([
                    ...Array.from({ length: 64 }, () => 0x11),
                    Number.parseInt(recoveryByte, 16),
                ]),
            );
        },
    );

    it("rejects malformed backend withdraw responses", async () => {
        const transport = unaryTransportByMethod({
            createTradingWithdraw: { intentId: "" },
        });
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            undefined,
            signingConfig,
            testScales(),
            undefined,
            apiKeyAuth,
        );

        await expect(
            service.createToFunding({
                assetId: 1,
                quantity: "100",
                idempotencyKey: "withdraw-1",
            }),
        ).rejects.toThrow();
    });

    it("rejects idempotency keys with surrounding whitespace before signing or sending", async () => {
        const transport = unaryTransportByMethod({
            createTradingWithdraw: { intentId: "intent-1" },
            createTradingToFundingBatch: { batchId: "batch-1" },
        });
        const signMessage = vi.fn(async (): Promise<`0x${string}`> => validWalletSignature);
        const walletSigner = {
            signerWallet: "0x1111111111111111111111111111111111111111" as const,
            accountId: formatPublicId("account", 1n),
            signMessage,
        };
        const service = new TradingWithdrawsService(
            { authApi: transport.transport },
            undefined,
            signingConfig,
            testScales(),
            undefined,
            apiKeyAuth,
        );

        await expect(
            service.createToFunding({
                assetId: 1,
                quantity: "1",
                idempotencyKey: " withdraw-1 ",
                walletSigner,
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
            service.createToExternalChain({
                assetId: 1,
                quantity: "1",
                destinationChainId: 10_009,
                destinationAddress: "rAddress:123",
                idempotencyKey: " withdraw-2 ",
                walletSigner,
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
            service.createToFundingBatch({
                legs: [{ assetId: 1, quantity: "1" }],
                idempotencyKey: " batch-1 ",
                walletSigner,
            }),
        ).rejects.toBeInstanceOf(ValidationError);

        expect(signMessage).not.toHaveBeenCalled();
        expect(transport.lastCall()).toBeUndefined();
    });
});
