import {
    WalletAddressSchema,
    WalletChallengeMessageSchema,
    WalletChallengeUriSchema,
    WalletSignatureSchema,
} from "../auth/wallet-challenge.schemas.js";
import * as v from "valibot";
import {
    accountIdInputSchema,
    BigIntStringSchema,
    optionalPublicIdSchema,
    OptionalTimestampMsSchema,
    publicIdInputSchema,
    publicIdOrEmptySchema,
    publicIdSchema,
    TimestampSchema,
    positiveBigintStringInputSchema,
} from "../../shared/schemas.js";
import { create } from "@bufbuild/protobuf";
import * as Proto from "../../gen/auth/v1/subaccounts_pb.js";
import { tsObjToMs, tsObjToNsString } from "../../utils/time.js";
import {
    formatOptionalPublicId,
    formatPublicIdOrEmpty,
    type StandardPublicIdKind,
} from "../../utils/public-id.js";
import { QUOTE_NOTIONAL_SCALE, scaledToDecimalOutput } from "../../shared/decimal-surface.js";
import { enumLabel, enumLabelSchema } from "../../shared/proto-enum-codec.js";
import { hasNoUnpairedSurrogates } from "../shared.js";
import {
    SubaccountRoleCodec,
    SubaccountPermissionCodec,
    InviteActionCodec,
    InviteStatusCodec,
    SubaccountInviteDirectionCodec,
    SUBACCOUNT_INVITE_DIRECTION_VALUES,
    SubaccountStatusCodec,
    SUBACCOUNT_STATUS_VALUES,
    ActivityEntityKindCodec,
    ActivityEventActionCodec,
    ActivityEventSourceCodec,
    ActivityActorKindCodec,
    ActivityAllowlistActionCodec,
    ActivityApiKeyKindCodec,
    ActivityBrokerRoleCodec,
    ActivityDepositDestinationCodec,
    ActivityElevatedActionCodec,
    ActivitySignInFailureCodec,
    ActivitySignInMethodCodec,
    ActivitySystemReasonCodec,
} from "./subaccounts.codecs.js";
import { PolicyActionCodec, policyActionLabelFor } from "../policies/shared.codecs.js";
import {
    ApiKeyPurposeCodec,
    ApiKeyStatusCodec,
    AssistantKeyPresetCodec,
} from "../api-keys/api-keys.codecs.js";
import { MfaChallengePurposeCodec, MfaFactorTypeCodec } from "../mfa/mfa.codecs.js";
import { SessionEndScopeCodec } from "../auth/sessions.schemas.js";
import { buildProtoPatch, defineProtoPatchFields } from "../../utils/proto-patch.js";

const SUBACCOUNT_ROLE_VALUES = [
    "owner",
    "admin",
    "treasury",
    "leveraged_trader",
    "trader",
    "viewer",
] as const;

export const SubaccountRoleSchema = v.picklist(SUBACCOUNT_ROLE_VALUES);

export type SubaccountRole = v.InferOutput<typeof SubaccountRoleSchema>;

const ProtoSubaccountRoleSchema = enumLabelSchema(SubaccountRoleCodec.protoToOutput);

const ProtoSubaccountPermissionSchema = enumLabelSchema(SubaccountPermissionCodec.protoToOutput);

export type SubaccountPermission = v.InferOutput<typeof ProtoSubaccountPermissionSchema>;

export const SubaccountPermissionDefinitionSchema = v.object({
    permission: ProtoSubaccountPermissionSchema,
    displayName: v.optional(v.string(), ""),
    description: v.optional(v.string(), ""),
    policyAction: enumLabelSchema(PolicyActionCodec.protoToOutput),
});

export type SubaccountPermissionDefinition = v.InferOutput<
    typeof SubaccountPermissionDefinitionSchema
>;

export const SubaccountRoleDefinitionSchema = v.object({
    role: ProtoSubaccountRoleSchema,
    displayName: v.optional(v.string(), ""),
    description: v.optional(v.string(), ""),
    assignable: v.optional(v.boolean(), false),
    permissions: v.optional(v.array(ProtoSubaccountPermissionSchema), []),
});

export type SubaccountRoleDefinition = v.InferOutput<typeof SubaccountRoleDefinitionSchema>;

export const SubaccountRoleCatalogSchema = v.object({
    permissions: v.optional(v.array(SubaccountPermissionDefinitionSchema), []),
    roles: v.optional(v.array(SubaccountRoleDefinitionSchema), []),
});

export type SubaccountRoleCatalog = v.InferOutput<typeof SubaccountRoleCatalogSchema>;

export const EffectiveSubaccountPermissionsSchema = v.object({
    role: ProtoSubaccountRoleSchema,
    permissions: v.optional(v.array(ProtoSubaccountPermissionSchema), []),
    subaccountPolicyId: publicIdOrEmptySchema("policy"),
});

export type EffectiveSubaccountPermissions = v.InferOutput<
    typeof EffectiveSubaccountPermissionsSchema
>;

export const CreateSubaccountChallengeInputSchema = v.strictObject({
    ownerAddress: WalletAddressSchema,
    uri: WalletChallengeUriSchema,
});

export type CreateSubaccountChallengeInput = v.InferInput<
    typeof CreateSubaccountChallengeInputSchema
>;

export const SubaccountChallengeSchema = v.object({
    message: WalletChallengeMessageSchema,
    smartAccountAddress: WalletAddressSchema,
    smartAccountSaltNonce: v.number(),
    expiresAt: OptionalTimestampMsSchema,
    polyesterChainId: v.pipe(v.bigint(), v.transform(Number)),
});

export type SubaccountChallenge = v.InferOutput<typeof SubaccountChallengeSchema>;

export const CreateSubaccountInputSchema = v.strictObject({
    label: v.optional(v.string(), ""),
    icon: v.optional(v.string(), ""),
    color: v.optional(v.string(), ""),
    smartAccountAddress: WalletAddressSchema,
    message: WalletChallengeMessageSchema,
    signature: WalletSignatureSchema,
    /**
     * Makes the request safe to retry: 1 to 128 letters, digits, `.`, `_`, `:` or `-`, unique
     * within the root account and never reused. Resending the identical request under the same
     * key returns the sub-account it created with `replayed: true`. Sent exactly as given.
     */
    idempotencyKey: v.optional(
        v.pipe(
            v.string(),
            v.check(
                hasNoUnpairedSurrogates,
                "idempotencyKey must not contain unpaired Unicode surrogates.",
            ),
        ),
    ),
});

export type CreateSubaccountInput = v.InferInput<typeof CreateSubaccountInputSchema>;

export const SubaccountIdInputSchema = v.strictObject({
    subaccountId: accountIdInputSchema("subaccountId"),
});

export type SubaccountIdInput = v.InferInput<typeof SubaccountIdInputSchema>;

export const GetSubaccountInputSchema = v.strictObject({
    subaccountId: accountIdInputSchema("subaccountId"),
    includeBalances: v.optional(v.boolean()),
});

export type GetSubaccountInput = v.InferInput<typeof GetSubaccountInputSchema>;

export const CreateSubaccountResultSchema = v.object({
    subaccountId: publicIdSchema("account"),
    totalCreated: v.number(),
    smartAccountSaltNonce: v.number(),
    revision: BigIntStringSchema,
    /**
     * `idempotencyKey` matched an earlier identical request: this describes the sub-account that
     * request created (at its current `revision`), and nothing new was created.
     */
    replayed: v.optional(v.boolean(), false),
});

export type CreateSubaccountResult = v.InferOutput<typeof CreateSubaccountResultSchema>;

export const SubaccountMutationResultSchema = v.object({});

export type SubaccountMutationResult = v.InferOutput<typeof SubaccountMutationResultSchema>;

type SubaccountPatch = {
    label?: string;
    icon?: string;
    color?: string;
    status?: (typeof SUBACCOUNT_STATUS_VALUES)[number];
};

const SUBACCOUNT_PATCH_FIELDS = defineProtoPatchFields<SubaccountPatch>()({
    label: { path: "label", encode: (label) => ({ label }) },
    icon: { path: "icon", encode: (icon) => ({ icon }) },
    color: { path: "color", encode: (color) => ({ color }) },
    status: {
        path: "status",
        encode: (status) => ({ status: SubaccountStatusCodec.inputToProto[status] }),
    },
});

export const UpdateSubaccountInputSchema = v.pipe(
    v.strictObject({
        subaccountId: accountIdInputSchema("subaccountId"),
        expectedRevision: positiveBigintStringInputSchema("expectedRevision"),
        label: v.optional(v.string()),
        icon: v.optional(v.string()),
        color: v.optional(v.string()),
        status: v.optional(v.picklist(SUBACCOUNT_STATUS_VALUES)),
    }),
    v.check(
        ({ label, icon, color, status }) =>
            label !== undefined ||
            icon !== undefined ||
            color !== undefined ||
            status !== undefined,
        "At least one subaccount field must be provided",
    ),
    v.transform(({ subaccountId, expectedRevision, ...input }) => {
        const { patch: subaccount, updateMask } = buildProtoPatch(input, SUBACCOUNT_PATCH_FIELDS);
        return {
            subaccountId,
            subaccount,
            updateMask,
            expectedRevision,
        };
    }),
);

export type UpdateSubaccountInput = v.InferInput<typeof UpdateSubaccountInputSchema>;

export const InviteSubaccountMemberInputSchema = v.strictObject({
    subaccountId: accountIdInputSchema("subaccountId"),
    granteeAccountId: accountIdInputSchema("granteeAccountId"),
    role: v.pipe(
        SubaccountRoleSchema,
        v.transform((role) => SubaccountRoleCodec.inputToProto[role]),
    ),
});

export type InviteSubaccountMemberInput = v.InferInput<typeof InviteSubaccountMemberInputSchema>;

export const RemoveSubaccountMemberInputSchema = v.strictObject({
    subaccountId: accountIdInputSchema("subaccountId"),
    granteeAccountId: accountIdInputSchema("granteeAccountId"),
});

export type RemoveSubaccountMemberInput = v.InferInput<typeof RemoveSubaccountMemberInputSchema>;

export const UpdateSubaccountMemberRoleInputSchema = InviteSubaccountMemberInputSchema;

export type UpdateSubaccountMemberRoleInput = v.InferInput<
    typeof UpdateSubaccountMemberRoleInputSchema
>;

export const SetSubaccountMemberMfaRequirementInputSchema = v.strictObject({
    subaccountId: accountIdInputSchema("subaccountId"),
    requireMemberMfa: v.boolean(),
});

export type SetSubaccountMemberMfaRequirementInput = v.InferInput<
    typeof SetSubaccountMemberMfaRequirementInputSchema
>;

export const ListSubaccountInvitesInputSchema = v.strictObject({
    direction: v.pipe(
        v.optional(v.picklist(SUBACCOUNT_INVITE_DIRECTION_VALUES), ""),
        v.transform((direction) => SubaccountInviteDirectionCodec.inputToProto[direction]),
    ),
});

export type ListSubaccountInvitesInput = v.InferInput<typeof ListSubaccountInvitesInputSchema>;

const InviteActionSchema = v.picklist(["accept", "decline", "cancel"]);

const InviteStatusSchema = v.picklist(["pending", "accepted", "declined", "canceled"]);

export type SubaccountInviteStatus = v.InferOutput<typeof InviteStatusSchema>;

const ProtoInviteStatusSchema = v.number();

export const RespondSubaccountInviteInputSchema = v.strictObject({
    inviteId: publicIdInputSchema("invite", "inviteId"),
    action: v.pipe(
        InviteActionSchema,
        v.transform((v) => InviteActionCodec.inputToProto[v]),
    ),
});

export type RespondSubaccountInviteInput = v.InferInput<typeof RespondSubaccountInviteInputSchema>;

const ProtoSubaccountStatusSchema = enumLabelSchema(SubaccountStatusCodec.protoToOutput);

export type SubaccountStatus = v.InferOutput<typeof ProtoSubaccountStatusSchema>;

export const SubaccountSchema = v.pipe(
    v.object({
        id: publicIdSchema("account"),
        role: ProtoSubaccountRoleSchema,
        label: v.optional(v.string(), ""),
        icon: v.optional(v.string(), ""),
        color: v.optional(v.string(), ""),
        status: ProtoSubaccountStatusSchema,
        smartAccountAddress: v.string(),
        smartAccountSaltNonce: v.optional(v.number()),
        ownerUsername: v.optional(v.string(), ""),
        ownerAvatarUrl: v.optional(v.string(), ""),
        ownerRootSmartAccountAddress: v.string(),
        subaccountPolicyId: publicIdOrEmptySchema("policy"),
        requireMemberMfa: v.optional(v.boolean(), false),
        updatedAt: v.optional(TimestampSchema),
        revision: BigIntStringSchema,
        /**
         * Only realtime updates set this: the caller lost access, so drop the subaccount from
         * local state. `role` is `"unspecified"` when it is true. Access and role changes leave
         * `revision` and `updatedAt` unchanged, so apply them in arrival order rather than
         * gating them on those fields.
         */
        removed: v.optional(v.boolean(), false),
        /**
         * The `idempotencyKey` of the `create` call that made this sub-account; `""` when none
         * was given, when the caller is not the owner on a signed-in session, and on realtime
         * updates.
         */
        idempotencyKey: v.optional(v.string(), ""),
        /**
         * True for a sub-account created for a strategy bot, also when the deploy failed before the
         * bot started, or ever held by one, and never cleared: keep it out of funding-source
         * choices, since a bot's funds never fund another bot (`FUNDING_SOURCE_IS_BOT`). Its
         * policy stays the bot's trading-only one, which can only be cleared
         * (`AUTH_STRATEGY_BOT_MANAGED`).
         */
        strategyBot: v.optional(v.boolean(), false),
    }),
    v.transform(({ updatedAt, ...subaccount }) => ({
        ...subaccount,
        updatedAt: tsObjToMs(updatedAt),
        updatedAtNs: tsObjToNsString(updatedAt),
    })),
);

export type Subaccount = v.InferOutput<typeof SubaccountSchema>;

export const SubaccountLimitSchema = v.object({
    /** Most sub-accounts the main account may have; it grows with its VIP level. */
    limit: v.number(),
    /**
     * Sub-accounts counted against `limit`: disabled ones included, those of strategy bots not. Can
     * exceed `limit`.
     */
    used: v.number(),
});

export type SubaccountLimit = v.InferOutput<typeof SubaccountLimitSchema>;

export const SubaccountMemberSchema = v.object({
    accountId: publicIdSchema("account"),
    role: ProtoSubaccountRoleSchema,
    username: v.optional(v.string(), ""),
    smartAccountAddress: v.string(),
    avatarUrl: v.optional(v.string(), ""),
    mfaEnrolled: v.optional(v.boolean(), false),
});

export type SubaccountMember = v.InferOutput<typeof SubaccountMemberSchema>;

export const SubaccountInviteSchema = v.pipe(
    v.object({
        id: publicIdSchema("invite"),
        subaccountId: publicIdSchema("account"),
        granteeAccountId: publicIdSchema("account"),
        inviterAccountId: publicIdSchema("account"),
        role: ProtoSubaccountRoleSchema,
        status: v.pipe(
            ProtoInviteStatusSchema,
            v.transform((v) => enumLabel(InviteStatusCodec.protoToOutput, v)),
        ),
        createdAt: OptionalTimestampMsSchema,
        respondedAt: OptionalTimestampMsSchema,
        granteeUsername: v.optional(v.string(), ""),
        inviterUsername: v.optional(v.string(), ""),
        subaccountLabel: v.optional(v.string(), ""),
        inviterRootSmartAccountAddress: v.string(),
        granteeRootSmartAccountAddress: v.string(),
        requireMemberMfa: v.boolean(),
    }),
    v.transform(
        ({
            subaccountLabel,
            subaccountId,
            inviterRootSmartAccountAddress,
            granteeRootSmartAccountAddress,
            ...rest
        }) => ({
            ...rest,
            subaccountId,
            subaccountLabel,
            inviterSmartAccountAddress: inviterRootSmartAccountAddress,
            granteeSmartAccountAddress: granteeRootSmartAccountAddress,
        }),
    ),
);

export type SubaccountInvite = v.InferOutput<typeof SubaccountInviteSchema>;

export const SubaccountActivityInputSchema = v.strictObject({
    subaccountId: accountIdInputSchema("subaccountId"),
    limit: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(200)), 50),
    pageToken: v.optional(v.pipe(v.string(), v.trim()), ""),
});

export type SubaccountActivityInput = v.InferInput<typeof SubaccountActivityInputSchema>;

/*
 * Activity events are formatted straight from the decoded protobuf messages. `item` and
 * `details` are `type`-tagged unions; a case this build does not know reads as
 * `{ type: "unspecified" }`. Opaque IDs are kind-prefixed public IDs, `undefined` when unset.
 */

const labelWith =
    <T>(mapping: Readonly<Partial<Record<number, T>>>) =>
    (value: number) =>
        enumLabel(mapping, value);

/** A value before and after the event; `undefined` when the event did not record it. */
function change<F, T>(c: { from: F; to: F } | undefined, map: (value: F) => T) {
    return c && { from: map(c.from), to: map(c.to) };
}
/** An empty string is unset. */
const textChange = (c: Proto.ActivityTextChange | undefined) => change(c, (s) => s);
/** Preserves absence (`undefined`) distinct from an explicit `false`. */
const boolChange = (c: Proto.ActivityBoolChange | undefined) => c && { from: c.from, to: c.to };
/** Epoch milliseconds; `undefined` is unset. */
const timeChange = (c: Proto.ActivityTimeChange | undefined) =>
    c && { from: tsObjToMs(c.from), to: tsObjToMs(c.to) };
/** `undefined` is none. */
const idChange = (kind: StandardPublicIdKind, c: Proto.ActivityIdChange | undefined) =>
    c && {
        fromId: formatOptionalPublicId(kind, c.fromId),
        toId: formatOptionalPublicId(kind, c.toId),
    };
const listChange = (c: Proto.ActivityListChange | undefined) =>
    c && { added: c.added, removed: c.removed };
const chainConfirmation = (c: Proto.ActivityChainConfirmation | undefined) =>
    c && {
        /** Hash of the transaction: `0x` and 64 lowercase hex digits. */
        transactionHash: c.transactionHash,
        /** Time of the block that holds the transaction, in epoch ms. */
        blockTime: tsObjToMs(c.blockTime),
    };
const autoWithdrawDestination = (d: Proto.ActivityAutoWithdrawDestination) => ({
    assetId: d.assetId,
    /** Polyester chain id of the destination network, as a decimal string. */
    destinationChainId: d.destinationChainId.toString(),
    /** Canonical destination address on `destinationChainId`. */
    destinationAddress: d.destinationAddress,
});

function formatActivityActor(actor: Proto.ActivityActor = create(Proto.ActivityActorSchema)) {
    return {
        kind: enumLabel(ActivityActorKindCodec.protoToOutput, actor.kind),
        /**
         * Account that acted, for a user or an API key: a sub-account member's own account, or a
         * QuickSwap broker key's broker account. `undefined` for the system and an
         * unauthenticated request.
         */
        accountId: formatOptionalPublicId("account", actor.accountId),
        username: actor.username,
        /** API key the request was signed with, as `ApiKey.keyId` names it; `""` unless `kind` is `"api_key"`. */
        apiKeyId: actor.apiKeyId,
        apiKeyKind: enumLabel(ActivityApiKeyKindCodec.protoToOutput, actor.apiKeyKind),
        apiKeyLabel: actor.apiKeyLabel,
        /** Why Polyester acted; set for the `"system"` actor only. */
        systemReason: enumLabel(ActivitySystemReasonCodec.protoToOutput, actor.systemReason),
    };
}

const ACTIVITY_ITEM_TYPES = {
    accountId: "account",
    subaccountId: "subaccount",
    inviteId: "invite",
    subaccountPolicyId: "subaccount_policy",
    apiPolicyId: "api_policy",
    apiKeyId: "api_key",
    mfaFactorId: "mfa_factor",
    addressBookEntryId: "address_book_entry",
    brokerAllowlistChangeId: "broker_allowlist_change",
    connectedAppId: "connected_app",
} as const satisfies Record<NonNullable<Proto.ActivityItem["id"]["case"]>, string>;

type BigIntActivityItemCase = Extract<Proto.ActivityItem["id"], { value: bigint }>["case"];

const ACTIVITY_ITEM_ID_KINDS = {
    accountId: "account",
    subaccountId: "account",
    inviteId: "invite",
    subaccountPolicyId: "policy",
    apiPolicyId: "policy",
    addressBookEntryId: "addressBookEntry",
    brokerAllowlistChangeId: "allowlistChange",
    connectedAppId: "connectedApp",
} as const satisfies Record<BigIntActivityItemCase, StandardPublicIdKind>;

function formatActivityItem(item: Proto.ActivityItem | undefined) {
    if (!item) return undefined;
    const { id, name } = item;
    // A sign-in session, a failed sign-in and the recovery codes have only a name.
    if (id.case === undefined) return { type: "unspecified" as const, id: undefined, name };
    return {
        type: ACTIVITY_ITEM_TYPES[id.case],
        /** Kind-prefixed public ID; `ApiKey.keyId` for an API key, `MFAFactor.factorId` for an MFA factor. */
        id:
            typeof id.value === "string"
                ? id.value
                : formatPublicIdOrEmpty(ACTIVITY_ITEM_ID_KINDS[id.case], id.value),
        /** Display name when the event was recorded. */
        name,
    };
}

export function formatActivityApiKeyDetails(d: Proto.ActivityApiKeyDetails) {
    return {
        label: textChange(d.label),
        status: change(d.status, labelWith(ApiKeyStatusCodec.protoToOutput)),
        purpose: change(d.purpose, labelWith(ApiKeyPurposeCodec.protoToOutput)),
        icon: textChange(d.icon),
        color: textChange(d.color),
        ipAllowlist: listChange(d.ipAllowlist),
        expiresAt: timeChange(d.expiresAt),
        apiPolicyId: idChange("policy", d.apiPolicyId),
        /** Strategy bot the key belongs to, as `ApiKey.strategyBotId` is. */
        strategyBotId: formatOptionalPublicId("bot", d.strategyBotId),
    };
}

export function formatActivityPolicyDetails(d: Proto.ActivityPolicyDetails) {
    return {
        name: textChange(d.name),
        description: textChange(d.description),
        actions: d.actions && {
            added: d.actions.added.map(policyActionLabelFor),
            removed: d.actions.removed.map(policyActionLabelFor),
        },
        allSpotMarkets: boolChange(d.allSpotMarkets),
        /** Spot markets selected or deselected by this change. */
        spotMarkets: d.spotMarkets && {
            added: d.spotMarkets.added.map((m) => ({ symbolId: m.symbolId })),
            removed: d.spotMarkets.removed.map((m) => ({ symbolId: m.symbolId })),
        },
        /** Decimal USDT string; `"0"` is no cap. */
        maxOrderNotional: change(d.maxOrderNotional, (value) =>
            scaledToDecimalOutput(value, QUOTE_NOTIONAL_SCALE),
        ),
        /** `0` is no cap. */
        maxOpenOrders: change(d.maxOpenOrders, Number),
        tradingHalted: boolChange(d.tradingHalted),
        locked: boolChange(d.locked),
        reviewAt: timeChange(d.reviewAt),
        expiresAt: timeChange(d.expiresAt),
        assistantPreset: enumLabel(AssistantKeyPresetCodec.protoToOutput, d.assistantPreset),
        /** Policy this one was copied from. */
        sourceTemplateId: formatOptionalPublicId("policy", d.sourceTemplateId),
        /** Revision of that template when it was copied, as a decimal string. */
        sourceTemplateRevision: d.sourceTemplateRevision.toString(),
        /** Sub-account policy bound to the event's sub-account. */
        subaccountPolicyId: idChange("policy", d.subaccountPolicyId),
        /** Strategy bot the policy was made for, as `ApiKey.strategyBotId` is. */
        strategyBotId: formatOptionalPublicId("bot", d.strategyBotId),
        /** Public ID (`ak_…`) of the API key bound to the policy at the time of the event; `""` when none. */
        apiKeyId: d.apiKeyId,
        /** Label of that key at the time of the event; empty string for an unlabeled key, `undefined` when absent. */
        apiKeyLabel: d.apiKeyLabel,
    };
}

function formatActivityDetails(details: Proto.ActivityDetails | undefined) {
    if (!details) return undefined;
    const { kind } = details;
    switch (kind.case) {
        case "account":
            return {
                type: "account" as const,
                username: textChange(kind.value.username),
                /** Polyester generated the new username rather than the user choosing it. */
                generatedUsername: kind.value.generatedUsername,
            };
        case "session": {
            const d = kind.value;
            return {
                type: "session" as const,
                method: enumLabel(ActivitySignInMethodCodec.protoToOutput, d.method),
                /** Lowercase wallet address that signed in. */
                walletAddress: d.walletAddress,
                failure: enumLabel(ActivitySignInFailureCodec.protoToOutput, d.failure),
                /** Scopes granted to a connected app. */
                scopes: d.scopes,
                elevatedAction: enumLabel(
                    ActivityElevatedActionCodec.protoToOutput,
                    d.elevatedAction,
                ),
                /** Sessions a sign-out or `endSessions` ended; `undefined` for other session events. */
                sessionsEnded: d.sessionsEnded && {
                    scope: enumLabel(SessionEndScopeCodec.protoToOutput, d.sessionsEnded.scope),
                    /** Ended sessions that were still active; `0` when each had already expired. */
                    endedSessionCount: d.sessionsEnded.endedSessionCount,
                },
            };
        }
        case "apiKey":
            return {
                type: "api_key" as const,
                ...formatActivityApiKeyDetails(kind.value),
            };
        case "policy":
            return {
                type: "policy" as const,
                ...formatActivityPolicyDetails(kind.value),
            };
        case "subaccount": {
            const d = kind.value;
            return {
                type: "subaccount" as const,
                label: textChange(d.label),
                status: change(d.status, labelWith(SubaccountStatusCodec.protoToOutput)),
                icon: textChange(d.icon),
                color: textChange(d.color),
                requireMemberMfa: boolChange(d.requireMemberMfa),
            };
        }
        case "member":
            return {
                type: "member" as const,
                /** `"unspecified"` when the member had or has no role. */
                role: change(kind.value.role, labelWith(SubaccountRoleCodec.protoToOutput)),
                brokerRole: change(
                    kind.value.brokerRole,
                    labelWith(ActivityBrokerRoleCodec.protoToOutput),
                ),
                /** The event moved a QuickSwap broker's ownership to the member. */
                ownershipTransfer: kind.value.ownershipTransfer,
            };
        case "invite": {
            const d = kind.value;
            return {
                type: "invite" as const,
                granteeAccountId: formatOptionalPublicId("account", d.granteeAccountId),
                role: enumLabel(SubaccountRoleCodec.protoToOutput, d.role),
                brokerRole: enumLabel(ActivityBrokerRoleCodec.protoToOutput, d.brokerRole),
                status: change(d.status, labelWith(InviteStatusCodec.protoToOutput)),
            };
        }
        case "destination": {
            const d = kind.value;
            return {
                type: "destination" as const,
                label: textChange(d.label),
                /** The entry's note changed; the note itself is not shown. */
                noteChanged: d.noteChanged,
                tagIds: d.tagIds && {
                    addedIds: d.tagIds.addedIds.map((tagId) =>
                        formatPublicIdOrEmpty("addressBookTag", tagId),
                    ),
                    removedIds: d.tagIds.removedIds.map((tagId) =>
                        formatPublicIdOrEmpty("addressBookTag", tagId),
                    ),
                },
                /** On a copy, the account or sub-account that owns the source address book. */
                sourceAccountId: formatOptionalPublicId("account", d.sourceAccountId),
                /** On a copy, the entry in the source address book. */
                sourceAddressBookEntryId: formatOptionalPublicId(
                    "addressBookEntry",
                    d.sourceAddressBookEntryId,
                ),
                /** On a copy, the account or sub-account whose address book received the new entry. */
                targetAccountId: formatOptionalPublicId("account", d.targetAccountId),
            };
        }
        case "brokerAllowlist": {
            const d = kind.value;
            return {
                type: "broker_allowlist" as const,
                action: enumLabel(ActivityAllowlistActionCodec.protoToOutput, d.action),
                destination: d.destination,
                /** Decimal string. */
                destinationChainId: d.destinationChainId.toString(),
                label: d.label,
            };
        }
        case "security": {
            const d = kind.value;
            return {
                type: "security" as const,
                factorType: enumLabel(MfaFactorTypeCodec.protoToOutput, d.factorType),
                label: textChange(d.label),
                challengePurpose: enumLabel(
                    MfaChallengePurposeCodec.protoToOutput,
                    d.challengePurpose,
                ),
                recoveryCodesRotated: d.recoveryCodesRotated,
            };
        }
        case "guardSigner": {
            const d = kind.value;
            return {
                type: "guard_signer" as const,
                /** Address of the signer the event is about, lowercase. */
                signerAddress: d.signerAddress,
                /** Address of the signer a rotation replaces, lowercase; empty outside rotation events. */
                previousSignerAddress: d.previousSignerAddress,
                /** Transaction that confirmed activation or rotation. */
                chain: chainConfirmation(d.chain),
            };
        }
        case "whitelist": {
            const d = kind.value;
            return {
                type: "whitelist" as const,
                /** Added or removed address as stored (canonical for external, lowercase for internal); empty on a requirement change. */
                address: d.address,
                /** Polyester chain id of the destination network as a decimal string; `"0"` outside external withdraw whitelist addresses. */
                destinationChainId: d.destinationChainId.toString(),
                /** Whether movements are restricted to the whitelist: before and after; set on a requirement change only. */
                required: boolChange(d.required),
                /** Transaction that confirmed the change. */
                chain: chainConfirmation(d.chain),
            };
        }
        case "autoWithdrawRule": {
            const d = kind.value;
            return {
                type: "auto_withdraw_rule" as const,
                /** Public ID of the rule (`awrl_…`); empty when recorded before rule IDs existed. */
                ruleId: formatPublicIdOrEmpty("autoWithdrawRule", d.ruleId),
                /** The rule's label after the event; empty when it has none. */
                name: d.name,
                /** Rule version before and after; undefined when the rule paused itself. */
                version: change(d.version, Number),
                /** Whether the rule is enabled before and after; undefined when the rule paused itself. */
                enabled: boolChange(d.enabled),
                destinationsAdded: d.destinationsAdded.map(autoWithdrawDestination),
                destinationsRemoved: d.destinationsRemoved.map(autoWithdrawDestination),
                scheduleChanged: d.scheduleChanged,
                limitsChanged: d.limitsChanged,
                /** Asset whose payout paused the rule; 0 when no payout did. */
                pauseAssetId: d.pauseAssetId,
                /** Why the rule paused itself; empty otherwise. */
                pauseReason: d.pauseReason,
            };
        }
        case "bridgeDeposits": {
            const d = kind.value;
            return {
                type: "bridge_deposits" as const,
                /** Transaction that confirmed pausing or resuming bridge deposit crediting. */
                chain: chainConfirmation(d.chain),
            };
        }
        case "depositDestination": {
            const d = kind.value;
            return {
                type: "deposit_destination" as const,
                /** Destination before the change; `"unspecified"` when not recorded before. */
                previousDestination: enumLabel(
                    ActivityDepositDestinationCodec.protoToOutput,
                    d.previousDestination,
                ),
                /** Destination after the change (`"funding"`, `"trading"`, or `"unspecified"`). */
                destination: enumLabel(
                    ActivityDepositDestinationCodec.protoToOutput,
                    d.destination,
                ),
                /** Transaction that confirmed the change. */
                chain: chainConfirmation(d.chain),
            };
        }
        default:
            return { type: "unspecified" as const };
    }
}

const protoMessage = <T>() => v.optional(v.custom<T>(() => true));

export const SubaccountActivityEventSchema = v.pipe(
    v.object({
        createdAt: OptionalTimestampMsSchema,
        entityKind: enumLabelSchema(ActivityEntityKindCodec.protoToOutput),
        eventAction: enumLabelSchema(ActivityEventActionCodec.protoToOutput),
        /** `"system"` for an event Polyester recorded by itself. */
        source: enumLabelSchema(ActivityEventSourceCodec.protoToOutput),
        /** Masked for non-owner and non-admin callers; empty for a system event. */
        ip: v.optional(v.string()),
        userAgent: v.optional(v.string()),
        /** Sub-account the event belongs to; undefined for an event of the main account itself. */
        subaccountId: optionalPublicIdSchema("account"),
        actor: protoMessage<Proto.ActivityActor>(),
        item: protoMessage<Proto.ActivityItem>(),
        details: protoMessage<Proto.ActivityDetails>(),
    }),
    v.transform(({ actor, item, details, ...event }) => ({
        ...event,
        /** Who performed the event. */
        actor: formatActivityActor(actor),
        /** Item the event affected; undefined only for an event recorded before items were. */
        item: formatActivityItem(item),
        /**
         * What the event changed, by the kind of item; undefined when it records no change
         * (such as a deletion) or was recorded before details were.
         */
        details: formatActivityDetails(details),
    })),
);

export type SubaccountEvent = v.InferOutput<typeof SubaccountActivityEventSchema>;

/** Who performed an activity event. */
export type ActivityActor = ReturnType<typeof formatActivityActor>;

/** The item an activity event affected, tagged by `type`. */
export type ActivityItem = NonNullable<ReturnType<typeof formatActivityItem>>;

/** What an activity event changed, tagged by the item's `type`. */
export type ActivityDetails = NonNullable<ReturnType<typeof formatActivityDetails>>;
