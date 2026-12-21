import * as v from "valibot";
import {
    AccountScopeInputEntries,
    accountScopeToSubaccountId,
} from "../../shared/account-scope.js";
import { enumLabel, enumLabelSchema } from "../../shared/proto-enum-codec.js";
import {
    BigIntStringSchema,
    optionalPublicIdSchema,
    OptionalTimestampMsCeilSchema,
    OptionalTimestampMsSchema,
    publicIdInputSchema,
    publicIdSchema,
    TimestampMsSchema,
} from "../../shared/schemas.js";
import { PROTOBUF_UINT32_MAX } from "../../shared/wire-bounds.js";
import { msToTimestamp } from "../../utils/timestamp.js";
import {
    STATEMENT_EXPORT_FORMAT_VALUES,
    STATEMENT_EXPORT_TYPE_VALUES,
    StatementExportFailureReasonCodec,
    StatementExportFormatCodec,
    StatementExportStatusCodec,
    StatementExportTypeCodec,
} from "./statement-exports.codecs.js";

/** Latest period end the server accepts: 2262-04-11T23:47:16Z, the int64-nanosecond limit. */
const LATEST_END_TIME_MS = Date.UTC(2262, 3, 11, 23, 47, 16);

const IdempotencyKeySchema = v.pipe(
    v.string(),
    v.regex(
        /^[A-Za-z0-9._:-]{1,64}$/u,
        "idempotencyKey must be 1 to 64 letters, digits, '.', '_', ':' or '-'.",
    ),
);

export const CreateStatementExportInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        /**
         * The file to produce: `account_statement`, `ledger`, `balances`, `order_history` or
         * `trade_history`. A `balances` or `pdf`
         * period must start at or after the account history's start, otherwise `create` throws
         * `PreconditionFailedError` (`STATEMENT_HISTORY_UNAVAILABLE`) whose detail's
         * `historyAvailableFrom` says where it starts.
         */
        type: v.picklist(STATEMENT_EXPORT_TYPE_VALUES),
        /**
         * File format to produce: `csv` (default when omitted), `xlsx`, or `pdf` (valid only with
         * `type: "account_statement"`).
         */
        format: v.optional(v.picklist(STATEMENT_EXPORT_FORMAT_VALUES)),
        /**
         * Optional reporting currency to value every row in: currently `"USD"`, or `""`/omitted for
         * no valuation columns. Kept as a string as more ISO 4217 currencies may follow. Omit for
         * `order_history` and `trade_history`.
         */
        reportingCurrency: v.optional(v.string()),
        /** Period start, inclusive, in epoch milliseconds (UTC); after the epoch and not in the future. */
        startTime: v.pipe(
            v.number(),
            v.integer(),
            v.minValue(1, "startTime must be after 1970-01-01T00:00:00Z."),
        ),
        /**
         * Period end, exclusive, in epoch milliseconds (UTC), by 2262-04-11T23:47:16Z and at most
         * 366 days after `startTime`. A period still open when the export is created ends then;
         * see `completeThrough`.
         */
        endTime: v.pipe(
            v.number(),
            v.integer(),
            v.maxValue(LATEST_END_TIME_MS, "endTime must be by 2262-04-11T23:47:16Z."),
        ),
        /** Ledger asset ID to cover only that asset; omit or `0` for every asset. Omit for spot history. */
        assetId: v.optional(
            v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(PROTOBUF_UINT32_MAX)),
            0,
        ),
        /**
         * Trading symbol ID to cover only that market in `order_history` or `trade_history`; omit
         * or `0` for every symbol. Other types refuse a symbol.
         */
        symbolId: v.optional(
            v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(PROTOBUF_UINT32_MAX)),
            0,
        ),
        /**
         * 1 to 64 letters, digits, `.`, `_`, `:` or `-`, unique per root account. Repeating the
         * request with the same key returns the same export; the same key with other fields
         * throws `PreconditionFailedError` (`IDEMPOTENCY_KEY_REUSED`).
         */
        idempotencyKey: IdempotencyKeySchema,
    }),
    v.check(({ startTime, endTime }) => endTime > startTime, "endTime must be after startTime."),
    v.check(
        ({ type, format }) => format !== "pdf" || type === "account_statement",
        'PDF format is only supported when type is "account_statement".',
    ),
    v.transform(({ account, type, format, reportingCurrency, startTime, endTime, ...input }) => ({
        ...input,
        type: StatementExportTypeCodec.inputToProto[type],
        ...(format !== undefined
            ? { format: StatementExportFormatCodec.inputToProto[format] }
            : {}),
        ...(reportingCurrency !== undefined ? { reportingCurrency } : {}),
        subaccountId: accountScopeToSubaccountId(account),
        startTime: msToTimestamp(startTime),
        endTime: msToTimestamp(endTime),
    })),
);

export type CreateStatementExportInput = v.InferInput<typeof CreateStatementExportInputSchema>;

export const GetStatementExportInputSchema = v.strictObject({
    exportId: publicIdInputSchema("statementExport", "exportId"),
});

export type GetStatementExportInput = v.InferInput<typeof GetStatementExportInputSchema>;
export type CancelStatementExportInput = GetStatementExportInput;
export type GetStatementExportDownloadUrlInput = GetStatementExportInput;

export const ListStatementExportsInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        /** Page size, at most 100; 0 or omitted uses the server default of 20. */
        limit: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100)), 0),
        /** Previous `nextPageToken`; reuse only with the same account. */
        pageToken: v.optional(v.pipe(v.string(), v.trim()), ""),
    }),
    v.transform(({ account, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account),
    })),
);

export type ListStatementExportsInput = v.InferInput<typeof ListStatementExportsInputSchema>;

/** A whole-period account statement, ledger, balances or spot history file being produced, ready, failed or expired. Times are epoch ms. */
export const StatementExportSchema = v.pipe(
    v.object({
        exportId: publicIdSchema("statementExport"),
        subaccountId: optionalPublicIdSchema("account"),
        startTime: TimestampMsSchema,
        endTime: TimestampMsSchema,
        assetId: v.number(),
        symbolId: v.optional(v.number(), 0),
        idempotencyKey: v.string(),
        status: enumLabelSchema(StatementExportStatusCodec.protoToOutput),
        completeThrough: TimestampMsSchema,
        movements: BigIntStringSchema,
        bytes: BigIntStringSchema,
        createdAt: TimestampMsSchema,
        readyAt: OptionalTimestampMsSchema,
        expiresAt: OptionalTimestampMsSchema,
        failureReason: enumLabelSchema(StatementExportFailureReasonCodec.protoToOutput),
        format: v.pipe(
            v.optional(v.number(), 0),
            v.transform((value) => enumLabel(StatementExportFormatCodec.protoToOutput, value)),
        ),
        type: enumLabelSchema(StatementExportTypeCodec.protoToOutput),
        historyAvailableFrom: OptionalTimestampMsCeilSchema,
        reportingCurrency: v.optional(v.string(), ""),
    }),
    v.transform((statement) => ({
        exportId: statement.exportId,
        /** The file the export produces, as requested; `unspecified` for a type this build doesn't know. */
        type: statement.type,
        /** The file format the export produces (`csv`, `xlsx` or `pdf`); `unspecified` for a format this build doesn't know. */
        format: statement.format,
        /** Reporting currency the file's rows are valued in, e.g. `"USD"`; null when none. */
        reportingCurrency: statement.reportingCurrency || null,
        /** Public subaccount ID the statement covers; null for the root account. */
        subaccountId: statement.subaccountId ?? null,
        /** Period start, inclusive. */
        startTime: statement.startTime,
        /** Requested period end, exclusive. */
        endTime: statement.endTime,
        /** Ledger asset ID the statement is limited to; 0 for every asset. */
        assetId: statement.assetId,
        /** Trading symbol ID a spot history file is limited to; 0 for every symbol or another type. */
        symbolId: statement.symbolId,
        idempotencyKey: statement.idempotencyKey,
        status: statement.status,
        /**
         * End of what the file covers, exclusive: the earliest of `endTime`, when the export was
         * created, and just after the newest movement recorded in the ledger then (its timestamp
         * plus 1 ns), but never before `startTime`. Every movement recorded before it is in the file.
         */
        completeThrough: statement.completeThrough,
        /** Ledger movements, orders or fills written so far, as a uint64 decimal string; the total once ready. */
        movements: statement.movements,
        /** Bytes written so far, as a uint64 decimal string; the file size once ready. */
        bytes: statement.bytes,
        createdAt: statement.createdAt,
        /** When the file became ready; null before, and still set once it has expired. */
        readyAt: statement.readyAt ?? null,
        /** When the file expires, 7 days after `readyAt`; set only while `ready` or `expired`. */
        expiresAt: statement.expiresAt ?? null,
        /** Why the export failed; `unspecified` unless `status` is `failed`. */
        failureReason: statement.failureReason,
        /**
         * Where the account history starts, which a `balances` or `pdf` period must start at or
         * after; set only with the `history_unavailable` failure reason, null otherwise.
         */
        historyAvailableFrom: statement.historyAvailableFrom ?? null,
    })),
);

export type StatementExport = v.InferOutput<typeof StatementExportSchema>;

export const ListStatementExportsResultSchema = v.object({
    exports: v.array(StatementExportSchema),
    nextPageToken: v.optional(v.string(), ""),
    /**
     * Exports queued or processing across the whole root account, subaccounts included,
     * whichever account the list selects.
     */
    inProgressExports: v.optional(v.number(), 0),
    /** Most exports the root account may have queued or processing; `create` refuses at it. */
    maxInProgressExports: v.optional(v.number(), 0),
});

/** One page of exports, newest first; an empty `nextPageToken` means no more. */
export type ListStatementExportsResult = v.InferOutput<typeof ListStatementExportsResultSchema>;

export const StatementExportDownloadUrlSchema = v.object({
    /**
     * Link to the file that needs no credentials, for a browser to save. Anyone who holds it can
     * download the file until `expiresAt`: do not share, store or log it.
     */
    url: v.string(),
    /** When the link stops working, epoch ms: 60 seconds after signing or when the file expires. */
    expiresAt: TimestampMsSchema,
    /**
     * Name the download saves the file as, by the export's type and format:
     * `account-statement-<exportId>.csv`, `ledger-<exportId>.csv`, `balances-<exportId>.csv`,
     * `order-history-<exportId>.csv` or `trade-history-<exportId>.csv` (`.xlsx` for XLSX), or
     * `account-statement-<exportId>.pdf`.
     */
    filename: v.string(),
});

export type StatementExportDownloadUrl = v.InferOutput<typeof StatementExportDownloadUrlSchema>;

export const StatementHistorySchema = v.pipe(
    v.object({
        historyAvailableFrom: OptionalTimestampMsCeilSchema,
    }),
    v.transform(({ historyAvailableFrom }) => ({
        /**
         * Earliest instant a `balances` or `pdf` statement export may start at (epoch ms),
         * or `null` while no balance history is available yet.
         */
        historyAvailableFrom: historyAvailableFrom ?? null,
    })),
);

export type StatementHistory = v.InferOutput<typeof StatementHistorySchema>;
