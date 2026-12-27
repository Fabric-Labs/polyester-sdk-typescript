import { describe, expect, it } from "vitest";
import * as v from "valibot";
import * as Proto from "../../gen/ledger/read/v1/ledger_read_pb.js";
import { TransferCode } from "../../gen/ledger/v1/catalog_pb.js";
import { formatPublicId } from "../../utils/public-id.js";
import {
    LedgerTransferSchema,
    LedgerTransferSideSchema,
    ListTransfersInputSchema,
} from "./transfers.schemas.js";

const onePointFiveE18 = 1_500_000_000_000_000_000n;
const twoPointFiveE18 = 2_500_000_000_000_000_000n;

const baseTransfer = {
    assetId: 1,
    isDebit: false,
    transferCode: 1030,
    accountCode: 301,
};

describe("LedgerTransferSchema", () => {
    it("converts a zero balanceAfter to a decimal string", () => {
        const transfer = v.parse(LedgerTransferSchema, {
            ...baseTransfer,
            amountE18: { hi: 0n, lo: onePointFiveE18 },
            balanceAfterE18: { hi: 0n, lo: 0n },
            tsUs: 0n,
        });

        expect(transfer.amount).toBe("1.5");
        expect(transfer.balanceAfter).toBe("0");
    });

    it("omits balanceAfter when the backend does not provide it", () => {
        const transfer = v.parse(LedgerTransferSchema, {
            ...baseTransfer,
            amountE18: { hi: 0n, lo: onePointFiveE18 },
            tsUs: 0n,
        });

        expect(transfer.balanceAfter).toBeUndefined();
    });

    it("converts non-zero balanceAfter to a decimal string", () => {
        const transfer = v.parse(LedgerTransferSchema, {
            ...baseTransfer,
            amountE18: { hi: 0n, lo: onePointFiveE18 },
            balanceAfterE18: { hi: 0n, lo: twoPointFiveE18 },
            tsUs: 0n,
        });

        expect(transfer.balanceAfter).toBe("2.5");
    });

    it("preserves link ids beyond Number's safe integer range", () => {
        const transfer = v.parse(LedgerTransferSchema, {
            ...baseTransfer,
            linkId: 9_007_199_254_740_993n,
            tsUs: 0n,
        });

        expect(transfer.linkId).toBe("9007199254740993");
    });

    it("preserves unknown asset ids using the catalog fallback path", () => {
        const transfer = v.parse(LedgerTransferSchema, {
            ...baseTransfer,
            assetId: 404,
            amountE18: { hi: 0n, lo: onePointFiveE18 },
            tsUs: 0n,
        });

        expect(transfer).toMatchObject({
            assetId: 404,
            amount: "1.5",
        });
    });

    it("converts microsecond cluster timestamps to millisecond precision", () => {
        const transfer = v.parse(LedgerTransferSchema, {
            ...baseTransfer,
            tsUs: 1_781_190_257_836_112n,
        });

        expect(transfer.timestamp).toBe(1_781_190_257_836);
    });

    it("converts microsecond wire timestamps to millisecond precision", () => {
        const transfer = v.parse(LedgerTransferSchema, {
            ...baseTransfer,
            tsUs: 1_700_000_000_123_456n,
        });

        expect(transfer.timestamp).toBe(1_700_000_000_123);
    });

    it("accepts numeric websocket timestamps and normalizes them to milliseconds", () => {
        const transfer = v.parse(LedgerTransferSchema, {
            ...baseTransfer,
            tsUs: 1_700_000_000_123_456,
        });

        expect(transfer.timestamp).toBe(1_700_000_000_123);
    });

    it("accepts decimal string wire timestamps", () => {
        const transfer = v.parse(LedgerTransferSchema, {
            ...baseTransfer,
            tsUs: "1700000000123456789",
        });

        expect(transfer.timestamp).toBe(1_700_000_000_123);
    });

    it("converts large bigint timestamps without coercing the raw value to number first", () => {
        const transfer = v.parse(LedgerTransferSchema, {
            ...baseTransfer,
            tsUs: 9_223_372_036_854_775_807n,
        });

        expect(transfer.timestamp).toBe(9_223_372_036_854);
    });

    it("preserves zero timestamps", () => {
        const transfer = v.parse(LedgerTransferSchema, {
            ...baseTransfer,
            tsUs: 0n,
        });

        expect(transfer.timestamp).toBe(0);
    });

    it("maps transfer display sides", () => {
        const transfer = v.parse(LedgerTransferSchema, {
            ...baseTransfer,
            tsUs: 0n,
            source: {
                kind: Proto.TransferSideKind.TRADING_ACCOUNT,
                accountId: 11n,
                address: "0x1111111111111111111111111111111111111111",
            },
            destination: {
                kind: Proto.TransferSideKind.EXTERNAL_ADDRESS,
                address: "",
                chainId: 8453,
            },
        });

        expect(transfer.source).toEqual({
            kind: "trading_account",
            accountId: formatPublicId("account", 11n),
            address: "0x1111111111111111111111111111111111111111",
        });
        expect(transfer.destination).toEqual({
            kind: "external_address",
            accountId: undefined,
            address: "",
            chainId: 8453,
        });
    });

    it("exposes an unspecified display side without dropping the transfer", () => {
        const transfer = v.parse(LedgerTransferSchema, {
            ...baseTransfer,
            amountE18: { hi: 0n, lo: onePointFiveE18 },
            tsUs: 0n,
            source: {
                kind: Proto.TransferSideKind.TRANSFER_SIDE_KIND_UNSPECIFIED,
            },
            destination: {
                kind: Proto.TransferSideKind.TRADING_ACCOUNT,
                accountId: 11n,
            },
        });

        expect(transfer).toMatchObject({
            assetId: 1,
            amount: "1.5",
            type: "internal_transfer",
            accountCode: "trading",
            timestamp: 0,
            source: {
                kind: "unspecified",
            },
            destination: {
                kind: "trading_account",
                accountId: formatPublicId("account", 11n),
            },
        });
        expect(transfer.source?.address).toBe("");
    });

    it("maps an unspecified standalone display side", () => {
        expect(
            v.parse(LedgerTransferSideSchema, {
                kind: Proto.TransferSideKind.TRANSFER_SIDE_KIND_UNSPECIFIED,
            }),
        ).toEqual({
            kind: "unspecified",
            accountId: undefined,
            address: "",
        });
    });

    it("rejects transfers without a timestamp", () => {
        expect(() => v.parse(LedgerTransferSchema, baseTransfer)).toThrow();
    });

    it("decodes retained trading-withdraw request fees", () => {
        const transfer = v.parse(LedgerTransferSchema, {
            ...baseTransfer,
            transferCode: TransferCode.TRADING_WITHDRAW_REQUEST_FEE,
            tsUs: 0n,
        });

        expect(transfer.type).toBe("trading_withdraw_request_fee");
    });

    it.each([
        [TransferCode.TRADING_WITHDRAW_FEE_LEG, "trading_withdraw_fee_leg"],
        [TransferCode.QUICKSWAP_POLYESTER_FEE, "quickswap_polyester_fee"],
        [TransferCode.QUICKSWAP_BROKER_FEE, "quickswap_broker_fee"],
        [TransferCode.QUICKSWAP_AFFILIATE_FEE, "quickswap_affiliate_fee"],
        [TransferCode.FEE_SWEEP, "fee_sweep"],
        [TransferCode.FEE_REFILL, "fee_refill"],
        [TransferCode.SYSTEM_ADJUSTMENT, "system_adjustment"],
        [TransferCode.WITHDRAW_FAILED, "withdraw_failed"],
        [TransferCode.INTERNAL_BATCH, "internal_batch"],
        [TransferCode.LENDING_BORROW, "lending_borrow"],
        [TransferCode.LENDING_SUPPLY, "lending_supply"],
        [TransferCode.LENDING_WITHDRAW, "lending_withdraw"],
        [TransferCode.LENDING_REPAY, "lending_repay"],
        [TransferCode.LENDING_LIQUIDATION_PURCHASE, "lending_liquidation_purchase"],
        [TransferCode.LENDING_LIQUIDATION_PENALTY, "lending_liquidation_penalty"],
        [TransferCode.LENDING_BACKSTOP_RELEASE, "lending_backstop_release"],
        [TransferCode.LENDING_TREASURY_RESERVE_CREDIT, "lending_treasury_reserve_credit"],
        [TransferCode.LENDING_REVENUE_SWEEP, "lending_revenue_sweep"],
        [TransferCode.LENDING_EMERGENCY_FUND_CREDIT, "lending_emergency_fund_credit"],
        [TransferCode.LENDING_CREDIT_LINE_DRAW, "lending_credit_line_draw"],
        [TransferCode.LENDING_YIELD_RESERVE_CREDIT, "lending_yield_reserve_credit"],
        [TransferCode.LENDING_CREDIT_LINE_RECOVERY, "lending_credit_line_recovery"],
        [TransferCode.LENDING_YIELD_RESERVE_RETURN, "lending_yield_reserve_return"],
        [TransferCode.LENDING_TAKEOVER_COLLATERAL, "lending_takeover_collateral"],
    ])("decodes transfer code %i as %s", (transferCode, type) => {
        const transfer = v.parse(LedgerTransferSchema, { ...baseTransfer, transferCode, tsUs: 0n });

        expect(transfer.type).toBe(type);
    });

    it("keeps the number of transfer codes this build does not name", () => {
        // 65000 and 65001 are synthetic: no backend defines them.
        const types = [
            65000,
            TransferCode.TRANSFER_CODE_UNSPECIFIED,
            65001,
            TransferCode.DEPOSIT,
        ].map(
            (transferCode) =>
                v.parse(LedgerTransferSchema, { ...baseTransfer, transferCode, tsUs: 0n }).type,
        );

        expect(types).toEqual(["code_65000", "unspecified", "code_65001", "deposit"]);
    });

    it("keeps the direction of system adjustments", () => {
        const seedingCredit = v.parse(LedgerTransferSchema, {
            ...baseTransfer,
            transferCode: TransferCode.SYSTEM_ADJUSTMENT,
            isDebit: false,
            amountE18: { hi: 0n, lo: onePointFiveE18 },
            source: { kind: Proto.TransferSideKind.SYSTEM_ACCOUNT },
            tsUs: 0n,
        });
        const debitCorrection = v.parse(LedgerTransferSchema, {
            ...baseTransfer,
            transferCode: TransferCode.SYSTEM_ADJUSTMENT,
            isDebit: true,
            amountE18: { hi: 0n, lo: onePointFiveE18 },
            destination: { kind: Proto.TransferSideKind.SYSTEM_ACCOUNT },
            tsUs: 0n,
        });

        expect(seedingCredit).toMatchObject({
            type: "system_adjustment",
            isDebit: false,
            amount: "1.5",
            source: { kind: "system_account" },
        });
        expect(debitCorrection).toMatchObject({
            type: "system_adjustment",
            isDebit: true,
            amount: "1.5",
            destination: { kind: "system_account" },
        });
    });
});

describe("ListTransfersInputSchema", () => {
    it("rejects a page limit outside 1-1000", () => {
        expect(v.parse(ListTransfersInputSchema, { limit: 1000 }).limit).toBe(1000);
        for (const limit of [-1, 0, 2.5, 1001]) {
            expect(() => v.parse(ListTransfersInputSchema, { limit })).toThrow();
        }
    });

    it("applies defaults and converts IDs and page tokens to proto fields", () => {
        const input = v.parse(ListTransfersInputSchema, {
            account: { subaccountId: formatPublicId("account", 11n) },
            pageToken: "cursor-1",
            timestampMin: 1_700_000_000_123,
            timestampMax: 1_700_000_001_123,
            transferCode: "internal_transfer",
        });

        expect(input).toEqual({
            subaccountId: 11n,
            ledger: 0,
            reversed: false,
            tsMinUs: 1_700_000_000_123_000n,
            tsMaxUs: 1_700_000_001_123_999n,
            transferCode: 1030,
            pageToken: "cursor-1",
        });
    });

    it("includes the whole upper millisecond, within the server's 31-day range", () => {
        const at = 1_798_027_998_204;
        const bounds = (timestampMin: number, timestampMax: number) => {
            const { tsMinUs, tsMaxUs } = v.parse(ListTransfersInputSchema, {
                timestampMin,
                timestampMax,
            });
            return { tsMinUs, tsMaxUs };
        };

        expect(bounds(at, at)).toEqual({
            tsMinUs: 1_798_027_998_204_000n,
            tsMaxUs: 1_798_027_998_204_999n,
        });
        // No lower bound, no range limit.
        expect(bounds(0, at).tsMaxUs).toBe(1_798_027_998_204_999n);

        const days31 = 31 * 86_400_000;
        const range = (ms: number) => {
            const { tsMinUs = 0n, tsMaxUs = 0n } = bounds(at - ms, at);
            return tsMaxUs - tsMinUs;
        };
        expect(range(days31 - 1)).toBe(BigInt(days31) * 1_000n - 1n);
        expect(range(days31)).toBe(BigInt(days31) * 1_000n);
        // Too long either way: left for the server to refuse.
        expect(range(days31 + 1)).toBe(BigInt(days31 + 1) * 1_000n + 999n);
    });

    it("passes microsecond bounds through unchanged and rejects mixing them with millisecond bounds", () => {
        // Consecutive 31-day windows: each ends one microsecond before the next starts.
        const start = 1_700_000_000_123_456n;
        const end = start + 31n * 24n * 3_600_000_000n;
        expect(
            v.parse(ListTransfersInputSchema, { timestampMinUs: start, timestampMaxUs: end - 1n }),
        ).toMatchObject({ tsMinUs: start, tsMaxUs: end - 1n });
        expect(v.parse(ListTransfersInputSchema, { timestampMinUs: 0n })).toMatchObject({
            tsMinUs: 0n,
            tsMaxUs: undefined,
        });
        expect(
            v.parse(ListTransfersInputSchema, { timestampMin: 1, timestampMaxUs: 0n }),
        ).toMatchObject({ tsMinUs: 1_000n, tsMaxUs: 0n });
        expect(
            v.parse(ListTransfersInputSchema, { timestampMaxUs: 18_446_744_073_709_551_615n })
                .tsMaxUs,
        ).toBe(18_446_744_073_709_551_615n);

        expect(() =>
            v.parse(ListTransfersInputSchema, { timestampMin: 1, timestampMinUs: 1n }),
        ).toThrow("Provide either timestampMin or timestampMinUs, not both.");
        expect(() =>
            v.parse(ListTransfersInputSchema, { timestampMax: 1, timestampMaxUs: 1n }),
        ).toThrow("Provide either timestampMax or timestampMaxUs, not both.");
        for (const bad of [-1n, 18_446_744_073_709_551_616n, 1 as never, "1" as never]) {
            expect(() => v.parse(ListTransfersInputSchema, { timestampMinUs: bad })).toThrow();
            expect(() => v.parse(ListTransfersInputSchema, { timestampMaxUs: bad })).toThrow();
        }
    });

    it("treats explicit main account scope as main account", () => {
        const input = v.parse(ListTransfersInputSchema, {
            account: "main",
        });

        expect(input.subaccountId).toBeUndefined();
    });

    it("encodes the trading-withdraw request-fee filter", () => {
        const input = v.parse(ListTransfersInputSchema, {
            transferCode: "trading_withdraw_request_fee",
        });

        expect(input.transferCode).toBe(TransferCode.TRADING_WITHDRAW_REQUEST_FEE);
        expect(
            v.parse(ListTransfersInputSchema, { transferCode: "system_adjustment" }).transferCode,
        ).toBe(TransferCode.SYSTEM_ADJUSTMENT);
        expect(
            v.parse(ListTransfersInputSchema, { transferCode: "withdraw_failed" }).transferCode,
        ).toBe(TransferCode.WITHDRAW_FAILED);
    });

    it("rejects legacy or invalid account and cursor inputs", () => {
        expect(() => v.parse(ListTransfersInputSchema, { subaccountId: "" })).toThrow();
        expect(() => v.parse(ListTransfersInputSchema, { subaccountId: "-1" })).toThrow();
        expect(() =>
            v.parse(ListTransfersInputSchema, { account: { subaccountId: "-1" } }),
        ).toThrow();
        expect(() => v.parse(ListTransfersInputSchema, { pageToken: 12.5 as never })).toThrow();
        expect(() => v.parse(ListTransfersInputSchema, { timestampMin: 12.5 })).toThrow();
        expect(() => v.parse(ListTransfersInputSchema, { timestampMax: -1 })).toThrow();
        expect(() => v.parse(ListTransfersInputSchema, { code: 1030 })).toThrow();
        expect(() =>
            v.parse(ListTransfersInputSchema, { transferCode: "not_a_transfer_code" }),
        ).toThrow();
    });
});
