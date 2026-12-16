import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";
import { ErrorCode, ErrorDetailSchema } from "../../gen/ledger/read/v1/ledger_read_pb.js";
import * as Proto from "../../gen/ledger/read/v1/statement_export_pb.js";
import { createErrorMappingTransport } from "../../shared/connect-error-mapping.js";
import {
    PermissionError,
    PreconditionFailedError,
    ResourceNotFoundError,
    ValidationError,
} from "../../shared/errors.js";
import {
    rejectingUnaryTransport,
    subaccountResolverStub,
    unaryTransport,
} from "../../testing/service-harness.js";
import { formatPublicId } from "../../utils/public-id.js";
import { StatementExportsService } from "./statement-exports.js";

const EXPORT_ID = 991n;
const ts = (seconds: number) => ({ seconds: BigInt(seconds), nanos: 0 });

function rawExport(overrides: Record<string, unknown> = {}) {
    return {
        exportId: EXPORT_ID,
        subaccountId: 7n,
        startTime: ts(1_700_000_000),
        endTime: ts(1_710_000_000),
        assetId: 2,
        idempotencyKey: "q1-2026",
        status: Proto.StatementExportStatus.READY,
        completeThrough: ts(1_705_000_000),
        movements: 18_446_744_073_709_551_615n,
        bytes: 4_096n,
        createdAt: ts(1_705_000_000),
        readyAt: ts(1_705_000_060),
        expiresAt: ts(1_705_604_860),
        failureReason: Proto.StatementExportFailureReason.UNSPECIFIED,
        format: Proto.StatementExportFormat.CSV,
        type: Proto.StatementExportType.LEDGER,
        reportingCurrency: "",
        ...overrides,
    };
}

function serviceWith(response: Record<string, unknown>, resolverDefault: string | null = null) {
    const transport = unaryTransport(response);
    const service = new StatementExportsService(
        { authApi: transport.transport },
        subaccountResolverStub(resolverDefault),
    );
    return { transport, service };
}

const createInput = {
    type: "ledger" as const,
    startTime: 1_000,
    endTime: 2_500,
    idempotencyKey: "k",
};

describe("StatementExportsService", () => {
    it("creates an export for the resolved account and surfaces every field", async () => {
        const { transport, service } = serviceWith(
            { export: rawExport() },
            formatPublicId("account", 7n),
        );
        const result = await service.create({
            ...createInput,
            assetId: 2,
            idempotencyKey: "q:1",
        });

        const call = transport.lastCall();
        expect(call?.method.name).toBe("CreateStatementExport");
        expect(call?.message).toEqual({
            subaccountId: 7n,
            startTime: { seconds: 1n, nanos: 0 },
            endTime: { seconds: 2n, nanos: 500_000_000 },
            assetId: 2,
            symbolId: 0,
            idempotencyKey: "q:1",
            type: Proto.StatementExportType.LEDGER,
        });
        expect(result).toEqual({
            exportId: formatPublicId("statementExport", EXPORT_ID),
            type: "ledger",
            format: "csv",
            reportingCurrency: null,
            subaccountId: formatPublicId("account", 7n),
            startTime: 1_700_000_000_000,
            endTime: 1_710_000_000_000,
            assetId: 2,
            symbolId: 0,
            idempotencyKey: "q1-2026",
            status: "ready",
            completeThrough: 1_705_000_000_000,
            movements: "18446744073709551615",
            bytes: "4096",
            createdAt: 1_705_000_000_000,
            readyAt: 1_705_000_060_000,
            expiresAt: 1_705_604_860_000,
            failureReason: "unspecified",
            historyAvailableFrom: null,
        });
    });

    it("reports a root-account export still queued with null subaccount and times", async () => {
        const { transport, service } = serviceWith({
            export: rawExport({
                subaccountId: undefined,
                status: Proto.StatementExportStatus.QUEUED,
                readyAt: undefined,
                expiresAt: undefined,
            }),
        });
        const result = await service.create({ ...createInput, account: "main" });
        expect(transport.lastCall()?.message).toMatchObject({
            subaccountId: undefined,
            assetId: 0,
        });
        expect(result).toMatchObject({
            subaccountId: null,
            status: "queued",
            readyAt: null,
            expiresAt: null,
        });
    });

    it("creates a trade history export for one symbol and reads its symbol back", async () => {
        const { transport, service } = serviceWith({
            export: rawExport({
                type: Proto.StatementExportType.TRADE_HISTORY,
                assetId: 0,
                symbolId: 3,
            }),
        });
        const result = await service.create({
            ...createInput,
            type: "trade_history",
            symbolId: 3,
        });
        expect(transport.lastCall()?.message).toMatchObject({
            type: Proto.StatementExportType.TRADE_HISTORY,
            assetId: 0,
            symbolId: 3,
        });
        expect(result).toMatchObject({ type: "trade_history", assetId: 0, symbolId: 3 });

        await expect(
            serviceWith({
                export: rawExport({ type: Proto.StatementExportType.ORDER_HISTORY }),
            }).service.create({ ...createInput, type: "order_history" }),
        ).resolves.toMatchObject({ type: "order_history", symbolId: 0 });
    });

    it("gets an export by its public ID and decodes a failure reason", async () => {
        const { transport, service } = serviceWith({
            export: rawExport({
                status: Proto.StatementExportStatus.FAILED,
                failureReason: Proto.StatementExportFailureReason.TOO_LARGE,
            }),
        });
        const result = await service.get({
            exportId: formatPublicId("statementExport", EXPORT_ID),
        });
        expect(transport.lastCall()?.message).toEqual({ exportId: EXPORT_ID });
        expect(result).toMatchObject({ status: "failed", failureReason: "too_large" });
    });

    it("decodes a balances export that failed on the account history's start", async () => {
        const { service } = serviceWith({
            export: rawExport({
                type: Proto.StatementExportType.BALANCES,
                status: Proto.StatementExportStatus.FAILED,
                failureReason: Proto.StatementExportFailureReason.HISTORY_UNAVAILABLE,
                historyAvailableFrom: ts(1_700_500_000),
            }),
        });
        const result = await service.get({
            exportId: formatPublicId("statementExport", EXPORT_ID),
        });
        expect(result).toMatchObject({
            type: "balances",
            failureReason: "history_unavailable",
            historyAvailableFrom: 1_700_500_000_000,
        });
    });

    it("creates a PDF account statement export with a reporting currency", async () => {
        const { transport, service } = serviceWith({
            export: rawExport({
                type: Proto.StatementExportType.ACCOUNT_STATEMENT,
                format: Proto.StatementExportFormat.PDF,
                reportingCurrency: "USD",
            }),
        });
        const result = await service.create({
            ...createInput,
            type: "account_statement",
            format: "pdf",
            reportingCurrency: "USD",
        });
        expect(transport.lastCall()?.message).toMatchObject({
            type: Proto.StatementExportType.ACCOUNT_STATEMENT,
            format: Proto.StatementExportFormat.PDF,
            reportingCurrency: "USD",
        });
        expect(result).toMatchObject({
            type: "account_statement",
            format: "pdf",
            reportingCurrency: "USD",
        });
    });

    it("creates an XLSX ledger export", async () => {
        const { transport, service } = serviceWith({
            export: rawExport({
                type: Proto.StatementExportType.LEDGER,
                format: Proto.StatementExportFormat.XLSX,
            }),
        });
        const result = await service.create({ ...createInput, type: "ledger", format: "xlsx" });
        expect(transport.lastCall()?.message).toMatchObject({
            type: Proto.StatementExportType.LEDGER,
            format: Proto.StatementExportFormat.XLSX,
        });
        expect(result).toMatchObject({ type: "ledger", format: "xlsx" });
    });

    it("keeps an export of a type or format this build doesn't know", async () => {
        const { service } = serviceWith({ export: rawExport({ type: 99, format: 99 }) });
        await expect(
            service.get({ exportId: formatPublicId("statementExport", EXPORT_ID) }),
        ).resolves.toMatchObject({
            type: "unspecified",
            format: "unspecified",
        });
    });

    it("lists the resolved account's exports with a page token", async () => {
        const { transport, service } = serviceWith(
            {
                exports: [rawExport({ status: 99 })],
                nextPageToken: "n",
                inProgressExports: 2,
                maxInProgressExports: 5,
            },
            formatPublicId("account", 7n),
        );
        const page = await service.list({ limit: 100, pageToken: " p " });
        expect(transport.lastCall()?.message).toEqual({
            subaccountId: 7n,
            limit: 100,
            pageToken: "p",
        });
        expect(page).toMatchObject({
            nextPageToken: "n",
            inProgressExports: 2,
            maxInProgressExports: 5,
        });
        expect(page.exports[0]?.status).toBe("unspecified");
    });

    it("cancels an export by its public ID and decodes it canceled", async () => {
        const { transport, service } = serviceWith({
            export: rawExport({
                status: Proto.StatementExportStatus.CANCELED,
                readyAt: undefined,
                expiresAt: undefined,
            }),
        });
        const result = await service.cancel({
            exportId: formatPublicId("statementExport", EXPORT_ID),
        });
        expect(transport.lastCall()?.method.name).toBe("CancelStatementExport");
        expect(transport.lastCall()?.message).toEqual({ exportId: EXPORT_ID });
        expect(result).toMatchObject({ status: "canceled", readyAt: null });
    });

    it("returns a download URL with its expiry in epoch ms", async () => {
        const { transport, service } = serviceWith({
            url: "https://files.example/statement",
            expiresAt: ts(1_705_000_060),
            filename: "statement-x.csv",
        });
        const result = await service.getDownloadUrl({
            exportId: formatPublicId("statementExport", EXPORT_ID),
        });
        expect(transport.lastCall()?.method.name).toBe("GetStatementExportDownloadUrl");
        expect(transport.lastCall()?.message).toEqual({ exportId: EXPORT_ID });
        expect(result).toEqual({
            url: "https://files.example/statement",
            expiresAt: 1_705_000_060_000,
            filename: "statement-x.csv",
        });
    });

    it.each([
        ["cancel", ErrorCode.STATEMENT_EXPORT_NOT_CANCELABLE],
        ["getDownloadUrl", ErrorCode.STATEMENT_EXPORT_CANCELED],
    ] as const)("maps %s refused with %s to PreconditionFailedError", async (method, code) => {
        const error = new ConnectError("rejected", Code.FailedPrecondition, undefined, [
            { desc: ErrorDetailSchema, value: create(ErrorDetailSchema, { code }) },
        ]);
        const service = new StatementExportsService({
            authApi: createErrorMappingTransport(rejectingUnaryTransport(error)),
        });
        const rejected = service[method]({
            exportId: formatPublicId("statementExport", EXPORT_ID),
        });
        await expect(rejected).rejects.toBeInstanceOf(PreconditionFailedError);
        await expect(rejected).rejects.toMatchObject({
            detail: { service: "ledger", code: ErrorCode[code] },
        });
    });

    it.each([
        ["an idempotency key over 64 characters", { idempotencyKey: "k".repeat(65) }],
        ["an empty idempotency key", { idempotencyKey: "  " }],
        ["a padded idempotency key", { idempotencyKey: " q:1 " }],
        ["a slash in the idempotency key", { idempotencyKey: "a/b" }],
        ["a start at the epoch", { startTime: 0 }],
        ["an empty period", { startTime: 2_500 }],
        ["an end after 2262-04-11T23:47:16Z", { endTime: Date.UTC(2262, 3, 11, 23, 47, 17) }],
        ["an asset ID over uint32", { assetId: 2 ** 32 }],
        ["a missing type", { type: undefined }],
        ["an unknown type", { type: "trades" }],
        ["an unknown format", { format: "xls" }],
        ["PDF format with ledger type", { type: "ledger", format: "pdf" }],
        ["PDF format with balances type", { type: "balances", format: "pdf" }],
    ])("rejects %s before sending", async (_name, overrides) => {
        const { transport, service } = serviceWith({});
        await expect(
            service.create({ ...createInput, ...overrides } as typeof createInput),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(transport.calls).toHaveLength(0);
    });

    it("accepts the widest bounds the proto allows", async () => {
        const { transport, service } = serviceWith({ export: rawExport() });
        await service.create({
            type: "account_statement",
            startTime: 1,
            endTime: Date.UTC(2262, 3, 11, 23, 47, 16),
            idempotencyKey: `Aa0._:-${"k".repeat(57)}`,
        });
        expect(transport.calls).toHaveLength(1);
    });

    it("rejects a list limit over 100 before sending", async () => {
        const { transport, service } = serviceWith({});
        await expect(service.list({ limit: 101 })).rejects.toBeInstanceOf(ValidationError);
        expect(transport.calls).toHaveLength(0);
    });

    it.each([
        [Code.FailedPrecondition, ErrorCode.IDEMPOTENCY_KEY_REUSED, PreconditionFailedError],
        [Code.ResourceExhausted, ErrorCode.STATEMENT_EXPORT_LIMIT_REACHED, PreconditionFailedError],
        [Code.PermissionDenied, ErrorCode.PERMISSION_DENIED, PermissionError],
        [Code.NotFound, ErrorCode.NOT_FOUND, ResourceNotFoundError],
    ])("maps %s %s to its typed error with the ledger detail", async (code, ledgerCode, type) => {
        const error = new ConnectError("rejected", code, undefined, [
            { desc: ErrorDetailSchema, value: create(ErrorDetailSchema, { code: ledgerCode }) },
        ]);
        const service = new StatementExportsService({
            authApi: createErrorMappingTransport(rejectingUnaryTransport(error)),
        });
        const rejected = service.create(createInput);
        await expect(rejected).rejects.toBeInstanceOf(type);
        await expect(rejected).rejects.toMatchObject({
            retryable: false,
            detail: { service: "ledger", code: ErrorCode[ledgerCode] },
        });
    });

    it("surfaces historyAvailableFrom on STATEMENT_HISTORY_UNAVAILABLE", async () => {
        const detail = create(ErrorDetailSchema, {
            code: ErrorCode.STATEMENT_HISTORY_UNAVAILABLE,
            historyAvailableFrom: ts(1_700_500_000),
        });
        const error = new ConnectError("rejected", Code.FailedPrecondition, undefined, [
            { desc: ErrorDetailSchema, value: detail },
        ]);
        const service = new StatementExportsService({
            authApi: createErrorMappingTransport(rejectingUnaryTransport(error)),
        });
        const rejected = service.create({ ...createInput, type: "balances" });
        await expect(rejected).rejects.toBeInstanceOf(PreconditionFailedError);
        await expect(rejected).rejects.toMatchObject({
            detail: {
                service: "ledger",
                code: "STATEMENT_HISTORY_UNAVAILABLE",
                historyAvailableFrom: 1_700_500_000_000,
            },
        });
    });

    it("reads the earliest statement history timestamp and returns null when absent", async () => {
        const withTs = serviceWith({ historyAvailableFrom: ts(1_700_500_000) });
        await expect(withTs.service.getHistory()).resolves.toEqual({
            historyAvailableFrom: 1_700_500_000_000,
        });
        expect(withTs.transport.lastCall()?.method.name).toBe("GetStatementHistory");

        const withoutTs = serviceWith({});
        await expect(withoutTs.service.getHistory()).resolves.toEqual({
            historyAvailableFrom: null,
        });
    });

    it("rounds a sub-millisecond history start up so an export starting at it is accepted", async () => {
        const start = { seconds: 1_797_341_459n, nanos: 874_928_000 };
        const { service } = serviceWith({ historyAvailableFrom: start });
        await expect(service.getHistory()).resolves.toEqual({
            historyAvailableFrom: 1_797_341_459_875,
        });

        const error = new ConnectError("rejected", Code.FailedPrecondition, undefined, [
            {
                desc: ErrorDetailSchema,
                value: create(ErrorDetailSchema, {
                    code: ErrorCode.STATEMENT_HISTORY_UNAVAILABLE,
                    historyAvailableFrom: start,
                }),
            },
        ]);
        const rejecting = new StatementExportsService({
            authApi: createErrorMappingTransport(rejectingUnaryTransport(error)),
        });
        await expect(rejecting.create({ ...createInput, type: "balances" })).rejects.toMatchObject({
            detail: { historyAvailableFrom: 1_797_341_459_875 },
        });
    });
});
