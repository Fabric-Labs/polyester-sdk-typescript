import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { AccountScopeSchema } from "../shared/account-scope.js";
import { ValidationError } from "../shared/errors.js";
import { parse } from "../shared/validation.js";
import { formatPublicId } from "../utils/public-id.js";
import {
    CancelOrderInputSchema,
    GetOrderDetailsInputSchema,
} from "./orders/orders-input.schemas.js";
import { GetBatchReplaceStatusInputSchema } from "./orders/orders-batch.schemas.js";
import {
    BatchCancelTriggersInputSchema,
    CancelOcoInputSchema,
    CancelTriggerInputSchema,
    ListTriggersInputSchema,
} from "./triggers/trigger-input.schemas.js";
import { CreateOcoResultSchema, createTriggerSchema } from "./triggers/triggers-output.schemas.js";
import { CancelSwapInputSchema, GetSwapInputSchema, SwapSchema } from "./swap/swap.schemas.js";
import {
    GetInternalTransferInputSchema,
    GetInternalTransferResultSchema,
    ResolvedInternalTransferDestinationSchema,
} from "./internal-transfers/internal-transfers.schemas.js";
import {
    DustConversionSchema,
    GetDustConversionInputSchema,
} from "./dust-conversion/dust-conversion.schemas.js";
import {
    BacktestIdInputSchema,
    BotFundingChangeIdInputSchema,
    BotFundsReturnIdInputSchema,
    BotIdInputSchema,
    DeployProposalInputSchema,
    ListingIdInputSchema,
    StrategyIdInputSchema,
    formatBotFundsReturn,
    formatStrategy,
} from "./strategies/strategies.schemas.js";
import {
    DecideAssistantApprovalInputSchema,
    ListAssistantMessagesInputSchema,
    WatchAssistantRunInputSchema,
} from "./assistant/assistant.schemas.js";
import {
    GetSubaccountInputSchema,
    RespondSubaccountInviteInputSchema,
    SubaccountSchema,
} from "./subaccounts/subaccounts.schemas.js";
import { GetNotificationInputSchema } from "./notifications/notifications.schemas.js";
import { CancelPriceAlertInputSchema } from "./price-alerts/price-alerts.schemas.js";
import { GetStatementExportInputSchema } from "./statement-exports/statement-exports.schemas.js";
import { RevokeConnectedAppInputSchema } from "./connected-apps/connected-apps.schemas.js";
import { GetIntegratorInputSchema } from "./integrators/integrators.schemas.js";
import {
    DeleteAutoWithdrawRuleInputSchema,
    GetAutoWithdrawRuleInputSchema,
    ListAutoWithdrawRunsInputSchema,
    SetAutoWithdrawRuleEnabledInputSchema,
} from "./auto-withdraw/auto-withdraw.schemas.js";
import {
    CancelLendingWithdrawalInputSchema,
    GetLendingRequestInputSchema,
    GetPoolLossInputSchema,
} from "./lending/lending.schemas.js";
import type { SdkScales } from "../shared/decimal-surface.js";
import * as ProtoSubaccounts from "../gen/auth/v1/subaccounts_pb.js";
import * as ProtoTriggers from "../gen/triggers/v1/triggers_pb.js";
import * as ProtoSwap from "../gen/swap/v1/swap_pb.js";
import * as ProtoDust from "../gen/transfer/v1/dust_conversion_pb.js";
import * as ProtoStrategies from "../gen/strategies/v1/strategies_pb.js";
import { create } from "@bufbuild/protobuf";

const scales: SdkScales = {
    price: () => 9,
    baseQty: () => 8,
    quoteAmount: () => 9,
    marketDataVolume: () => 9,
    referencePrice: () => 9,
    ledgerAmount: () => 18,
    zippedAssetAmount: () => 18,
    ready: async () => {},
};

describe("kind-prefixed public ID contracts across services", () => {
    it("rejects bare IDs and wrong-kind prefixes with ValidationError", () => {
        const wrongKindCases: Array<[string, () => unknown]> = [
            ["AccountScope bare", () => parse(AccountScopeSchema, { subaccountId: "2" })],
            [
                "AccountScope wrong kind",
                () => parse(AccountScopeSchema, { subaccountId: formatPublicId("order", 2n) }),
            ],
            ["AccountScope leading 1", () => parse(AccountScopeSchema, { subaccountId: "acc_12" })],
            ["CancelOrder bare", () => parse(CancelOrderInputSchema, { orderId: "2" })],
            [
                "CancelOrder wrong kind",
                () => parse(CancelOrderInputSchema, { orderId: formatPublicId("trigger", 2n) }),
            ],
            [
                "GetOrderDetails wrong kind",
                () => parse(GetOrderDetailsInputSchema, { orderId: formatPublicId("account", 2n) }),
            ],
            [
                "GetBatchReplaceStatus wrong kind",
                () =>
                    parse(GetBatchReplaceStatusInputSchema, {
                        batchRequestId: formatPublicId("order", 2n),
                    }),
            ],
            ["CancelTrigger bare", () => parse(CancelTriggerInputSchema, { triggerId: "2" })],
            [
                "CancelTrigger wrong kind",
                () => parse(CancelTriggerInputSchema, { triggerId: formatPublicId("order", 2n) }),
            ],
            [
                "BatchCancelTriggers wrong kind",
                () =>
                    parse(BatchCancelTriggersInputSchema, {
                        triggerIds: [formatPublicId("order", 2n)],
                    }),
            ],
            [
                "CancelOco wrong kind (trigger instead of orderList)",
                () =>
                    parse(CancelOcoInputSchema, {
                        orderListId: formatPublicId("trigger", 2n),
                    }),
            ],
            [
                "ListTriggers wrong kind for parentOrderId",
                () =>
                    parse(ListTriggersInputSchema, {
                        parentOrderId: formatPublicId("trigger", 2n),
                    }),
            ],
            [
                "ListTriggers wrong kind for orderListId",
                () =>
                    parse(ListTriggersInputSchema, {
                        orderListId: formatPublicId("order", 2n),
                    }),
            ],
            [
                "GetSwap wrong kind",
                () => parse(GetSwapInputSchema, { swapId: formatPublicId("order", 2n) }),
            ],
            ["CancelSwap bare", () => parse(CancelSwapInputSchema, { swapId: "2" })],
            [
                "GetInternalTransfer bare decimal",
                () => parse(GetInternalTransferInputSchema, { transferId: "77001" }),
            ],
            [
                "GetInternalTransfer wrong kind (cnv_)",
                () =>
                    parse(GetInternalTransferInputSchema, {
                        transferId: formatPublicId("dustConversion", 77001n),
                    }),
            ],
            [
                "GetInternalTransfer zero (xfr_1)",
                () => parse(GetInternalTransferInputSchema, { transferId: "xfr_1" }),
            ],
            [
                "GetDustConversion bare decimal",
                () => parse(GetDustConversionInputSchema, { conversionId: "77001" }),
            ],
            [
                "GetDustConversion wrong kind (xfr_)",
                () =>
                    parse(GetDustConversionInputSchema, {
                        conversionId: formatPublicId("transfer", 77001n),
                    }),
            ],
            [
                "GetDustConversion zero (cnv_1)",
                () => parse(GetDustConversionInputSchema, { conversionId: "cnv_1" }),
            ],
            [
                "StrategyIdInputSchema wrong kind",
                () => parse(StrategyIdInputSchema, { strategyId: formatPublicId("bot", 2n) }),
            ],
            [
                "StrategyIdInputSchema zero",
                () => parse(StrategyIdInputSchema, { strategyId: "stg_1" }),
            ],
            ["GetSwapInputSchema zero", () => parse(GetSwapInputSchema, { swapId: "swp_1" })],
            [
                "GetSubaccountInputSchema zero",
                () => parse(GetSubaccountInputSchema, { subaccountId: "acc_1" }),
            ],
            [
                "BotIdInputSchema wrong kind",
                () => parse(BotIdInputSchema, { botId: formatPublicId("strategy", 2n) }),
            ],
            [
                "BacktestIdInputSchema wrong kind",
                () => parse(BacktestIdInputSchema, { backtestId: formatPublicId("proposal", 2n) }),
            ],
            [
                "DeployProposalInputSchema wrong kind",
                () =>
                    parse(DeployProposalInputSchema, {
                        proposalId: formatPublicId("backtest", 2n),
                    }),
            ],
            [
                "ListingIdInputSchema wrong kind",
                () => parse(ListingIdInputSchema, { listingId: formatPublicId("strategy", 2n) }),
            ],
            [
                "BotFundsReturnIdInputSchema wrong kind",
                () => parse(BotFundsReturnIdInputSchema, { returnId: formatPublicId("bot", 2n) }),
            ],
            [
                "BotFundingChangeIdInputSchema wrong kind",
                () => parse(BotFundingChangeIdInputSchema, { changeId: formatPublicId("bot", 2n) }),
            ],
            [
                "ListAssistantMessagesInputSchema wrong kind",
                () =>
                    parse(ListAssistantMessagesInputSchema, {
                        conversationId: formatPublicId("assistantRun", 2n),
                    }),
            ],
            [
                "WatchAssistantRunInputSchema wrong kind",
                () =>
                    parse(WatchAssistantRunInputSchema, {
                        runId: formatPublicId("conversation", 2n),
                    }),
            ],
            [
                "DecideAssistantApprovalInputSchema wrong kind",
                () =>
                    parse(DecideAssistantApprovalInputSchema, {
                        approvalId: formatPublicId("assistantRun", 2n),
                        decision: "approve",
                    }),
            ],
            [
                "GetSubaccountInputSchema wrong kind",
                () =>
                    parse(GetSubaccountInputSchema, {
                        subaccountId: formatPublicId("policy", 2n),
                    }),
            ],
            [
                "RespondSubaccountInviteInputSchema wrong kind",
                () =>
                    parse(RespondSubaccountInviteInputSchema, {
                        inviteId: formatPublicId("account", 2n),
                        action: "accept",
                    }),
            ],
            [
                "GetNotificationInputSchema wrong kind",
                () =>
                    parse(GetNotificationInputSchema, {
                        notificationId: formatPublicId("priceAlert", 2n),
                    }),
            ],
            [
                "CancelPriceAlertInputSchema wrong kind",
                () =>
                    parse(CancelPriceAlertInputSchema, {
                        alertId: formatPublicId("notification", 2n),
                    }),
            ],
            [
                "GetStatementExportInputSchema wrong kind",
                () =>
                    parse(GetStatementExportInputSchema, {
                        exportId: formatPublicId("account", 2n),
                    }),
            ],
            [
                "RevokeConnectedAppInputSchema wrong kind",
                () =>
                    parse(RevokeConnectedAppInputSchema, {
                        connectedAppId: formatPublicId("account", 2n),
                    }),
            ],
            [
                "GetIntegratorInputSchema wrong kind",
                () =>
                    parse(GetIntegratorInputSchema, {
                        integratorId: formatPublicId("order", 2n),
                    }),
            ],
            [
                "GetAutoWithdrawRuleInputSchema wrong kind",
                () =>
                    parse(GetAutoWithdrawRuleInputSchema, {
                        ruleId: formatPublicId("autoWithdrawRun", 2n),
                    }),
            ],
            [
                "GetAutoWithdrawRuleInputSchema zero",
                () => parse(GetAutoWithdrawRuleInputSchema, { ruleId: "awrl_1" }),
            ],
            [
                "SetAutoWithdrawRuleEnabledInputSchema wrong kind",
                () =>
                    parse(SetAutoWithdrawRuleEnabledInputSchema, {
                        ruleId: formatPublicId("account", 2n),
                        expectedVersion: 1,
                        enabled: false,
                    }),
            ],
            [
                "DeleteAutoWithdrawRuleInputSchema bare",
                () =>
                    parse(DeleteAutoWithdrawRuleInputSchema, {
                        ruleId: "2",
                        expectedVersion: 1,
                    }),
            ],
            [
                "ListAutoWithdrawRunsInputSchema wrong kind for ruleId",
                () =>
                    parse(ListAutoWithdrawRunsInputSchema, {
                        ruleId: formatPublicId("autoWithdrawRun", 2n),
                    }),
            ],
            [
                "GetPoolLossInputSchema wrong kind",
                () =>
                    parse(GetPoolLossInputSchema, {
                        lossId: formatPublicId("fundLot", 2n),
                    }),
            ],
            [
                "GetLendingRequestInputSchema wrong kind",
                () =>
                    parse(GetLendingRequestInputSchema, {
                        lendingRequestId: formatPublicId("liquidationReceipt", 2n),
                    }),
            ],
            [
                "CancelLendingWithdrawalInputSchema bare",
                () =>
                    parse(CancelLendingWithdrawalInputSchema, {
                        lendingRequestId: "2",
                    }),
            ],
        ];

        for (const [label, fn] of wrongKindCases) {
            expect(fn, label).toThrow(ValidationError);
        }
    });

    it("round-trips SDK output IDs cleanly into SDK inputs across standard and wide kinds", () => {
        const oco = parse(CreateOcoResultSchema, {
            orderListId: 70n,
            clientListId: "oco-1",
            takeProfitTriggerId: 71n,
            stopLossTriggerId: 72n,
            acceptedAtTsNs: 1_700_000_000_000_000_000n,
        });
        expect(oco.orderListId).toBe(formatPublicId("orderList", 70n));
        expect(oco.takeProfitTriggerId).toBe(formatPublicId("trigger", 71n));
        expect(parse(CancelOcoInputSchema, { orderListId: oco.orderListId }).orderListId).toBe(70n);
        expect(
            parse(CancelTriggerInputSchema, { triggerId: oco.takeProfitTriggerId }).triggerId,
        ).toBe(71n);

        const swap = parse(
            SwapSchema,
            create(ProtoSwap.SwapSchema, {
                swapId: 99n,
                subaccountId: 42n,
                idempotencyKey: "sw-1",
                sourceAssetId: 1,
                destinationAssetId: 2,
                amountE18: { hi: 0n, lo: 1_000_000_000_000_000_000n },
                minAmountOutE18: { hi: 0n, lo: 1n },
                status: ProtoSwap.SwapStatus.EXECUTING,
                isTerminal: false,
                createdAt: { seconds: 1_700_000_000n, nanos: 0 },
                version: 1n,
            }),
        );
        expect(parse(GetSwapInputSchema, { swapId: swap.swapId })).toEqual({
            selector: { case: "swapId", value: 99n },
        });
        expect(parse(AccountScopeSchema, { subaccountId: swap.subaccountId! })).toEqual({
            subaccountId: formatPublicId("account", 42n),
        });

        const wireTransferDecimal = "340282366920938463463374607431768211455";
        const transfer = parse(GetInternalTransferResultSchema, {
            requestId: "req-1",
            transferId: wireTransferDecimal,
            flowId: "flow_abc",
            acceptedAtTsNs: 1_700_000_000_000_000_000n,
        });
        expect(transfer.transferId).toBe("xfr_YcVfxkQb6JRzqk5kF2tNLv");
        expect(transfer.flowId).toBe("flow_abc");
        expect(
            parse(GetInternalTransferInputSchema, { transferId: transfer.transferId }),
        ).toMatchObject({
            identifier: { case: "transferId", value: wireTransferDecimal },
        });

        const wireConversionDecimal = "77001";
        const conversion = parse(DustConversionSchema, {
            conversionId: wireConversionDecimal,
            quoteId: "dq_abcdef0123456789abcdef0123456789",
            state: ProtoDust.DustConversionState.COMPLETED,
            refusalCode: 0,
            targetAssetId: 2,
            sources: [],
            payoutE18: { hi: 0n, lo: 1n },
            quotedPayoutE18: { hi: 0n, lo: 1n },
            feeE18: { hi: 0n, lo: 0n },
            feeBps: 0,
            createdAt: { seconds: 1_700_000_000n, nanos: 0 },
        });
        expect(conversion.conversionId).toBe("cnv_Ptc");
        expect(conversion.quoteId).toBe("dq_abcdef0123456789abcdef0123456789");
        expect(
            parse(GetDustConversionInputSchema, { conversionId: conversion.conversionId }),
        ).toEqual({ conversionId: wireConversionDecimal });

        const strategy = formatStrategy(
            create(ProtoStrategies.StrategySchema, {
                strategyId: 5n,
                name: "Grid",
                revision: 1n,
            }),
        );
        expect(parse(StrategyIdInputSchema, { strategyId: strategy.strategyId })).toEqual({
            strategyId: 5n,
        });

        const fundsReturn = formatBotFundsReturn(
            create(ProtoStrategies.BotFundsReturnSchema, {
                returnId: 11n,
                botId: 3n,
            }),
        );
        expect(parse(BotFundsReturnIdInputSchema, { returnId: fundsReturn.returnId })).toEqual({
            returnId: 11n,
        });
        expect(parse(BotIdInputSchema, { botId: fundsReturn.botId })).toEqual({ botId: 3n });
    });

    it("never emits <prefix>_1 for unset 0n proto IDs", () => {
        const subaccount = v.parse(
            SubaccountSchema,
            create(ProtoSubaccounts.SubaccountSchema, {
                id: 42n,
                label: "Desk",
                smartAccountAddress: "0x0000000000000000000000000000000000000001",
                status: ProtoSubaccounts.SubaccountStatus.ACTIVE,
                role: ProtoSubaccounts.SubaccountRole.OWNER,
                subaccountPolicyId: 0n,
            }),
        );
        expect(subaccount.subaccountPolicyId).toBe("");

        const trigger = v.parse(createTriggerSchema(scales), {
            triggerId: 11n,
            subaccountId: 0n,
            symbolId: 1,
            status: ProtoTriggers.TriggerStatus.STATUS_ARMED,
            parentOrderId: 0n,
            orderListId: 0n,
            qtyScaled: 1_000_000_000n,
            feeAsset: 2,
            selfTradePreventionMode: 0,
            configuration: { case: undefined },
            clientTriggerId: "c1",
            terminalReason: { case: undefined },
            runtimeDetails: { case: undefined },
            version: 1,
        });
        expect(trigger.triggerId).toBe(formatPublicId("trigger", 11n));
        expect(trigger.subaccountId).toBe("");
        expect(trigger.parentOrderId).toBeUndefined();
        expect(trigger.orderListId).toBeUndefined();

        const zeroTransfer = parse(GetInternalTransferResultSchema, {
            requestId: "req-zero",
            transferId: "0",
            flowId: "flow_zero",
            acceptedAtTsNs: 1_700_000_000_000_000_000n,
        });
        expect(zeroTransfer.transferId).toBe("");

        const zeroDestination = parse(ResolvedInternalTransferDestinationSchema, {
            rootAccountPublicId: "acc_1",
            subaccountPublicId: "ord_2",
            smartAccountAddress: "0x0000000000000000000000000000000000000001",
        });
        expect(zeroDestination.rootAccountId).toBeUndefined();
        expect(zeroDestination.subaccountId).toBeUndefined();
    });
});
