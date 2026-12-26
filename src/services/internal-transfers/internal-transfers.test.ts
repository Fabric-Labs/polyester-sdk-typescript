import { create, toJson } from "@bufbuild/protobuf";
import { runInNewContext } from "node:vm";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";
import { createErrorMappingTransport } from "../../shared/connect-error-mapping.js";
import { PreconditionFailedError, ValidationError } from "../../shared/errors.js";
import { AUTH_STEP_UP_HEADER_NAME } from "../../shared/request-options.js";
import { createCatalogSdkScales } from "../../shared/decimal-surface.js";
import { createTestCatalog } from "../../testing/catalog.js";
import {
    rejectingUnaryTransport,
    subaccountResolverStub,
    unaryTransport,
} from "../../testing/service-harness.js";
import { formatDecimalPublicId, formatPublicId } from "../../utils/public-id.js";
import type { SubaccountResolver } from "../subaccount-resolver.js";
import { hexToBytes } from "@noble/hashes/utils.js";
import { InternalTransfersService } from "./internal-transfers.js";
import { computeInternalTransferBatchRequestHash } from "./internal-transfers.schemas.js";
import { hashInternalTransferBatchProtoLegs } from "./batch-request-hash.js";
import {
    AbandonInternalTransferBatchRequestSchema,
    ErrorCode,
    ErrorDetailSchema,
    GetInternalTransferBatchRequestSchema,
    InternalTransferBatchLegStatus,
    InternalTransferBatchStatus,
    InternalTransferStatus,
} from "../../gen/transfer/v1/internal_transfer_pb.js";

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

const acceptedTransfer = {
    requestId: "req-1",
    transferId: "transfer-1",
    acceptedAtTsNs: 1_700_000_000_123_456_789n,
    assetId: 1,
    assetCode: "USDC",
    uAssetId: "u-usdc",
    amountE18: { hi: 0n, lo: 1_500_000_000_000_000_000n },
    destination: {
        rootAccountId: 10n,
        accountId: 10n,
        smartAccountAddress: "0xabc123",
    },
    status: InternalTransferStatus.ACCEPTED,
    flowId: "flow-1",
};

describe("InternalTransfersService", () => {
    it("converts decimal quantities, resolver defaults, and mutation options", async () => {
        const controller = new AbortController();
        const resolver: SubaccountResolver = {
            getDefaultSubaccountId: () => formatPublicId("account", 11n),
        };
        const transport = unaryTransport(acceptedTransfer);
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            resolver,
            testScales(),
        );

        await expect(
            service.create(
                {
                    destination: { type: "smartAccountAddress", address: " 0xabc123 " },
                    assetId: 1,
                    quantity: "100",
                    idempotencyKey: " transfer-1 ",
                },
                { signal: controller.signal, stepUpToken: " fresh-token " },
            ),
        ).resolves.toEqual({
            requestId: "req-1",
            transferId: "transfer-1",
            acceptedAtUnixMs: 1_700_000_000_123,
            acceptedAtNs: "1700000000123456789",
            assetId: 1,
            assetCode: "USDC",
            uAssetId: "u-usdc",
            quantity: "1.5",
            destination: {
                rootAccountId: formatPublicId("account", 10n),
                subaccountId: undefined,
                smartAccountAddress: "0xabc123",
            },
            status: "accepted",
            flowId: "flow-1",
        });

        const captured = transport.lastCall();
        expect(captured?.method.localName).toBe("createInternalTransfer");
        expect(captured?.signal).toBe(controller.signal);
        expect(new Headers(captured?.headers).get(AUTH_STEP_UP_HEADER_NAME)).toBe("fresh-token");
        expect(captured?.message).toMatchObject({
            subaccountId: 11n,
            destination: {
                case: "destinationSmartAccountAddress",
                value: "0xabc123",
            },
            assetId: 1,
            amountE18: {
                hi: 5n,
                lo: 7_766_279_631_452_241_920n,
            },
            idempotencyKey: " transfer-1 ",
        });
    });

    it("treats explicit main scope as main account and bypasses the resolver", async () => {
        const resolver: SubaccountResolver = {
            getDefaultSubaccountId: () => formatPublicId("account", 11n),
        };
        const transport = unaryTransport(acceptedTransfer);
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            resolver,
            testScales(),
        );

        await service.create({
            account: "main",
            destination: { type: "account", accountId: formatPublicId("account", 22n) },
            assetId: 1,
            quantity: "0.000001",
            idempotencyKey: "transfer-2",
        });

        const captured = transport.lastCall();
        expect(captured?.message).not.toHaveProperty("subaccountId");
        expect((captured?.message as { destination?: unknown })?.destination).toEqual({
            case: "destinationAccountId",
            value: 22n,
        });
        expect(captured?.message).toMatchObject({
            amountE18: { hi: 0n, lo: 1_000_000_000_000n },
        });
    });

    it("rejects quantities that are invalid, non-positive, or too precise", async () => {
        const transport = unaryTransport(acceptedTransfer);
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            undefined,
            testScales(),
        );
        const base = {
            destination: { type: "account", accountId: formatPublicId("account", 22n) } as const,
            assetId: 1,
            idempotencyKey: "transfer-3",
        };

        await expect(service.create({ ...base, quantity: "not-a-number" })).rejects.toThrow(
            /quantity must be a non-negative decimal number/,
        );
        await expect(service.create({ ...base, quantity: "0" })).rejects.toThrow(
            /quantity must be greater than 0/,
        );
        await expect(
            service.create({ ...base, quantity: "1.0000000000000000001" }),
        ).rejects.toThrow(/quantity supports at most 18 decimal places/);
        expect(transport.unary).not.toHaveBeenCalled();
    });

    it("rejects malformed backend create responses", async () => {
        const transport = unaryTransport({
            ...acceptedTransfer,
            requestId: "",
        });
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            undefined,
            testScales(),
        );

        await expect(
            service.create({
                destination: { type: "account", accountId: formatPublicId("account", 22n) },
                assetId: 1,
                quantity: "1",
                idempotencyKey: "transfer-3",
            }),
        ).rejects.toThrow();
    });

    const receipt = {
        requestId: "req-1",
        transferId: "254811058965469215576143367742519946794",
        flowId: "flow-1",
        acceptedAtTsNs: 1_700_000_000_123_456_789n,
    };

    it("reads an accepted transfer by transfer ID in the resolved source account", async () => {
        const resolver: SubaccountResolver = {
            getDefaultSubaccountId: () => formatPublicId("account", 11n),
        };
        const transport = unaryTransport(receipt);
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            resolver,
            testScales(),
        );

        const publicTransferId = formatDecimalPublicId("transfer", receipt.transferId);
        await expect(service.get({ transferId: ` ${publicTransferId} ` })).resolves.toEqual({
            requestId: "req-1",
            transferId: publicTransferId,
            flowId: "flow-1",
            acceptedAtUnixMs: 1_700_000_000_123,
            acceptedAtNs: "1700000000123456789",
        });

        const captured = transport.lastCall();
        expect(captured?.method.localName).toBe("getInternalTransfer");
        expect(captured?.message).toMatchObject({
            subaccountId: 11n,
            identifier: { case: "transferId", value: receipt.transferId },
        });
    });

    it("reads by request ID in the main account", async () => {
        const transport = unaryTransport(receipt);
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            undefined,
            testScales(),
        );

        await service.get({ account: "main", requestId: "req-1" });

        const captured = transport.lastCall();
        expect(captured?.message).not.toHaveProperty("subaccountId");
        expect(captured?.message).toMatchObject({
            identifier: { case: "requestId", value: "req-1" },
        });
    });

    it.each([
        { name: "neither identifier", input: {} },
        {
            name: "both identifiers",
            input: { requestId: "req-1", transferId: formatPublicId("transfer", 1n) },
        },
        { name: "a bare decimal transfer ID", input: { transferId: receipt.transferId } },
        {
            name: "a wrong-kind transfer ID",
            input: { transferId: formatPublicId("order", 1n) },
        },
        { name: "a blank identifier", input: { requestId: " " } },
    ])("rejects $name before calling the server", async ({ input }) => {
        const transport = unaryTransport(receipt);
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            undefined,
            testScales(),
        );

        await expect(service.get(input as never)).rejects.toBeInstanceOf(ValidationError);
        expect(transport.unary).not.toHaveBeenCalled();
    });

    const creditedLeg = {
        legIndex: 0,
        status: InternalTransferBatchLegStatus.LEG_CREDITED,
        transferId: "transfer-1",
        flowId: "flow-1",
        creditedAtTsNs: 1_700_000_000_123_456_789n,
        assetId: 1,
        assetCode: "USDC",
        amountE18: { hi: 0n, lo: 1_500_000_000_000_000_000n },
        destination: acceptedTransfer.destination,
        errorCode: ErrorCode.UNSPECIFIED,
        errorMessage: "",
    };

    it("batches legs with per-leg sources and decodes an accepted batch", async () => {
        const transport = unaryTransport({
            requestId: "batch-1",
            status: InternalTransferBatchStatus.BATCH_ACCEPTED,
            legs: [
                creditedLeg,
                {
                    ...creditedLeg,
                    legIndex: 1,
                    destination: { ...creditedLeg.destination, accountId: 33n },
                },
            ],
        });
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            { getDefaultSubaccountId: () => formatPublicId("account", 11n) },
            testScales(),
        );

        const result = await service.batchCreate(
            {
                legs: [
                    {
                        destination: { type: "account", accountId: formatPublicId("account", 22n) },
                        assetId: 1,
                        quantity: "0.000000000000000001",
                    },
                    {
                        account: "main",
                        destination: {
                            type: "subaccount",
                            subaccountId: formatPublicId("account", 33n),
                        },
                        assetId: 1,
                        quantity: "2",
                    },
                    {
                        account: { subaccountId: formatPublicId("account", 44n) },
                        destination: { type: "smartAccountAddress", address: "0xabc" },
                        assetId: 1,
                        quantity: "3",
                    },
                ],
                idempotencyKey: " batch-key ",
            },
            { stepUpToken: "fresh-token" },
        );

        const captured = transport.lastCall();
        expect(captured?.method.localName).toBe("batchCreateInternalTransfers");
        expect(new Headers(captured?.headers).get(AUTH_STEP_UP_HEADER_NAME)).toBe("fresh-token");
        expect(captured?.message).toMatchObject({
            idempotencyKey: " batch-key ",
            legs: [
                {
                    subaccountId: 11n,
                    destination: { case: "destinationAccountId", value: 22n },
                    amountE18: { hi: 0n, lo: 1n },
                },
                { subaccountId: 0n, destination: { case: "destinationSubaccountId", value: 33n } },
                { subaccountId: 44n, destination: { case: "destinationSmartAccountAddress" } },
            ],
        });
        expect(result).toEqual({
            requestId: "batch-1",
            status: "accepted",
            legs: [
                {
                    legIndex: 0,
                    status: "credited",
                    transferId: "transfer-1",
                    flowId: "flow-1",
                    creditedAtUnixMs: 1_700_000_000_123,
                    creditedAtNs: "1700000000123456789",
                    assetId: 1,
                    assetCode: "USDC",
                    quantity: "1.5",
                    destination: {
                        rootAccountId: formatPublicId("account", 10n),
                        subaccountId: undefined,
                        smartAccountAddress: "0xabc123",
                    },
                    errorCode: undefined,
                    errorMessage: undefined,
                },
                expect.objectContaining({
                    legIndex: 1,
                    destination: {
                        rootAccountId: formatPublicId("account", 10n),
                        subaccountId: formatPublicId("account", 33n),
                        smartAccountAddress: "0xabc123",
                    },
                }),
            ],
        });
    });

    it("decodes a refused batch with the leg that caused it", async () => {
        const transport = unaryTransport({
            requestId: "",
            status: InternalTransferBatchStatus.BATCH_REFUSED,
            legs: [
                {
                    legIndex: 0,
                    status: InternalTransferBatchLegStatus.LEG_NOT_MOVED,
                    assetId: 1,
                    errorCode: ErrorCode.BATCH_TOO_MANY_SOURCES,
                    errorMessage: "too many sources",
                },
                { legIndex: 1, status: InternalTransferBatchLegStatus.LEG_NOT_MOVED, assetId: 1 },
                { legIndex: 2, status: 99, assetId: 1, errorCode: 9_999 },
            ],
        });
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            undefined,
            testScales(),
        );

        const result = await service.batchCreate({
            legs: [
                {
                    destination: { type: "account", accountId: formatPublicId("account", 22n) },
                    assetId: 1,
                    quantity: "1",
                },
            ],
            idempotencyKey: "k",
        });

        expect(result).toMatchObject({ requestId: undefined, status: "refused" });
        expect(result.legs[0]).toMatchObject({
            status: "not_moved",
            creditedAtUnixMs: undefined,
            quantity: undefined,
            errorCode: "BATCH_TOO_MANY_SOURCES",
            errorMessage: "too many sources",
        });
        expect(result.legs[1]).toMatchObject({ status: "not_moved", errorCode: undefined });
        expect(result.legs[2]).toMatchObject({ status: "unspecified", errorCode: "UNSPECIFIED" });
    });

    it("reads a processing batch by its request ID", async () => {
        const transport = unaryTransport({
            requestId: "batch-1",
            status: InternalTransferBatchStatus.BATCH_PROCESSING,
            legs: [
                {
                    ...creditedLeg,
                    status: InternalTransferBatchLegStatus.LEG_PROCESSING,
                    flowId: "",
                    creditedAtTsNs: 0n,
                },
            ],
        });
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            { getDefaultSubaccountId: () => formatPublicId("account", 11n) },
            testScales(),
        );

        const result = await service.getBatch({ requestId: " batch-1 " });

        const captured = transport.lastCall();
        expect(captured?.method.localName).toBe("getInternalTransferBatch");
        expect(captured?.message).toEqual({ requestId: "batch-1" });
        expect(result).toMatchObject({ requestId: "batch-1", status: "processing" });
        expect(result.legs[0]).toMatchObject({
            status: "processing",
            transferId: "transfer-1",
            flowId: undefined,
            creditedAtUnixMs: undefined,
            creditedAtNs: undefined,
        });
    });

    it("reads a batch by the idempotency key sent unchanged", async () => {
        const transport = unaryTransport({
            requestId: "",
            status: InternalTransferBatchStatus.BATCH_REFUSED,
            legs: [],
        });
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            undefined,
            testScales(),
        );

        const result = await service.getBatch({ idempotencyKey: " rebalance-1 " });

        expect(transport.lastCall()?.message).toEqual({ idempotencyKey: " rebalance-1 " });
        expect(result).toMatchObject({ requestId: undefined, status: "refused" });
    });

    it.each([{}, { requestId: "batch-1", idempotencyKey: "k" }, { idempotencyKey: "" }])(
        "rejects batch selector %o before calling the server",
        async (input) => {
            const transport = unaryTransport({});
            const service = new InternalTransfersService(
                { authApi: transport.transport },
                undefined,
                testScales(),
            );

            await expect(service.getBatch(input as never)).rejects.toBeInstanceOf(ValidationError);
            expect(transport.unary).not.toHaveBeenCalled();
        },
    );

    it("rejects a blank batch request ID before calling the server", async () => {
        const transport = unaryTransport({});
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            undefined,
            testScales(),
        );

        await expect(service.getBatch({ requestId: " " })).rejects.toBeInstanceOf(ValidationError);
        expect(transport.unary).not.toHaveBeenCalled();
    });

    it("reads an abandoned batch key by idempotency key", async () => {
        const transport = unaryTransport({
            requestId: "",
            status: InternalTransferBatchStatus.BATCH_ABANDONED,
            legs: [],
        });
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            undefined,
            testScales(),
        );

        await expect(service.getBatch({ idempotencyKey: " abandoned-1 " })).resolves.toEqual({
            requestId: undefined,
            status: "abandoned",
            legs: [],
        });
        expect(transport.lastCall()?.message).toEqual({ idempotencyKey: " abandoned-1 " });
    });

    it("abandons an unused batch idempotency key sent unchanged", async () => {
        const transport = unaryTransport({
            requestId: "",
            status: InternalTransferBatchStatus.BATCH_ABANDONED,
            legs: [],
        });
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            undefined,
            testScales(),
        );

        await expect(service.abandonBatch({ idempotencyKey: " batch-key " })).resolves.toEqual({
            requestId: undefined,
            status: "abandoned",
            legs: [],
        });

        const captured = transport.lastCall();
        expect(captured?.method.localName).toBe("abandonInternalTransferBatch");
        expect(captured?.message).toEqual({ idempotencyKey: " batch-key " });
    });

    it("returns an existing batch outcome when abandoning a submitted key", async () => {
        const transport = unaryTransport({
            requestId: "batch-1",
            status: InternalTransferBatchStatus.BATCH_ACCEPTED,
            legs: [creditedLeg],
        });
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            undefined,
            testScales(),
        );

        await expect(service.abandonBatch({ idempotencyKey: "batch-key" })).resolves.toMatchObject({
            requestId: "batch-1",
            status: "accepted",
            legs: [{ legIndex: 0, status: "credited", transferId: "transfer-1" }],
        });
    });

    it.each([{}, { idempotencyKey: "" }, { idempotencyKey: "k", extra: true }])(
        "rejects abandonBatch input %o before calling the server",
        async (input) => {
            const transport = unaryTransport({});
            const service = new InternalTransfersService(
                { authApi: transport.transport },
                undefined,
                testScales(),
            );

            await expect(service.abandonBatch(input as never)).rejects.toBeInstanceOf(
                ValidationError,
            );
            expect(transport.unary).not.toHaveBeenCalled();
        },
    );

    it("maps IDEMPOTENCY_KEY_ABANDONED on batchCreate to a non-retryable PreconditionFailedError", async () => {
        const error = new ConnectError("key abandoned", Code.FailedPrecondition, undefined, [
            {
                desc: ErrorDetailSchema,
                value: create(ErrorDetailSchema, {
                    code: ErrorCode.IDEMPOTENCY_KEY_ABANDONED,
                }),
            },
        ]);
        const service = new InternalTransfersService(
            { authApi: createErrorMappingTransport(rejectingUnaryTransport(error)) },
            undefined,
            testScales(),
        );

        const rejected = service.batchCreate({
            legs: [
                {
                    destination: { type: "account", accountId: formatPublicId("account", 22n) },
                    assetId: 1,
                    quantity: "1",
                },
            ],
            idempotencyKey: "abandoned-key",
        });

        await expect(rejected).rejects.toBeInstanceOf(PreconditionFailedError);
        await expect(rejected).rejects.toMatchObject({
            retryable: false,
            detail: { service: "internal_transfer", code: "IDEMPOTENCY_KEY_ABANDONED" },
        });
    });

    it.each([
        { name: "no legs", legs: [] },
        {
            name: "more than 500 legs",
            legs: Array.from({ length: 501 }, () => ({
                destination: { type: "account", accountId: formatPublicId("account", 22n) },
                assetId: 1,
                quantity: "1",
            })),
        },
    ])("rejects a batch with $name before calling the server", async ({ legs }) => {
        const transport = unaryTransport({});
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            undefined,
            testScales(),
        );

        await expect(
            service.batchCreate({ legs: legs as never, idempotencyKey: "k" }),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(transport.unary).not.toHaveBeenCalled();
    });

    it("computes internal transfer batch request fingerprints matching the protocol vectors", () => {
        const legA = {
            account: "main" as const,
            destination: { type: "account" as const, accountId: formatPublicId("account", 11n) },
            assetId: 7,
            quantity: "0.000000000000000005",
        };
        const legB = {
            account: { subaccountId: formatPublicId("account", 13n) },
            destination: {
                type: "subaccount" as const,
                subaccountId: formatPublicId("account", 17n),
            },
            assetId: 9,
            // hi = 1, lo = 2 -> (1 << 64) + 2 = 18446744073709551618 in 1e18 units
            quantity: "18.446744073709551618",
        };

        expect(computeInternalTransferBatchRequestHash([legA])).toBe(
            "a267cb0ff036ec695e8d1bb606c98969431486c3608de7fe56732a9017dce79b",
        );
        expect(computeInternalTransferBatchRequestHash([legA, legB])).toBe(
            "dba4f96724d14e5f6e35aaf5e5d8b1e075b0f8321d0f61243326695cc513d9b7",
        );
        expect(computeInternalTransferBatchRequestHash([legB, legA])).toBe(
            "0de1c392103a3806249cdd1c1d412d62c6cfdd990c656015603d02651285f195",
        );

        // Smart-account address normalization: trim Unicode whitespace, lowercase 0x + 40 hex chars,
        // preserve case on other trimmed text, and prefix with UTF-8 byte length.
        const evmLower = computeInternalTransferBatchRequestHash([
            {
                destination: {
                    type: "smartAccountAddress",
                    address: "0xabcdef0123456789abcdef0123456789abcdef01",
                },
                assetId: 1,
                quantity: "1",
            },
        ]);
        expect(evmLower).toBe("465ea790fcc1256c178530c758364d9078508fabacadeff1a18d63a412af4ab1");
        const evmMixedWithUnicodeWs = computeInternalTransferBatchRequestHash([
            {
                destination: {
                    type: "smartAccountAddress",
                    address: "\u0085\u00A00xABCDEF0123456789abcdef0123456789ABCDEF01\u3000",
                },
                assetId: 1,
                quantity: "1",
            },
        ]);
        expect(evmMixedWithUnicodeWs).toBe(evmLower);

        // Multi-byte UTF-8 address ("café" is 5 UTF-8 bytes, 4 UTF-16 code units).
        expect(
            computeInternalTransferBatchRequestHash([
                {
                    destination: { type: "smartAccountAddress", address: "caf\u00e9" },
                    assetId: 1,
                    quantity: "1",
                },
            ]),
        ).toBe("0630f03833f05753bc861c4e77a0bf972f06a6a8058626a334c5e040a9cf8f9c");

        const nonEvmUpper = computeInternalTransferBatchRequestHash([
            {
                destination: { type: "smartAccountAddress", address: " \u00A0NotAnEvmAddress\t" },
                assetId: 1,
                quantity: "1",
            },
        ]);
        const nonEvmLower = computeInternalTransferBatchRequestHash([
            {
                destination: { type: "smartAccountAddress", address: "notanevmaddress" },
                assetId: 1,
                quantity: "1",
            },
        ]);
        expect(nonEvmUpper).not.toBe(nonEvmLower);

        // Unset destination contributes tag 0 only.
        expect(hashInternalTransferBatchProtoLegs([{ assetId: 1 }])).toBe(
            "e265c763d74a5b62e434738f08bff48179fb35232e0bb185c01439b7495f2462",
        );
    });

    it("captures omitted leg accounts before awaiting catalog readiness so batchCreate matches hashBatchRequest", async () => {
        let activeSubaccount = formatPublicId("account", 13n);
        let releaseCatalog!: () => void;
        const catalogReady = new Promise<void>((resolve) => {
            releaseCatalog = resolve;
        });
        const baseScales = testScales();
        const scales = {
            ...baseScales,
            ready: () => catalogReady,
        };
        const resolver: SubaccountResolver = {
            getDefaultSubaccountId: () => activeSubaccount,
        };
        const transport = unaryTransport({
            requestId: "batch-1",
            status: InternalTransferBatchStatus.BATCH_ACCEPTED,
            legs: [],
        });
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            resolver,
            scales,
        );

        const batchInput = {
            idempotencyKey: "batch-race-1",
            legs: [
                {
                    destination: {
                        type: "subaccount" as const,
                        subaccountId: formatPublicId("account", 17n),
                    },
                    assetId: 9,
                    quantity: "18.446744073709551618",
                },
            ],
        };
        const hash = service.hashBatchRequest(batchInput);
        const pending = service.batchCreate(batchInput);
        // Switch active subaccount while catalog readiness is still pending.
        activeSubaccount = formatPublicId("account", 99n);
        releaseCatalog();
        await pending;

        const sent = transport.lastCall()?.message as {
            legs: Array<{
                subaccountId: bigint;
                destination: { case: "destinationSubaccountId"; value: bigint };
                assetId: number;
                amountE18: { hi: bigint; lo: bigint };
            }>;
        };
        expect(sent.legs[0]?.subaccountId).toBe(13n);
        expect(hashInternalTransferBatchProtoLegs(sent.legs)).toBe(hash);

        // Also verify create() captures its account scope before awaiting catalog readiness.
        let releaseCreateCatalog!: () => void;
        const createCatalogReady = new Promise<void>((resolve) => {
            releaseCreateCatalog = resolve;
        });
        activeSubaccount = formatPublicId("account", 13n);
        const createTransport = unaryTransport(acceptedTransfer);
        const createService = new InternalTransfersService(
            { authApi: createTransport.transport },
            resolver,
            { ...baseScales, ready: () => createCatalogReady },
        );
        const pendingCreate = createService.create({
            destination: { type: "account", accountId: formatPublicId("account", 22n) },
            assetId: 1,
            quantity: "1",
            idempotencyKey: "single-race-1",
        });
        activeSubaccount = formatPublicId("account", 99n);
        releaseCreateCatalog();
        await pendingCreate;
        expect(createTransport.lastCall()?.message).toMatchObject({ subaccountId: 13n });
    });

    it("normalizes cross-realm Uint8Array hashes for protobuf JSON serialization and decodes cross-realm responses", async () => {
        const crossRealmBytes = runInNewContext("new Uint8Array(32).fill(0xab)") as Uint8Array;
        expect(crossRealmBytes instanceof Uint8Array).toBe(false);
        const expectedHex = "ab".repeat(32);

        const transport = unaryTransport({
            requestId: "batch-1",
            status: InternalTransferBatchStatus.BATCH_ACCEPTED,
            legs: [],
            requestHash: crossRealmBytes,
        });
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            undefined,
            testScales(),
        );

        const got = await service.getBatch({
            idempotencyKey: "batch-key",
            expectedRequestHash: crossRealmBytes,
        });
        const getMsg = transport.lastCall()?.message as {
            idempotencyKey: string;
            expectedRequestHash: Uint8Array;
        };
        expect(getMsg.expectedRequestHash instanceof Uint8Array).toBe(true);
        expect(() =>
            toJson(
                GetInternalTransferBatchRequestSchema,
                create(GetInternalTransferBatchRequestSchema, getMsg),
            ),
        ).not.toThrow();
        expect(got.requestHash).toBe(expectedHex);

        await service.abandonBatch({
            idempotencyKey: "batch-key",
            expectedRequestHash: crossRealmBytes,
        });
        const abandonMsg = transport.lastCall()?.message as {
            idempotencyKey: string;
            expectedRequestHash: Uint8Array;
        };
        expect(abandonMsg.expectedRequestHash instanceof Uint8Array).toBe(true);
        expect(() =>
            toJson(
                AbandonInternalTransferBatchRequestSchema,
                create(AbandonInternalTransferBatchRequestSchema, abandonMsg),
            ),
        ).not.toThrow();
    });

    it("resolves omitted leg accounts in hashBatchRequest and sends/decodes requestHash", async () => {
        const expectedHex = "dba4f96724d14e5f6e35aaf5e5d8b1e075b0f8321d0f61243326695cc513d9b7";
        const expectedBytes = hexToBytes(expectedHex);
        const resolver = subaccountResolverStub(formatPublicId("account", 13n));
        const transport = unaryTransport({
            requestId: "batch-1",
            status: InternalTransferBatchStatus.BATCH_ACCEPTED,
            legs: [],
            requestHash: expectedBytes,
        });
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            resolver,
            testScales(),
        );

        const hash = service.hashBatchRequest({
            legs: [
                {
                    account: "main",
                    destination: { type: "account", accountId: formatPublicId("account", 11n) },
                    assetId: 7,
                    quantity: "0.000000000000000005",
                },
                {
                    // Omitted account resolves through the active subaccount (13).
                    destination: {
                        type: "subaccount",
                        subaccountId: formatPublicId("account", 17n),
                    },
                    assetId: 9,
                    quantity: "18.446744073709551618",
                },
            ],
        });
        expect(hash).toBe(expectedHex);

        const got = await service.getBatch({
            idempotencyKey: "batch-key",
            expectedRequestHash: hash,
        });
        expect(transport.lastCall()?.message).toEqual({
            idempotencyKey: "batch-key",
            expectedRequestHash: expectedBytes,
        });
        expect(got.requestHash).toBe(expectedHex);

        await service.abandonBatch({
            idempotencyKey: "batch-key",
            expectedRequestHash: expectedBytes,
        });
        expect(transport.lastCall()?.message).toEqual({
            idempotencyKey: "batch-key",
            expectedRequestHash: expectedBytes,
        });

        await expect(
            service.getBatch({
                requestId: "batch-1",
                expectedRequestHash: hash,
            } as never),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
            service.getBatch({ idempotencyKey: "batch-key", expectedRequestHash: "abcd" }),
        ).rejects.toThrow(
            "expectedRequestHash must be a 32-byte Uint8Array or 64-character hex string.",
        );
        await expect(
            service.abandonBatch({
                idempotencyKey: "batch-key",
                expectedRequestHash: new Uint8Array(16),
            }),
        ).rejects.toBeInstanceOf(ValidationError);
    });

    it("maps BATCH_REQUEST_HASH_MISMATCH to a non-retryable PreconditionFailedError", async () => {
        const error = new ConnectError("hash mismatch", Code.FailedPrecondition, undefined, [
            {
                desc: ErrorDetailSchema,
                value: create(ErrorDetailSchema, {
                    code: ErrorCode.BATCH_REQUEST_HASH_MISMATCH,
                }),
            },
        ]);
        const service = new InternalTransfersService(
            { authApi: createErrorMappingTransport(rejectingUnaryTransport(error)) },
            undefined,
            testScales(),
        );

        const rejected = service.getBatch({
            idempotencyKey: "batch-key",
            expectedRequestHash: "a267cb0ff036ec695e8d1bb606c98969431486c3608de7fe56732a9017dce79b",
        });
        await expect(rejected).rejects.toBeInstanceOf(PreconditionFailedError);
        await expect(rejected).rejects.toMatchObject({
            retryable: false,
            detail: { service: "internal_transfer", code: "BATCH_REQUEST_HASH_MISMATCH" },
        });
    });

    it("rejects idempotency keys with unpaired surrogates before sending, while keeping valid Unicode", async () => {
        const transport = unaryTransport(acceptedTransfer);
        const service = new InternalTransfersService(
            { authApi: transport.transport },
            undefined,
            testScales(),
        );
        const destination = {
            type: "subaccount",
            subaccountId: formatPublicId("account", 22n),
        } as const;

        for (const badKey of ["qa-ts-1-\ud800", "qa-ts-1-\udfff", "qa-ts-1-\udc00\ud800"]) {
            await expect(
                service.create({
                    assetId: 1,
                    quantity: "0.01",
                    idempotencyKey: badKey,
                    destination,
                }),
            ).rejects.toBeInstanceOf(ValidationError);

            await expect(
                service.batchCreate({
                    idempotencyKey: badKey,
                    legs: [{ assetId: 1, quantity: "0.01", destination }],
                }),
            ).rejects.toBeInstanceOf(ValidationError);

            await expect(service.getBatch({ idempotencyKey: badKey })).rejects.toBeInstanceOf(
                ValidationError,
            );

            await expect(service.abandonBatch({ idempotencyKey: badKey })).rejects.toBeInstanceOf(
                ValidationError,
            );
        }

        expect(transport.calls).toHaveLength(0);

        for (const goodKey of ["qa-ts-1-\ufffd", "qa-ts-1-\ud83d\ude00"]) {
            await service.create({
                assetId: 1,
                quantity: "0.01",
                idempotencyKey: goodKey,
                destination,
            });
            expect(transport.lastCall()?.message).toMatchObject({ idempotencyKey: goodKey });
        }
        expect(transport.calls).toHaveLength(2);
    });
});
