import * as v from "valibot";
import type * as ProtoLedgerRead from "../../gen/ledger/read/v1/ledger_read_pb.js";
import { fromU128 } from "../../utils/u128.js";
import { enumLabel, enumLabelSchema } from "../../shared/proto-enum-codec.js";
import type { DecodedEnum } from "../../utils/types.js";
import {
    AccountCodeCodec,
    ACCOUNT_CODE_VALUES,
    type AccountCodeValue,
} from "../../shared/ledger-codes.js";
import { E18_SCALE, scaledToDecimalOutput, type SdkScales } from "../../shared/decimal-surface.js";
import { BalanceRangeCodec, EquityGroupByCodec } from "./balances.codecs.js";
import {
    AccountScopeInputEntries,
    accountScopeToSubaccountId,
} from "../../shared/account-scope.js";
import { publicIdSchema, U128Schema } from "../../shared/schemas.js";
import { PROTOBUF_UINT32_MAX } from "../../shared/wire-bounds.js";
import { AccountCode } from "../../gen/ledger/v1/catalog_pb.js";
import { LedgerTransferSchema, type LedgerTransfer } from "../transfers/transfers.schemas.js";

const NonNegativeUint32Schema = v.pipe(
    v.number(),
    v.integer(),
    v.minValue(0),
    v.maxValue(PROTOBUF_UINT32_MAX),
);

/**
 * Equity history values are quoted in the response's quote currency at a fixed
 * 4-decimal wire scale (proto: "Equity in quote currency scaled by 1e4").
 */
const EQUITY_SCALE = 4;

/**
 * AssetBalance u128 fields on the ledger wire are always 18-decimal scaled
 * (PolyesterChain base units), independent of per-asset quantityScale used
 * elsewhere for order quantities and transfer inputs.
 */
const LedgerBalanceFieldsSchema = v.object({
    assetId: v.number(),
    trading: v.pipe(v.optional(U128Schema), v.transform(fromU128)),
    funding: v.pipe(v.optional(U128Schema), v.transform(fromU128)),
    reserved: v.pipe(v.optional(U128Schema), v.transform(fromU128)),
    available: v.pipe(v.optional(U128Schema), v.transform(fromU128)),
    fundingRevision: v.pipe(
        v.optional(v.bigint(), 0n),
        v.transform((value) => value.toString()),
    ),
});

function toLedgerBalance(b: v.InferOutput<typeof LedgerBalanceFieldsSchema>) {
    return {
        assetId: b.assetId,
        funding: scaledToDecimalOutput(b.funding ?? 0n, E18_SCALE),
        trading: scaledToDecimalOutput(b.trading ?? 0n, E18_SCALE),
        reserved: scaledToDecimalOutput(b.reserved ?? 0n, E18_SCALE),
        available: scaledToDecimalOutput(b.available ?? 0n, E18_SCALE),
        fundingRevision: b.fundingRevision,
    };
}

export function createLedgerBalanceSchema() {
    return v.pipe(LedgerBalanceFieldsSchema, v.transform(toLedgerBalance));
}

/**
 * Converts a `ledger.read.v1.AssetBalance` message to the `LedgerBalance` that `balances.list`
 * returns. Its U128 amounts are always at the 18-decimal ledger scale, whatever the asset's own
 * decimals, so the result needs no catalog.
 */
export function formatLedgerBalance(b: ProtoLedgerRead.AssetBalance): LedgerBalance {
    return toLedgerBalance({
        assetId: b.assetId,
        trading: fromU128(b.trading),
        funding: fromU128(b.funding),
        reserved: fromU128(b.reserved),
        available: fromU128(b.available),
        fundingRevision: (b.fundingRevision ?? 0n).toString(),
    });
}

export type LedgerBalance = v.InferOutput<ReturnType<typeof createLedgerBalanceSchema>>;

/**
 * `balances.getSnapshot`: the balances with the position (`tradingEpoch`, `tradingSequence`) of
 * their Trading values, all taken at that one position. Apply the balance stream's Trading updates
 * of `tradingEpoch` from `tradingSequence + 1` on; compare epochs only for equality.
 */
export interface LedgerBalanceSnapshot {
    balances: LedgerBalance[];
    tradingEpoch: string;
    tradingSequence: string;
    /** Every Trading transfer whose `tsNs` is at or below this is in these balances. */
    tradingAppliedThroughTsNs: string;
}

/**
 * One step of the account's Trading balances at (`tradingEpoch`, `tradingSequence`). Within an
 * epoch sequences run 1, 2, 3 with no gap; show Trading values only after a `complete` update.
 * Its balances carry Trading fields only.
 */
export interface LedgerTradingBalanceUpdate {
    account: "trading";
    tradingEpoch: string;
    tradingSequence: string;
    complete: boolean;
    tradingAppliedThroughTsNs: string;
    balances: Pick<LedgerBalance, "assetId" | "trading" | "reserved" | "available">[];
    /** Trading transfer legs this update applied, oldest first; `(transferId, isDebit)` names a leg. */
    transfers: LedgerTransfer[];
}

/** One asset's Funding balance; newer when its `fundingRevision` is higher. No Trading fields. */
export interface LedgerFundingBalanceUpdate {
    account: "funding";
    balances: Pick<LedgerBalance, "assetId" | "funding" | "fundingRevision">[];
}

/** A `ledger.read.v1.BalanceUpdate` from the private balance stream. Tell kinds apart by `account`. */
export type LedgerBalanceUpdate = LedgerTradingBalanceUpdate | LedgerFundingBalanceUpdate;

export function formatLedgerBalanceSnapshot(
    res: ProtoLedgerRead.GetBalancesResponse,
): LedgerBalanceSnapshot {
    return {
        balances: res.balances.map(formatLedgerBalance),
        tradingEpoch: (res.tradingEpoch ?? 0n).toString(),
        tradingSequence: (res.tradingSequence ?? 0n).toString(),
        tradingAppliedThroughTsNs: (res.tradingAppliedThroughTsNs ?? 0n).toString(),
    };
}

export function formatLedgerBalanceUpdate(u: ProtoLedgerRead.BalanceUpdate): LedgerBalanceUpdate {
    const balances = u.balances.map(formatLedgerBalance);
    switch (u.account) {
        case AccountCode.TRADING:
            return {
                account: "trading",
                tradingEpoch: u.tradingEpoch.toString(),
                tradingSequence: u.tradingSequence.toString(),
                complete: u.complete,
                tradingAppliedThroughTsNs: u.tradingAppliedThroughTsNs.toString(),
                balances: balances.map(({ assetId, trading, reserved, available }) => ({
                    assetId,
                    trading,
                    reserved,
                    available,
                })),
                transfers: u.transfers.map((row) => v.parse(LedgerTransferSchema, row)),
            };
        case AccountCode.FUNDING:
            return {
                account: "funding",
                balances: balances.map(({ assetId, funding, fundingRevision }) => ({
                    assetId,
                    funding,
                    fundingRevision,
                })),
            };
        default:
            throw new Error(`Balance update has an unknown account code ${u.account}`);
    }
}

export const BalancesListInputSchema = v.strictObject(AccountScopeInputEntries);

export type BalancesListInput = v.InferInput<typeof BalancesListInputSchema>;

export const BALANCE_RANGES = ["1d", "7d", "30d", "90d", "180d", "365d"] as const;

export const BalanceRangeSchema = v.picklist(BALANCE_RANGES);

export type BalanceRange = v.InferOutput<typeof BalanceRangeSchema>;

const BalanceRangeInputSchema = v.pipe(
    BalanceRangeSchema,
    v.transform((value) => BalanceRangeCodec.inputToProto[value]),
);

export const EQUITY_GROUP_BYS = ["account", "asset"] as const;

export const EquityGroupBySchema = v.picklist(EQUITY_GROUP_BYS);

export type EquityGroupBy = v.InferOutput<typeof EquityGroupBySchema>;

export const BalanceHistoryInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        range: BalanceRangeInputSchema,
        ledger: v.optional(
            v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(4_294_967_295)),
            0,
        ),
        accountCodes: v.optional(
            v.array(
                v.pipe(
                    v.picklist(ACCOUNT_CODE_VALUES),
                    v.transform((value) => AccountCodeCodec.inputToProto[value]),
                ),
            ),
            [],
        ),
    }),
    v.transform(({ account, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account),
    })),
);

export type BalanceHistoryInput = v.InferInput<typeof BalanceHistoryInputSchema>;

const BalanceSeriesSchema = v.object({
    assetId: v.number(),
    accountCode: v.number(),
    /** One exact 18-decimal U128 balance per point, like live ledger balances. */
    balance: v.array(U128Schema),
});

export function createBalanceHistoryResponseSchema() {
    return v.pipe(
        v.object({
            range: enumLabelSchema(BalanceRangeCodec.protoToOutput),
            bucket: v.string(),
            startTsSec: NonNegativeUint32Schema,
            endTsSec: NonNegativeUint32Schema,
            points: NonNegativeUint32Schema,
            series: v.array(BalanceSeriesSchema),
        }),
        v.check(
            (data) => data.endTsSec >= data.startTsSec,
            "endTsSec must be greater than or equal to startTsSec",
        ),
        v.check(
            (data) => data.series.every((s) => s.balance.length === data.points),
            "points must match each balance series length",
        ),
        v.transform((data) => ({
            range: data.range,
            bucket: data.bucket,
            startTsSec: data.startTsSec,
            endTsSec: data.endTsSec,
            points: data.points,
            series: data.series.map((s) => {
                return {
                    assetId: s.assetId,
                    accountCode: enumLabel(AccountCodeCodec.protoToOutput, s.accountCode),
                    balance: s.balance.map((b) => scaledToDecimalOutput(fromU128(b), E18_SCALE)),
                };
            }),
        })),
    );
}

export type BalanceHistoryResponse = v.InferOutput<
    ReturnType<typeof createBalanceHistoryResponseSchema>
>;

export const EquityHistoryInputSchema = v.pipe(
    v.strictObject({
        ...AccountScopeInputEntries,
        range: BalanceRangeInputSchema,
        accountCodes: v.optional(
            v.array(
                v.pipe(
                    v.picklist(ACCOUNT_CODE_VALUES),
                    v.transform((value) => AccountCodeCodec.inputToProto[value]),
                ),
            ),
            [],
        ),
        groupBy: v.pipe(
            v.optional(EquityGroupBySchema, "account"),
            v.transform((v) => EquityGroupByCodec.inputToProto[v ?? "account"]),
        ),
    }),
    v.transform(({ account, ...input }) => ({
        ...input,
        subaccountId: accountScopeToSubaccountId(account),
    })),
);

export type EquityHistoryInput = v.InferInput<typeof EquityHistoryInputSchema>;

export const PortfolioEquityHistoryInputSchema = v.strictObject({
    range: BalanceRangeInputSchema,
});

export type PortfolioEquityHistoryInput = v.InferInput<typeof PortfolioEquityHistoryInputSchema>;

const EquitySeriesGroupingSchema = v.union([
    v.object({
        case: v.literal("account"),
        value: v.object({
            accountCode: v.number(),
            name: v.string(),
        }),
    }),
    v.object({
        case: v.literal("asset"),
        value: v.object({
            id: v.number(),
            symbol: v.string(),
        }),
    }),
]);

export type EquitySeriesGrouping =
    | {
          type: "account";
          accountCode: DecodedEnum<AccountCodeValue>;
          name: string;
      }
    | {
          type: "asset";
          assetId: number;
          symbol: string;
      };

export const EquitySeriesSchema = v.pipe(
    v.object({
        grouping: EquitySeriesGroupingSchema,
        equityQ: v.array(v.bigint()),
    }),
    v.transform((series): { grouping: EquitySeriesGrouping; equity: string[] } => {
        const equity = series.equityQ.map((value) => scaledToDecimalOutput(value, EQUITY_SCALE));
        if (series.grouping.case === "account") {
            return {
                grouping: {
                    type: "account",
                    accountCode: enumLabel(
                        AccountCodeCodec.protoToOutput,
                        series.grouping.value.accountCode,
                    ),
                    name: series.grouping.value.name,
                },
                equity,
            };
        }

        return {
            grouping: {
                type: "asset",
                assetId: series.grouping.value.id,
                symbol: series.grouping.value.symbol,
            },
            equity,
        };
    }),
);

export function createEquityHistoryResponseSchema(scales: SdkScales) {
    return v.pipe(
        v.object({
            range: enumLabelSchema(BalanceRangeCodec.protoToOutput),
            bucket: v.string(),
            startTsSec: NonNegativeUint32Schema,
            endTsSec: NonNegativeUint32Schema,
            quoteAsset: v.string(),
            points: NonNegativeUint32Schema,
            series: v.array(EquitySeriesSchema),
            btcPricesQ: v.optional(v.array(v.bigint()), []),
        }),
        v.check(
            (data) => data.endTsSec >= data.startTsSec,
            "endTsSec must be greater than or equal to startTsSec",
        ),
        v.check(
            (data) => data.series.every((s) => s.equity.length === data.points),
            "points must match each equity series length",
        ),
        v.check(
            (data) => data.btcPricesQ.length === 0 || data.btcPricesQ.length === data.points,
            "points must match btcPrices length when present",
        ),
        v.transform((data) => ({
            range: data.range,
            bucket: data.bucket,
            startTsSec: data.startTsSec,
            endTsSec: data.endTsSec,
            quoteAsset: data.quoteAsset,
            points: data.points,
            series: data.series,
            // BTC price in USDT at each timestamp, carried as price ticks on the wire.
            btcPrices: data.btcPricesQ.map((value) => scaledToDecimalOutput(value, scales.price())),
        })),
    );
}

export type EquitySeries = v.InferOutput<typeof EquitySeriesSchema>;
export type EquityHistoryResponse = v.InferOutput<
    ReturnType<typeof createEquityHistoryResponseSchema>
>;

const PortfolioAccountGroupingSchema = v.variant("remaining", [
    v.object({
        accountId: publicIdSchema("account"),
        remaining: v.literal(false),
    }),
    v.object({
        accountId: v.optional(v.never()),
        remaining: v.literal(true),
    }),
]);

export type PortfolioEquitySeriesGrouping =
    | { type: "portfolioAccount"; accountId: string; remaining: false }
    | { type: "portfolioAccount"; accountId?: never; remaining: true };

export const PortfolioEquitySeriesSchema = v.pipe(
    v.object({
        grouping: v.object({
            case: v.literal("portfolioAccount"),
            value: PortfolioAccountGroupingSchema,
        }),
        equityQ: v.array(v.bigint()),
    }),
    v.transform((series): { grouping: PortfolioEquitySeriesGrouping; equity: string[] } => ({
        grouping: series.grouping.value.remaining
            ? { type: "portfolioAccount", remaining: true }
            : {
                  type: "portfolioAccount",
                  accountId: series.grouping.value.accountId,
                  remaining: false,
              },
        equity: series.equityQ.map((value) => scaledToDecimalOutput(value, EQUITY_SCALE)),
    })),
);

export function createPortfolioEquityHistoryResponseSchema(scales: SdkScales) {
    return v.pipe(
        v.object({
            range: enumLabelSchema(BalanceRangeCodec.protoToOutput),
            bucket: v.string(),
            startTsSec: NonNegativeUint32Schema,
            endTsSec: NonNegativeUint32Schema,
            quoteAsset: v.string(),
            points: NonNegativeUint32Schema,
            series: v.array(PortfolioEquitySeriesSchema),
            btcPricesQ: v.optional(v.array(v.bigint()), []),
        }),
        v.check(
            (data) => data.endTsSec >= data.startTsSec,
            "endTsSec must be greater than or equal to startTsSec",
        ),
        v.check(
            (data) => data.series.every((s) => s.equity.length === data.points),
            "points must match each equity series length",
        ),
        v.check(
            (data) => data.btcPricesQ.length === 0 || data.btcPricesQ.length === data.points,
            "points must match btcPrices length when present",
        ),
        v.transform((data) => ({
            range: data.range,
            bucket: data.bucket,
            startTsSec: data.startTsSec,
            endTsSec: data.endTsSec,
            quoteAsset: data.quoteAsset,
            points: data.points,
            series: data.series,
            btcPrices: data.btcPricesQ.map((value) => scaledToDecimalOutput(value, scales.price())),
        })),
    );
}

export type PortfolioEquitySeries = v.InferOutput<typeof PortfolioEquitySeriesSchema>;
export type PortfolioEquityHistoryResponse = v.InferOutput<
    ReturnType<typeof createPortfolioEquityHistoryResponseSchema>
>;

const PortfolioAccountEquitySchema = v.pipe(
    v.object({
        accountId: publicIdSchema("account"),
        equityQ: v.bigint(),
        topAssetIds: v.array(v.number()),
    }),
    v.transform((account) => ({
        accountId: account.accountId,
        equity: scaledToDecimalOutput(account.equityQ, EQUITY_SCALE),
        topAssetIds: account.topAssetIds,
    })),
);

const PortfolioAssetEquitySchema = v.pipe(
    v.object({
        assetId: v.number(),
        balance: v.optional(U128Schema),
        equityQ: v.bigint(),
    }),
    v.transform((asset) => ({
        assetId: asset.assetId,
        balance: scaledToDecimalOutput(fromU128(asset.balance), E18_SCALE),
        equity: scaledToDecimalOutput(asset.equityQ, EQUITY_SCALE),
    })),
);

export function createPortfolioEquitySnapshotResponseSchema(scales: SdkScales) {
    return v.pipe(
        v.object({
            quoteAsset: v.string(),
            totalEquityQ: v.bigint(),
            accounts: v.array(PortfolioAccountEquitySchema),
            assets: v.array(PortfolioAssetEquitySchema),
            btcPriceQ: v.bigint(),
        }),
        v.transform((snapshot) => ({
            quoteAsset: snapshot.quoteAsset,
            totalEquity: scaledToDecimalOutput(snapshot.totalEquityQ, EQUITY_SCALE),
            accounts: snapshot.accounts,
            assets: snapshot.assets,
            btcPrice: scaledToDecimalOutput(snapshot.btcPriceQ, scales.price()),
        })),
    );
}

export type PortfolioEquitySnapshotResponse = v.InferOutput<
    ReturnType<typeof createPortfolioEquitySnapshotResponseSchema>
>;
