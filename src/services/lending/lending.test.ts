import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";
import * as LendingExplorerProto from "../../gen/lending/v1/lending_explorer_pb.js";
import * as LendingProto from "../../gen/lending/v1/lending_pb.js";
import * as LendingReadProto from "../../gen/lending/v1/lending_read_pb.js";
import * as LendingSettingsProto from "../../gen/lending/v1/lending_settings_pb.js";
import { createErrorMappingTransport } from "../../shared/connect-error-mapping.js";
import {
    PreconditionFailedError,
    ResourceNotFoundError,
    RevisionConflictError,
    StepUpRequiredError,
    ValidationError,
} from "../../shared/errors.js";
import {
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
        position: { epoch: 4n, sequence: 99n },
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
    const service = new LendingService(
        { publicApi: publicApi.transport, authApi: authApi.transport },
        subaccountResolverStub(opts.resolverDefault ?? null),
    );
    return { publicApi, authApi, service };
}

function rejectingSettingsService(code: Code, errorCode: LendingProto.ErrorCode) {
    const err = new ConnectError("rejected", code, undefined, [
        {
            desc: LendingProto.ErrorDetailSchema,
            value: create(LendingProto.ErrorDetailSchema, { code: errorCode }),
        },
    ]);
    const raw = rejectingUnaryTransport(err);
    const mapped = createErrorMappingTransport(raw);
    return new LendingService({ publicApi: mapped, authApi: mapped });
}

describe("LendingService", () => {
    it("reads pools and rate history over publicApi and enforces semantic bounds", async () => {
        const { publicApi, authApi, service } = createService({
            publicResponse: {
                pools: [rawPool()],
                pool: rawPool({ covering: undefined }),
                points: [
                    create(LendingReadProto.RatePointSchema, {
                        startTime: ts(1_700_000_000),
                        borrowAprPercent: "5.25",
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
            covering: { pendingLoss: "12", nextCutDecisionTime: 1_700_003_600_000 },
            position: { epoch: "4", sequence: "99" },
        });

        const pool = await service.getPool({ assetId: 2, poolKind: "regular" });
        expect(pool.covering).toBeNull();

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

    it("reads emergency funds, entries, losses, holdings, and liquidation receipts over publicApi", async () => {
        const lossId = formatPublicId("lendingLoss", 41n);
        const lotId = formatPublicId("fundLot", 52n);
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
        const rawLot = create(LendingExplorerProto.FundLotSchema, {
            lotId: 52n,
            owner: LendingExplorerProto.FundOwner.FUND,
            debtAssetId: 2,
            openedAt: ts(1_700_000_500),
            receiptId: 63n,
            content: {
                assetId: 1,
                claimPoolKind: LendingProto.PoolKind.POOL_KIND_UNSPECIFIED,
                amountE18: e18(3n),
            },
            considerationE18: e18(100n),
            recoveredE18: e18(40n),
            state: LendingExplorerProto.LotState.DISPOSING,
        });
        const rawReceipt = create(LendingExplorerProto.LiquidationReceiptSchema, {
            receiptId: 63n,
            startedAt: ts(1_700_000_000),
            endedAt: ts(1_700_000_010),
            endReason: LendingExplorerProto.LiquidationEndReason.TARGET_MET,
            trigger: {
                healthFactor: "0.95",
                collateralValueUsdE18: e18(1000n),
                debtValueUsdE18: e18(900n),
                prices: [
                    { assetId: 1, indexPriceUsdE18: e18(50000n), priceTime: ts(1_700_000_000) },
                ],
            },
            steps: [
                {
                    stepNumber: 1,
                    kind: LendingExplorerProto.LiquidationStepKind.SALE,
                    outcome: LendingExplorerProto.LiquidationStepOutcome.COMPLETED,
                    endedAt: ts(1_700_000_005),
                    sale: {
                        soldAssetId: 1,
                        quantityE18: e18(1n),
                        soldE18: e18(1n),
                        debtAssetId: 2,
                        proceedsFloorE18: e18(49000n),
                        proceedsE18: e18(49500n),
                        retainedAssetId: 0,
                        retainedE18: e18(0n),
                        legs: [
                            {
                                legNumber: 1,
                                symbolId: 1,
                                side: LendingExplorerProto.FillSide.SELL,
                                outcome: LendingExplorerProto.LiquidationStepOutcome.COMPLETED,
                                fills: [
                                    {
                                        price: "49500",
                                        quantityE18: e18(1n),
                                        filledAt: ts(1_700_000_005),
                                    },
                                ],
                            },
                        ],
                    },
                },
            ],
            penalty: {
                assetId: 2,
                totalE18: e18(15n),
                liquidatorPartE18: e18(10n),
                fundPartE18: e18(5n),
            },
            remainingEquityUsdE18: e18(100n),
            healthFactorAfter: "1.15",
            badDebt: [
                {
                    assetId: 2,
                    amountE18: e18(10n),
                    absorbed: [
                        {
                            bearer: LendingExplorerProto.LossBearer.POOL_SPREAD,
                            amountE18: e18(10n),
                        },
                    ],
                },
            ],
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
                        position: { epoch: 1n, sequence: 2n },
                    }),
                ],
                totalValueUsdE18: e18(0n),
                unvaluedCount: 1,
                valuedAt: ts(1_700_000_000),
                entries: [
                    create(LendingExplorerProto.FundEntrySchema, {
                        assetId: 2,
                        poolKind: LendingProto.PoolKind.REGULAR,
                        kind: LendingExplorerProto.FundEntryKind.PURCHASE_OUT,
                        owner: LendingExplorerProto.FundOwner.FUND,
                        amountE18: e18(100n),
                        balanceAfterE18: e18(400n),
                        committedAt: ts(1_700_000_500),
                        receiptId: 63n,
                        lotId: 52n,
                    }),
                ],
                losses: [rawLoss],
                loss: rawLoss,
                lots: [rawLot],
                lot: rawLot,
                receipts: [rawReceipt],
                receipt: rawReceipt,
                nextPageToken: "",
            },
        });

        const summary = await service.getEmergencyFund();
        expect(authApi.calls).toHaveLength(0);
        expect(summary.funds[0]).toMatchObject({
            coveringLossId: lossId,
            valueUsd: null,
            position: { epoch: "1", sequence: "2" },
        });
        expect(summary.unvaluedCount).toBe(1);

        const entries = await service.listEmergencyFundEntries({
            assetId: 2,
            poolKind: "regular",
            kind: "purchase_out",
            owner: "fund",
            startTime: 1_700_000_000_000,
            endTime: 1_700_001_000_000,
        });
        expect(entries.entries[0]).toMatchObject({
            kind: "purchase_out",
            owner: "fund",
            receiptId,
            lossId: null,
            lotId,
        });

        const losses = await service.listPoolLosses({ assetId: 2, poolKind: "regular" });
        expect(losses.losses[0]?.lossId).toBe(lossId);
        expect(losses.losses[0]?.cut?.kind).toBe("window_end");

        const singleLoss = await service.getPoolLoss({ lossId });
        expect(publicApi.lastCall()?.message).toEqual({ lossId: 41n });
        expect(singleLoss.lossId).toBe(lossId);

        const holdings = await service.listFundHoldings({ owner: "fund", state: "disposing" });
        expect(holdings.lots[0]?.lotId).toBe(lotId);
        expect(holdings.lots[0]?.content?.claimPoolKind).toBeNull();
        expect(holdings.lots[0]?.parentLotId).toBeNull();

        const lot = await service.getFundLot({ lotId });
        expect(publicApi.lastCall()?.message).toEqual({ lotId: 52n });
        expect(lot.receiptId).toBe(receiptId);

        const receipts = await service.listLiquidationReceipts({ assetId: 1 });
        expect(receipts.receipts[0]?.receiptId).toBe(receiptId);
        expect(receipts.receipts[0]?.badDebt[0]?.lossId).toBeNull();

        const receipt = await service.getLiquidationReceipt({ receiptId });
        expect(publicApi.lastCall()?.message).toEqual({ receiptId: 63n });
        expect(receipt.steps[0]?.sale?.legs[0]?.side).toBe("sell");

        // Reject wrong public ID kinds
        await expect(service.getPoolLoss({ lossId: lotId })).rejects.toBeInstanceOf(
            ValidationError,
        );
        await expect(service.getFundLot({ lotId: receiptId })).rejects.toBeInstanceOf(
            ValidationError,
        );
        await expect(service.getLiquidationReceipt({ receiptId: lossId })).rejects.toBeInstanceOf(
            ValidationError,
        );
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

        await expect(
            rejectingSettingsService(Code.NotFound, LendingProto.ErrorCode.POOL_NOT_FOUND).getPool({
                assetId: 99,
                poolKind: "regular",
            }),
        ).rejects.toBeInstanceOf(ResourceNotFoundError);
    });
});
