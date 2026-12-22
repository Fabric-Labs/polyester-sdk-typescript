import * as Proto from "../../gen/notifications/v1/notifications_pb.js";
import { AutoWithdrawFundsLocation as FundsLocationProto } from "../../gen/polyester/type/v1/auto_withdraw_funds_location_pb.js";
import * as QuickSwapBrokerProto from "../../gen/swap/quickswap/v1/quickswap_broker_pb.js";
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
    "bot_orders_refused",
    "bot_orders_resumed",
    "bot_paused",
    "margin_restricted",
    "liquidation_started",
    "liquidation_ended",
    "lending_pool_covering",
    "bot_calls_failing",
    "bot_calls_recovered",
    "bot_message",
] as const;
/** What a notification reports; each type belongs to one category. */
export type NotificationType = (typeof NOTIFICATION_TYPE_VALUES)[number];

export const NOTIFICATION_CATEGORY_VALUES = [
    "alerts",
    "security",
    "auto_withdraw",
    "bots",
    "lending",
] as const;
/**
 * `alerts` holds alerts the caller set; `security` holds account security events;
 * `auto_withdraw` holds auto-withdraw payouts and rule pauses of the account, its sub-accounts,
 * and QuickSwap broker vaults whose payouts the caller manages; `bots` holds notices about the
 * caller's trading bots; `lending` holds lending pool, margin and liquidation notices.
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
    "funds_location_unconfirmed",
] as const;
/** Where the funds of a failed auto-withdraw payout are. */
export type AutoWithdrawFundsLocation = (typeof AUTO_WITHDRAW_FUNDS_LOCATION_VALUES)[number];

export const TELEGRAM_APPROVAL_RESULT_VALUES = [
    "accepted",
    "partly_accepted",
    "refused",
    "not_sent",
    "unconfirmed",
] as const;
/** What happened after an approved Telegram action ended. */
export type TelegramApprovalResult = (typeof TELEGRAM_APPROVAL_RESULT_VALUES)[number];

export const TELEGRAM_APPROVAL_NOT_SENT_REASON_VALUES = [
    "expired_before_send",
    "send_not_started",
    "trigger_changed_before_send",
] as const;
/** Why an approved Telegram action was never sent (`result === "not_sent"`). */
export type TelegramApprovalNotSentReason =
    (typeof TELEGRAM_APPROVAL_NOT_SENT_REASON_VALUES)[number];

export const BROKER_ALLOWLIST_CHANGE_STATUS_VALUES = ["pending", "applied", "not_applied"] as const;
/** Current state of a broker vault payout address allowlist change. */
export type BrokerAllowlistChangeStatus = (typeof BROKER_ALLOWLIST_CHANGE_STATUS_VALUES)[number];

export const BROKER_ALLOWLIST_CHANGE_FAILURE_VALUES = [
    "timed_out",
    "not_listed_on_chain",
    "limit_reached",
    "requester_no_longer_allowed",
    "refused",
] as const;
/** Why a broker vault payout address allowlist change was not applied. */
export type BrokerAllowlistChangeFailure = (typeof BROKER_ALLOWLIST_CHANGE_FAILURE_VALUES)[number];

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
        [Proto.NotificationType.BOT_ORDERS_REFUSED]: "bot_orders_refused",
        [Proto.NotificationType.BOT_ORDERS_RESUMED]: "bot_orders_resumed",
        [Proto.NotificationType.BOT_PAUSED]: "bot_paused",
        [Proto.NotificationType.MARGIN_RESTRICTED]: "margin_restricted",
        [Proto.NotificationType.LIQUIDATION_STARTED]: "liquidation_started",
        [Proto.NotificationType.LIQUIDATION_ENDED]: "liquidation_ended",
        [Proto.NotificationType.LENDING_POOL_COVERING]: "lending_pool_covering",
        [Proto.NotificationType.BOT_CALLS_FAILING]: "bot_calls_failing",
        [Proto.NotificationType.BOT_CALLS_RECOVERED]: "bot_calls_recovered",
        [Proto.NotificationType.BOT_MESSAGE]: "bot_message",
    } satisfies ProtoToOutput<Proto.NotificationType, NotificationType>,
} as const;

export const NotificationCategoryCodec = {
    inputToProto: {
        alerts: Proto.NotificationCategory.ALERTS,
        security: Proto.NotificationCategory.SECURITY,
        auto_withdraw: Proto.NotificationCategory.AUTO_WITHDRAW,
        bots: Proto.NotificationCategory.BOTS,
        lending: Proto.NotificationCategory.LENDING,
    } satisfies InputToProto<NotificationCategory, Proto.NotificationCategory>,
    protoToOutput: {
        [Proto.NotificationCategory.CATEGORY_UNSPECIFIED]: "unspecified",
        [Proto.NotificationCategory.ALERTS]: "alerts",
        [Proto.NotificationCategory.SECURITY]: "security",
        [Proto.NotificationCategory.AUTO_WITHDRAW]: "auto_withdraw",
        [Proto.NotificationCategory.BOTS]: "bots",
        [Proto.NotificationCategory.LENDING]: "lending",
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
        [FundsLocationProto.FUNDS_LOCATION_UNSPECIFIED]: "unspecified",
        [FundsLocationProto.FUNDS_ON_ACCOUNT]: "funds_on_account",
        [FundsLocationProto.FUNDS_REFUNDED_TO_SMART_ACCOUNT_WALLET]:
            "funds_refunded_to_smart_account_wallet",
        [FundsLocationProto.FUNDS_SETTLED_OUTSIDE_POLYESTER_CHAIN]:
            "funds_settled_outside_polyester_chain",
        [FundsLocationProto.FUNDS_LOCATION_UNCONFIRMED]: "funds_location_unconfirmed",
    } satisfies ProtoToOutput<FundsLocationProto, AutoWithdrawFundsLocation>,
} as const;

export const TelegramApprovalResultCodec = {
    protoToOutput: {
        [Proto.TelegramApprovalResult.RESULT_UNSPECIFIED]: "unspecified",
        [Proto.TelegramApprovalResult.ACCEPTED]: "accepted",
        [Proto.TelegramApprovalResult.PARTLY_ACCEPTED]: "partly_accepted",
        [Proto.TelegramApprovalResult.REFUSED]: "refused",
        [Proto.TelegramApprovalResult.NOT_SENT]: "not_sent",
        [Proto.TelegramApprovalResult.UNCONFIRMED]: "unconfirmed",
    } satisfies ProtoToOutput<Proto.TelegramApprovalResult, TelegramApprovalResult>,
} as const;

export const TelegramApprovalNotSentReasonCodec = {
    protoToOutput: {
        [Proto.TelegramApprovalNotSentReason.REASON_UNSPECIFIED]: "unspecified",
        [Proto.TelegramApprovalNotSentReason.EXPIRED_BEFORE_SEND]: "expired_before_send",
        [Proto.TelegramApprovalNotSentReason.SEND_NOT_STARTED]: "send_not_started",
        [Proto.TelegramApprovalNotSentReason.TRIGGER_CHANGED_BEFORE_SEND]:
            "trigger_changed_before_send",
    } satisfies ProtoToOutput<Proto.TelegramApprovalNotSentReason, TelegramApprovalNotSentReason>,
} as const;

export const BrokerAllowlistChangeStatusCodec = {
    protoToOutput: {
        [QuickSwapBrokerProto.AllowlistChangeStatus.ALLOWLIST_CHANGE_STATUS_UNSPECIFIED]:
            "unspecified",
        [QuickSwapBrokerProto.AllowlistChangeStatus.PENDING]: "pending",
        [QuickSwapBrokerProto.AllowlistChangeStatus.APPLIED]: "applied",
        [QuickSwapBrokerProto.AllowlistChangeStatus.NOT_APPLIED]: "not_applied",
    } satisfies ProtoToOutput<
        QuickSwapBrokerProto.AllowlistChangeStatus,
        BrokerAllowlistChangeStatus
    >,
} as const;

export const BrokerAllowlistChangeFailureCodec = {
    protoToOutput: {
        [QuickSwapBrokerProto.AllowlistChangeFailure.ALLOWLIST_CHANGE_FAILURE_UNSPECIFIED]:
            "unspecified",
        [QuickSwapBrokerProto.AllowlistChangeFailure.TIMED_OUT]: "timed_out",
        [QuickSwapBrokerProto.AllowlistChangeFailure.NOT_LISTED_ON_CHAIN]: "not_listed_on_chain",
        [QuickSwapBrokerProto.AllowlistChangeFailure.LIMIT_REACHED]: "limit_reached",
        [QuickSwapBrokerProto.AllowlistChangeFailure.REQUESTER_NO_LONGER_ALLOWED]:
            "requester_no_longer_allowed",
        [QuickSwapBrokerProto.AllowlistChangeFailure.REFUSED]: "refused",
    } satisfies ProtoToOutput<
        QuickSwapBrokerProto.AllowlistChangeFailure,
        BrokerAllowlistChangeFailure
    >,
} as const;
