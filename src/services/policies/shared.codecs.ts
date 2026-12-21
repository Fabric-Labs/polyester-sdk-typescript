import * as Proto from "../../gen/auth/v1/policies_pb.js";
import { enumLabel } from "../../shared/proto-enum-codec.js";
import type { DecodedEnum, ProtoToOutput } from "../../utils/types.js";

/** Product actions, accepted by sub-account and API-key policies. */
export const PRODUCT_POLICY_ACTION_LABELS = [
    "trade-spot",
    "internal-transfer",
    "external-withdraw",
    "read-balances",
    "read-spot",
    "read-internal-transfers",
    "read-address-book",
    "manage-address-book",
    "read-auto-withdraw",
    "manage-auto-withdraw",
    "swap",
    "read-statements",
    "convert-dust",
    "read-funding-flows",
    "read-pnl",
    "read-lending-settings",
    "read-lending-positions",
    "manage-lending-settings",
    "enable-margin",
    "lending-supply",
    "lending-withdraw",
    "export-order-history",
    "export-trade-history",
    "trade-margin",
    "lending-repay",
] as const;

/**
 * Account permissions, accepted by API-key policies only: a sub-account policy refuses them.
 * Each grants exactly the calls it names, and main-account permissions apply only to keys
 * scoped to the main account.
 */
export const ACCOUNT_PERMISSION_POLICY_ACTION_LABELS = [
    "read-api-keys",
    "read-api-policies",
    "read-subaccount-policies",
    "read-subaccount-permissions",
    "read-vip-status",
    "read-social-verification",
    "read-profile",
    "read-account-directory",
    "read-withdraw-validation",
    "read-daily-claims",
    "claim-daily-reward",
    "read-checkpoints",
    "read-rewards",
    "create-deposit-address",
    "read-deposit-addresses",
    "read-subaccounts",
    "read-subaccount-activity",
    "read-subaccount-members",
    "read-subaccount-invites",
    "read-guard-signer-status",
    "read-price-alerts",
    "manage-price-alerts",
    "read-notifications",
    "read-account-activity",
    "read-strategies",
    "draft-strategies",
    "propose-strategy-deploy",
    "stop-strategies",
    "fork-strategies",
    "return-strategy-bot-funds",
    "resume-strategy-bots",
    "read-integrator-fee-approvals",
] as const;

/**
 * Admin permissions, accepted by API-key policies only. They take effect only on an admin key
 * (`purpose: "admin"`), letting it manage the main account's other keys and its sub-accounts'
 * policies without a session.
 */
export const ADMIN_POLICY_ACTION_LABELS = [
    "manage-api-keys",
    "manage-api-key-policies",
    "manage-subaccount-policies",
] as const;

export const POLICY_ACTION_LABELS = [
    ...PRODUCT_POLICY_ACTION_LABELS,
    ...ACCOUNT_PERMISSION_POLICY_ACTION_LABELS,
    ...ADMIN_POLICY_ACTION_LABELS,
] as const;
export type PolicyActionLabel = (typeof POLICY_ACTION_LABELS)[number];

export const POLICY_MARKET_SCOPE_LABELS = ["all", "allowlist"] as const;
export type PolicyMarketScopeLabel = (typeof POLICY_MARKET_SCOPE_LABELS)[number];

export const PolicyMarketScopeCodec = {
    inputToProto: {
        all: Proto.MarketScope_Value.ALL,
        allowlist: Proto.MarketScope_Value.ALLOWLIST,
    } satisfies Record<PolicyMarketScopeLabel, Proto.MarketScope_Value>,
    protoToOutput: {
        [Proto.MarketScope_Value.UNSPECIFIED]: "unspecified",
        [Proto.MarketScope_Value.ALL]: "all",
        [Proto.MarketScope_Value.ALLOWLIST]: "allowlist",
    } satisfies ProtoToOutput<Proto.MarketScope_Value, PolicyMarketScopeLabel>,
} as const;

export const PolicyActionCodec = {
    protoToOutput: {
        [Proto.PolicyAction.UNSPECIFIED]: "unspecified",
        [Proto.PolicyAction.TRADE_SPOT]: "trade-spot",
        [Proto.PolicyAction.INTERNAL_TRANSFER]: "internal-transfer",
        [Proto.PolicyAction.EXTERNAL_WITHDRAW]: "external-withdraw",
        [Proto.PolicyAction.READ_BALANCES]: "read-balances",
        [Proto.PolicyAction.READ_SPOT]: "read-spot",
        [Proto.PolicyAction.READ_INTERNAL_TRANSFERS]: "read-internal-transfers",
        [Proto.PolicyAction.READ_ADDRESS_BOOK]: "read-address-book",
        [Proto.PolicyAction.MANAGE_ADDRESS_BOOK]: "manage-address-book",
        [Proto.PolicyAction.READ_AUTO_WITHDRAW]: "read-auto-withdraw",
        [Proto.PolicyAction.MANAGE_AUTO_WITHDRAW]: "manage-auto-withdraw",
        [Proto.PolicyAction.SWAP]: "swap",
        [Proto.PolicyAction.READ_API_KEYS]: "read-api-keys",
        [Proto.PolicyAction.READ_API_POLICIES]: "read-api-policies",
        [Proto.PolicyAction.READ_SUBACCOUNT_POLICIES]: "read-subaccount-policies",
        [Proto.PolicyAction.READ_SUBACCOUNT_PERMISSIONS]: "read-subaccount-permissions",
        [Proto.PolicyAction.READ_VIP_STATUS]: "read-vip-status",
        [Proto.PolicyAction.READ_SOCIAL_VERIFICATION]: "read-social-verification",
        [Proto.PolicyAction.READ_PROFILE]: "read-profile",
        [Proto.PolicyAction.READ_ACCOUNT_DIRECTORY]: "read-account-directory",
        [Proto.PolicyAction.READ_WITHDRAW_VALIDATION]: "read-withdraw-validation",
        [Proto.PolicyAction.READ_DAILY_CLAIMS]: "read-daily-claims",
        [Proto.PolicyAction.CLAIM_DAILY_REWARD]: "claim-daily-reward",
        [Proto.PolicyAction.READ_CHECKPOINTS]: "read-checkpoints",
        [Proto.PolicyAction.READ_REWARDS]: "read-rewards",
        [Proto.PolicyAction.CREATE_DEPOSIT_ADDRESS]: "create-deposit-address",
        [Proto.PolicyAction.READ_DEPOSIT_ADDRESSES]: "read-deposit-addresses",
        [Proto.PolicyAction.READ_SUBACCOUNTS]: "read-subaccounts",
        [Proto.PolicyAction.READ_SUBACCOUNT_ACTIVITY]: "read-subaccount-activity",
        [Proto.PolicyAction.READ_SUBACCOUNT_MEMBERS]: "read-subaccount-members",
        [Proto.PolicyAction.READ_SUBACCOUNT_INVITES]: "read-subaccount-invites",
        [Proto.PolicyAction.READ_GUARD_SIGNER_STATUS]: "read-guard-signer-status",
        [Proto.PolicyAction.READ_PRICE_ALERTS]: "read-price-alerts",
        [Proto.PolicyAction.MANAGE_PRICE_ALERTS]: "manage-price-alerts",
        [Proto.PolicyAction.READ_STATEMENTS]: "read-statements",
        [Proto.PolicyAction.CONVERT_DUST]: "convert-dust",
        [Proto.PolicyAction.READ_FUNDING_FLOWS]: "read-funding-flows",
        [Proto.PolicyAction.READ_NOTIFICATIONS]: "read-notifications",
        [Proto.PolicyAction.READ_ACCOUNT_ACTIVITY]: "read-account-activity",
        [Proto.PolicyAction.MANAGE_API_KEYS]: "manage-api-keys",
        [Proto.PolicyAction.MANAGE_API_KEY_POLICIES]: "manage-api-key-policies",
        [Proto.PolicyAction.MANAGE_SUBACCOUNT_POLICIES]: "manage-subaccount-policies",
        [Proto.PolicyAction.READ_STRATEGIES]: "read-strategies",
        [Proto.PolicyAction.DRAFT_STRATEGIES]: "draft-strategies",
        [Proto.PolicyAction.PROPOSE_STRATEGY_DEPLOY]: "propose-strategy-deploy",
        [Proto.PolicyAction.READ_PNL]: "read-pnl",
        [Proto.PolicyAction.STOP_STRATEGIES]: "stop-strategies",
        [Proto.PolicyAction.FORK_STRATEGIES]: "fork-strategies",
        [Proto.PolicyAction.RETURN_STRATEGY_BOT_FUNDS]: "return-strategy-bot-funds",
        [Proto.PolicyAction.RESUME_STRATEGY_BOTS]: "resume-strategy-bots",
        [Proto.PolicyAction.READ_INTEGRATOR_FEE_APPROVALS]: "read-integrator-fee-approvals",
        [Proto.PolicyAction.READ_LENDING_SETTINGS]: "read-lending-settings",
        [Proto.PolicyAction.READ_LENDING_POSITIONS]: "read-lending-positions",
        [Proto.PolicyAction.MANAGE_LENDING_SETTINGS]: "manage-lending-settings",
        [Proto.PolicyAction.ENABLE_MARGIN]: "enable-margin",
        [Proto.PolicyAction.LENDING_SUPPLY]: "lending-supply",
        [Proto.PolicyAction.LENDING_WITHDRAW]: "lending-withdraw",
        [Proto.PolicyAction.EXPORT_ORDER_HISTORY]: "export-order-history",
        [Proto.PolicyAction.EXPORT_TRADE_HISTORY]: "export-trade-history",
        [Proto.PolicyAction.TRADE_MARGIN]: "trade-margin",
        [Proto.PolicyAction.LENDING_REPAY]: "lending-repay",
    } satisfies ProtoToOutput<Proto.PolicyAction, PolicyActionLabel>,
    inputToProto: {
        "trade-spot": Proto.PolicyAction.TRADE_SPOT,
        "internal-transfer": Proto.PolicyAction.INTERNAL_TRANSFER,
        "external-withdraw": Proto.PolicyAction.EXTERNAL_WITHDRAW,
        "read-balances": Proto.PolicyAction.READ_BALANCES,
        "read-spot": Proto.PolicyAction.READ_SPOT,
        "read-internal-transfers": Proto.PolicyAction.READ_INTERNAL_TRANSFERS,
        "read-address-book": Proto.PolicyAction.READ_ADDRESS_BOOK,
        "manage-address-book": Proto.PolicyAction.MANAGE_ADDRESS_BOOK,
        "read-auto-withdraw": Proto.PolicyAction.READ_AUTO_WITHDRAW,
        "manage-auto-withdraw": Proto.PolicyAction.MANAGE_AUTO_WITHDRAW,
        swap: Proto.PolicyAction.SWAP,
        "read-api-keys": Proto.PolicyAction.READ_API_KEYS,
        "read-api-policies": Proto.PolicyAction.READ_API_POLICIES,
        "read-subaccount-policies": Proto.PolicyAction.READ_SUBACCOUNT_POLICIES,
        "read-subaccount-permissions": Proto.PolicyAction.READ_SUBACCOUNT_PERMISSIONS,
        "read-vip-status": Proto.PolicyAction.READ_VIP_STATUS,
        "read-social-verification": Proto.PolicyAction.READ_SOCIAL_VERIFICATION,
        "read-profile": Proto.PolicyAction.READ_PROFILE,
        "read-account-directory": Proto.PolicyAction.READ_ACCOUNT_DIRECTORY,
        "read-withdraw-validation": Proto.PolicyAction.READ_WITHDRAW_VALIDATION,
        "read-daily-claims": Proto.PolicyAction.READ_DAILY_CLAIMS,
        "claim-daily-reward": Proto.PolicyAction.CLAIM_DAILY_REWARD,
        "read-checkpoints": Proto.PolicyAction.READ_CHECKPOINTS,
        "read-rewards": Proto.PolicyAction.READ_REWARDS,
        "create-deposit-address": Proto.PolicyAction.CREATE_DEPOSIT_ADDRESS,
        "read-deposit-addresses": Proto.PolicyAction.READ_DEPOSIT_ADDRESSES,
        "read-subaccounts": Proto.PolicyAction.READ_SUBACCOUNTS,
        "read-subaccount-activity": Proto.PolicyAction.READ_SUBACCOUNT_ACTIVITY,
        "read-subaccount-members": Proto.PolicyAction.READ_SUBACCOUNT_MEMBERS,
        "read-subaccount-invites": Proto.PolicyAction.READ_SUBACCOUNT_INVITES,
        "read-guard-signer-status": Proto.PolicyAction.READ_GUARD_SIGNER_STATUS,
        "read-price-alerts": Proto.PolicyAction.READ_PRICE_ALERTS,
        "manage-price-alerts": Proto.PolicyAction.MANAGE_PRICE_ALERTS,
        "read-statements": Proto.PolicyAction.READ_STATEMENTS,
        "convert-dust": Proto.PolicyAction.CONVERT_DUST,
        "read-funding-flows": Proto.PolicyAction.READ_FUNDING_FLOWS,
        "read-notifications": Proto.PolicyAction.READ_NOTIFICATIONS,
        "read-account-activity": Proto.PolicyAction.READ_ACCOUNT_ACTIVITY,
        "manage-api-keys": Proto.PolicyAction.MANAGE_API_KEYS,
        "manage-api-key-policies": Proto.PolicyAction.MANAGE_API_KEY_POLICIES,
        "manage-subaccount-policies": Proto.PolicyAction.MANAGE_SUBACCOUNT_POLICIES,
        "read-strategies": Proto.PolicyAction.READ_STRATEGIES,
        "draft-strategies": Proto.PolicyAction.DRAFT_STRATEGIES,
        "propose-strategy-deploy": Proto.PolicyAction.PROPOSE_STRATEGY_DEPLOY,
        "read-pnl": Proto.PolicyAction.READ_PNL,
        "stop-strategies": Proto.PolicyAction.STOP_STRATEGIES,
        "fork-strategies": Proto.PolicyAction.FORK_STRATEGIES,
        "return-strategy-bot-funds": Proto.PolicyAction.RETURN_STRATEGY_BOT_FUNDS,
        "resume-strategy-bots": Proto.PolicyAction.RESUME_STRATEGY_BOTS,
        "read-integrator-fee-approvals": Proto.PolicyAction.READ_INTEGRATOR_FEE_APPROVALS,
        "read-lending-settings": Proto.PolicyAction.READ_LENDING_SETTINGS,
        "read-lending-positions": Proto.PolicyAction.READ_LENDING_POSITIONS,
        "manage-lending-settings": Proto.PolicyAction.MANAGE_LENDING_SETTINGS,
        "enable-margin": Proto.PolicyAction.ENABLE_MARGIN,
        "lending-supply": Proto.PolicyAction.LENDING_SUPPLY,
        "lending-withdraw": Proto.PolicyAction.LENDING_WITHDRAW,
        "export-order-history": Proto.PolicyAction.EXPORT_ORDER_HISTORY,
        "export-trade-history": Proto.PolicyAction.EXPORT_TRADE_HISTORY,
        "trade-margin": Proto.PolicyAction.TRADE_MARGIN,
        "lending-repay": Proto.PolicyAction.LENDING_REPAY,
    } satisfies Record<PolicyActionLabel, Proto.PolicyAction>,
} as const;

/**
 * Returns the display label for a policy market scope.
 */
export function policyMarketScopeLabelFor(value: number): DecodedEnum<PolicyMarketScopeLabel> {
    return enumLabel(PolicyMarketScopeCodec.protoToOutput, value);
}

/**
 * Returns the display label for a policy action.
 */
export function policyActionLabelFor(value: number): DecodedEnum<PolicyActionLabel> {
    return enumLabel(PolicyActionCodec.protoToOutput, value);
}
