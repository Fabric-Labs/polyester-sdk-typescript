import * as v from "valibot";
import { fromU128 } from "../../utils/u128.js";
import {
    AccountCodeCodec,
    TRANSFER_CODE_VALUES,
    TransferCodeCodec,
    transferCodeLabel,
} from "../../shared/ledger-codes.js";
import { enumLabel, enumLabelSchema } from "../../shared/proto-enum-codec.js";
import { wireTimestampToMs } from "../../utils/time.js";
import {
    decimalPublicIdSchema,
    optionalPublicIdSchema,
    OptionalTimestampMsToUsInputSchema,
    U128Schema,
} from "../../shared/schemas.js";
import {
    AccountScopeInputEntries,
    accountScopeToSubaccountId,
} from "../../shared/account-scope.js";
import { E18_SCALE, scaledToDecimalOutput } from "../../shared/decimal-surface.js";
import { PROTOBUF_UINT64_MAX } from "../../shared/wire-bounds.js";
import { TransferSideKindCodec } from "./transfers.codecs.js";

const WireTimestampInputSchema = v.union([
    v.bigint(),
    v.number(),
    v.pipe(
        v.string(),
        v.regex(/^\d+$/),
        v.transform((value) => BigInt(value)),
    ),
]);

const TransferSideKindSchema = enumLabelSchema(TransferSideKindCodec.protoToOutput);

export const LedgerTransferSideSchema = v.object({
    kind: TransferSideKindSchema,
    accountId: optionalPublicIdSchema("account"),
    address: v.optional(v.string(), ""),
    chainId: v.optional(v.number()),
});

export type LedgerTransferSide = v.InferOutput<typeof LedgerTransferSideSchema>;

/** Parses ledger transfer rows whose monetary fields use the protocol's fixed E18 scale. */
export const LedgerTransferSchema = v.pipe(
    v.object({
        assetId: v.number(),
        amountE18: v.optional(U128Schema),
        balanceAfterE18: v.optional(U128Schema),
        isDebit: v.boolean(),
        transferCode: v.number(),
        accountCode: v.number(),
        tsUs: WireTimestampInputSchema,
        tsNs: v.optional(WireTimestampInputSchema, 0n),
        linkId: v.optional(v.bigint()),
        flowId: v.optional(v.string()),
        source: v.optional(LedgerTransferSideSchema),
        destination: v.optional(LedgerTransferSideSchema),
        transferId: v.optional(decimalPublicIdSchema("transfer"), ""),
    }),
    v.transform((tr) => {
        const amount = fromU128(tr.amountE18);
        const linkId = tr.linkId && tr.linkId > 0n ? tr.linkId.toString() : undefined;

        const output = {
            transferId: tr.transferId,
            assetId: tr.assetId,
            amount: scaledToDecimalOutput(amount, E18_SCALE),
            balanceAfter:
                tr.balanceAfterE18 !== undefined
                    ? scaledToDecimalOutput(fromU128(tr.balanceAfterE18), E18_SCALE)
                    : undefined,
            type: transferCodeLabel(tr.transferCode),
            accountCode: enumLabel(AccountCodeCodec.protoToOutput, tr.accountCode),
            timestamp: wireTimestampToMs(tr.tsUs),
            /** Exact transfer time in nanoseconds; compare with a balance `tradingAppliedThroughTsNs`. */
            tsNs: tr.tsNs.toString(),
            isDebit: tr.isDebit,
            linkId,
            flowId: tr.flowId?.trim() ?? "",
        };

        return {
            ...output,
            ...(tr.source ? { source: tr.source } : {}),
            ...(tr.destination ? { destination: tr.destination } : {}),
        };
    }),
);

export type LedgerTransfer = v.InferOutput<typeof LedgerTransferSchema>;

const OptionalMicrosInputSchema = v.optional(
    v.pipe(v.bigint(), v.minValue(0n), v.maxValue(PROTOBUF_UINT64_MAX)),
);

const MAX_RANGE_US = 31n * 24n * 3_600_000_000n;

/**
 * The last microsecond of the millisecond starting at `endMsUs`, so the bound includes every
 * transfer whose `timestamp` is that millisecond. Stops at the server's 31-day limit when only
 * the added microseconds would pass it.
 */
function endOfMillisecondUs(endMsUs: bigint, minUs: bigint | undefined): bigint {
    const end = endMsUs + 999n;
    const longest = minUs ? minUs + MAX_RANGE_US : end;
    return endMsUs <= longest && longest < end ? longest : end;
}

export const ListTransfersInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        ledger: v.optional(v.number(), 0),
        limit: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(1000))),
        reversed: v.optional(v.boolean(), false),
        /** Inclusive lower bound in milliseconds. Use `timestampMinUs` for exact microsecond edges. */
        timestampMin: OptionalTimestampMsToUsInputSchema,
        /**
         * Inclusive upper bound in milliseconds: includes every transfer whose `timestamp` equals
         * it. Use `timestampMaxUs` for exact microsecond edges.
         */
        timestampMax: OptionalTimestampMsToUsInputSchema,
        /**
         * Inclusive lower bound in microseconds, sent unchanged. Omit or `0n` for no lower bound:
         * the pages then lead through the whole transfer history. When set, the range is at most 31
         * days. Use it instead of `timestampMin`.
         */
        timestampMinUs: OptionalMicrosInputSchema,
        /**
         * Inclusive upper bound in microseconds, sent unchanged. Omit for now; an explicit `0n`
         * returns an empty page. Use it instead of `timestampMax`.
         */
        timestampMaxUs: OptionalMicrosInputSchema,
        transferCode: v.optional(
            v.pipe(
                v.picklist(TRANSFER_CODE_VALUES),
                v.transform((value) => TransferCodeCodec.inputToProto[value]),
            ),
        ),
        pageToken: v.optional(v.pipe(v.string(), v.trim()), ""),
    }),
    v.check(
        (input) => input.timestampMin === undefined || input.timestampMinUs === undefined,
        "Provide either timestampMin or timestampMinUs, not both.",
    ),
    v.check(
        (input) => input.timestampMax === undefined || input.timestampMaxUs === undefined,
        "Provide either timestampMax or timestampMaxUs, not both.",
    ),
    v.transform(
        ({ account, timestampMin, timestampMax, timestampMinUs, timestampMaxUs, ...input }) => {
            const tsMinUs = timestampMinUs ?? timestampMin;
            return {
                ...input,
                tsMinUs,
                tsMaxUs:
                    timestampMax === undefined
                        ? timestampMaxUs
                        : endOfMillisecondUs(timestampMax, tsMinUs),
                subaccountId: accountScopeToSubaccountId(account),
            };
        },
    ),
);

export type ListTransfersInput = v.InferInput<typeof ListTransfersInputSchema>;
