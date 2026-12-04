import { create } from "@bufbuild/protobuf";
import { describe, expect, expectTypeOf, it } from "vitest";
import * as Proto from "../../gen/ledger/read/v1/ledger_read_pb.js";
import { AccountCode, TransferCode } from "../../gen/ledger/v1/catalog_pb.js";
import { createCatalogSdkScales } from "../../shared/decimal-surface.js";
import { createTestCatalog } from "../../testing/catalog.js";
import { formatPublicId } from "../../utils/public-id.js";
import { toU128 } from "../../utils/u128.js";
import {
    BalanceHistoryInputSchema,
    createBalanceHistoryResponseSchema,
    createEquityHistoryResponseSchema,
    createLedgerBalanceSchema,
    createPortfolioEquityHistoryResponseSchema,
    EquityHistoryInputSchema,
    formatLedgerBalanceUpdate,
} from "./balances.schemas.js";
import * as v from "valibot";

const usdt = {
    symbol: "USDT",
    ledgerId: 1,
    name: "Tether",
    quantityDisplayDecimals: 2,
    quantityScale: 6,
};
const doge = {
    symbol: "DOGE",
    ledgerId: 19,
    name: "Dogecoin",
    quantityDisplayDecimals: 8,
    quantityScale: 8,
};

function testScales() {
    const catalog = createTestCatalog({ assets: [usdt, doge] });
    return createCatalogSdkScales(() => catalog);
}

const onePointFiveE18 = 1_500_000_000_000_000_000n;

describe("ledger balance schema", () => {
    it("maps generated trading balances to decimal output balances", () => {
        const balance = v.parse(createLedgerBalanceSchema(), {
            assetId: 1,
            trading: { hi: 0n, lo: onePointFiveE18 },
            funding: { hi: 0n, lo: 0n },
            reserved: { hi: 0n, lo: 0n },
            available: { hi: 0n, lo: onePointFiveE18 },
            fundingRevision: 102n,
        });

        expect(balance.assetId).toBe(1);
        expect(balance.trading).toBe("1.5");
        expect(balance.available).toBe("1.5");
        expect(balance.funding).toBe("0");
        expect(balance.reserved).toBe("0");
        expect(balance).toMatchObject({ fundingRevision: "102" });
        expectTypeOf(balance).toMatchTypeOf<{ fundingRevision: string }>();
    });

    it("preserves balances for assets unknown to the catalog", () => {
        expect(
            v.parse(createLedgerBalanceSchema(), {
                assetId: 404,
                trading: { hi: 0n, lo: 1n },
            }),
        ).toEqual({
            assetId: 404,
            funding: "0",
            trading: "0.000000000000000001",
            reserved: "0",
            available: "0",
            fundingRevision: "0",
        });
    });
});

describe("balance history response schema", () => {
    it("converts balance series values via the fixed history scale", () => {
        const history = v.parse(createBalanceHistoryResponseSchema(), {
            range: Proto.BalanceRange.DAY_7,
            bucket: "1h",
            startTsSec: 100,
            endTsSec: 200,
            points: 2,
            series: [
                {
                    assetId: 1,
                    accountCode: AccountCode.TRADING,
                    balance: [toU128(10n * 10n ** 18n), toU128(125n * 10n ** 17n)],
                },
                {
                    assetId: 19,
                    accountCode: AccountCode.FUNDING,
                    balance: [toU128(48_938_484n * 10n ** 13n), toU128(0n)],
                },
            ],
        });

        expect(history.series).toEqual([
            { assetId: 1, accountCode: "trading", balance: ["10", "12.5"] },
            { assetId: 19, accountCode: "funding", balance: ["489.38484", "0"] },
        ]);
    });

    it("reads an account code newer than this build as unspecified", () => {
        const history = v.parse(createBalanceHistoryResponseSchema(), {
            range: Proto.BalanceRange.DAY_7,
            bucket: "1h",
            startTsSec: 100,
            endTsSec: 200,
            points: 1,
            series: [{ assetId: 1, accountCode: 9_999, balance: [toU128(10n * 10n ** 18n)] }],
        });

        expect(history.series).toEqual([
            { assetId: 1, accountCode: "unspecified", balance: ["10"] },
        ]);
    });

    it.each([0, 1, 3])(
        "rejects a two-point balance series with %d balance values",
        (valueCount) => {
            expect(() =>
                v.parse(createBalanceHistoryResponseSchema(), {
                    range: Proto.BalanceRange.DAY_7,
                    bucket: "1h",
                    startTsSec: 100,
                    endTsSec: 200,
                    points: 2,
                    series: [
                        {
                            assetId: 1,
                            accountCode: AccountCode.TRADING,
                            balance: Array.from({ length: valueCount }, () =>
                                toU128(10n * 10n ** 18n),
                            ),
                        },
                    ],
                }),
            ).toThrow("points must match each balance series length");
        },
    );

    it("rejects inverted timestamps or negative points", () => {
        expect(() =>
            v.parse(createBalanceHistoryResponseSchema(), {
                range: Proto.BalanceRange.DAY_7,
                bucket: "1h",
                startTsSec: 200,
                endTsSec: 100,
                points: 0,
                series: [],
            }),
        ).toThrow("endTsSec must be greater than or equal to startTsSec");

        expect(() =>
            v.parse(createBalanceHistoryResponseSchema(), {
                range: Proto.BalanceRange.DAY_7,
                bucket: "1h",
                startTsSec: 100,
                endTsSec: 200,
                points: -1,
                series: [],
            }),
        ).toThrow();
    });
});

describe("equity history response schema", () => {
    it("converts equity at the fixed 1e4 scale and btc prices at the price-tick scale", () => {
        const history = v.parse(createEquityHistoryResponseSchema(testScales()), {
            range: Proto.BalanceRange.DAY_30,
            bucket: "1d",
            startTsSec: 100,
            endTsSec: 200,
            quoteAsset: "USDT",
            points: 2,
            series: [
                {
                    grouping: { case: "asset", value: { id: 7, symbol: "BTC" } },
                    equityQ: [12_345n, -100n],
                },
            ],
            btcPricesQ: [65_000_123_456_000n, 66_000_000_000_000n],
        });

        expect(history.series).toEqual([
            {
                grouping: { type: "asset", assetId: 7, symbol: "BTC" },
                equity: ["1.2345", "-0.01"],
            },
        ]);
        expect(history.btcPrices).toEqual(["65000.123456", "66000"]);
    });

    it("allows omitted btcPrices on non-empty equity history and rejects misaligned series or btcPrices", () => {
        const schema = createEquityHistoryResponseSchema(testScales());

        const withoutBtcPrices = v.parse(schema, {
            range: Proto.BalanceRange.DAY_30,
            bucket: "1d",
            startTsSec: 100,
            endTsSec: 200,
            quoteAsset: "USDT",
            points: 2,
            series: [
                {
                    grouping: { case: "asset", value: { id: 7, symbol: "BTC" } },
                    equityQ: [12_345n, -100n],
                },
            ],
        });
        expect(withoutBtcPrices.btcPrices).toEqual([]);

        for (const equityQ of [[], [12_345n], [12_345n, -100n, 50n]]) {
            expect(() =>
                v.parse(schema, {
                    range: Proto.BalanceRange.DAY_30,
                    bucket: "1d",
                    startTsSec: 100,
                    endTsSec: 200,
                    quoteAsset: "USDT",
                    points: 2,
                    series: [
                        {
                            grouping: { case: "asset", value: { id: 7, symbol: "BTC" } },
                            equityQ,
                        },
                    ],
                }),
            ).toThrow("points must match each equity series length");
        }

        expect(() =>
            v.parse(schema, {
                range: Proto.BalanceRange.DAY_30,
                bucket: "1d",
                startTsSec: 100,
                endTsSec: 200,
                quoteAsset: "USDT",
                points: 2,
                series: [
                    {
                        grouping: { case: "asset", value: { id: 7, symbol: "BTC" } },
                        equityQ: [12_345n, -100n],
                    },
                ],
                btcPricesQ: [65_000_123_456_000n],
            }),
        ).toThrow("points must match btcPrices length when present");
    });

    it("rejects misaligned portfolio equity history series and btcPrices", () => {
        const schema = createPortfolioEquityHistoryResponseSchema(testScales());

        for (const equityQ of [[], [12_345n], [12_345n, -100n, 50n]]) {
            expect(() =>
                v.parse(schema, {
                    range: Proto.BalanceRange.DAY_7,
                    bucket: "1h",
                    startTsSec: 100,
                    endTsSec: 200,
                    quoteAsset: "USDT",
                    points: 2,
                    series: [
                        {
                            grouping: {
                                case: "portfolioAccount",
                                value: { accountId: 42n, remaining: false },
                            },
                            equityQ,
                        },
                    ],
                }),
            ).toThrow("points must match each equity series length");
        }

        expect(() =>
            v.parse(schema, {
                range: Proto.BalanceRange.DAY_7,
                bucket: "1h",
                startTsSec: 100,
                endTsSec: 200,
                quoteAsset: "USDT",
                points: 2,
                series: [
                    {
                        grouping: {
                            case: "portfolioAccount",
                            value: { accountId: 42n, remaining: false },
                        },
                        equityQ: [12_345n, -100n],
                    },
                ],
                btcPricesQ: [65_000_123_456_000n],
            }),
        ).toThrow("points must match btcPrices length when present");
    });
});

describe("balance history input schemas", () => {
    it("maps balance ranges, subaccounts, and defaults to proto inputs", () => {
        const input = v.parse(BalanceHistoryInputSchema, {
            account: { subaccountId: ` ${formatPublicId("account", 12n)} ` },
            range: "90d",
        });

        expect(input).toEqual({
            subaccountId: 12n,
            range: Proto.BalanceRange.DAY_90,
            ledger: 0,
            accountCodes: [],
        });
    });

    it("maps equity group defaults and explicit asset grouping", () => {
        const defaultInput = v.parse(EquityHistoryInputSchema, {
            range: "1d",
        });
        const assetInput = v.parse(EquityHistoryInputSchema, {
            range: "365d",
            groupBy: "asset",
            accountCodes: ["trading"],
        });

        expect(defaultInput.groupBy).toBe(Proto.EquityGroupBy.GROUP_BY_ACCOUNT);
        expect(assetInput).toEqual({
            subaccountId: undefined,
            range: Proto.BalanceRange.DAY_365,
            accountCodes: [AccountCode.TRADING],
            groupBy: Proto.EquityGroupBy.GROUP_BY_ASSET,
        });
    });

    it("rejects proto enum input for range and groupBy", () => {
        expect(() =>
            v.parse(BalanceHistoryInputSchema, {
                range: Proto.BalanceRange.DAY_1,
            }),
        ).toThrow();
        expect(() =>
            v.parse(EquityHistoryInputSchema, {
                range: "1d",
                groupBy: Proto.EquityGroupBy.GROUP_BY_ASSET,
            }),
        ).toThrow();
    });
});

describe("formatLedgerBalanceUpdate", () => {
    it("keeps unset balanceAfterE18 distinct from an explicit zero on stream transfer legs", () => {
        const update = formatLedgerBalanceUpdate(
            create(Proto.BalanceUpdateSchema, {
                account: AccountCode.TRADING,
                tradingEpoch: 1n,
                tradingSequence: 2n,
                complete: true,
                tradingAppliedThroughTsNs: 100n,
                transfers: [
                    create(Proto.TransferRowSchema, {
                        transferId: "101",
                        assetId: 1,
                        amountE18: toU128(10n ** 18n),
                        balanceAfterE18: undefined,
                        isDebit: false,
                        transferCode: TransferCode.TRADE_BASE,
                        accountCode: AccountCode.TRADING,
                        tsUs: 1_000n,
                        tsNs: 1_000_000n,
                    }),
                    create(Proto.TransferRowSchema, {
                        transferId: "102",
                        assetId: 1,
                        amountE18: toU128(10n ** 18n),
                        balanceAfterE18: toU128(0n),
                        isDebit: true,
                        transferCode: TransferCode.TRADE_BASE,
                        accountCode: AccountCode.TRADING,
                        tsUs: 1_001n,
                        tsNs: 1_001_000n,
                    }),
                ],
            }),
        );

        expect(update.account).toBe("trading");
        if (update.account !== "trading") throw new Error("expected trading update");
        expect(update.transfers[0]?.balanceAfter).toBeUndefined();
        expect(update.transfers[1]?.balanceAfter).toBe("0");
    });
});
