import * as Proto from "../../../gen/auth/v1/policies_pb.js";
import { formatNullablePublicId, requireCanonicalPublicId } from "../../../utils/public-id.js";
import { createClient, type Client } from "@connectrpc/connect";
import type { AuthApiTransports } from "../../../shared/transports.js";
import type { PolyesterRealtime } from "../../../realtime/index.js";
import type { BaseSubscribeInput } from "../../../shared/types.js";
import type * as v from "valibot";
import { parse } from "../../../shared/validation.js";
import { removeUndefined } from "../../../utils/remove-undefined.js";
import {
    toConnectCallOptions,
    type PolyesterMutationOptions,
    type PolyesterRequestOptions,
} from "../../../shared/request-options.js";
import {
    ApiKeyPolicySchema,
    ListApiKeyPoliciesResponseSchema,
    CreateApiKeyPolicyInputSchema,
    UpdateApiKeyPolicyInputSchema,
    ApplyApiKeyPolicyInputSchema,
    DEFAULT_API_KEY_POLICY,
    type ApiKeyPolicy,
    ListApiKeyPoliciesInputSchema,
    GetApiKeyPolicyInputSchema,
} from "./api-key-policies.schemas.js";
import { PolicyIdSchema } from "../shared.js";

interface SubscribeApiKeyPoliciesInput extends BaseSubscribeInput<ApiKeyPolicy> {
    /** The root account's `acc_`-prefixed public ID. */
    accountId: string;
    /**
     * Stream the policies of keys on subaccounts the account holds a delegated role on instead of
     * its own. Signed-in sessions only: API keys are refused.
     */
    delegated?: boolean;
}

/**
 * Manages reusable API key policy templates, their assignment to API keys, and realtime policy updates.
 */
export class ApiKeyPoliciesService {
    #client: Client<typeof Proto.PolicyService>;
    #realtime: PolyesterRealtime;

    constructor(transports: AuthApiTransports, realtime: PolyesterRealtime) {
        this.#client = createClient(Proto.PolicyService, transports.authApi);
        this.#realtime = realtime;
    }

    /**
     * Returns API key policy templates available to the caller. API keys need `read-api-policies`; a key scoped to a sub-account sees only the policies attached to that sub-account's keys.
     */
    async list(
        input: v.InferInput<typeof ListApiKeyPoliciesInputSchema> = {},
        options?: PolyesterRequestOptions,
    ): Promise<ApiKeyPolicy[]> {
        const request = parse(ListApiKeyPoliciesInputSchema, input);
        const res = await this.#client.listApiPolicies(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return parse(ListApiKeyPoliciesResponseSchema, res);
    }

    /**
     * Fetches an API key policy by `pol_`-prefixed policy ID, falling back to the SDK default no-permissions policy when no ID or policy is returned. API keys need `read-api-policies`.
     */
    async get(
        input: v.InferInput<typeof GetApiKeyPolicyInputSchema>,
        options?: PolyesterRequestOptions,
    ): Promise<ApiKeyPolicy> {
        const { policyId, keyId } = parse(GetApiKeyPolicyInputSchema, input);
        if (!policyId) return DEFAULT_API_KEY_POLICY;
        const res = await this.#client.getApiPolicy(
            removeUndefined({ policyId, keyId }),
            toConnectCallOptions(options),
        );
        if (!res.policy) return DEFAULT_API_KEY_POLICY;
        return parse(ApiKeyPolicySchema, res.policy);
    }

    /**
     * Creates an API key policy template with a spot-market scope, allowed actions, and optional immediate assignment to a key.
     */
    async create(
        input: v.InferInput<typeof CreateApiKeyPolicyInputSchema>,
        options?: PolyesterMutationOptions,
    ): Promise<ApiKeyPolicy> {
        const validatedInput = parse(CreateApiKeyPolicyInputSchema, input);
        const res = await this.#client.createApiPolicy(
            removeUndefined(validatedInput),
            toConnectCallOptions(options),
        );
        if (!res.policy) throw new Error("Failed to create API key policy");
        return parse(ApiKeyPolicySchema, res.policy);
    }

    /**
     * Updates selected API key policy fields using optimistic concurrency.
     */
    async update(
        input: v.InferInput<typeof UpdateApiKeyPolicyInputSchema>,
        options?: PolyesterMutationOptions,
    ): Promise<ApiKeyPolicy> {
        const validatedInput = parse(UpdateApiKeyPolicyInputSchema, input);
        const res = await this.#client.updateApiPolicy(
            removeUndefined(validatedInput),
            toConnectCallOptions(options),
        );
        if (!res.policy) throw new Error("Failed to update API key policy");
        return parse(ApiKeyPolicySchema, res.policy);
    }

    /**
     * Deletes an API key policy template when it is not in use.
     */
    async delete(policyId: string, options?: PolyesterMutationOptions): Promise<void> {
        const validatedPolicyId = parse(PolicyIdSchema, policyId);
        await this.#client.deleteApiPolicy(
            { policyId: validatedPolicyId },
            toConnectCallOptions(options),
        );
    }

    /**
     * Attaches a policy to an API key. Passing a null policyId clears the binding and leaves the key with no permissions.
     * Returns the attached policy's ID: a new copy when `policyId` named a template, else `policyId`; null when cleared.
     */
    async apply(
        input: v.InferInput<typeof ApplyApiKeyPolicyInputSchema>,
        options?: PolyesterMutationOptions,
    ): Promise<{ policyId: string | null }> {
        const validatedInput = parse(ApplyApiKeyPolicyInputSchema, input);
        const res = await this.#client.setApiKeyPolicy(
            removeUndefined(validatedInput),
            toConnectCallOptions(options),
        );
        return { policyId: formatNullablePublicId("policy", res.policyId) };
    }

    /**
     * Subscribes to the root account's API key policy updates on
     * `private:auth:api-policies:{accountId}:proto` (or `:delegated:` with `delegated`) and emits
     * each changed policy as `get` returns it. API keys need `read-api-policies`.
     */
    subscribePolicies(input: SubscribeApiKeyPoliciesInput): () => void {
        const { id: accountId } = requireCanonicalPublicId("account", input.accountId, "accountId");
        const scope = input.delegated ? "delegated:" : "";
        return this.#realtime.connectProtoChannel({
            channel: `private:auth:api-policies:${scope}${accountId}:proto`,
            schema: Proto.ApiPolicyViewSchema,
            onPublication: (data) => input.onEvent(parse(ApiKeyPolicySchema, data)),
            onConnected: () => input.onOpen?.(),
            onDisconnected: () => input.onClose?.(),
            onError: input.onError,
        });
    }
}
