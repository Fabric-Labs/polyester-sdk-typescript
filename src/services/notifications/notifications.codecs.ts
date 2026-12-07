import * as Proto from "../../gen/notifications/v1/notifications_pb.js";
import type { InputToProto, ProtoToOutput } from "../../utils/types.js";

export const NOTIFICATION_TYPE_VALUES = [
    "price_alert",
    "telegram_approval",
    "broker_allowlist_change",
    "telegram_linked",
    "admin_key_action",
    "auto_withdraw_payout_sent",
    "auto_withdraw_payout_failed",
    "auto_withdraw_rule_paused",
    "auto_withdraw_payout_skipped_insufficient_balance",
] as const;
/** What a notification reports; each type belongs to one category. */
export type NotificationType = (typeof NOTIFICATION_TYPE_VALUES)[number];

export const NOTIFICATION_CATEGORY_VALUES = ["alerts", "security", "auto_withdraw"] as const;
/**
 * `alerts` holds alerts the caller set; `security` holds account security events;
 * `auto_withdraw` holds auto-withdraw payouts and rule pauses of the account, its sub-accounts,
 * and QuickSwap broker vaults whose payouts the caller manages.
 */
export type NotificationCategory = (typeof NOTIFICATION_CATEGORY_VALUES)[number];

export const NOTIFICATION_READ_STATE_VALUES = ["unread", "read"] as const;
export type NotificationReadState = (typeof NOTIFICATION_READ_STATE_VALUES)[number];

export const TELEGRAM_APPROVAL_ACTION_VALUES = [
    "place_order",
    "place_orders",
    "modify_orders",
    "cancel_order",
    "cancel_all_orders",
    "modify_trigger",
    "pause_trigger",
    "resume_trigger",
    "swap",
    "convert_dust",
    "cancel_swap",
    "stop_bot",
    "resume_bot",
    "return_bot_funds",
    "claim_daily_reward",
] as const;
/** What an approval from the linked Telegram account approved. */
export type TelegramApprovalAction = (typeof TELEGRAM_APPROVAL_ACTION_VALUES)[number];

export const ADMIN_KEY_ACTION_VALUES = [
    "create_api_key",
    "update_api_key",
    "delete_api_key",
    "set_api_key_policy",
    "set_subaccount_policy",
    "update_subaccount_policy",
] as const;
/** What an admin API key of the main account changed. */
export type AdminKeyAction = (typeof ADMIN_KEY_ACTION_VALUES)[number];

export const BROKER_ALLOWLIST_EVENT_VALUES = [
    "change_requested",
    "change_applied",
    "change_not_applied",
] as const;
/** What happened to a broker vault payout address change. `change_not_applied` is final. */
export type BrokerAllowlistEvent = (typeof BROKER_ALLOWLIST_EVENT_VALUES)[number];

export const BROKER_ALLOWLIST_ACTION_VALUES = ["add_destination", "remove_destination"] as const;
/** Whether a broker vault payout address change adds or removes the address. */
export type BrokerAllowlistAction = (typeof BROKER_ALLOWLIST_ACTION_VALUES)[number];

export const AUTO_WITHDRAW_FUNDS_LOCATION_VALUES = [
    "funds_on_account",
    "funds_refunded_to_smart_account_wallet",
    "funds_settled_outside_polyester_chain",
] as const;
/** Where the funds of a failed auto-withdraw payout are. */
export type AutoWithdrawFundsLocation = (typeof AUTO_WITHDRAW_FUNDS_LOCATION_VALUES)[number];

export const NotificationTypeCodec = {
    protoToOutput: {
        [Proto.NotificationType.TYPE_UNSPECIFIED]: "unspecified",
        [Proto.NotificationType.PRICE_ALERT]: "price_alert",
        [Proto.NotificationType.TELEGRAM_APPROVAL]: "telegram_approval",
        [Proto.NotificationType.BROKER_ALLOWLIST_CHANGE]: "broker_allowlist_change",
        [Proto.NotificationType.TELEGRAM_LINKED]: "telegram_linked",
        [Proto.NotificationType.ADMIN_KEY_ACTION]: "admin_key_action",
        [Proto.NotificationType.AUTO_WITHDRAW_PAYOUT_SENT]: "auto_withdraw_payout_sent",
        [Proto.NotificationType.AUTO_WITHDRAW_PAYOUT_FAILED]: "auto_withdraw_payout_failed",
        [Proto.NotificationType.AUTO_WITHDRAW_RULE_PAUSED]: "auto_withdraw_rule_paused",
        [Proto.NotificationType.AUTO_WITHDRAW_PAYOUT_SKIPPED_INSUFFICIENT_BALANCE]:
            "auto_withdraw_payout_skipped_insufficient_balance",
    } satisfies ProtoToOutput<Proto.NotificationType, NotificationType>,
} as const;

export const NotificationCategoryCodec = {
    inputToProto: {
        alerts: Proto.NotificationCategory.ALERTS,
        security: Proto.NotificationCategory.SECURITY,
        auto_withdraw: Proto.NotificationCategory.AUTO_WITHDRAW,
    } satisfies InputToProto<NotificationCategory, Proto.NotificationCategory>,
    protoToOutput: {
        [Proto.NotificationCategory.CATEGORY_UNSPECIFIED]: "unspecified",
        [Proto.NotificationCategory.ALERTS]: "alerts",
        [Proto.NotificationCategory.SECURITY]: "security",
        [Proto.NotificationCategory.AUTO_WITHDRAW]: "auto_withdraw",
    } satisfies ProtoToOutput<Proto.NotificationCategory, NotificationCategory>,
} as const;

export const NotificationReadStateCodec = {
    inputToProto: {
        unread: Proto.ReadState.UNREAD,
        read: Proto.ReadState.READ,
    } satisfies InputToProto<NotificationReadState, Proto.ReadState>,
} as const;

export const TelegramApprovalActionCodec = {
    protoToOutput: {
        [Proto.TelegramApprovalAction.ACTION_UNSPECIFIED]: "unspecified",
        [Proto.TelegramApprovalAction.PLACE_ORDER]: "place_order",
        [Proto.TelegramApprovalAction.PLACE_ORDERS]: "place_orders",
        [Proto.TelegramApprovalAction.MODIFY_ORDERS]: "modify_orders",
        [Proto.TelegramApprovalAction.CANCEL_ORDER]: "cancel_order",
        [Proto.TelegramApprovalAction.CANCEL_ALL_ORDERS]: "cancel_all_orders",
        [Proto.TelegramApprovalAction.MODIFY_TRIGGER]: "modify_trigger",
        [Proto.TelegramApprovalAction.PAUSE_TRIGGER]: "pause_trigger",
        [Proto.TelegramApprovalAction.RESUME_TRIGGER]: "resume_trigger",
        [Proto.TelegramApprovalAction.SWAP]: "swap",
        [Proto.TelegramApprovalAction.CONVERT_DUST]: "convert_dust",
        [Proto.TelegramApprovalAction.CANCEL_SWAP]: "cancel_swap",
        [Proto.TelegramApprovalAction.STOP_BOT]: "stop_bot",
        [Proto.TelegramApprovalAction.RESUME_BOT]: "resume_bot",
        [Proto.TelegramApprovalAction.RETURN_BOT_FUNDS]: "return_bot_funds",
        [Proto.TelegramApprovalAction.CLAIM_DAILY_REWARD]: "claim_daily_reward",
    } satisfies ProtoToOutput<Proto.TelegramApprovalAction, TelegramApprovalAction>,
} as const;

export const AdminKeyActionCodec = {
    protoToOutput: {
        [Proto.AdminKeyAction.ADMIN_KEY_ACTION_UNSPECIFIED]: "unspecified",
        [Proto.AdminKeyAction.CREATE_API_KEY]: "create_api_key",
        [Proto.AdminKeyAction.UPDATE_API_KEY]: "update_api_key",
        [Proto.AdminKeyAction.DELETE_API_KEY]: "delete_api_key",
        [Proto.AdminKeyAction.SET_API_KEY_POLICY]: "set_api_key_policy",
        [Proto.AdminKeyAction.SET_SUBACCOUNT_POLICY]: "set_subaccount_policy",
        [Proto.AdminKeyAction.UPDATE_SUBACCOUNT_POLICY]: "update_subaccount_policy",
    } satisfies ProtoToOutput<Proto.AdminKeyAction, AdminKeyAction>,
} as const;

export const BrokerAllowlistEventCodec = {
    protoToOutput: {
        [Proto.BrokerAllowlistEvent.BROKER_ALLOWLIST_EVENT_UNSPECIFIED]: "unspecified",
        [Proto.BrokerAllowlistEvent.CHANGE_REQUESTED]: "change_requested",
        [Proto.BrokerAllowlistEvent.CHANGE_APPLIED]: "change_applied",
        [Proto.BrokerAllowlistEvent.CHANGE_NOT_APPLIED]: "change_not_applied",
    } satisfies ProtoToOutput<Proto.BrokerAllowlistEvent, BrokerAllowlistEvent>,
} as const;

export const BrokerAllowlistActionCodec = {
    protoToOutput: {
        [Proto.BrokerAllowlistAction.BROKER_ALLOWLIST_ACTION_UNSPECIFIED]: "unspecified",
        [Proto.BrokerAllowlistAction.ADD_DESTINATION]: "add_destination",
        [Proto.BrokerAllowlistAction.REMOVE_DESTINATION]: "remove_destination",
    } satisfies ProtoToOutput<Proto.BrokerAllowlistAction, BrokerAllowlistAction>,
} as const;

export const AutoWithdrawFundsLocationCodec = {
    protoToOutput: {
        [Proto.AutoWithdrawFundsLocation.FUNDS_LOCATION_UNSPECIFIED]: "unspecified",
        [Proto.AutoWithdrawFundsLocation.FUNDS_ON_ACCOUNT]: "funds_on_account",
        [Proto.AutoWithdrawFundsLocation.FUNDS_REFUNDED_TO_SMART_ACCOUNT_WALLET]:
            "funds_refunded_to_smart_account_wallet",
        [Proto.AutoWithdrawFundsLocation.FUNDS_SETTLED_OUTSIDE_POLYESTER_CHAIN]:
            "funds_settled_outside_polyester_chain",
    } satisfies ProtoToOutput<Proto.AutoWithdrawFundsLocation, AutoWithdrawFundsLocation>,
} as const;
