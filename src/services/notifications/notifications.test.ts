import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";
import * as Alerts from "../../gen/alerts/v1/price_alerts_pb.js";
import * as Proto from "../../gen/notifications/v1/notifications_pb.js";
import * as LendingExplorerProto from "../../gen/lending/v1/lending_explorer_pb.js";
import * as LendingProto from "../../gen/lending/v1/lending_pb.js";
import * as OrdersProto from "../../gen/orders/v1/orders_pb.js";
import { AutoWithdrawFundsLocation } from "../../gen/polyester/type/v1/auto_withdraw_funds_location_pb.js";
import * as StrategiesProto from "../../gen/strategies/v1/strategies_pb.js";
import * as QuickSwapBrokerProto from "../../gen/swap/quickswap/v1/quickswap_broker_pb.js";
import { createErrorMappingTransport } from "../../shared/connect-error-mapping.js";
import {
    ResourceNotFoundError,
    ServiceUnavailableError,
    ValidationError,
} from "../../shared/errors.js";
import { rejectingUnaryTransport, unaryTransport } from "../../testing/service-harness.js";
import { formatPublicId } from "../../utils/public-id.js";
import { NotificationsService } from "./notifications.js";

const E9 = 1_000_000_000n;
const ts = (seconds: number) => ({ seconds: BigInt(seconds), nanos: 0 });

function rawNotification(overrides: Record<string, unknown> = {}) {
    return {
        notificationId: 501n,
        type: Proto.NotificationType.PRICE_ALERT,
        category: Proto.NotificationCategory.ALERTS,
        title: "Price alert",
        text: "BTC/USDT rose to 90,001.",
        createdAt: ts(1_700_000_000),
        detail: {
            case: "priceAlert",
            value: {
                alertId: 77n,
                symbolId: 3,
                direction: Alerts.AlertDirection.ABOVE,
                priceSource: Alerts.AlertPriceSource.LAST_PRICE,
                priceTicks: 90_000n * E9,
                triggeredPriceTicks: 90_001_500_000_000n,
                triggeredAt: ts(1_699_999_999),
            },
        },
        ...overrides,
    };
}

function serviceWith(response: Record<string, unknown>) {
    const transport = unaryTransport(response);
    return { transport, service: new NotificationsService({ authApi: transport.transport }) };
}

describe("NotificationsService", () => {
    it("lists with filters and formats a price alert notice", async () => {
        const { transport, service } = serviceWith({
            notifications: [rawNotification()],
            nextPageToken: "n",
        });
        const page = await service.list({
            categories: ["alerts", "security"],
            readState: "unread",
            startTime: 1_000,
            endTime: 2_000,
            limit: 100,
            pageToken: " p ",
        });

        expect(transport.lastCall()?.message).toEqual({
            categories: [Proto.NotificationCategory.ALERTS, Proto.NotificationCategory.SECURITY],
            readState: Proto.ReadState.UNREAD,
            startTime: { seconds: 1n, nanos: 0 },
            endTime: { seconds: 2n, nanos: 0 },
            limit: 100,
            pageToken: "p",
        });
        expect(page).toEqual({
            nextPageToken: "n",
            notifications: [
                {
                    notificationId: formatPublicId("notification", 501n),
                    type: "price_alert",
                    category: "alerts",
                    title: "Price alert",
                    text: "BTC/USDT rose to 90,001.",
                    createdAt: 1_700_000_000_000,
                    readAt: null,
                    detail: {
                        type: "price_alert",
                        alertId: formatPublicId("priceAlert", 77n),
                        symbolId: 3,
                        direction: "above",
                        priceSource: "last_price",
                        price: "90000",
                        triggeredPrice: "90001.5",
                        triggeredAt: 1_699_999_999_000,
                    },
                },
            ],
        });
    });

    it("formats a Telegram approval notice", async () => {
        const { transport, service } = serviceWith({
            notification: rawNotification({
                type: Proto.NotificationType.TELEGRAM_APPROVAL,
                category: Proto.NotificationCategory.SECURITY,
                readAt: ts(1_700_000_100),
                detail: {
                    case: "telegramApproval",
                    value: {
                        approvalId: 9n,
                        action: Proto.TelegramApprovalAction.CANCEL_ALL_ORDERS,
                        accountId: 12n,
                        summary: "Cancel all BTC/USDT orders",
                        parameters: [{ label: "Market", value: "BTC/USDT" }],
                        approvedAt: ts(1_700_000_050),
                    },
                },
            }),
        });
        const notification = await service.get({
            notificationId: formatPublicId("notification", 501n),
        });

        expect(transport.lastCall()?.message).toEqual({ notificationId: 501n });
        expect(notification).toMatchObject({
            type: "telegram_approval",
            category: "security",
            readAt: 1_700_000_100_000,
            detail: {
                type: "telegram_approval",
                approvalId: formatPublicId("approval", 9n),
                action: "cancel_all_orders",
                accountId: formatPublicId("account", 12n),
                summary: "Cancel all BTC/USDT orders",
                parameters: [{ label: "Market", value: "BTC/USDT" }],
                approvedAt: 1_700_000_050_000,
            },
        });
    });

    it("decodes CANCEL_SWAP on a Telegram approval notice", async () => {
        const { service } = serviceWith({
            notification: rawNotification({
                type: Proto.NotificationType.TELEGRAM_APPROVAL,
                category: Proto.NotificationCategory.SECURITY,
                detail: {
                    case: "telegramApproval",
                    value: {
                        approvalId: 10n,
                        action: Proto.TelegramApprovalAction.CANCEL_SWAP,
                        accountId: 12n,
                        summary: "Cancel swap",
                        parameters: [],
                        approvedAt: ts(1_700_000_050),
                    },
                },
            }),
        });

        await expect(
            service.get({ notificationId: formatPublicId("notification", 501n) }),
        ).resolves.toMatchObject({
            detail: {
                type: "telegram_approval",
                action: "cancel_swap",
            },
        });
    });

    it("decodes TRIGGER_CHANGED_BEFORE_SEND on a Telegram approval outcome", async () => {
        const { service } = serviceWith({
            notification: rawNotification({
                type: Proto.NotificationType.TELEGRAM_APPROVAL,
                category: Proto.NotificationCategory.SECURITY,
                detail: {
                    case: "telegramApproval",
                    value: {
                        approvalId: 11n,
                        action: Proto.TelegramApprovalAction.MODIFY_TRIGGER,
                        accountId: 12n,
                        summary: "Modify trigger",
                        parameters: [],
                        approvedAt: ts(1_700_000_050),
                        outcome: {
                            result: Proto.TelegramApprovalResult.NOT_SENT,
                            notSentReason:
                                Proto.TelegramApprovalNotSentReason.TRIGGER_CHANGED_BEFORE_SEND,
                        },
                    },
                },
            }),
        });

        await expect(
            service.get({ notificationId: formatPublicId("notification", 501n) }),
        ).resolves.toMatchObject({
            detail: {
                outcome: { result: "not_sent", notSentReason: "trigger_changed_before_send" },
            },
        });
    });

    it("formats a broker allowlist notice with public IDs and an exact chain ID", async () => {
        const { service } = serviceWith({
            notification: rawNotification({
                type: Proto.NotificationType.BROKER_ALLOWLIST_CHANGE,
                category: Proto.NotificationCategory.SECURITY,
                detail: {
                    case: "brokerAllowlist",
                    value: {
                        broker: "acme",
                        vaultAccountId: 21n,
                        changeId: 22n,
                        event: Proto.BrokerAllowlistEvent.CHANGE_REQUESTED,
                        action: Proto.BrokerAllowlistAction.ADD_DESTINATION,
                        destinationChainId: 18_446_744_073_709_551_615n,
                        destinationAddress: "0x1111111111111111111111111111111111111111",
                        label: "Treasury",
                        requestedByAccountId: 23n,
                    },
                },
            }),
        });

        expect(
            await service.get({ notificationId: formatPublicId("notification", 501n) }),
        ).toMatchObject({
            type: "broker_allowlist_change",
            category: "security",
            detail: {
                type: "broker_allowlist_change",
                broker: "acme",
                vaultAccountId: formatPublicId("account", 21n),
                changeId: formatPublicId("allowlistChange", 22n),
                event: "change_requested",
                action: "add_destination",
                destinationChainId: "18446744073709551615",
                destinationAddress: "0x1111111111111111111111111111111111111111",
                label: "Treasury",
                requestedByAccountId: formatPublicId("account", 23n),
            },
        });
    });

    it("formats a Telegram link notice", async () => {
        const { service } = serviceWith({
            notification: rawNotification({
                type: Proto.NotificationType.TELEGRAM_LINKED,
                category: Proto.NotificationCategory.SECURITY,
                detail: { case: "telegramLink", value: { linkedAt: ts(1_700_000_060) } },
            }),
        });

        expect(
            await service.get({ notificationId: formatPublicId("notification", 501n) }),
        ).toMatchObject({
            type: "telegram_linked",
            category: "security",
            detail: { type: "telegram_linked", linkedAt: 1_700_000_060_000 },
        });
    });

    it("formats an admin key action notice", async () => {
        const { service } = serviceWith({
            notification: rawNotification({
                type: Proto.NotificationType.ADMIN_KEY_ACTION,
                category: Proto.NotificationCategory.SECURITY,
                detail: {
                    case: "adminKeyAction",
                    value: {
                        adminKeyId: "ak_admin",
                        action: Proto.AdminKeyAction.SET_API_KEY_POLICY,
                        keyId: "ak_target",
                        subaccountId: 0n,
                        policyId: 31n,
                        sourceIp: "203.0.113.7",
                        changedAt: ts(1_700_000_120),
                    },
                },
            }),
        });

        expect(
            await service.get({ notificationId: formatPublicId("notification", 501n) }),
        ).toMatchObject({
            type: "admin_key_action",
            detail: {
                type: "admin_key_action",
                adminKeyId: "ak_admin",
                action: "set_api_key_policy",
                keyId: "ak_target",
                subaccountId: null,
                policyId: formatPublicId("policy", 31n),
                sourceIp: "203.0.113.7",
                changedAt: 1_700_000_120_000,
            },
        });
    });

    it("keeps a notification of an unknown type readable through title and text", async () => {
        const { service } = serviceWith({
            notifications: [
                rawNotification({ type: 99, category: 7, detail: { case: undefined } }),
            ],
            nextPageToken: "",
        });
        const { notifications } = await service.list();
        expect(notifications[0]).toMatchObject({
            type: "unspecified",
            category: "unspecified",
            title: "Price alert",
            text: "BTC/USDT rose to 90,001.",
            detail: { type: "unspecified" },
        });
    });

    it("counts by type as numbers", async () => {
        const { service } = serviceWith({
            total: 5n,
            unread: 2n,
            types: [
                {
                    type: Proto.NotificationType.PRICE_ALERT,
                    category: Proto.NotificationCategory.ALERTS,
                    total: 5n,
                    unread: 2n,
                },
            ],
        });
        expect(await service.getCounts()).toEqual({
            total: 5,
            unread: 2,
            types: [{ type: "price_alert", category: "alerts", total: 5, unread: 2 }],
        });
    });

    it("marks notifications read, unread and all read", async () => {
        const { transport, service } = serviceWith({ changed: 2 });
        const ids = [formatPublicId("notification", 1n), formatPublicId("notification", 2n)];

        expect(await service.markRead({ notificationIds: ids })).toEqual({ changed: 2 });
        expect(transport.lastCall()?.message).toEqual({ notificationIds: [1n, 2n] });
        await service.markUnread({ notificationIds: ids });
        expect(transport.lastCall()?.method.localName).toBe("markNotificationsUnread");

        await service.markAllRead({ categories: ["security"], throughNotificationId: ids[1] });
        expect(transport.lastCall()?.message).toEqual({
            categories: [Proto.NotificationCategory.SECURITY],
            throughNotificationId: 2n,
        });
        await service.markAllRead();
        expect(transport.lastCall()?.message).toEqual({});
    });

    it.each([
        ["list limit 0", (s: NotificationsService) => s.list({ limit: 0 })],
        ["list limit 101", (s: NotificationsService) => s.list({ limit: 101 })],
        [
            "endTime not after startTime",
            (s: NotificationsService) => s.list({ startTime: 2, endTime: 2 }),
        ],
        [
            "an unknown category",
            (s: NotificationsService) => s.list({ categories: ["news" as "alerts"] }),
        ],
        ["no IDs to mark", (s: NotificationsService) => s.markRead({ notificationIds: [] })],
        [
            "101 IDs to mark",
            (s: NotificationsService) =>
                s.markUnread({
                    notificationIds: Array.from({ length: 101 }, (_, i) =>
                        formatPublicId("notification", BigInt(i + 1)),
                    ),
                }),
        ],
        [
            "a repeated ID",
            (s: NotificationsService) =>
                s.markRead({
                    notificationIds: [
                        formatPublicId("notification", 1n),
                        formatPublicId("notification", 1n),
                    ],
                }),
        ],
        [
            "an empty markAllRead cutoff",
            (s: NotificationsService) => s.markAllRead({ throughNotificationId: "" }),
        ],
        [
            "a whitespace-only markAllRead cutoff",
            (s: NotificationsService) => s.markAllRead({ throughNotificationId: " \t " }),
        ],
    ])("rejects %s before sending", async (_name, call) => {
        const { transport, service } = serviceWith({});
        await expect(call(service)).rejects.toBeInstanceOf(ValidationError);
        expect(transport.calls).toHaveLength(0);
    });

    it("accepts 100 IDs to mark", async () => {
        const { transport, service } = serviceWith({ changed: 100 });
        await service.markRead({
            notificationIds: Array.from({ length: 100 }, (_, i) =>
                formatPublicId("notification", BigInt(i + 1)),
            ),
        });
        expect(transport.calls).toHaveLength(1);
    });

    it.each([
        [Code.NotFound, Proto.ErrorCode.NOTIFICATION_NOT_FOUND, ResourceNotFoundError],
        [Code.Unavailable, Proto.ErrorCode.SERVICE_UNAVAILABLE, ServiceUnavailableError],
    ])(
        "maps %s %s to its typed error with the notifications detail",
        async (code, errorCode, type) => {
            const error = new ConnectError("rejected", code, undefined, [
                {
                    desc: Proto.ErrorDetailSchema,
                    value: create(Proto.ErrorDetailSchema, { code: errorCode }),
                },
            ]);
            const service = new NotificationsService({
                authApi: createErrorMappingTransport(rejectingUnaryTransport(error)),
            });
            const rejected = service.get({ notificationId: formatPublicId("notification", 1n) });
            await expect(rejected).rejects.toBeInstanceOf(type);
            await expect(rejected).rejects.toMatchObject({
                retryable: type === ServiceUnavailableError,
                detail: { service: "notifications", code: Proto.ErrorCode[errorCode] },
            });
        },
    );

    it("formats auto-withdraw notices, filters by auto_withdraw, and decodes new Telegram approval actions", async () => {
        const { transport, service } = serviceWith({
            notifications: [
                rawNotification({
                    type: Proto.NotificationType.AUTO_WITHDRAW_PAYOUT_SENT,
                    category: Proto.NotificationCategory.AUTO_WITHDRAW,
                    detail: {
                        case: "autoWithdraw",
                        value: {
                            accountId: 42n,
                            subaccountId: 7n,
                            broker: "acme",
                            ruleId: 12n,
                            ruleVersion: 3,
                            runId: 88n,
                            assetId: 2,
                            amountE18: { hi: 0n, lo: 1_500_000_000_000_000_000n },
                            destinationChainId: 8453n,
                            destinationAddress: "0xAbCd000000000000000000000000000000000001",
                            txHash: "0xtxhash",
                            fundsLocation:
                                AutoWithdrawFundsLocation.FUNDS_SETTLED_OUTSIDE_POLYESTER_CHAIN,
                            reason: "",
                            ruleName: "Weekly payout",
                            occurredAt: ts(1_700_000_200),
                        },
                    },
                }),
                rawNotification({
                    notificationId: 502n,
                    type: Proto.NotificationType.AUTO_WITHDRAW_RULE_PAUSED,
                    category: Proto.NotificationCategory.AUTO_WITHDRAW,
                    detail: {
                        case: "autoWithdraw",
                        value: {
                            accountId: 42n,
                            subaccountId: 0n,
                            broker: "",
                            ruleId: 12n,
                            ruleVersion: 3,
                            runId: 0n,
                            assetId: 2,
                            destinationChainId: 1n,
                            destinationAddress: "0xAbCd000000000000000000000000000000000001",
                            txHash: "",
                            fundsLocation: AutoWithdrawFundsLocation.FUNDS_ON_ACCOUNT,
                            reason: "destination_removed",
                            occurredAt: ts(1_700_000_300),
                        },
                    },
                }),
            ],
            nextPageToken: "",
        });

        const page = await service.list({ categories: ["auto_withdraw"] });
        expect(transport.lastCall()?.message).toEqual({
            categories: [Proto.NotificationCategory.AUTO_WITHDRAW],
        });
        expect(page.notifications[0]).toMatchObject({
            type: "auto_withdraw_payout_sent",
            category: "auto_withdraw",
            detail: {
                type: "auto_withdraw",
                accountId: formatPublicId("account", 42n),
                subaccountId: formatPublicId("account", 7n),
                broker: "acme",
                ruleId: formatPublicId("autoWithdrawRule", 12n),
                ruleVersion: 3,
                runId: formatPublicId("autoWithdrawRun", 88n),
                assetId: 2,
                amount: "1.5",
                destinationChainId: "8453",
                destinationAddress: "0xAbCd000000000000000000000000000000000001",
                txHash: "0xtxhash",
                fundsLocation: "funds_settled_outside_polyester_chain",
                reason: "",
                ruleName: "Weekly payout",
                occurredAt: 1_700_000_200_000,
            },
        });
        expect(page.notifications[1]).toMatchObject({
            type: "auto_withdraw_rule_paused",
            detail: {
                type: "auto_withdraw",
                subaccountId: null,
                runId: null,
                amount: null,
                fundsLocation: "funds_on_account",
                reason: "destination_removed",
            },
        });

        for (const [wireAction, expected] of [
            [Proto.TelegramApprovalAction.STOP_BOT, "stop_bot"],
            [Proto.TelegramApprovalAction.RESUME_BOT, "resume_bot"],
            [Proto.TelegramApprovalAction.RETURN_BOT_FUNDS, "return_bot_funds"],
            [Proto.TelegramApprovalAction.CLAIM_DAILY_REWARD, "claim_daily_reward"],
        ] as const) {
            const single = serviceWith({
                notification: rawNotification({
                    type: Proto.NotificationType.TELEGRAM_APPROVAL,
                    category: Proto.NotificationCategory.SECURITY,
                    detail: {
                        case: "telegramApproval",
                        value: {
                            approvalId: 11n,
                            action: wireAction,
                            accountId: 12n,
                            summary: expected,
                            parameters: [],
                            approvedAt: ts(1_700_000_050),
                        },
                    },
                }),
            });
            await expect(
                single.service.get({ notificationId: formatPublicId("notification", 501n) }),
            ).resolves.toMatchObject({
                detail: { type: "telegram_approval", action: expected },
            });
        }
    });

    it("decodes funds_location_unconfirmed, telegram approval outcomes/amounts, broker allowlist currentState, telegramLink, and adminKeyAction", async () => {
        const base = {
            notificationId: 501n,
            title: "Notice",
            text: "Details",
            createdAt: ts(1_700_000_000),
        };
        const { service } = serviceWith({
            notifications: [
                create(Proto.NotificationSchema, {
                    ...base,
                    type: Proto.NotificationType.AUTO_WITHDRAW_PAYOUT_FAILED,
                    category: Proto.NotificationCategory.AUTO_WITHDRAW,
                    detail: {
                        case: "autoWithdraw",
                        value: {
                            fundsLocation: AutoWithdrawFundsLocation.FUNDS_LOCATION_UNCONFIRMED,
                            reason: "conversion_failed",
                        },
                    },
                }),
                create(Proto.NotificationSchema, {
                    ...base,
                    type: Proto.NotificationType.TELEGRAM_APPROVAL,
                    category: Proto.NotificationCategory.SECURITY,
                    detail: {
                        case: "telegramApproval",
                        value: {
                            approvalId: 12n,
                            action: Proto.TelegramApprovalAction.PLACE_ORDER,
                            accountId: 5n,
                            accountLabel: "Desk",
                            symbolId: 1,
                            symbol: "BTC/USDT",
                            summary: "Buy BTC",
                            parameters: [
                                {
                                    label: "Amount",
                                    value: "1.5 BTC",
                                    amount: { value: "1.5", asset: "BTC" },
                                },
                            ],
                            outcome: {
                                result: Proto.TelegramApprovalResult.NOT_SENT,
                                notSentReason:
                                    Proto.TelegramApprovalNotSentReason.EXPIRED_BEFORE_SEND,
                            },
                        },
                    },
                }),
                create(Proto.NotificationSchema, {
                    ...base,
                    type: Proto.NotificationType.BROKER_ALLOWLIST_CHANGE,
                    category: Proto.NotificationCategory.SECURITY,
                    detail: {
                        case: "brokerAllowlist",
                        value: {
                            vaultAccountId: 9n,
                            vaultLabel: "Main Vault",
                            changeId: 15n,
                            requestedByUsername: "alice",
                            currentState: {
                                status: QuickSwapBrokerProto.AllowlistChangeStatus.NOT_APPLIED,
                                failure: QuickSwapBrokerProto.AllowlistChangeFailure.TIMED_OUT,
                                closedAt: ts(1_700_000_900),
                            },
                        },
                    },
                }),
                create(Proto.NotificationSchema, {
                    ...base,
                    type: Proto.NotificationType.TELEGRAM_LINKED,
                    category: Proto.NotificationCategory.SECURITY,
                    detail: {
                        case: "telegramLink",
                        value: {
                            telegramUserId: "12345",
                            telegramUsername: "ada",
                            telegramDisplayName: "Ada",
                            sourceIp: "198.51.100.1",
                            userAgent: "Polyester/1.0",
                            linkedAt: ts(1_700_000_100),
                        },
                    },
                }),
                create(Proto.NotificationSchema, {
                    ...base,
                    type: Proto.NotificationType.ADMIN_KEY_ACTION,
                    category: Proto.NotificationCategory.SECURITY,
                    detail: {
                        case: "adminKeyAction",
                        value: {
                            adminKeyId: "ak_1",
                            adminKeyLabel: "Ops",
                            keyId: "k_2",
                            keyLabel: "Trader",
                            subaccountId: 7n,
                            subaccountLabel: "Sub 7",
                            policyName: "Spot Policy",
                            changes: {
                                case: "apiKeyChanges",
                                value: {
                                    label: { from: "Old", to: "Trader" },
                                },
                            },
                            ipAllowlistAddedNotShown: 2,
                            ipAllowlistRemovedNotShown: 1,
                            changedAt: ts(1_700_000_200),
                        },
                    },
                }),
            ],
            nextPageToken: "",
        });

        const page = await service.list();
        expect(page.notifications[0]?.detail).toMatchObject({
            type: "auto_withdraw",
            fundsLocation: "funds_location_unconfirmed",
        });
        expect(page.notifications[1]?.detail).toMatchObject({
            type: "telegram_approval",
            accountLabel: "Desk",
            symbolId: 1,
            symbol: "BTC/USDT",
            parameters: [
                { label: "Amount", value: "1.5 BTC", amount: { value: "1.5", asset: "BTC" } },
            ],
            outcome: { result: "not_sent", notSentReason: "expired_before_send" },
        });
        expect(page.notifications[2]?.detail).toMatchObject({
            type: "broker_allowlist_change",
            vaultLabel: "Main Vault",
            requestedByUsername: "alice",
            currentState: {
                status: "not_applied",
                failure: "timed_out",
                closedAt: 1_700_000_900_000,
                payableFrom: null,
            },
        });
        expect(page.notifications[3]?.detail).toMatchObject({
            type: "telegram_linked",
            telegramUserId: "12345",
            telegramUsername: "ada",
            telegramDisplayName: "Ada",
            sourceIp: "198.51.100.1",
            userAgent: "Polyester/1.0",
            linkedAt: 1_700_000_100_000,
        });
        expect(page.notifications[4]?.detail).toMatchObject({
            type: "admin_key_action",
            adminKeyLabel: "Ops",
            keyLabel: "Trader",
            subaccountLabel: "Sub 7",
            policyName: "Spot Policy",
            changes: { type: "api_key", label: { from: "Old", to: "Trader" } },
            ipAllowlistAddedNotShown: 2,
            ipAllowlistRemovedNotShown: 1,
        });
    });

    it("filters by bots category and decodes bot refusal, resumed, and paused notices", async () => {
        const base = {
            notificationId: 901n,
            title: "Bot notice",
            text: "Summary",
            createdAt: ts(1_700_000_000),
        };
        const { transport, service } = serviceWith({
            notifications: [
                create(Proto.NotificationSchema, {
                    ...base,
                    type: Proto.NotificationType.BOT_ORDERS_REFUSED,
                    category: Proto.NotificationCategory.BOTS,
                    detail: {
                        case: "bot",
                        value: {
                            botId: 41n,
                            botName: "Grid BTC",
                            subaccountId: 7n,
                            continuing: true,
                            refusals: {
                                refusedOrders: 5,
                                since: ts(1_700_000_010),
                                latestCode: StrategiesProto.BotRefusalCode.EXCHANGE_REFUSED,
                                latestExchangeCode: OrdersProto.ErrorCode.INSUFFICIENT_FUNDS,
                                latestSymbolId: 1,
                                latestSymbol: "BTC-USDT",
                                latestAt: ts(1_700_000_090),
                            },
                        },
                    },
                }),
                create(Proto.NotificationSchema, {
                    ...base,
                    notificationId: 902n,
                    type: Proto.NotificationType.BOT_ORDERS_RESUMED,
                    category: Proto.NotificationCategory.BOTS,
                    detail: {
                        case: "bot",
                        value: {
                            botId: 41n,
                            botName: "Grid BTC",
                            subaccountId: 7n,
                            resumedAt: ts(1_700_000_200),
                            refusals: {
                                refusedOrders: 5,
                                since: ts(1_700_000_010),
                                latestCode: StrategiesProto.BotRefusalCode.SHARE_TOO_SMALL,
                                latestExchangeCode: 999_999 as OrdersProto.ErrorCode,
                                latestSymbolId: 1,
                                latestSymbol: "BTC-USDT",
                                latestAt: ts(1_700_000_090),
                            },
                        },
                    },
                }),
                create(Proto.NotificationSchema, {
                    ...base,
                    notificationId: 903n,
                    type: Proto.NotificationType.BOT_PAUSED,
                    category: Proto.NotificationCategory.BOTS,
                    detail: {
                        case: "bot",
                        value: {
                            botId: 41n,
                            botName: "Grid BTC",
                            subaccountId: 7n,
                            pauseReason: StrategiesProto.Bot_PauseReason.MISSING_EXIT_ORDER,
                            pausedAt: ts(1_700_000_300),
                        },
                    },
                }),
            ],
            nextPageToken: "",
        });

        const page = await service.list({ categories: ["bots"] });
        expect(transport.lastCall()?.message).toMatchObject({
            categories: [Proto.NotificationCategory.BOTS],
        });
        expect(page.notifications[0]).toMatchObject({
            type: "bot_orders_refused",
            category: "bots",
            detail: {
                type: "bot",
                botId: formatPublicId("bot", 41n),
                botName: "Grid BTC",
                subaccountId: formatPublicId("account", 7n),
                continuing: true,
                resumedAt: null,
                pauseReason: "unspecified",
                pausedAt: null,
                refusals: {
                    refusedOrders: 5,
                    since: 1_700_000_010_000,
                    latestCode: "exchange_refused",
                    latestExchangeCode: "INSUFFICIENT_FUNDS",
                    latestSymbolId: 1,
                    latestSymbol: "BTC-USDT",
                    latestAt: 1_700_000_090_000,
                },
            },
        });
        expect(page.notifications[1]).toMatchObject({
            type: "bot_orders_resumed",
            category: "bots",
            detail: {
                type: "bot",
                resumedAt: 1_700_000_200_000,
                refusals: {
                    latestCode: "share_too_small",
                    latestExchangeCode: "UNSPECIFIED",
                },
            },
        });
        expect(page.notifications[2]).toMatchObject({
            type: "bot_paused",
            category: "bots",
            detail: {
                type: "bot",
                refusals: null,
                continuing: false,
                resumedAt: null,
                pauseReason: "missing_exit_order",
                pausedAt: 1_700_000_300_000,
            },
        });
    });

    it("filters by lending category and decodes lending notices and bot call failures", async () => {
        const base = {
            notificationId: 951n,
            title: "Notice",
            text: "Summary",
            createdAt: ts(1_700_000_000),
        };
        const { transport, service } = serviceWith({
            notifications: [
                create(Proto.NotificationSchema, {
                    ...base,
                    type: Proto.NotificationType.MARGIN_RESTRICTED,
                    category: Proto.NotificationCategory.LENDING,
                    detail: {
                        case: "marginRestricted",
                        value: { tradingAccountId: 7n, restrictedAt: ts(1_700_000_010) },
                    },
                }),
                create(Proto.NotificationSchema, {
                    ...base,
                    type: Proto.NotificationType.LIQUIDATION_STARTED,
                    category: Proto.NotificationCategory.LENDING,
                    detail: {
                        case: "liquidationStarted",
                        value: {
                            tradingAccountId: 7n,
                            receiptId: 33n,
                            startedAt: ts(1_700_000_020),
                            healthFactor: "0.98",
                        },
                    },
                }),
                create(Proto.NotificationSchema, {
                    ...base,
                    type: Proto.NotificationType.LIQUIDATION_ENDED,
                    category: Proto.NotificationCategory.LENDING,
                    detail: {
                        case: "liquidationEnded",
                        value: {
                            tradingAccountId: 7n,
                            receiptId: 33n,
                            endedAt: ts(1_700_000_030),
                            endReason: LendingExplorerProto.LiquidationEndReason.TARGET_MET,
                        },
                    },
                }),
                create(Proto.NotificationSchema, {
                    ...base,
                    type: Proto.NotificationType.LENDING_POOL_COVERING,
                    category: Proto.NotificationCategory.LENDING,
                    detail: {
                        case: "lendingPoolCovering",
                        value: {
                            assetId: 2,
                            poolKind: LendingProto.PoolKind.REGULAR,
                            startedAt: ts(1_700_000_040),
                            pendingLossE18: { hi: 0n, lo: 2_500_000_000_000_000_000n },
                        },
                    },
                }),
                create(Proto.NotificationSchema, {
                    ...base,
                    type: Proto.NotificationType.BOT_CALLS_FAILING,
                    category: Proto.NotificationCategory.BOTS,
                    detail: {
                        case: "bot",
                        value: {
                            botId: 41n,
                            callFailures: {
                                failedCalls: 3,
                                since: ts(1_700_000_050),
                                firstHandler: "on_candle",
                                latestError: "ZeroDivisionError",
                            },
                        },
                    },
                }),
                create(Proto.NotificationSchema, {
                    ...base,
                    type: Proto.NotificationType.BOT_MESSAGE,
                    category: Proto.NotificationCategory.BOTS,
                    detail: {
                        case: "bot",
                        value: {
                            botId: 41n,
                            message: "rebalanced",
                            heldBackMessages: 2,
                            sentAt: { seconds: 1_700_000_060n },
                        },
                    },
                }),
            ],
            nextPageToken: "",
        });

        const page = await service.list({ categories: ["lending"] });
        expect(transport.lastCall()?.message).toMatchObject({
            categories: [Proto.NotificationCategory.LENDING],
        });
        expect(page.notifications.map((n) => [n.type, n.category, n.detail])).toEqual([
            [
                "margin_restricted",
                "lending",
                {
                    type: "margin_restricted",
                    tradingAccountId: formatPublicId("account", 7n),
                    restrictedAt: 1_700_000_010_000,
                    worstCaseHealthFactor: null,
                },
            ],
            [
                "liquidation_started",
                "lending",
                {
                    type: "liquidation_started",
                    tradingAccountId: formatPublicId("account", 7n),
                    receiptId: formatPublicId("liquidationReceipt", 33n),
                    startedAt: 1_700_000_020_000,
                    healthFactor: "0.98",
                },
            ],
            [
                "liquidation_ended",
                "lending",
                {
                    type: "liquidation_ended",
                    tradingAccountId: formatPublicId("account", 7n),
                    receiptId: formatPublicId("liquidationReceipt", 33n),
                    endedAt: 1_700_000_030_000,
                    endReason: "target_met",
                },
            ],
            [
                "lending_pool_covering",
                "lending",
                {
                    type: "lending_pool_covering",
                    assetId: 2,
                    poolKind: "regular",
                    startedAt: 1_700_000_040_000,
                    pendingLoss: "2.5",
                },
            ],
            [
                "bot_calls_failing",
                "bots",
                expect.objectContaining({
                    type: "bot",
                    callFailures: {
                        failedCalls: 3,
                        since: 1_700_000_050_000,
                        firstHandler: "on_candle",
                        recoveredAt: null,
                        latestError: "ZeroDivisionError",
                    },
                    message: "",
                    heldBackMessages: 0,
                }),
            ],
            [
                "bot_message",
                "bots",
                expect.objectContaining({
                    type: "bot",
                    botId: formatPublicId("bot", 41n),
                    message: "rebalanced",
                    heldBackMessages: 2,
                    sentAt: 1_700_000_060_000,
                }),
            ],
        ]);
    });
});
