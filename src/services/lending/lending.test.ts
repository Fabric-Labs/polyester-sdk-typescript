import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it, vi } from "vitest";
import * as LendingExplorerProto from "../../gen/lending/v1/lending_explorer_pb.js";
import * as LendingProto from "../../gen/lending/v1/lending_pb.js";
import * as LendingReadProto from "../../gen/lending/v1/lending_read_pb.js";
import * as LendingServiceProto from "../../gen/lending/v1/lending_service_pb.js";
import * as LendingSettingsProto from "../../gen/lending/v1/lending_settings_pb.js";
import { createErrorMappingTransport } from "../../shared/connect-error-mapping.js";
import {
    OutcomeUnknownError,
    PreconditionFailedError,
    RateLimitError,
    ResourceNotFoundError,
    RevisionConflictError,
    StepUpRequiredError,
    ValidationError,
} from "../../shared/errors.js";
import {
    realtimeClientStub,
    rejectingUnaryTransport,
    subaccountResolverStub,
    unaryTransport,
} from "../../testing/service-harness.js";
import { isFreshStepUpRequiredError } from "../../utils/connect-mfa-errors.js";
import { formatPublicId } from "../../utils/public-id.js";
import { toU128 } from "../../utils/u128.js";
import { LendingService } from "./lending.js";
import { LENDING_MAX_ASSET_ID } from "./lending.schemas.js";

const ts = (seconds: number) => ({ seconds: BigInt(seconds), nanos: 0 });
const e18 = (whole: bigint) => toU128(whole * 10n ** 18n);

function rawPool(overrides: Record<string, unknown> = {}) {
    return create(LendingReadProto.PoolSchema, {
        assetId: 2,
        poolKind: LendingProto.PoolKind.REGULAR,
        status: LendingReadProto.PoolStatus.ENABLED,
        supplyAvailable: true,
        borrowAvailable: true,
        suppliedE18: e18(1000n),
        borrowedE18: e18(400n),
        utilizationPercent: "40",
        borrowAprPercent: "5.25",
        lenderApyPercent: "1.95",
        lenderRatio: "1.000000000000000000123456789",
        supplyCapE18: e18(5000n),
        borrowCapE18: e18(4000n),
        supplyHeadroomE18: e18(4000n),
        borrowHeadroomE18: e18(3600n),
        withdrawableNowE18: e18(600n),
        withdrawalQueueEntries: 2n,
        withdrawalQueueAmountE18: e18(50n),
        curve: {
            baseBorrowAprPercent: "1",
            kinkUtilizationPercent: "80",
            kinkBorrowAprPercent: "8",
            fullBorrowAprPercent: "50",
            utilizationCapPercent: "95",
            borrowAprCeilingPercent: "100",
        },
        interestChargedUndistributedE18: e18(1n),
        covering: {
            pendingLossE18: e18(12n),
            nextCutDecisionTime: ts(1_700_003_600),
        },
        version: "R42XHbwHXH6AJtq7MS5LnQ",
        minSupplyE18: e18(1n),
        amountDecimals: 6,
        ...overrides,
    });
}

function createService(
    opts: {
        publicResponse?: Record<string, unknown>;
        authResponse?: Record<string, unknown>;
        resolverDefault?: string | null;
    } = {},
) {
    const publicApi = unaryTransport(opts.publicResponse ?? {});
    const authApi = unaryTransport(opts.authResponse ?? {});
    const realtime = realtimeClientStub();
    const service = new LendingService(
        { publicApi: publicApi.transport, authApi: authApi.transport },
        realtime.realtime,
        subaccountResolverStub(opts.resolverDefault ?? null),
    );
    return { publicApi, authApi, realtime, service };
}

function rejectingSettingsService(
    code: Code,
    errorCode: LendingProto.ErrorCode,
    detail: { currentPositionRevision?: bigint } = {},
) {
    const err = new ConnectError("rejected", code, undefined, [
        {
            desc: LendingProto.ErrorDetailSchema,
            value: create(LendingProto.ErrorDetailSchema, { code: errorCode, ...detail }),
        },
    ]);
    const raw = rejectingUnaryTransport(err);
    const mapped = createErrorMappingTransport(raw);
    return new LendingService(
        { publicApi: mapped, authApi: mapped },
        realtimeClientStub().realtime,
    );
}

describe("LendingService", () => {
    it("reads pools and rate history over publicApi and enforces semantic bounds", async () => {
        const { publicApi, authApi, service } = createService({
            publicResponse: {
                pools: [rawPool()],
                pool: rawPool({
                    covering: undefined,
                    minSupplyE18: undefined,
                    amountDecimals: 0,
                }),
                points: [
                    create(LendingReadProto.RatePointSchema, {
                        startTime: ts(1_700_000_000),
                        borrowAprPercent: "5.25",
                        lenderAprPercent: "1.89",
                        utilizationPercent: "40",
                        suppliedE18: e18(1000n),
                        borrowedE18: e18(400n),
                    }),
                ],
                gaps: [
                    create(LendingReadProto.RateGapSchema, {
                        startTime: ts(1_700_003_600),
                        endTime: ts(1_700_007_200),
                    }),
                ],
                nextPageToken: "YWJjZA",
            },
        });

        const pools = await service.listPools({ poolKind: "regular" });
        expect(publicApi.lastCall()?.method.name).toBe("ListPools");
        expect(authApi.calls).toHaveLength(0);
        expect(pools).toHaveLength(1);
        expect(pools[0]).toMatchObject({
            assetId: 2,
            poolKind: "regular",
            status: "enabled",
            supplied: "1000",
            borrowed: "400",
            withdrawalQueueEntries: "2",
            lenderRatio: "1.000000000000000000123456789",
            covering: { pendingLoss: "12", nextCutDecisionTime: 1_700_003_600_000 },
            version: "R42XHbwHXH6AJtq7MS5LnQ",
            minSupply: "1",
            amountDecimals: 6,
        });

        const pool = await service.getPool({ assetId: 2, poolKind: "regular" });
        expect(pool.covering).toBeNull();
        expect(pool).toMatchObject({ minSupply: "0", amountDecimals: 0 });

        const history = await service.getPoolRateHistory({
            assetId: 2,
            poolKind: "regular",
            interval: "one_hour",
            startTime: 1_700_000_000_000,
            endTime: 1_700_086_400_000,
            limit: 500,
            pageToken: "YWJjZA",
        });
        expect(publicApi.lastCall()?.method.name).toBe("GetPoolRateHistory");
        expect(history).toEqual({
            points: [
                {
                    startTime: 1_700_000_000_000,
                    borrowAprPercent: "5.25",
                    lenderAprPercent: "1.89",
                    utilizationPercent: "40",
                    supplied: "1000",
                    borrowed: "400",
                },
            ],
            gaps: [{ startTime: 1_700_003_600_000, endTime: 1_700_007_200_000 }],
            nextPageToken: "YWJjZA",
        });

        // Asset ID bounds: 1..2^29-1
        await expect(service.getPool({ assetId: 0, poolKind: "regular" })).rejects.toBeInstanceOf(
            ValidationError,
        );
        await expect(
            service.getPool({ assetId: LENDING_MAX_ASSET_ID + 1, poolKind: "regular" }),
        ).rejects.toBeInstanceOf(ValidationError);

        // Rate history window, limit, and unpadded base64url pageToken bounds
        await expect(
            service.getPoolRateHistory({
                assetId: 2,
                poolKind: "regular",
                interval: "one_hour",
                startTime: 1_700_000_000_000,
                endTime: 1_700_000_000_000,
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
            service.getPoolRateHistory({
                assetId: 2,
                poolKind: "regular",
                interval: "one_hour",
                startTime: 0,
                endTime: 60_000,
                limit: 1501,
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        for (const badToken of ["a", "abcde", "YWJj=", "a".repeat(257), "bad token"]) {
            await expect(
                service.getPoolRateHistory({
                    assetId: 2,
                    poolKind: "regular",
                    interval: "one_hour",
                    startTime: 0,
                    endTime: 60_000,
                    pageToken: badToken,
                }),
            ).rejects.toBeInstanceOf(ValidationError);
        }
    });

    it("reads and updates account lending settings and auto-lend over authApi with FieldMask and stepUpToken", async () => {
        const subId = formatPublicId("account", 7n);
        const { publicApi, authApi, service } = createService({
            resolverDefault: subId,
            authResponse: {
                stored: create(LendingSettingsProto.StoredLendingSettingsSchema, {
                    settings: {
                        marginEnabled: true,
                        maxBorrowAprPercent: "12.5",
                        openOrderPriority: LendingSettingsProto.OpenOrderPriority.KEEP_QUOTES,
                        assetRanking: [1, 2],
                    },
                    revision: 4n,
                }),
                applied: undefined,
                pendingFields: ["margin_enabled"],
                autoLend: [
                    create(LendingSettingsProto.AutoLendSettingSchema, {
                        assetId: 2,
                        poolKind: LendingProto.PoolKind.REGULAR,
                        stored: {
                            autoLend: { enabled: true, floorE18: e18(50n) },
                            revision: 2n,
                        },
                        applied: { enabled: false, floorE18: e18(0n) },
                        pendingFields: ["enabled", "floor_e18"],
                    }),
                ],
            },
        });

        const state = await service.getSettings();
        expect(publicApi.calls).toHaveLength(0);
        expect(authApi.lastCall()?.method.name).toBe("GetLendingSettings");
        expect(authApi.lastCall()?.message).toEqual({ subaccountId: 7n });
        expect(state).toEqual({
            stored: {
                settings: {
                    marginEnabled: true,
                    maxBorrowAprPercent: "12.5",
                    openOrderPriority: "keep_quotes",
                    assetRanking: [1, 2],
                },
                revision: "4",
            },
            applied: null,
            pendingFields: ["margin_enabled"],
            autoLend: [
                {
                    assetId: 2,
                    poolKind: "regular",
                    stored: { autoLend: { enabled: true, floor: "50" }, revision: "2" },
                    applied: { enabled: false, floor: "0" },
                    pendingFields: ["enabled", "floor_e18"],
                },
            ],
        });

        // Create settings with explicit expectedRevision "0", empty assetRanking, and stepUpToken
        await service.updateSettings(
            {
                account: "main",
                expectedRevision: "0",
                marginEnabled: true,
                maxBorrowAprPercent: "9999.9999999",
                openOrderPriority: "cancel_orders_first",
                assetRanking: [],
            },
            { stepUpToken: "proof-1" },
        );
        expect(authApi.lastCall()?.method.name).toBe("UpdateLendingSettings");
        expect(new Headers(authApi.lastCall()?.headers).get("X-Auth-Step-Up")).toBe("proof-1");
        expect(authApi.lastCall()?.message).toEqual({
            expectedRevision: 0n,
            settings: {
                marginEnabled: true,
                maxBorrowAprPercent: "9999.9999999",
                openOrderPriority: LendingSettingsProto.OpenOrderPriority.CANCEL_ORDERS_FIRST,
                assetRanking: [],
            },
            updateMask: {
                paths: [
                    "margin_enabled",
                    "max_borrow_apr_percent",
                    "open_order_priority",
                    "asset_ranking",
                ],
            },
        });

        // Settings validation bounds
        await expect(service.updateSettings({ expectedRevision: "1" })).rejects.toBeInstanceOf(
            ValidationError,
        );
        for (const badApr of ["", "-1", "+5", "10000", "1.12345678", "1e2", "1.", ".5"]) {
            await expect(
                service.updateSettings({ expectedRevision: "1", maxBorrowAprPercent: badApr }),
            ).rejects.toBeInstanceOf(ValidationError);
        }
        await expect(
            service.updateSettings({ expectedRevision: "1", assetRanking: [1, 1] }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
            service.updateSettings({
                expectedRevision: "1",
                assetRanking: Array.from({ length: 17 }, (_, i) => i + 1),
            }),
        ).rejects.toBeInstanceOf(ValidationError);

        // SetAutoLend
        const autoLendRes = createService({
            authResponse: {
                assetId: 2,
                poolKind: LendingProto.PoolKind.REGULAR,
                stored: create(LendingSettingsProto.StoredAutoLendSchema, {
                    autoLend: { enabled: true, floorE18: e18(0n) },
                    revision: 1n,
                }),
            },
        });
        const updatedAutoLend = await autoLendRes.service.setAutoLend({
            assetId: 2,
            poolKind: "regular",
            enabled: true,
            floor: "0",
            expectedRevision: "0",
        });
        expect(autoLendRes.authApi.lastCall()?.method.name).toBe("SetAutoLend");
        expect(autoLendRes.authApi.lastCall()?.message).toEqual({
            assetId: 2,
            poolKind: LendingProto.PoolKind.REGULAR,
            enabled: true,
            floorE18: { hi: 0n, lo: 0n },
            expectedRevision: 0n,
        });
        expect(updatedAutoLend).toEqual({
            assetId: 2,
            poolKind: "regular",
            stored: { autoLend: { enabled: true, floor: "0" }, revision: "1" },
        });
    });

    it("reads emergency funds and pool losses over publicApi", async () => {
        const lossId = formatPublicId("lendingLoss", 41n);
        const receiptId = formatPublicId("liquidationReceipt", 63n);

        const rawLoss = create(LendingExplorerProto.PoolLossSchema, {
            lossId: 41n,
            assetId: 2,
            poolKind: LendingProto.PoolKind.REGULAR,
            status: LendingExplorerProto.LossStatus.CUT,
            startedAt: ts(1_700_000_000),
            endedAt: ts(1_700_003_600),
            pendingE18: e18(0n),
            declarations: [{ amountE18: e18(10n), declaredAt: ts(1_700_000_000), receiptId: 63n }],
            payments: [
                {
                    bearer: LendingExplorerProto.LossBearer.EMERGENCY_FUND,
                    amountE18: e18(8n),
                    paidAt: ts(1_700_001_000),
                },
            ],
            cut: {
                kind: LendingExplorerProto.CutKind.WINDOW_END,
                amountE18: e18(2n),
                cutAt: ts(1_700_003_600),
            },
        });
        const { publicApi, authApi, service } = createService({
            publicResponse: {
                funds: [
                    create(LendingExplorerProto.EmergencyFundSchema, {
                        assetId: 2,
                        poolKind: LendingProto.PoolKind.REGULAR,
                        cashE18: e18(500n),
                        treasuryBackstopCashE18: e18(1000n),
                        borrowedE18: e18(10000n),
                        targetPercentOfBorrows: "5",
                        targetE18: e18(500n),
                        progressPercent: "100",
                        spreadSharePercent: "10",
                        coveringLossId: 41n,
                        valueUsdE18: undefined,
                        poolVersion: "v-fund",
                    }),
                ],
                totalValueUsdE18: e18(0n),
                unvaluedCount: 1,
                valuedAt: ts(1_700_000_000),
                losses: [rawLoss],
                loss: rawLoss,
                nextPageToken: "",
            },
        });

        const summary = await service.getEmergencyFund();
        expect(authApi.calls).toHaveLength(0);
        expect(summary.funds[0]).toMatchObject({
            coveringLossId: lossId,
            valueUsd: null,
            poolVersion: "v-fund",
        });
        expect(summary.unvaluedCount).toBe(1);

        const losses = await service.listPoolLosses({ assetId: 2, poolKind: "regular" });
        expect(losses.losses[0]?.lossId).toBe(lossId);
        expect(losses.losses[0]?.cut?.kind).toBe("window_end");
        expect(losses.losses[0]?.declarations[0]?.receiptId).toBe(receiptId);

        const singleLoss = await service.getPoolLoss({ lossId });
        expect(publicApi.lastCall()?.message).toEqual({ lossId: 41n });
        expect(singleLoss.lossId).toBe(lossId);

        // Reject wrong public ID kinds
        await expect(service.getPoolLoss({ lossId: receiptId })).rejects.toBeInstanceOf(
            ValidationError,
        );
    });

    it("reads liquidation receipts over publicApi", async () => {
        const receiptId = formatPublicId("liquidationReceipt", 63n);
        const { StepKind, Outcome, Side } = {
            StepKind: LendingExplorerProto.LiquidationStepKind,
            Outcome: LendingExplorerProto.LiquidationStepOutcome,
            Side: LendingExplorerProto.FillSide,
        };
        const raw = create(LendingExplorerProto.LiquidationReceiptSchema, {
            receiptId: 63n,
            startedAt: ts(1_700_000_000),
            endedAt: ts(1_700_000_600),
            endReason: LendingExplorerProto.LiquidationEndReason.BACKSTOP_TAKEOVER,
            trigger: {
                healthFactor: "0.98",
                collateralValueUsdE18: e18(980n),
                debtValueUsdE18: e18(900n),
                prices: [
                    { assetId: 1, indexPriceUsdE18: e18(50_000n), priceTime: ts(1_700_000_000) },
                ],
            },
            steps: [
                {
                    stepNumber: 1,
                    kind: StepKind.CANCEL_ORDERS,
                    outcome: Outcome.COMPLETED,
                    ordersCancelledCount: 3,
                },
                {
                    stepNumber: 2,
                    kind: StepKind.SALE,
                    outcome: Outcome.INCOMPLETE,
                    endedAt: ts(1_700_000_100),
                    sale: {
                        soldAssetId: 1,
                        quantityE18: e18(3n),
                        soldE18: e18(2n),
                        debtAssetId: 2,
                        proceedsFloorE18: e18(95n),
                        proceedsE18: e18(0n),
                        retainedAssetId: 7,
                        retainedE18: e18(4n),
                        legs: [
                            {
                                legNumber: 1,
                                symbolId: 101,
                                side: Side.SELL,
                                outcome: Outcome.COMPLETED,
                                fills: [
                                    {
                                        price: "49999.5",
                                        quantityE18: e18(2n),
                                        filledAt: ts(1_700_000_050),
                                    },
                                ],
                            },
                        ],
                    },
                },
                {
                    stepNumber: 3,
                    kind: StepKind.TAKEOVER,
                    outcome: Outcome.COMPLETED,
                    takeover: {
                        buyer: LendingExplorerProto.FundOwner.TREASURY,
                        debtAssetId: 2,
                        paidE18: e18(90n),
                        items: [
                            { content: { assetId: 1, amountE18: e18(1n) }, lotId: 5n },
                            {
                                content: {
                                    assetId: 7,
                                    claimPoolKind: LendingProto.PoolKind.REGULAR,
                                    amountE18: e18(4n),
                                },
                                inKind: true,
                            },
                        ],
                    },
                },
            ],
            penalty: {
                assetId: 2,
                totalE18: e18(5n),
                liquidatorPartE18: e18(3n),
                fundPartE18: e18(2n),
            },
            healthFactorAfter: "0",
            badDebt: [
                {
                    assetId: 2,
                    amountE18: e18(10n),
                    absorbed: [
                        {
                            bearer: LendingExplorerProto.LossBearer.EMERGENCY_FUND,
                            amountE18: e18(8n),
                        },
                    ],
                    lossId: 41n,
                },
            ],
        });
        const { publicApi, authApi, service } = createService({
            publicResponse: { receipts: [raw], receipt: raw, nextPageToken: "YWJjZA" },
        });

        const page = await service.listLiquidationReceipts({
            assetId: 2,
            startTime: 1_700_000_000_000,
            endTime: 1_700_000_600_001,
            limit: 10,
        });
        expect(publicApi.lastCall()?.message).toMatchObject({
            assetId: 2,
            startTime: { seconds: 1_700_000_000n, nanos: 0 },
            endTime: { seconds: 1_700_000_600n, nanos: 1_000_000 },
            limit: 10,
            pageToken: "",
        });
        expect(page.nextPageToken).toBe("YWJjZA");

        const receipt = await service.getLiquidationReceipt({ receiptId });
        expect(publicApi.lastCall()?.message).toEqual({ receiptId: 63n });
        expect(authApi.calls).toHaveLength(0);
        expect(page.receipts).toEqual([receipt]);
        expect(receipt).toMatchObject({
            receiptId,
            startedAt: 1_700_000_000_000,
            endedAt: 1_700_000_600_000,
            endReason: "backstop_takeover",
            trigger: {
                healthFactor: "0.98",
                collateralValueUsd: "980",
                prices: [{ assetId: 1, indexPriceUsd: "50000", priceTime: 1_700_000_000_000 }],
            },
            penalty: { assetId: 2, total: "5", liquidatorPart: "3", fundPart: "2" },
            remainingEquityUsd: "0",
            badDebt: [
                {
                    assetId: 2,
                    amount: "10",
                    absorbed: [{ bearer: "emergency_fund", amount: "8" }],
                    lossId: formatPublicId("lendingLoss", 41n),
                },
            ],
        });
        const [cancel, sale, takeover] = receipt.steps;
        expect(cancel).toMatchObject({
            kind: "cancel_orders",
            outcome: "completed",
            endedAt: null,
            ordersCanceledCount: 3,
            sale: null,
            takeover: null,
        });
        expect(sale?.sale).toEqual({
            soldAssetId: 1,
            qty: "3",
            soldQty: "2",
            debtAssetId: 2,
            proceedsFloor: "95",
            proceeds: "0",
            retained: { assetId: 7, amount: "4" },
            legs: [
                {
                    legNumber: 1,
                    symbolId: 101,
                    side: "sell",
                    outcome: "completed",
                    fills: [{ price: "49999.5", qty: "2", filledAt: 1_700_000_050_000 }],
                },
            ],
        });
        expect(takeover?.takeover?.items).toEqual([
            {
                assetId: 1,
                claimPoolKind: null,
                amount: "1",
                inKind: false,
                lotId: formatPublicId("fundLot", 5n),
            },
            { assetId: 7, claimPoolKind: "regular", amount: "4", inKind: true, lotId: null },
        ]);

        await service.listLiquidationReceipts();
        expect(publicApi.lastCall()?.message).toEqual({ limit: 0, pageToken: "" });
        await expect(
            service.listLiquidationReceipts({ startTime: 2_000, endTime: 2_000 }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
            service.getLiquidationReceipt({ receiptId: formatPublicId("lendingLoss", 41n) }),
        ).rejects.toBeInstanceOf(ValidationError);
    });

    it("reads lending requests and the lending account over authApi", async () => {
        const rawRequest = create(LendingReadProto.LendingRequestSchema, {
            lendingRequestId: 7n,
            terms: {
                assetId: 2,
                poolKind: LendingProto.PoolKind.REGULAR,
                command: LendingReadProto.LendingCommand.WITHDRAW,
                all: true,
                notAfter: ts(1_700_000_600),
                expectedPositionRevision: 3n,
            },
            admittedAt: ts(1_700_000_000),
            result: LendingReadProto.LendingRequestResult.QUEUED,
            settledE18: e18(4n),
            withdrawalQueue: { withdrawalsAhead: 0n },
        });
        const { publicApi, authApi, service } = createService({
            resolverDefault: formatPublicId("account", 9n),
            authResponse: {
                answer: LendingReadProto.LendingRequestAnswer.ADMITTED,
                request: rawRequest,
                unresolvedReason: LendingReadProto.UnresolvedReason.UNRESOLVED_REASON_UNSPECIFIED,
                admissions: [],
                requests: [
                    rawRequest,
                    create(LendingReadProto.LendingRequestSchema, {
                        lendingRequestId: 8n,
                        result: LendingReadProto.LendingRequestResult.POOL_REFUSED,
                        poolRefusal: 999 as LendingReadProto.PoolRefusal,
                    }),
                    create(LendingReadProto.LendingRequestSchema, {
                        lendingRequestId: 9n,
                        result: LendingReadProto.LendingRequestResult.POOL_REFUSED,
                        poolRefusal: LendingReadProto.PoolRefusal.WITHDRAWAL_RESUPPLIED,
                    }),
                ],
                nextPageToken: "YWJjZA",
                version: "q0l1hF0y5mV3x2cXJ8mM2g",
                liquidationStatus: LendingReadProto.LiquidationStatus.NOT_LIQUIDATING,
                healthStatus: LendingReadProto.HealthStatus.VALUED,
                health: create(LendingReadProto.LendingAccountHealthSchema, {
                    healthFactor: "1.7",
                    valuedAt: ts(1_700_000_100),
                }),
                positions: [
                    create(LendingReadProto.LendingPositionSchema, {
                        assetId: 2,
                        poolKind: LendingProto.PoolKind.REGULAR,
                        suppliedE18: e18(105n),
                        suppliedPrincipalE18: e18(100n),
                        suppliedInterestE18: e18(5n),
                        supplyShares: toU128(1234n),
                        borrowedE18: e18(7n),
                        borrowedUnbookedE18: e18(2n),
                        poolVersion: "R42XHbwHXH6AJtq7MS5LnQ",
                    }),
                ],
            },
        });

        const lookup = await service.getRequest({
            lendingRequestId: formatPublicId("lendingRequest", 7n),
        });
        expect(publicApi.calls).toHaveLength(0);
        expect(authApi.lastCall()?.method.name).toBe("GetLendingRequest");
        expect(authApi.lastCall()?.message).toEqual({
            subaccountId: 9n,
            target: { case: "lendingRequestId", value: 7n },
        });
        expect(lookup).toEqual({
            answer: "admitted",
            unresolvedReason: null,
            admissions: [],
            request: {
                lendingRequestId: formatPublicId("lendingRequest", 7n),
                terms: {
                    assetId: 2,
                    poolKind: "regular",
                    command: "withdraw",
                    amount: null,
                    all: true,
                    notAfter: 1_700_000_600_000,
                    expectedPositionRevision: "3",
                },
                admittedAt: 1_700_000_000_000,
                result: "queued",
                settled: "4",
                poolRefusal: null,
                coveredUntil: null,
                withdrawalQueue: { withdrawalsAhead: "0" },
            },
        });

        await service.getRequest({
            account: "main",
            requestId: "my-supply-1",
            terms: {
                assetId: 2,
                poolKind: "regular",
                command: "supply",
                amount: "1.5",
                notAfter: 1_700_000_600_000,
            },
        });
        expect(authApi.lastCall()?.message).toEqual({
            target: { case: "requestId", value: "my-supply-1" },
            terms: {
                assetId: 2,
                poolKind: LendingProto.PoolKind.REGULAR,
                command: LendingReadProto.LendingCommand.SUPPLY,
                amountE18: toU128(15n * 10n ** 17n),
                all: false,
                notAfter: ts(1_700_000_600),
            },
        });
        await expect(service.getRequest({})).rejects.toBeInstanceOf(ValidationError);
        await expect(
            service.getRequest({
                lendingRequestId: formatPublicId("lendingRequest", 7n),
                requestId: "x",
            }),
        ).rejects.toBeInstanceOf(ValidationError);

        const page = await service.listRequests({ limit: 10 });
        expect(authApi.lastCall()?.message).toEqual({ subaccountId: 9n, limit: 10, pageToken: "" });
        expect(page.nextPageToken).toBe("YWJjZA");
        // An unknown refusal still reads as a refusal: result decides.
        expect(page.requests[1]).toMatchObject({
            result: "pool_refused",
            poolRefusal: "unspecified",
        });
        expect(page.requests[2]).toMatchObject({
            result: "pool_refused",
            poolRefusal: "withdrawal_resupplied",
        });

        const account = await service.getAccount({ account: "main" });
        expect(authApi.lastCall()?.method.name).toBe("GetLendingAccount");
        expect(authApi.lastCall()?.message).toEqual({});
        expect(account).toEqual({
            version: "q0l1hF0y5mV3x2cXJ8mM2g",
            positions: [
                {
                    assetId: 2,
                    poolKind: "regular",
                    supplied: "105",
                    suppliedPrincipal: "100",
                    suppliedInterest: "5",
                    supplyShares: "1234",
                    borrowed: "7",
                    borrowedUnbooked: "2",
                    poolVersion: "R42XHbwHXH6AJtq7MS5LnQ",
                },
            ],
            healthStatus: "valued",
            health: { healthFactor: "1.7", valuedAt: 1_700_000_100_000 },
            liquidationStatus: "not_liquidating",
            liquidation: null,
            lastLiquidation: null,
        });
    });

    it("reads an account's open and last liquidation", async () => {
        const { LiquidationStatus } = LendingReadProto;
        const { service } = createService({
            authResponse: create(LendingReadProto.GetLendingAccountResponseSchema, {
                liquidationStatus: LiquidationStatus.LIQUIDATING,
                // Its receipt is not recorded yet.
                liquidation: { startedAt: ts(1_700_000_200) },
                lastLiquidation: {
                    receiptId: 5n,
                    startedAt: ts(1_700_000_000),
                    endedAt: ts(1_700_000_100),
                    endReason: LendingExplorerProto.LiquidationEndReason.RESTORED_BY_USER,
                },
            }),
        });
        await expect(service.getAccount()).resolves.toMatchObject({
            liquidationStatus: "liquidating",
            liquidation: {
                receiptId: null,
                startedAt: 1_700_000_200_000,
                endedAt: null,
                endReason: "unspecified",
            },
            lastLiquidation: {
                receiptId: formatPublicId("liquidationReceipt", 5n),
                startedAt: 1_700_000_000_000,
                endedAt: 1_700_000_100_000,
                endReason: "restored_by_user",
            },
        });
    });

    it.each([
        [LendingReadProto.LiquidationStatus.NOT_LIQUIDATING, "not_liquidating"],
        [LendingReadProto.LiquidationStatus.LIQUIDATION_UNAVAILABLE, "liquidation_unavailable"],
        [999 as LendingReadProto.LiquidationStatus, "unspecified"],
    ])("reads liquidation status %s as %s", async (liquidationStatus, label) => {
        const { service } = createService({
            authResponse: create(LendingReadProto.GetLendingAccountResponseSchema, {
                liquidationStatus,
            }),
        });
        await expect(service.getAccount()).resolves.toMatchObject({
            liquidationStatus: label,
            liquidation: null,
        });
    });

    it.each([
        [LendingReadProto.HealthStatus.NO_DEBT, "no_debt"],
        [LendingReadProto.HealthStatus.PRICE_UNAVAILABLE, "price_unavailable"],
        [LendingReadProto.HealthStatus.HEALTH_UNAVAILABLE, "health_unavailable"],
        [LendingReadProto.HealthStatus.HEALTH_STATUS_UNSPECIFIED, "unspecified"],
        [999 as LendingReadProto.HealthStatus, "unspecified"],
    ])("reads health status %s as %s with null health", async (healthStatus, label) => {
        const { service } = createService({
            authResponse: create(LendingReadProto.GetLendingAccountResponseSchema, {
                healthStatus,
            }),
        });
        await expect(service.getAccount()).resolves.toMatchObject({
            healthStatus: label,
            health: null,
        });
    });

    it("supplies, withdraws and cancels with a request ID and a 10-minute default deadline", async () => {
        const { authApi, service } = createService({
            authResponse: create(LendingServiceProto.SupplyResponseSchema, {
                lendingRequestId: 7n,
                admittedAt: ts(1_700_000_000),
            }),
        });
        const before = Date.now();

        const supplied = await service.supply({ assetId: 2, poolKind: "regular", amount: "10" });
        expect(supplied).toEqual({
            lendingRequestId: formatPublicId("lendingRequest", 7n),
            admittedAt: 1_700_000_000_000,
        });
        const supplyCall = authApi.lastCall()?.message as LendingServiceProto.SupplyRequest;
        expect(authApi.lastCall()?.method.name).toBe("Supply");
        expect(supplyCall.amountE18).toEqual(e18(10n));
        expect(supplyCall.requestId).toMatch(/^[0-9a-f-]{32,36}$/);
        const notAfterMs = Number(supplyCall.notAfter?.seconds) * 1000;
        expect(notAfterMs).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000 + 599_000);
        expect(notAfterMs).toBeLessThanOrEqual(Date.now() + 600_000);

        // A caller-supplied request resends identically.
        const retryInput = {
            assetId: 2,
            poolKind: "regular",
            amount: "10",
            requestId: "supply-1",
            notAfter: 1_700_000_600_000,
        } as const;
        await service.supply(retryInput);
        const first = authApi.lastCall()?.message;
        await service.supply(retryInput);
        expect(authApi.lastCall()?.message).toEqual(first);

        await service.withdraw({
            assetId: 2,
            poolKind: "regular",
            all: true,
            requestId: "withdraw-1",
            notAfter: 1_700_000_600_000,
            expectedPositionRevision: "3",
        });
        expect(authApi.lastCall()?.message).toEqual({
            assetId: 2,
            poolKind: LendingProto.PoolKind.REGULAR,
            amount: { case: "all", value: true },
            requestId: "withdraw-1",
            notAfter: ts(1_700_000_600),
            expectedPositionRevision: 3n,
        });
        await expect(
            service.withdraw({ assetId: 2, poolKind: "regular", amount: "1", all: true }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(service.withdraw({ assetId: 2, poolKind: "regular" })).rejects.toBeInstanceOf(
            ValidationError,
        );
        await expect(
            service.supply({ assetId: 2, poolKind: "regular", amount: "1", requestId: "" }),
        ).rejects.toBeInstanceOf(ValidationError);

        await service.repay({
            assetId: 2,
            poolKind: "regular",
            amount: "1.5",
            requestId: "repay-1",
            notAfter: 1_700_000_600_000,
        });
        expect(authApi.lastCall()?.method.name).toBe("Repay");
        expect(authApi.lastCall()?.message).toEqual({
            assetId: 2,
            poolKind: LendingProto.PoolKind.REGULAR,
            amount: { case: "amountE18", value: toU128(15n * 10n ** 17n) },
            requestId: "repay-1",
            notAfter: ts(1_700_000_600),
        });
        await service.repay({ assetId: 2, poolKind: "regular", all: true });
        expect(authApi.lastCall()?.message).toMatchObject({ amount: { case: "all", value: true } });
        await expect(service.repay({ assetId: 2, poolKind: "regular" })).rejects.toBeInstanceOf(
            ValidationError,
        );

        await expect(
            service.cancelWithdrawal({
                lendingRequestId: formatPublicId("lendingRequest", 7n),
                notAfter: 1_700_000_600_000,
            }),
        ).resolves.toBeUndefined();
        expect(authApi.lastCall()?.message).toEqual({
            lendingRequestId: 7n,
            notAfter: ts(1_700_000_600),
        });
    });

    it("maps lending error details to RevisionConflictError, PreconditionFailedError, StepUpRequiredError, and ResourceNotFoundError", async () => {
        await expect(
            rejectingSettingsService(
                Code.Aborted,
                LendingProto.ErrorCode.SETTINGS_REVISION_CONFLICT,
            ).updateSettings({ expectedRevision: "1", marginEnabled: false }),
        ).rejects.toBeInstanceOf(RevisionConflictError);

        await expect(
            rejectingSettingsService(
                Code.Aborted,
                LendingProto.ErrorCode.SETTINGS_CHANGE_PENDING,
            ).updateSettings({ expectedRevision: "1", maxBorrowAprPercent: "10" }),
        ).rejects.toBeInstanceOf(PreconditionFailedError);

        let stepUpErr: unknown;
        try {
            await rejectingSettingsService(
                Code.PermissionDenied,
                LendingProto.ErrorCode.STEP_UP_REQUIRED,
            ).updateSettings({ expectedRevision: "1", marginEnabled: true });
        } catch (err) {
            stepUpErr = err;
        }
        expect(stepUpErr).toBeInstanceOf(StepUpRequiredError);
        expect(isFreshStepUpRequiredError(stepUpErr)).toBe(true);

        const supplyInput = { assetId: 2, poolKind: "regular", amount: "1" } as const;
        let positionErr: unknown;
        try {
            await rejectingSettingsService(
                Code.FailedPrecondition,
                LendingProto.ErrorCode.POSITION_CHANGED,
                { currentPositionRevision: 18_446_744_073_709_551_615n },
            ).withdraw({ ...supplyInput, expectedPositionRevision: "3" });
        } catch (err) {
            positionErr = err;
        }
        expect(positionErr).toBeInstanceOf(RevisionConflictError);
        expect((positionErr as RevisionConflictError).detail).toEqual({
            service: "lending",
            code: "POSITION_CHANGED",
            currentPositionRevision: "18446744073709551615",
        });

        const unknown = rejectingSettingsService(
            Code.Unavailable,
            LendingProto.ErrorCode.OUTCOME_UNKNOWN,
        ).supply(supplyInput);
        await expect(unknown).rejects.toBeInstanceOf(OutcomeUnknownError);
        await expect(unknown).rejects.toMatchObject({ retryable: false });

        for (const code of [
            LendingProto.ErrorCode.RATE_LIMIT_EXCEEDED,
            LendingProto.ErrorCode.SYSTEM_RATE_LIMITED,
        ]) {
            await expect(
                rejectingSettingsService(Code.ResourceExhausted, code).supply(supplyInput),
            ).rejects.toBeInstanceOf(RateLimitError);
        }

        await expect(
            rejectingSettingsService(
                Code.Unavailable,
                LendingProto.ErrorCode.REPAY_ALREADY_OPEN,
            ).repay({ ...supplyInput, requestId: "repay-1", notAfter: 1_700_000_600_000 }),
        ).rejects.toMatchObject({ retryable: true, detail: { code: "REPAY_ALREADY_OPEN" } });

        await expect(
            rejectingSettingsService(
                Code.FailedPrecondition,
                LendingProto.ErrorCode.SETTINGS_FROZEN,
            ).updateSettings({ expectedRevision: "1", maxBorrowAprPercent: "10" }),
        ).rejects.toMatchObject({ retryable: false, detail: { code: "SETTINGS_FROZEN" } });

        await expect(
            rejectingSettingsService(
                Code.Unavailable,
                LendingProto.ErrorCode.ACCOUNT_STATE_UNAVAILABLE,
            ).getAccount(),
        ).rejects.toMatchObject({
            retryable: true,
            detail: { code: "ACCOUNT_STATE_UNAVAILABLE" },
        });

        await expect(
            rejectingSettingsService(Code.NotFound, LendingProto.ErrorCode.POOL_NOT_FOUND).getPool({
                assetId: 99,
                poolKind: "regular",
            }),
        ).rejects.toBeInstanceOf(ResourceNotFoundError);
    });
});

describe("LendingService streams", () => {
    const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    /** A `public:lending:pools` publication, as the backend sends it. */
    function poolUpdate(version: string, overrides: Record<string, unknown> = {}) {
        return {
            assetId: 7,
            poolKind: "REGULAR",
            status: "ENABLED",
            supplyAvailable: true,
            borrowAvailable: false,
            supplied: "250",
            borrowed: "125",
            utilizationPercent: "50",
            borrowAprPercent: "6",
            lenderApyPercent: "2.9",
            lenderRatio: "0.000001",
            supplyCap: "1000",
            borrowCap: "500",
            supplyHeadroom: "750",
            borrowHeadroom: "375",
            withdrawableNow: "125",
            withdrawalQueueEntries: "0",
            withdrawalQueueAmount: "0",
            curve: {
                baseBorrowAprPercent: "1",
                kinkUtilizationPercent: "80",
                kinkBorrowAprPercent: "9",
                fullBorrowAprPercent: "15",
                utilizationCapPercent: "95",
                borrowAprCeilingPercent: "18",
            },
            interestChargedUndistributed: "0",
            version,
            minSupply: "1",
            amountDecimals: 6,
            ...overrides,
        };
    }

    it("streams pool updates as listed pools, every one in the order it arrives", () => {
        const { realtime, service } = createService();
        const onEvent = vi.fn();
        const onOpen = vi.fn();
        service.subscribePools({ onEvent, onOpen });
        const sub = realtime.subscribeParams!;
        expect(sub.channel).toBe("public:lending:pools");

        sub.handlers.onSubscribed?.();
        sub.handlers.onPublication(
            json(
                poolUpdate("v1", {
                    covering: { pendingLoss: "3.5", nextCutDecisionTime: "2026-12-19T12:00:00Z" },
                }),
            ),
        );
        sub.handlers.onPublication(json(poolUpdate("v1", { assetId: 8 }))); // another pool
        sub.handlers.onPublication(json(poolUpdate("v2")));
        sub.handlers.onPublication(poolUpdate("v1")); // an injected realtime may pass objects

        expect(onOpen).toHaveBeenCalledTimes(1);
        expect(onEvent.mock.calls.map(([p]) => `${p.assetId} ${p.version}`)).toEqual([
            "7 v1",
            "8 v1",
            "7 v2",
            "7 v1",
        ]);
        expect(onEvent.mock.calls[0]?.[0]).toEqual({
            assetId: 7,
            poolKind: "regular",
            status: "enabled",
            supplyAvailable: true,
            borrowAvailable: false,
            supplied: "250",
            borrowed: "125",
            utilizationPercent: "50",
            borrowAprPercent: "6",
            lenderApyPercent: "2.9",
            lenderRatio: "0.000001",
            supplyCap: "1000",
            borrowCap: "500",
            supplyHeadroom: "750",
            borrowHeadroom: "375",
            withdrawableNow: "125",
            withdrawalQueueEntries: "0",
            withdrawalQueueAmount: "0",
            curve: poolUpdate("v1").curve,
            interestChargedUndistributed: "0",
            covering: { pendingLoss: "3.5", nextCutDecisionTime: Date.UTC(2026, 11, 19, 12) },
            version: "v1",
            minSupply: "1",
            amountDecimals: 6,
        });
    });

    it("reports an undecodable pool update to onError and keeps streaming", () => {
        const { realtime, service } = createService();
        const onEvent = vi.fn();
        const onError = vi.fn();
        service.subscribePools({ onEvent, onError });
        const sub = realtime.subscribeParams!;

        sub.handlers.onPublication(new TextEncoder().encode("{"));
        sub.handlers.onPublication(json({ assetId: 7 }));
        sub.handlers.onPublication(json(poolUpdate("v1")));

        expect(onError).toHaveBeenCalledTimes(2);
        expect(onError).toHaveBeenCalledWith(
            expect.objectContaining({ channel: "public:lending:pools", type: "decode" }),
        );
        expect(onEvent).toHaveBeenCalledTimes(1);
    });

    it("streams the account's lending request updates", () => {
        const { realtime, service } = createService();
        const onEvent = vi.fn();
        const onClose = vi.fn();
        const onError = vi.fn();
        const accountId = formatPublicId("account", 42n);
        service.subscribeRequests({ accountId, onEvent, onClose, onError });
        const sub = realtime.subscribeParams!;
        expect(sub.channel).toBe(`private:lending:account:${accountId}`);

        sub.handlers.onPublication(
            json({
                assetId: 7,
                kind: "withdrawalQueue",
                lendingRequestId: "lrq_4pZ7GHReyv",
                poolKind: "REGULAR",
            }),
        );
        sub.handlers.onPublication(
            json({ assetId: 7, kind: "request", lendingRequestId: "lrq_1", poolKind: "REGULAR" }),
        );
        sub.handlers.onPublication(json({ kind: "liquidation", liquidationReceiptId: "liq_1" }));
        // A later server may add a kind; it is skipped, not reported.
        sub.handlers.onPublication(json({ kind: "somethingNew", assetId: 7 }));
        expect(onError).not.toHaveBeenCalled();
        sub.handlers.onPublication(json({ kind: "request" }));
        expect(onError).toHaveBeenCalledTimes(1);
        sub.handlers.onUnsubscribed?.();

        expect(onEvent.mock.calls.map(([u]) => u)).toEqual([
            {
                kind: "withdrawal_queue",
                lendingRequestId: "lrq_4pZ7GHReyv",
                assetId: 7,
                poolKind: "regular",
            },
            { kind: "request", lendingRequestId: "lrq_1", assetId: 7, poolKind: "regular" },
            { kind: "liquidation", liquidationReceiptId: "liq_1" },
        ]);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(() => service.subscribeRequests({ accountId: "42", onEvent })).toThrow(
            ValidationError,
        );
    });
});
