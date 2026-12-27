import * as v from "valibot";
import { PRICE_SCALE } from "../../catalogs/readers.js";
import type * as Proto from "../../gen/notifications/v1/notifications_pb.js";
import { E18_SCALE, scaledToDecimalOutput } from "../../shared/decimal-surface.js";
import { enumLabel } from "../../shared/proto-enum-codec.js";
import { optionalPublicIdInputSchema, publicIdInputSchema } from "../../shared/schemas.js";
import { formatNullablePublicId, formatPublicIdOrEmpty } from "../../utils/public-id.js";
import { tsObjToMs } from "../../utils/time.js";
import { msToTimestamp } from "../../utils/timestamp.js";
import { fromU128 } from "../../utils/u128.js";
import { LiquidationEndReasonCodec, PoolKindCodec } from "../lending/lending.codecs.js";
import { orderErrorCodeName } from "../orders/order-errors.schemas.js";
import {
    PriceAlertDirectionCodec,
    PriceAlertPriceSourceCodec,
} from "../price-alerts/price-alerts.codecs.js";
import { BotPauseReasonCodec, BotRefusalCodeCodec } from "../strategies/strategies.codecs.js";
import {
    formatActivityApiKeyDetails,
    formatActivityPolicyDetails,
} from "../subaccounts/subaccounts.schemas.js";
import {
    AdminKeyActionCodec,
    AutoWithdrawFundsLocationCodec,
    BrokerAllowlistActionCodec,
    BrokerAllowlistChangeFailureCodec,
    BrokerAllowlistChangeStatusCodec,
    BrokerAllowlistEventCodec,
    NOTIFICATION_CATEGORY_VALUES,
    NOTIFICATION_READ_STATE_VALUES,
    NotificationCategoryCodec,
    NotificationReadStateCodec,
    NotificationTypeCodec,
    TelegramApprovalActionCodec,
    TelegramApprovalNotSentReasonCodec,
    TelegramApprovalResultCodec,
} from "./notifications.codecs.js";

const NotificationIdInputSchema = publicIdInputSchema("notification", "notificationId");

/** Omit or pass empty for every category. */
const CategoriesInputSchema = v.optional(
    v.pipe(
        v.array(v.picklist(NOTIFICATION_CATEGORY_VALUES)),
        v.transform((categories) =>
            categories.map((category) => NotificationCategoryCodec.inputToProto[category]),
        ),
    ),
);

const TimestampMsInputSchema = v.pipe(
    v.number(),
    v.integer(),
    v.minValue(0),
    v.maxValue(Number.MAX_SAFE_INTEGER),
);

export const ListNotificationsInputSchema = v.pipe(
    v.strictObject({
        categories: CategoriesInputSchema,
        /** Only read or only unread notifications; omit for both. */
        readState: v.optional(v.picklist(NOTIFICATION_READ_STATE_VALUES)),
        /** Epoch ms, inclusive. */
        startTime: v.optional(TimestampMsInputSchema),
        /** Epoch ms, exclusive; after `startTime` when both are set. */
        endTime: v.optional(TimestampMsInputSchema),
        /** Page size: default 25, at most 100. */
        limit: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100))),
        /** Previous `nextPageToken`; reuse only with the same filters. */
        pageToken: v.optional(v.pipe(v.string(), v.trim())),
    }),
    v.check(
        ({ startTime, endTime }) =>
            startTime === undefined || endTime === undefined || endTime > startTime,
        "endTime: must be after startTime",
    ),
    v.transform(({ readState, startTime, endTime, ...input }) => ({
        ...input,
        readState: readState && NotificationReadStateCodec.inputToProto[readState],
        startTime: startTime === undefined ? undefined : msToTimestamp(startTime),
        endTime: endTime === undefined ? undefined : msToTimestamp(endTime),
    })),
);

export type ListNotificationsInput = v.InferInput<typeof ListNotificationsInputSchema>;

export const GetNotificationInputSchema = v.strictObject({
    notificationId: NotificationIdInputSchema,
});

export type GetNotificationInput = v.InferInput<typeof GetNotificationInputSchema>;

export const MarkNotificationsInputSchema = v.strictObject({
    /** One to 100 distinct notification IDs. */
    notificationIds: v.pipe(
        v.array(NotificationIdInputSchema),
        v.minLength(1, "At least one notification ID is required."),
        v.maxLength(100, "At most 100 notification IDs are allowed."),
        v.check((ids) => new Set(ids).size === ids.length, "Notification IDs must be distinct."),
    ),
});

export type MarkNotificationsInput = v.InferInput<typeof MarkNotificationsInputSchema>;

export const MarkAllNotificationsReadInputSchema = v.strictObject({
    categories: CategoriesInputSchema,
    /**
     * Mark only this notification and older ones. Pass the newest one shown, so one that arrives
     * later stays unread; omit to mark every notification that exists when the call runs.
     */
    throughNotificationId: optionalPublicIdInputSchema("notification", "throughNotificationId"),
});

export type MarkAllNotificationsReadInput = v.InferInput<
    typeof MarkAllNotificationsReadInputSchema
>;

/*
 * Outputs are formatted straight from the decoded messages, like the assistant's run events.
 * The `detail` oneof becomes a `type`-tagged union; a case this build does not know becomes
 * `{ type: "unspecified" }`, and the notification's `title` and `text` describe it.
 */

const price = (ticks: bigint) => scaledToDecimalOutput(ticks, PRICE_SCALE);

function formatDetail(detail: Proto.Notification["detail"]) {
    switch (detail.case) {
        case "priceAlert": {
            const notice = detail.value;
            return {
                type: "price_alert" as const,
                /** The alert's ID in `client.priceAlerts`. */
                alertId: formatPublicIdOrEmpty("priceAlert", notice.alertId),
                symbolId: notice.symbolId,
                direction: enumLabel(PriceAlertDirectionCodec.protoToOutput, notice.direction),
                priceSource: enumLabel(
                    PriceAlertPriceSourceCodec.protoToOutput,
                    notice.priceSource,
                ),
                /** Alert price, as a decimal string. */
                price: price(notice.priceTicks),
                /** Price that fired the alert, as a decimal string. */
                triggeredPrice: price(notice.triggeredPriceTicks),
                triggeredAt: tsObjToMs(notice.triggeredAt) ?? null,
            };
        }
        case "telegramApproval": {
            const notice = detail.value;
            return {
                type: "telegram_approval" as const,
                /** The approval's ID in `client.assistant`. */
                approvalId: formatPublicIdOrEmpty("approval", notice.approvalId),
                action: enumLabel(TelegramApprovalActionCodec.protoToOutput, notice.action),
                /** Trading account (subaccount) the action acted on. */
                accountId: formatPublicIdOrEmpty("account", notice.accountId),
                /** Label of the trading account when the notification was recorded; empty when none. */
                accountLabel: notice.accountLabel ?? "",
                /** Numeric spot market identifier of the action; 0 when it names no single market. */
                symbolId: notice.symbolId ?? 0,
                /** Market symbol, e.g. `"SOL-USDT"`; empty when `symbolId` is 0. */
                symbol: notice.symbol ?? "",
                summary: notice.summary,
                /** Key parameters in display order, such as market, side and quantity. */
                parameters: notice.parameters.map(({ label, value, amount }) => ({
                    label,
                    value,
                    ...(amount ? { amount: { value: amount.value, asset: amount.asset } } : {}),
                })),
                approvedAt: tsObjToMs(notice.approvedAt) ?? null,
                /** What happened after the approval; null until the action ends. Not cached/immutable across reads. */
                outcome: notice.outcome
                    ? {
                          result: enumLabel(
                              TelegramApprovalResultCodec.protoToOutput,
                              notice.outcome.result,
                          ),
                          notSentReason: enumLabel(
                              TelegramApprovalNotSentReasonCodec.protoToOutput,
                              notice.outcome.notSentReason,
                          ),
                          items: (notice.outcome.items ?? []).map((item) => ({
                              clientOrderId: item.clientOrderId,
                              orderId: formatNullablePublicId("order", item.orderId),
                              rejectReason: item.rejectReason,
                          })),
                          recordedAt: tsObjToMs(notice.outcome.recordedAt) ?? null,
                      }
                    : null,
            };
        }
        case "brokerAllowlist": {
            const notice = detail.value;
            return {
                type: "broker_allowlist_change" as const,
                broker: notice.broker,
                /** Sub-account ID of the broker vault. */
                vaultAccountId: formatPublicIdOrEmpty("account", notice.vaultAccountId),
                /** The vault's label when the change was requested; empty when none. */
                vaultLabel: notice.vaultLabel ?? "",
                /** The change's ID; key the broker's vault allowlist view on it. */
                changeId: formatPublicIdOrEmpty("allowlistChange", notice.changeId),
                event: enumLabel(BrokerAllowlistEventCodec.protoToOutput, notice.event),
                action: enumLabel(BrokerAllowlistActionCodec.protoToOutput, notice.action),
                /** Destination chain ID, as a decimal string. */
                destinationChainId: notice.destinationChainId.toString(),
                destinationAddress: notice.destinationAddress,
                /** The requesting member's name for an added address; empty when none. */
                label: notice.label,
                /**
                 * Account ID of the member who requested the change. Show a `change_requested`
                 * the caller did not make prominently: an added address becomes payable 24 hours
                 * after it is listed.
                 */
                requestedByAccountId: formatPublicIdOrEmpty("account", notice.requestedByAccountId),
                /** Username of the member who requested the change; empty when none. */
                requestedByUsername: notice.requestedByUsername ?? "",
                /** Live status of the change as of this read; null when the caller may no longer read the broker. */
                currentState: notice.currentState
                    ? {
                          status: enumLabel(
                              BrokerAllowlistChangeStatusCodec.protoToOutput,
                              notice.currentState.status,
                          ),
                          failure: enumLabel(
                              BrokerAllowlistChangeFailureCodec.protoToOutput,
                              notice.currentState.failure,
                          ),
                          closedAt: tsObjToMs(notice.currentState.closedAt) ?? null,
                          payableFrom: tsObjToMs(notice.currentState.payableFrom) ?? null,
                      }
                    : null,
            };
        }
        case "telegramLink": {
            const notice = detail.value;
            return {
                /** A Telegram account was linked; if the caller did not link it, unlink it. */
                type: "telegram_linked" as const,
                linkedAt: tsObjToMs(notice.linkedAt) ?? null,
                /** Numeric Telegram user ID, as a decimal string. */
                telegramUserId: notice.telegramUserId ?? "",
                /** Telegram username without `"@"` when linked; empty when none. */
                telegramUsername: notice.telegramUsername ?? "",
                /** Display name as Telegram reported it when linked. */
                telegramDisplayName: notice.telegramDisplayName ?? "",
                /** IP address of the session that confirmed the link. */
                sourceIp: notice.sourceIp ?? "",
                /** User agent of that session; empty when none. */
                userAgent: notice.userAgent ?? "",
            };
        }
        case "adminKeyAction": {
            const notice = detail.value;
            const changes =
                notice.changes?.case === "apiKeyChanges"
                    ? {
                          type: "api_key" as const,
                          ...formatActivityApiKeyDetails(notice.changes.value),
                      }
                    : notice.changes?.case === "policyChanges"
                      ? {
                            type: "policy" as const,
                            ...formatActivityPolicyDetails(notice.changes.value),
                        }
                      : null;
            return {
                /** An admin API key changed a key or policy; if nobody on the account did, revoke it. */
                type: "admin_key_action" as const,
                adminKeyId: notice.adminKeyId,
                /** Label of the admin key when it made the change; empty when none. */
                adminKeyLabel: notice.adminKeyLabel ?? "",
                action: enumLabel(AdminKeyActionCodec.protoToOutput, notice.action),
                /** The API key changed; empty for a sub-account policy change. */
                keyId: notice.keyId,
                /** Label of the API key changed; empty for a sub-account policy change or unlabeled key. */
                keyLabel: notice.keyLabel ?? "",
                /** Null for the main account, or for a sub-account policy update. */
                subaccountId: formatNullablePublicId("account", notice.subaccountId),
                /** Label of the sub-account when the change was made; empty when none. */
                subaccountLabel: notice.subaccountLabel ?? "",
                /** API key policy for `set_api_key_policy`, sub-account policy for the sub-account actions; null when none. */
                policyId: formatNullablePublicId("policy", notice.policyId),
                /** Name of `policyId` when the change was made; empty when none. */
                policyName: notice.policyName ?? "",
                /** Name of the replaced policy on policy-binding changes; empty when none. */
                previousPolicyName: notice.previousPolicyName ?? "",
                /** What the change changed, with values before and after; null when absent. */
                changes,
                /** Count of added IP allowlist entries omitted beyond the first 64. */
                ipAllowlistAddedNotShown: notice.ipAllowlistAddedNotShown ?? 0,
                /** Count of removed IP allowlist entries omitted beyond the first 64. */
                ipAllowlistRemovedNotShown: notice.ipAllowlistRemovedNotShown ?? 0,
                sourceIp: notice.sourceIp,
                changedAt: tsObjToMs(notice.changedAt) ?? null,
            };
        }
        case "autoWithdraw": {
            const notice = detail.value;
            return {
                /** Auto-withdraw payout outcome or rule pause. */
                type: "auto_withdraw" as const,
                /** Main account the rule belongs to, or that owns the sub-account; for a QuickSwap broker vault, the broker's main account. */
                accountId: formatPublicIdOrEmpty("account", notice.accountId),
                /** Sub-account the rule belongs to (e.g. a QuickSwap broker vault); null when the rule belongs to the main account. */
                subaccountId: formatNullablePublicId("account", notice.subaccountId),
                /** Broker name when the rule belongs to a QuickSwap broker vault; empty otherwise. */
                broker: notice.broker,
                /** Public ID of the rule (`awrl_…`). */
                ruleId: formatPublicIdOrEmpty("autoWithdrawRule", notice.ruleId),
                /** Rule version that ran or paused; for a skip without a run, the version checked at the scheduled time. */
                ruleVersion: notice.ruleVersion,
                /** Public ID of the run (`awr_…`); null for a rule pause, or for a fixed payout skipped at its scheduled check before a run started. */
                runId: formatNullablePublicId("autoWithdrawRun", notice.runId),
                /** Ledger asset of the payout, or the asset whose payout paused the rule; 0 when no payout did. */
                assetId: notice.assetId,
                /**
                 * Payout amount as an 18-decimal string. Meaning depends on the notification `type`:
                 * - `auto_withdraw_payout_sent`: gross amount withdrawn from the account, network
                 *   fee included (the destination receives less by the network fee).
                 * - `auto_withdraw_payout_failed`: gross amount of the attempted payout, network
                 *   fee included (`fundsLocation` says where those funds are).
                 * - `auto_withdraw_payout_skipped_insufficient_balance`: net amount the destination
                 *   was to receive (the network fee comes on top).
                 * - `auto_withdraw_rule_paused`: `null`.
                 */
                amount:
                    notice.amountE18 === undefined
                        ? null
                        : scaledToDecimalOutput(fromU128(notice.amountE18), E18_SCALE),
                /** Destination chain ID, as a decimal string (`"0"` for a pause no payout caused). */
                destinationChainId: notice.destinationChainId.toString(),
                /** Canonical destination address; empty for a pause no payout caused. */
                destinationAddress: notice.destinationAddress,
                /** Destination-network transaction hash; empty when none. */
                txHash: notice.txHash,
                /** Where the funds are; `"unspecified"` on every type except `auto_withdraw_payout_failed`. */
                fundsLocation: enumLabel(
                    AutoWithdrawFundsLocationCodec.protoToOutput,
                    notice.fundsLocation,
                ),
                /** Machine-readable failure or pause reason; empty otherwise. */
                reason: notice.reason,
                /** The rule's label on `ruleVersion`; empty when that version had none. */
                ruleName: notice.ruleName,
                occurredAt: tsObjToMs(notice.occurredAt) ?? null,
            };
        }
        case "bot": {
            const notice = detail.value;
            return {
                /** Trading bot refusal, recovery, pause or message notice. */
                type: "bot" as const,
                /** Public bot ID (`bot_…`). */
                botId: formatPublicIdOrEmpty("bot", notice.botId),
                /** The owner's label for the bot when the notification was created. */
                botName: notice.botName,
                /** Public ID of the bot's own sub-account (`acc_…`). */
                subaccountId: formatPublicIdOrEmpty("account", notice.subaccountId),
                /** Refusal run for `bot_orders_refused` and `bot_orders_resumed`; null for `bot_paused`. */
                refusals: notice.refusals
                    ? {
                          refusedOrders: notice.refusals.refusedOrders,
                          since: tsObjToMs(notice.refusals.since) ?? null,
                          latestCode: enumLabel(
                              BotRefusalCodeCodec.protoToOutput,
                              notice.refusals.latestCode,
                          ),
                          /** Exchange error code when `latestCode` is `"exchange_refused"`; null otherwise. */
                          latestExchangeCode:
                              notice.refusals.latestExchangeCode === 0
                                  ? null
                                  : orderErrorCodeName(notice.refusals.latestExchangeCode),
                          latestSymbolId: notice.refusals.latestSymbolId,
                          latestSymbol: notice.refusals.latestSymbol,
                          latestAt: tsObjToMs(notice.refusals.latestAt) ?? null,
                      }
                    : null,
                /** `bot_orders_refused` only: true when an earlier notification already reported these refusals. */
                continuing: notice.continuing,
                /** `bot_orders_resumed` only: when the exchange accepted the bot's order; null otherwise. */
                resumedAt: tsObjToMs(notice.resumedAt) ?? null,
                /** `bot_paused` only: why the bot paused; `"unspecified"` otherwise. */
                pauseReason: enumLabel(BotPauseReasonCodec.protoToOutput, notice.pauseReason),
                /** `bot_paused` only: when the bot paused; null otherwise. */
                pausedAt: tsObjToMs(notice.pausedAt) ?? null,
                /** `bot_calls_failing` and `bot_calls_recovered` only: the bot's failed calls; null otherwise. */
                callFailures: notice.callFailures
                    ? {
                          /** Calls that had failed (failing) or failed before recovery (recovered); at least 1. */
                          failedCalls: notice.callFailures.failedCalls,
                          since: tsObjToMs(notice.callFailures.since) ?? null,
                          /** Handler the first failed call ran, e.g. `"on_candle"`. */
                          firstHandler: notice.callFailures.firstHandler,
                          /** `bot_calls_recovered` only; null otherwise. */
                          recoveredAt: tsObjToMs(notice.callFailures.recoveredAt) ?? null,
                          /** `bot_calls_failing` only: the latest error, one line of plain text; render it escaped. */
                          latestError: notice.callFailures.latestError,
                      }
                    : null,
                /**
                 * `bot_message` only: the bot author's own words, untrusted. Render it as plain
                 * text apart from the title and text, never as markup or a link; empty otherwise.
                 */
                message: notice.message,
                /** `bot_message` only: messages held back unsent since the bot's previous delivered message; 0 when none. */
                heldBackMessages: notice.heldBackMessages,
                /**
                 * `bot_message` only: when the bot sent it (its event's time; the hourly limit counts
                 * by it). The notification's `createdAt` is its delivery, which can be later; null
                 * otherwise.
                 */
                sentAt: tsObjToMs(notice.sentAt) ?? null,
            };
        }
        case "marginRestricted": {
            const notice = detail.value;
            return {
                /** The trading account can no longer add risk; read the lending account for its state. */
                type: "margin_restricted" as const,
                tradingAccountId: formatPublicIdOrEmpty("account", notice.tradingAccountId),
                restrictedAt: tsObjToMs(notice.restrictedAt) ?? null,
                /** Health factor with open orders at their worst outcome, as a decimal string; null when unavailable. */
                worstCaseHealthFactor: notice.worstCaseHealthFactor ?? null,
            };
        }
        case "liquidationStarted": {
            const notice = detail.value;
            return {
                type: "liquidation_started" as const,
                tradingAccountId: formatPublicIdOrEmpty("account", notice.tradingAccountId),
                /** Public ID of the liquidation receipt (`liq_…`). */
                receiptId: formatPublicIdOrEmpty("liquidationReceipt", notice.receiptId),
                startedAt: tsObjToMs(notice.startedAt) ?? null,
                /** Health factor when the liquidation began, as a decimal string. */
                healthFactor: notice.healthFactor,
            };
        }
        case "liquidationEnded": {
            const notice = detail.value;
            return {
                type: "liquidation_ended" as const,
                tradingAccountId: formatPublicIdOrEmpty("account", notice.tradingAccountId),
                /** Public ID of the liquidation receipt (`liq_…`). */
                receiptId: formatPublicIdOrEmpty("liquidationReceipt", notice.receiptId),
                endedAt: tsObjToMs(notice.endedAt) ?? null,
                endReason: enumLabel(LiquidationEndReasonCodec.protoToOutput, notice.endReason),
            };
        }
        case "lendingPoolCovering": {
            const notice = detail.value;
            return {
                /** A lending pool began covering a loss; read the pool for its current status. */
                type: "lending_pool_covering" as const,
                assetId: notice.assetId,
                poolKind: enumLabel(PoolKindCodec.protoToOutput, notice.poolKind),
                startedAt: tsObjToMs(notice.startedAt) ?? null,
                /** Amount the pool still had to cover then, as a decimal string of the pool's asset. */
                pendingLoss: scaledToDecimalOutput(fromU128(notice.pendingLossE18), E18_SCALE),
            };
        }
        default:
            return { type: "unspecified" as const };
    }
}

export function formatNotification(notification: Proto.Notification) {
    return {
        notificationId: formatPublicIdOrEmpty("notification", notification.notificationId),
        type: enumLabel(NotificationTypeCodec.protoToOutput, notification.type),
        category: enumLabel(NotificationCategoryCodec.protoToOutput, notification.category),
        /** Plain-text title, the same for every notification of a type. */
        title: notification.title,
        /** Plain-text summary; may span several lines. */
        text: notification.text,
        createdAt: tsObjToMs(notification.createdAt) ?? null,
        /** Null while unread. */
        readAt: tsObjToMs(notification.readAt) ?? null,
        detail: formatDetail(notification.detail),
    };
}

/**
 * One notification. When `detail.type` is `"unspecified"` (a type this SDK build does not
 * know), show `title` and `text` only.
 */
export type AccountNotification = ReturnType<typeof formatNotification>;

export type AccountNotificationDetail = AccountNotification["detail"];

/** One page of notifications, newest first; an empty `nextPageToken` means no more. */
export type ListNotificationsResult = {
    notifications: AccountNotification[];
    nextPageToken: string;
};

export function formatNotificationCounts(counts: Proto.GetNotificationCountsResponse) {
    return {
        total: Number(counts.total),
        unread: Number(counts.unread),
        /** Every type in ascending enum order, including types with no notification. */
        types: counts.types.map((count) => ({
            type: enumLabel(NotificationTypeCodec.protoToOutput, count.type),
            category: enumLabel(NotificationCategoryCodec.protoToOutput, count.category),
            total: Number(count.total),
            unread: Number(count.unread),
        })),
    };
}

/** Exact counts of the caller's notifications, as of one moment. */
export type NotificationCounts = ReturnType<typeof formatNotificationCounts>;
