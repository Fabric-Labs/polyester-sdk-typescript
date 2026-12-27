import * as Proto from "../../gen/auth/v1/subaccounts_pb.js";
import * as ProtoApiKeys from "../../gen/auth/v1/api_keys_pb.js";
import { createClient, type Client } from "@connectrpc/connect";
import * as v from "valibot";
import { parse } from "../../shared/validation.js";
import { type ApiKey, ApiKeySchema } from "../api-keys/index.js";
import { formatPublicId, requireCanonicalPublicId } from "../../utils/public-id.js";
import {
    toConnectCallOptions,
    type PolyesterMutationOptions,
    type PolyesterRequestOptions,
} from "../../shared/request-options.js";
import type { PolyesterRealtime } from "../../realtime/index.js";
import {
    SubaccountPoliciesService,
    type SubaccountPolicy,
    SubaccountPolicySchema,
} from "../policies/subaccount-policies/index.js";
import { createLedgerBalanceSchema, type LedgerBalance } from "../balances/balances.schemas.js";
import type { BaseSubscribeInput } from "../../shared/types.js";
import type { AuthAndPublicApiTransports } from "../../shared/transports.js";
import type { SubaccountResolver } from "../subaccount-resolver.js";
import {
    CreateSubaccountChallengeInputSchema,
    CreateSubaccountInputSchema,
    CreateSubaccountResultSchema,
    SubaccountChallengeSchema,
    UpdateSubaccountInputSchema,
    InviteSubaccountMemberInputSchema,
    RemoveSubaccountMemberInputSchema,
    UpdateSubaccountMemberRoleInputSchema,
    ListSubaccountInvitesInputSchema,
    RespondSubaccountInviteInputSchema,
    SubaccountActivityInputSchema,
    SubaccountSchema,
    SubaccountLimitSchema,
    SubaccountMemberSchema,
    SubaccountInviteSchema,
    SubaccountActivityEventSchema,
    SetSubaccountMemberMfaRequirementInputSchema,
    SubaccountIdInputSchema,
    GetSubaccountInputSchema,
    SubaccountMutationResultSchema,
    SubaccountRoleCatalogSchema,
    EffectiveSubaccountPermissionsSchema,
    type CreateSubaccountResult,
    type SubaccountChallenge,
    type Subaccount,
    type SubaccountLimit,
    type SubaccountMember,
    type SubaccountInvite,
    type SubaccountEvent,
    type SubaccountMutationResult,
    type SubaccountRoleCatalog,
    type EffectiveSubaccountPermissions,
} from "./subaccounts.schemas.js";

interface SubscribeSubaccountsInput extends BaseSubscribeInput<Subaccount> {
    accountId: string;
    /**
     * Stream the subaccounts the account holds a delegated role on, with that role, instead of the
     * ones it owns. Signed-in sessions only: API keys are refused with `AUTH_SESSION_KIND_NOT_ALLOWED`.
     */
    delegated?: boolean;
}

interface SubscribeApiKeysInput extends BaseSubscribeInput<ApiKey> {
    accountId: string;
}

/**
 * Reads the public role catalog and creates, manages, shares, audits, and subscribes to subaccounts visible to the authenticated caller.
 */
export class SubaccountsService {
    readonly policies: SubaccountPoliciesService;

    #client: Client<typeof Proto.SubaccountService>;
    #viewClient: Client<typeof Proto.SubaccountViewService>;
    #publicRoleClient: Client<typeof Proto.SubaccountRoleService>;
    #authRoleClient: Client<typeof Proto.SubaccountRoleService>;
    #realtime: PolyesterRealtime;

    constructor(
        transports: AuthAndPublicApiTransports,
        realtime: PolyesterRealtime,
        resolver?: SubaccountResolver,
    ) {
        this.policies = new SubaccountPoliciesService(transports, realtime, resolver);
        this.#client = createClient(Proto.SubaccountService, transports.authApi);
        this.#viewClient = createClient(Proto.SubaccountViewService, transports.authApi);
        this.#publicRoleClient = createClient(Proto.SubaccountRoleService, transports.publicApi);
        this.#authRoleClient = createClient(Proto.SubaccountRoleService, transports.authApi);
        this.#realtime = realtime;
    }

    /**
     * Returns subaccounts owned by or shared with the caller plus totalCreated, including soft-deleted ones. Use `createChallenge` for the canonical next smart-account address and salt. API keys need `read-subaccounts` and see only the subaccounts within their scope.
     *
     * `subaccountLimit` says how many sub-accounts the main account may create and how many count
     * against that. Absent means unknown, not zero (sub-account-scoped API keys, or the limit
     * cannot be read right now), so let the user try.
     */
    async list(options?: PolyesterRequestOptions): Promise<{
        totalCreated: number;
        subaccounts: v.InferOutput<typeof SubaccountSchema>[];
        subaccountLimit?: SubaccountLimit;
    }> {
        const res = await this.#client.listSubaccounts({}, toConnectCallOptions(options));
        return {
            totalCreated: res.totalCreated,
            subaccounts: parse(v.array(SubaccountSchema), res.subaccounts),
            ...(res.subaccountLimit && {
                subaccountLimit: parse(SubaccountLimitSchema, res.subaccountLimit),
            }),
        };
    }

    /**
     * Fetches an aggregated subaccount dashboard view with subaccount details, policy, API keys, members, and outgoing invites; throws if the subaccount is missing. API keys need `read-subaccounts`.
     *
     * `includeBalances: true` also returns the sub-account's current `balances`, in the shape of
     * `balances.list`. It needs the READ_BALANCES action on the sub-account (its role, any attached
     * policy and, for an API key, the key's policy), or the call fails with PermissionDenied. An API
     * key must be bound to the sub-account: a main-account key cannot include its balances. When
     * balances cannot be read right now the call fails with the retryable
     * `AUTH_TEMPORARILY_UNAVAILABLE`; retry the same call.
     */
    async get(
        input: v.InferInput<typeof GetSubaccountInputSchema>,
        options?: PolyesterRequestOptions,
    ): Promise<
        Subaccount & {
            apiKeys: ApiKey[];
            /** Absent when the sub-account has no policy attached. */
            policy?: SubaccountPolicy;
            members: SubaccountMember[];
            invites: SubaccountInvite[];
            balances?: LedgerBalance[];
        }
    > {
        const validatedInput = parse(GetSubaccountInputSchema, input);
        const subaccountId = formatPublicId("account", validatedInput.subaccountId);
        const includeBalances = validatedInput.includeBalances === true;
        const res = await this.#viewClient.getSubaccount(
            {
                subaccountId: validatedInput.subaccountId,
                includeApiKeys: true,
                includeMembers: true,
                includeInvites: true,
                includePolicy: true,
                invitesDirection: Proto.SubaccountInviteDirection.OUTGOING,
                ...(includeBalances && { includeBalances }),
            },
            toConnectCallOptions(options),
        );
        if (!res.subaccount) throw new Error(`Subaccount not found: ${subaccountId}`);

        return {
            ...parse(SubaccountSchema, res.subaccount),
            ...(res.policy && { policy: parse(SubaccountPolicySchema, res.policy) }),
            apiKeys: parse(v.optional(v.array(ApiKeySchema), []), res.apiKeys),
            members: parse(v.optional(v.array(SubaccountMemberSchema), []), res.members),
            invites: v
                .parse(v.optional(v.array(SubaccountInviteSchema), []), res.invites)
                .filter((invite) => invite.subaccountId === subaccountId),
            ...(includeBalances && {
                balances: parse(v.array(createLedgerBalanceSchema()), res.balances?.balances ?? []),
            }),
        };
    }

    /**
     * Requests the canonical next smart account and a short-lived EIP-191 authorization message
     * bound to the authenticated root and the selected owner EOA. Sign the exact message through
     * the returned smart account, then pass it to `create`. A new challenge replaces the previous one.
     */
    async createChallenge(
        input: v.InferInput<typeof CreateSubaccountChallengeInputSchema>,
        options?: PolyesterRequestOptions,
    ): Promise<SubaccountChallenge> {
        const validatedInput = parse(CreateSubaccountChallengeInputSchema, input);
        const res = await this.#client.createSubaccountChallenge(
            validatedInput,
            toConnectCallOptions(options),
        );
        return parse(SubaccountChallengeSchema, res);
    }

    /**
     * Creates a new subaccount under the caller's root account using the smart-account address, message, and smart-account signature from `createChallenge`.
     *
     * Pass an `idempotencyKey` to make a lost response safe to retry: resend the identical
     * request under the same key and it returns the sub-account it created with
     * `replayed: true`, consuming no challenge. Any other request under that key throws
     * `AlreadyExistsError` with `detail.code` `AUTH_SUBACCOUNT_IDEMPOTENCY_CONFLICT`; this
     * includes a retry carrying a new challenge after the first request did create the
     * sub-account, so find it in `list()` by its `idempotencyKey` instead. A resend that throws
     * `ResourceNotFoundError` means the sub-account this key created was deleted; do not retry it.
     *
     * At the main account's `subaccountLimit` (see `list`) it throws a non-retryable
     * `PreconditionFailedError` (`AUTH_SUBACCOUNT_LIMIT_REACHED`) and creates nothing. The same
     * error with `AUTH_ACCOUNT_CAPACITY_REACHED` is not the caller's own limit: Polyester cannot
     * take another account right now.
     */
    async create(
        input: v.InferInput<typeof CreateSubaccountInputSchema>,
        options?: PolyesterMutationOptions,
    ): Promise<CreateSubaccountResult> {
        const validatedInput = parse(CreateSubaccountInputSchema, input);
        const res = await this.#client.createSubaccount(
            validatedInput,
            toConnectCallOptions(options),
        );
        return parse(CreateSubaccountResultSchema, res);
    }

    /**
     * Updates mutable subaccount display/status fields such as label and active/disabled status.
     */
    async update(
        input: v.InferInput<typeof UpdateSubaccountInputSchema>,
        options?: PolyesterMutationOptions,
    ): Promise<Subaccount> {
        const validatedInput = parse(UpdateSubaccountInputSchema, input);
        const res = await this.#client.updateSubaccount(
            validatedInput,
            toConnectCallOptions(options),
        );
        if (!res.subaccount) throw new Error("Failed to update subaccount");
        return parse(SubaccountSchema, res.subaccount);
    }

    /**
     * Creates or refreshes a pending invitation granting a role on a subaccount to another root account.
     */
    async inviteMember(
        input: v.InferInput<typeof InviteSubaccountMemberInputSchema>,
        options?: PolyesterMutationOptions,
    ): Promise<SubaccountInvite> {
        const validatedInput = parse(InviteSubaccountMemberInputSchema, input);
        const res = await this.#client.inviteSubaccountMember(
            validatedInput,
            toConnectCallOptions(options),
        );
        return parse(SubaccountInviteSchema, res.invite);
    }

    /**
     * Removes delegated access for a subaccount member by grantee account ID.
     */
    async removeMember(
        input: v.InferInput<typeof RemoveSubaccountMemberInputSchema>,
        options?: PolyesterMutationOptions,
    ): Promise<SubaccountMutationResult> {
        const validatedInput = parse(RemoveSubaccountMemberInputSchema, input);
        const res = await this.#client.removeSubaccountMember(
            validatedInput,
            toConnectCallOptions(options),
        );
        return parse(SubaccountMutationResultSchema, res);
    }

    /**
     * Changes an existing delegated member's role without sending a new invitation.
     */
    async updateMemberRole(
        input: v.InferInput<typeof UpdateSubaccountMemberRoleInputSchema>,
        options?: PolyesterMutationOptions,
    ): Promise<SubaccountMutationResult> {
        const validatedInput = parse(UpdateSubaccountMemberRoleInputSchema, input);
        const res = await this.#client.updateSubaccountMemberRole(
            validatedInput,
            toConnectCallOptions(options),
        );
        return parse(SubaccountMutationResultSchema, res);
    }

    /**
     * Enables or disables the owner-controlled MFA requirement for delegated interactive member actions on a subaccount.
     */
    async setMemberMfaRequirement(
        input: v.InferInput<typeof SetSubaccountMemberMfaRequirementInputSchema>,
        options?: PolyesterMutationOptions,
    ): Promise<SubaccountMutationResult> {
        const validatedInput = parse(SetSubaccountMemberMfaRequirementInputSchema, input);
        const res = await this.#client.setSubaccountMemberMFARequirement(
            validatedInput,
            toConnectCallOptions(options),
        );
        return parse(SubaccountMutationResultSchema, res);
    }

    /**
     * Returns the caller's subaccount invitations, newest first. Omit `direction` to include both
     * incoming and outgoing invitations, or pass `"incoming"` or `"outgoing"` to filter. API keys need `read-subaccount-invites` and see only outgoing invitations.
     */
    async listInvites(
        input: v.InferInput<typeof ListSubaccountInvitesInputSchema>,
        options?: PolyesterRequestOptions,
    ): Promise<SubaccountInvite[]> {
        const validatedInput = parse(ListSubaccountInvitesInputSchema, input);
        const res = await this.#client.listSubaccountInvites(
            validatedInput,
            toConnectCallOptions(options),
        );
        return parse(v.array(SubaccountInviteSchema), res.invites);
    }

    /**
     * Returns the public built-in role and permission catalog with display metadata and per-role permission sets.
     */
    async listRoles(options?: PolyesterRequestOptions): Promise<SubaccountRoleCatalog> {
        const res = await this.#publicRoleClient.listSubaccountRoles(
            {},
            toConnectCallOptions(options),
        );
        return parse(SubaccountRoleCatalogSchema, res);
    }

    /**
     * Returns the caller's current role, effective role-granted permissions, and attached policy ID for a subaccount. API keys need `read-subaccount-permissions` and get what the key itself may do.
     */
    async getEffectivePermissions(
        input: v.InferInput<typeof SubaccountIdInputSchema>,
        options?: PolyesterRequestOptions,
    ): Promise<EffectiveSubaccountPermissions> {
        const validatedInput = parse(SubaccountIdInputSchema, input);
        const res = await this.#authRoleClient.getEffectiveSubaccountPermissions(
            validatedInput,
            toConnectCallOptions(options),
        );
        return parse(EffectiveSubaccountPermissionsSchema, res);
    }

    /**
     * Returns the owner and delegated members for a subaccount, including role and MFA enrollment status. API keys need `read-subaccount-members`.
     */
    async listMembers(
        input: v.InferInput<typeof SubaccountIdInputSchema>,
        options?: PolyesterRequestOptions,
    ): Promise<SubaccountMember[]> {
        const validatedInput = parse(SubaccountIdInputSchema, input);
        const res = await this.#client.listSubaccountMembers(
            validatedInput,
            toConnectCallOptions(options),
        );
        return parse(v.array(SubaccountMemberSchema), res.members);
    }

    /**
     * Accepts or rejects an incoming invite, or cancels an outgoing invite, returning the updated invitation.
     */
    async respondInvite(
        input: v.InferInput<typeof RespondSubaccountInviteInputSchema>,
        options?: PolyesterMutationOptions,
    ): Promise<SubaccountInvite> {
        const validatedInput = parse(RespondSubaccountInviteInputSchema, input);
        const res = await this.#client.respondSubaccountInvite(
            validatedInput,
            toConnectCallOptions(options),
        );
        return parse(SubaccountInviteSchema, res.invite);
    }

    /**
     * Returns paginated audit/activity events for a subaccount, newest first, with a non-negative integer limit from 0 through 200 and opaque cursor pagination. API keys need `read-subaccount-activity`.
     */
    async listEvents(
        input: v.InferInput<typeof SubaccountActivityInputSchema>,
        options?: PolyesterRequestOptions,
    ): Promise<{ events: SubaccountEvent[]; nextPageToken: string }> {
        const validatedInput = parse(SubaccountActivityInputSchema, input);
        const res = await this.#viewClient.listSubaccountActivity(
            validatedInput,
            toConnectCallOptions(options),
        );
        return {
            events: parse(v.optional(v.array(SubaccountActivityEventSchema), []), res.events),
            nextPageToken: res.nextPageToken,
        };
    }

    /**
     * Subscribes to private updates of the subaccounts an account owns, or with `delegated` of those it holds a delegated role on, and emits normalized subaccount records. A record with `removed: true` means the caller lost access to that subaccount; remove it locally. Losing access also ends the caller's subscriptions to that subaccount's channels.
     */
    subscribe(input: SubscribeSubaccountsInput) {
        const { id: accountId } = requireCanonicalPublicId("account", input.accountId, "accountId");
        const scope = input.delegated ? "delegated:" : "";
        const channel = `private:auth:subaccounts:${scope}${accountId}:proto`;

        return this.#realtime.connectProtoChannel({
            channel,
            schema: Proto.SubaccountSchema,
            onPublication: (data) => {
                const subaccount = parse(SubaccountSchema, data);
                input.onEvent(subaccount);
            },
            onConnected: () => input.onOpen?.(),
            onDisconnected: () => input.onClose?.(),
            onError: input.onError,
        });
    }

    /**
     * Subscribes to private API key updates for an account through the subaccount realtime channel helper.
     */
    subscribeApiKeys(input: SubscribeApiKeysInput) {
        const { id: accountId } = requireCanonicalPublicId("account", input.accountId, "accountId");
        const channel = `private:auth:api-keys:${accountId}:proto`;

        return this.#realtime.connectProtoChannel({
            channel,
            schema: ProtoApiKeys.ApiKeySchema,
            onPublication: (data) => {
                const apiKey = parse(ApiKeySchema, data);
                input.onEvent(apiKey);
            },
            onConnected: () => input.onOpen?.(),
            onDisconnected: () => input.onClose?.(),
            onError: input.onError,
        });
    }
}
