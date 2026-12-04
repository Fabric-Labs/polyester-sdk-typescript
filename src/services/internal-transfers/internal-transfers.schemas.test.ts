import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { createCatalogSdkScales } from "../../shared/decimal-surface.js";
import { createTestCatalog } from "../../testing/catalog.js";
import { formatPublicId } from "../../utils/public-id.js";
import { fromU128 } from "../../utils/u128.js";
import { InternalTransferStatus } from "../../gen/transfer/v1/internal_transfer_pb.js";
import {
    createCreateInternalTransferInputSchema,
    createCreateInternalTransferResultSchema,
} from "./internal-transfers.schemas.js";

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

const CreateInternalTransferInputSchema = createCreateInternalTransferInputSchema(testScales());
const CreateInternalTransferResultSchema = createCreateInternalTransferResultSchema();

describe("CreateInternalTransferInputSchema", () => {
    it("converts decimal quantities and destination IDs to proto fields", () => {
        const input = v.parse(CreateInternalTransferInputSchema, {
            account: { subaccountId: formatPublicId("account", 11n) },
            destination: { type: "account", accountId: formatPublicId("account", 22n) },
            assetId: 1,
            quantity: "1.5",
            idempotencyKey: " transfer-1 ",
        });

        expect(input).toEqual({
            subaccountId: 11n,
            destination: { case: "destinationAccountId", value: 22n },
            assetId: 1,
            amountE18: { hi: 0n, lo: 1_500_000_000_000_000_000n },
            idempotencyKey: " transfer-1 ",
        });
    });

    it("converts subaccount destinations to the generated oneof case", () => {
        const input = v.parse(CreateInternalTransferInputSchema, {
            destination: { type: "subaccount", subaccountId: formatPublicId("account", 33n) },
            assetId: 1,
            quantity: "0.000001",
            idempotencyKey: "transfer-2",
        });

        expect(input.destination).toEqual({
            case: "destinationSubaccountId",
            value: 33n,
        });
        expect(input.amountE18).toEqual({ hi: 0n, lo: 1_000_000_000_000n });
        expect(input.subaccountId).toBeUndefined();
    });

    it("encodes an 18-decimal balance exactly, beyond the asset's 6-decimal quantity scale", () => {
        const input = v.parse(CreateInternalTransferInputSchema, {
            destination: { type: "subaccount", subaccountId: formatPublicId("account", 33n) },
            assetId: 1,
            quantity: "1402.539785489031499997",
            idempotencyKey: "transfer-balance",
        });

        expect(fromU128(input.amountE18)).toBe(1_402_539_785_489_031_499_997n);
    });

    it("trims smart account address destinations", () => {
        const input = v.parse(CreateInternalTransferInputSchema, {
            destination: { type: "smartAccountAddress", address: " 0xabc123 " },
            assetId: 1,
            quantity: "1",
            idempotencyKey: "transfer-3",
        });

        expect(input.destination).toEqual({
            case: "destinationSmartAccountAddress",
            value: "0xabc123",
        });
    });

    it("rejects invalid payloads", () => {
        expect(() =>
            v.parse(CreateInternalTransferInputSchema, {
                destination: { type: "account", accountId: "" },
                assetId: 1,
                quantity: "1",
                idempotencyKey: "transfer-4",
            }),
        ).toThrow();
        expect(() =>
            v.parse(CreateInternalTransferInputSchema, {
                assetId: 1,
                quantity: "1",
                idempotencyKey: "transfer-5",
            }),
        ).toThrow();
        expect(() =>
            v.parse(CreateInternalTransferInputSchema, {
                destination: { type: "account", accountId: formatPublicId("account", 22n) },
                assetId: 1,
                quantity: "0",
                idempotencyKey: "transfer-6",
            }),
        ).toThrow(/quantity must be greater than 0/);
        expect(() =>
            v.parse(CreateInternalTransferInputSchema, {
                destination: { type: "account", accountId: formatPublicId("account", 22n) },
                assetId: 1,
                quantity: "1.0000000000000000001",
                idempotencyKey: "transfer-7",
            }),
        ).toThrow(/quantity supports at most 18 decimal places/);
        expect(() =>
            v.parse(CreateInternalTransferInputSchema, {
                destination: { type: "account", accountId: formatPublicId("account", 22n) },
                assetId: 1,
                quantity: "1",
                idempotencyKey: "",
            }),
        ).toThrow();
    });
});

describe("CreateInternalTransferResultSchema", () => {
    it("converts result quantities to decimal strings and normalizes resolved destination IDs", () => {
        const result = v.parse(CreateInternalTransferResultSchema, {
            requestId: "req-1",
            transferId: "transfer-1",
            acceptedAtTsNs: 1_700_000_000_123_456_789n,
            assetId: 1,
            assetCode: "USDC",
            uAssetId: "u-usdc",
            amountE18: { hi: 0n, lo: 1_000_000_000_000_000_000n },
            destination: {
                rootAccountPublicId: formatPublicId("account", 10n),
                subaccountPublicId: formatPublicId("account", 20n),
                smartAccountAddress: "0xabc123",
            },
            status: InternalTransferStatus.ACCEPTED,
            flowId: " flow-1 ",
        });

        expect(result).toEqual({
            requestId: "req-1",
            transferId: "transfer-1",
            acceptedAtUnixMs: 1_700_000_000_123,
            acceptedAtNs: "1700000000123456789",
            assetId: 1,
            assetCode: "USDC",
            uAssetId: "u-usdc",
            quantity: "1",
            destination: {
                rootAccountId: formatPublicId("account", 10n),
                subaccountId: formatPublicId("account", 20n),
                smartAccountAddress: "0xabc123",
            },
            status: "accepted",
            flowId: "flow-1",
        });
    });

    it("labels the backend transfer status", () => {
        const response = {
            requestId: "req-1",
            transferId: "transfer-1",
            acceptedAtTsNs: 1_700_000_000_123_456_789n,
            assetId: 1,
            assetCode: "USDC",
            uAssetId: "u-usdc",
            amountE18: { hi: 0n, lo: 1_000_000_000_000_000_000n },
        };
        const statusOf = (status: number) =>
            v.parse(CreateInternalTransferResultSchema, { ...response, status }).status;

        expect(statusOf(InternalTransferStatus.ACCEPTED)).toBe("accepted");
        expect(statusOf(InternalTransferStatus.REJECTED)).toBe("rejected");
        expect(statusOf(InternalTransferStatus.FAILED)).toBe("failed");
        expect(statusOf(InternalTransferStatus.UNSPECIFIED)).toBe("unspecified");
        expect(statusOf(99)).toBe("unspecified");
    });

    it("rejects empty response identifiers and asset fields", () => {
        const validResponse = {
            requestId: "req-1",
            transferId: "transfer-1",
            acceptedAtTsNs: 1_700_000_000_123_456_789n,
            assetId: 1,
            assetCode: "USDC",
            uAssetId: "u-usdc",
            amountE18: { hi: 0n, lo: 1_000_000_000_000_000_000n },
            status: InternalTransferStatus.ACCEPTED,
        };

        for (const field of ["requestId", "transferId", "assetCode", "uAssetId"] as const) {
            expect(() =>
                v.parse(CreateInternalTransferResultSchema, {
                    ...validResponse,
                    [field]: "",
                }),
            ).toThrow();
        }
    });
});
