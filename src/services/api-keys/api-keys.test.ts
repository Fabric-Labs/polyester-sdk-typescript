import { describe, expect, it, vi } from "vitest";
import * as v from "valibot";
import * as Proto from "../../gen/auth/v1/api_keys_pb.js";
import * as PolicyProto from "../../gen/auth/v1/policies_pb.js";
import { ValidationError } from "../../shared/errors.js";
import { AUTH_STEP_UP_HEADER_NAME } from "../../shared/request-options.js";
import { realtimeClientStub, unaryTransportSequence } from "../../testing/service-harness.js";
import { formatPublicId } from "../../utils/public-id.js";
import type { SubaccountResolver } from "../subaccount-resolver.js";
import { ApiKeysService } from "./api-keys.js";
import {
    ApiKeyIdInputSchema,
    ApiKeySchema,
    ApiKeysCreateInputSchema,
    ApiKeysUpdateInputSchema,
} from "./api-keys.schemas.js";

type ApiKeySubscriptionParams = {
    channel: string;
    schema: unknown;
    onPublication: (data: Record<string, unknown>) => void;
    onConnected: () => void;
    onDisconnected: () => void;
    onError: (ctx: Record<string, unknown>) => void;
};

function apiKey(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
    return {
        keyId: "ak_0123456789abcdef0123456789abcdef",
        label: "Desk key",
        icon: "terminal",
        color: "blue",
        ipWhitelist: ["127.0.0.1/32"],
        status: Proto.ApiKeyStatus.ACTIVE,
        createdAt: { seconds: 1n, nanos: 0 },
        updatedAt: { seconds: 2n, nanos: 123 },
        publicKeyEd25519: new Uint8Array([1, 2, 3]),
        createdByActor: "alice",
        revision: 3n,
        ...overrides,
    };
}

function stepUpHeader(call: { headers: HeadersInit | undefined } | undefined): string | null {
    return new Headers(call?.headers).get(AUTH_STEP_UP_HEADER_NAME);
}

describe("ApiKeysService", () => {
    it("normalizes list subaccount scope and passes request signals", async () => {
        const resolver: SubaccountResolver = {
            getDefaultSubaccountId: () => formatPublicId("account", 42n),
        };
        const cases = [
            {
                input: {},
                expectedSubaccountId: 42n,
            },
            {
                input: { account: { subaccountId: ` ${formatPublicId("account", 7n)} ` } },
                expectedSubaccountId: 7n,
            },
            {
                input: { account: "main" },
                expectedSubaccountId: undefined,
            },
        ] as const;

        for (const { input, expectedSubaccountId } of cases) {
            const signal = new AbortController().signal;
            const realtime = realtimeClientStub();
            const transport = unaryTransportSequence([{ apiKeys: [] }]);
            const service = new ApiKeysService(
                { authApi: transport.transport },
                realtime.realtime,
                resolver,
            );

            await expect(service.list(input, { signal })).resolves.toEqual([]);

            if (expectedSubaccountId === undefined) {
                expect(transport.calls[0]?.message).not.toHaveProperty("subaccountId");
            } else {
                expect(transport.calls[0]?.message).toMatchObject({
                    subaccountId: expectedSubaccountId,
                });
            }
            expect(transport.calls[0]?.signal).toBe(signal);
        }
    });

    it("parses API key responses and returns null for empty key responses", async () => {
        const realtime = realtimeClientStub();
        const transport = unaryTransportSequence([
            { apiKeys: [apiKey({ subaccountId: 2n, policyId: 3n, purpose: 2 })] },
            { apiKey: apiKey({ lastUsedAt: { seconds: 2n, nanos: 0 } }) },
            {},
        ]);
        const service = new ApiKeysService({ authApi: transport.transport }, realtime.realtime);

        await expect(service.list()).resolves.toEqual([
            expect.objectContaining({
                keyId: "ak_0123456789abcdef0123456789abcdef",
                status: "active",
                purpose: "assistant",
                icon: "terminal",
                color: "blue",
                subaccountId: formatPublicId("account", 2n),
                policyId: formatPublicId("policy", 3n),
                createdAt: 1000,
                updatedAt: 2000,
                updatedAtNs: "2000000123",
                publicKeyHex: "010203",
            }),
        ]);
        await expect(
            service.get({ keyId: " ak_0123456789abcdef0123456789abcdef " }),
        ).resolves.toMatchObject({
            lastUsedAt: 2000,
            policyId: "",
            purpose: "unspecified",
        });
        await expect(
            service.get({ keyId: "ak_ffffffffffffffffffffffffffffffff" }),
        ).resolves.toBeNull();
    });

    it("normalizes get, create, delete, and update requests to proto payloads", async () => {
        const publicKey = new Uint8Array([9, 8, 7]);
        const updateCases: Array<{
            input: Parameters<ApiKeysService["update"]>[0];
            expected: Record<string, unknown>;
            absent: string[];
        }> = [
            {
                input: {
                    keyId: " ak_0123456789abcdef0123456789abcdef ",
                    expectedRevision: "3",
                    label: "Desk key",
                    icon: "terminal",
                    color: "blue",
                },
                expected: {
                    keyId: "ak_0123456789abcdef0123456789abcdef",
                    apiKey: { label: "Desk key", icon: "terminal", color: "blue" },
                    updateMask: { paths: ["label", "icon", "color"] },
                    expectedRevision: 3n,
                },
                absent: ["status", "ipWhitelist", "expiresAt"],
            },
            {
                input: {
                    keyId: "ak_0123456789abcdef0123456789abcdef",
                    expectedRevision: "3",
                    status: "disabled",
                    ipWhitelist: [],
                    expiresAtIso: null,
                },
                expected: {
                    keyId: "ak_0123456789abcdef0123456789abcdef",
                    apiKey: { status: Proto.ApiKeyStatus.DISABLED, ipWhitelist: [] },
                    updateMask: { paths: ["status", "ip_whitelist", "expires_at"] },
                    expectedRevision: 3n,
                },
                absent: ["label"],
            },
            {
                input: {
                    keyId: "ak_0123456789abcdef0123456789abcdef",
                    expectedRevision: "3",
                    ipWhitelist: ["127.0.0.1/32"],
                    expiresAtIso: "1970-01-01T00:00:01.250Z",
                },
                expected: {
                    keyId: "ak_0123456789abcdef0123456789abcdef",
                    apiKey: {
                        ipWhitelist: ["127.0.0.1/32"],
                        expiresAt: { seconds: 1n, nanos: 250000000 },
                    },
                    updateMask: { paths: ["ip_whitelist", "expires_at"] },
                    expectedRevision: 3n,
                },
                absent: ["label", "status"],
            },
        ];

        for (const { input, expected, absent } of updateCases) {
            const realtime = realtimeClientStub();
            const transport = unaryTransportSequence([{ apiKey: apiKey() }]);
            const service = new ApiKeysService({ authApi: transport.transport }, realtime.realtime);

            await service.update(input, { stepUpToken: " fresh-token " });

            expect(transport.calls[0]?.message).toMatchObject(expected);
            for (const field of absent) {
                expect(transport.calls[0]?.message.apiKey).not.toHaveProperty(field);
            }
            expect(stepUpHeader(transport.calls[0])).toBe("fresh-token");
        }

        const signal = new AbortController().signal;
        const realtime = realtimeClientStub();
        const transport = unaryTransportSequence([{ apiKey: apiKey() }, {}, {}]);
        const service = new ApiKeysService({ authApi: transport.transport }, realtime.realtime);

        await service.get({ keyId: " key-1 " }, { signal });
        await service.create(
            {
                label: "Maker key",
                icon: "wand",
                color: "violet",
                account: { subaccountId: ` ${formatPublicId("account", 9n)} ` },
                publicKeyEd25519: publicKey,
            },
            { signal, stepUpToken: " create-token " },
        );
        await service.delete({ keyId: " key-1 " }, { stepUpToken: " delete-token " });

        expect(transport.calls[0]?.message).toEqual({ keyId: "key-1" });
        expect(transport.calls[0]?.signal).toBe(signal);
        expect(transport.calls[1]?.message).toMatchObject({
            label: "Maker key",
            icon: "wand",
            color: "violet",
            subaccountId: 9n,
            ipWhitelist: [],
            publicKeyEd25519: publicKey,
        });
        expect(transport.calls[1]?.message).not.toHaveProperty("stepUpToken");
        expect(transport.calls[1]?.signal).toBe(signal);
        expect(stepUpHeader(transport.calls[1])).toBe("create-token");
        expect(transport.calls[2]?.message).toEqual({ keyId: "key-1" });
        expect(stepUpHeader(transport.calls[2])).toBe("delete-token");
    });

    it("maps unknown API key statuses to unspecified", async () => {
        const realtime = realtimeClientStub();
        const transport = unaryTransportSequence([
            {
                apiKey: apiKey({
                    status: 999 as Proto.ApiKeyStatus,
                }),
            },
        ]);
        const service = new ApiKeysService({ authApi: transport.transport }, realtime.realtime);

        await expect(
            service.get({ keyId: "ak_0123456789abcdef0123456789abcdef" }),
        ).resolves.toMatchObject({ status: "unspecified" });
    });

    it("subscribes to account API key publications and parses events", () => {
        const realtime = realtimeClientStub();
        const service = new ApiKeysService(
            { authApi: unaryTransportSequence([]).transport },
            realtime.realtime,
        );
        const onEvent = vi.fn();
        const onOpen = vi.fn();
        const onClose = vi.fn();
        const onError = vi.fn();

        const accountId = formatPublicId("account", 1n);
        const unsubscribe = service.subscribe({
            accountId,
            onEvent,
            onOpen,
            onClose,
            onError,
        });

        const params = realtime.params as unknown as ApiKeySubscriptionParams;
        expect(unsubscribe).toBe(realtime.unsubscribe);
        expect(params).toMatchObject({
            channel: `private:auth:api-keys:${accountId}:proto`,
            schema: Proto.ApiKeySchema,
        });

        params.onConnected();
        params.onDisconnected();
        params.onError({ type: "subscription" });
        params.onPublication(apiKey({ subaccountId: 8n }));

        expect(onOpen).toHaveBeenCalledOnce();
        expect(onClose).toHaveBeenCalledOnce();
        expect(onError).toHaveBeenCalledWith({ type: "subscription" });
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                subaccountId: formatPublicId("account", 8n),
                status: "active",
                publicKeyHex: "010203",
            }),
        );
        params.onPublication(apiKey({ status: 999 as Proto.ApiKeyStatus }));
        expect(onEvent).toHaveBeenLastCalledWith(
            expect.objectContaining({ status: "unspecified" }),
        );
    });
});

describe("api key input schemas", () => {
    it("parses key IDs, create defaults, and update field presence", () => {
        expect(v.parse(ApiKeyIdInputSchema, { keyId: " key-1 " })).toEqual({
            keyId: "key-1",
        });
        expect(
            v.parse(ApiKeysCreateInputSchema, {
                label: "Desk key",
                publicKeyEd25519: new Uint8Array([1]),
            }),
        ).toMatchObject({
            label: "Desk key",
            icon: "",
            color: "",
            ipWhitelist: [],
        });

        const labelOnlyUpdate = v.parse(ApiKeysUpdateInputSchema, {
            keyId: " key-1 ",
            expectedRevision: "3",
            label: "Desk key",
        });
        expect(labelOnlyUpdate).toMatchObject({
            keyId: "key-1",
            apiKey: { label: "Desk key" },
            updateMask: { paths: ["label"] },
            expectedRevision: 3n,
        });
        expect(labelOnlyUpdate.apiKey).not.toHaveProperty("ipWhitelist");
        expect(labelOnlyUpdate.apiKey).not.toHaveProperty("expiresAt");
        expect(() =>
            v.parse(ApiKeysUpdateInputSchema, {
                keyId: "key-1",
                expectedRevision: "3",
                status: "revoked",
            }),
        ).toThrow();

        expect(v.parse(ApiKeySchema, apiKey({ status: Proto.ApiKeyStatus.REVOKED }))).toMatchObject(
            {
                status: "revoked",
            },
        );
    });

    it("creates, promotes and decodes admin keys", () => {
        expect(
            v.parse(ApiKeysCreateInputSchema, {
                label: "Admin",
                publicKeyEd25519: new Uint8Array([1]),
                purpose: "admin",
            }).purpose,
        ).toBe(Proto.ApiKeyPurpose.ADMIN_KEY);
        expect(
            v.parse(ApiKeysCreateInputSchema, {
                label: "Desk",
                publicKeyEd25519: new Uint8Array([1]),
            }).purpose,
        ).toBeUndefined();
        expect(
            v.parse(ApiKeysUpdateInputSchema, {
                keyId: "key-1",
                expectedRevision: "3",
                purpose: "standard",
            }),
        ).toMatchObject({
            apiKey: { purpose: Proto.ApiKeyPurpose.STANDARD },
            updateMask: { paths: ["purpose"] },
        });
        expect(() =>
            v.parse(ApiKeysCreateInputSchema, {
                label: "Desk",
                publicKeyEd25519: new Uint8Array([1]),
                purpose: "assistant",
            }),
        ).toThrow();
        expect(
            v.parse(ApiKeySchema, apiKey({ purpose: Proto.ApiKeyPurpose.ADMIN_KEY })).purpose,
        ).toBe("admin");
    });
});

describe("ApiKeysService assistant keys", () => {
    const publicKey = new Uint8Array(32).fill(1);
    const proof = new Uint8Array(64).fill(2);

    function serviceWith(responses: Record<string, unknown>[]) {
        const transport = unaryTransportSequence(responses);
        const realtime = realtimeClientStub();
        return {
            transport,
            service: new ApiKeysService({ authApi: transport.transport }, realtime.realtime),
        };
    }

    it("registers prepared keys with a step-up token", async () => {
        const { transport, service } = serviceWith([
            { apiKeys: [apiKey({ purpose: Proto.ApiKeyPurpose.ASSISTANT })] },
        ]);
        // A key from assistant.prepareKeys, spread as is: publicKeyHex is ignored.
        const prepared = {
            subaccountId: formatPublicId("account", 42n),
            publicKeyEd25519: publicKey,
            publicKeyHex: "01".repeat(32),
            registrationProof: proof,
            registrationDeadline: 1_500,
        };

        const keys = await service.setAssistantKeys(
            { keys: [{ ...prepared, policyId: formatPublicId("policy", 9n) }] },
            { stepUpToken: "fresh" },
        );

        expect(keys).toEqual([expect.objectContaining({ purpose: "assistant" })]);
        expect(transport.calls[0]?.method.localName).toBe("setAssistantKeys");
        expect(transport.calls[0]?.message).toEqual({
            keys: [
                {
                    subaccountId: 42n,
                    publicKeyEd25519: publicKey,
                    policyId: 9n,
                    registrationProof: proof,
                    registrationDeadline: { seconds: 1n, nanos: 500_000_000 },
                },
            ],
        });
        expect(stepUpHeader(transport.calls[0])).toBe("fresh");
    });

    it("binds a key to a permission preset instead of a policy", async () => {
        const { transport, service } = serviceWith([{ apiKeys: [] }]);

        await service.setAssistantKeys(
            { keys: [{ publicKeyEd25519: publicKey, preset: "trade_with_approval" }] },
            { stepUpToken: "fresh" },
        );

        expect(transport.calls[0]?.message).toEqual({
            keys: [
                {
                    publicKeyEd25519: publicKey,
                    preset: Proto.AssistantKeyPreset.TRADE_WITH_APPROVAL,
                    registrationProof: new Uint8Array(),
                },
            ],
        });
    });

    it.each([
        [
            "a short public key",
            [{ publicKeyEd25519: new Uint8Array(31), policyId: formatPublicId("policy", 1n) }],
        ],
        ["neither a policy nor a preset", [{ publicKeyEd25519: publicKey }]],
        [
            "both a policy and a preset",
            [
                {
                    publicKeyEd25519: publicKey,
                    policyId: formatPublicId("policy", 1n),
                    preset: "read_only" as const,
                },
            ],
        ],
        [
            "two keys for one account",
            [
                { publicKeyEd25519: publicKey, policyId: formatPublicId("policy", 1n) },
                {
                    publicKeyEd25519: new Uint8Array(32).fill(3),
                    policyId: formatPublicId("policy", 1n),
                },
            ],
        ],
        [
            "a repeated public key",
            [
                { publicKeyEd25519: publicKey, policyId: formatPublicId("policy", 1n) },
                {
                    subaccountId: formatPublicId("account", 2n),
                    publicKeyEd25519: publicKey,
                    policyId: formatPublicId("policy", 1n),
                },
            ],
        ],
    ])("rejects %s", async (_name, keys) => {
        const { transport, service } = serviceWith([]);
        await expect(service.setAssistantKeys({ keys })).rejects.toBeInstanceOf(ValidationError);
        expect(transport.calls).toHaveLength(0);
    });

    it("lists and revokes the assistant key set", async () => {
        const { transport, service } = serviceWith([
            { apiKeys: [apiKey()] },
            { revokedKeyIds: ["ak_1"] },
        ]);

        await expect(service.listAssistantKeys()).resolves.toHaveLength(1);
        await expect(service.deleteAssistantKeys()).resolves.toEqual(["ak_1"]);
        expect(transport.calls.map((c) => c.method.localName)).toEqual([
            "listAssistantKeys",
            "deleteAssistantKeys",
        ]);
    });
});

describe("ApiKeysService strategy bot access", () => {
    function serviceWith(responses: Record<string, unknown>[]) {
        const transport = unaryTransportSequence(responses);
        const realtime = realtimeClientStub();
        return {
            transport,
            service: new ApiKeysService({ authApi: transport.transport }, realtime.realtime),
        };
    }

    const publicKey = new Uint8Array(32).fill(7);

    it("sets a bot's key with its limits and step-up proof, and formats the policy IDs", async () => {
        const { transport, service } = serviceWith([
            {
                keyId: "ak_0123456789abcdef0123456789abcdef",
                apiPolicyId: 11n,
                subaccountPolicyId: 12n,
            },
        ]);

        const access = await service.setStrategyBotAccess(
            {
                deployOperationId: "deploy:42",
                subaccountId: formatPublicId("account", 42n),
                publicKeyEd25519: publicKey,
                strategyBotId: formatPublicId("bot", 7n),
                limits: {
                    spotMarketScope: "allowlist",
                    spotMarkets: [{ symbolId: 1 }],
                    maxOrderSize: "250.5",
                    maxOpenOrders: 20,
                },
            },
            { stepUpToken: "fresh" },
        );

        expect(access).toEqual({
            keyId: "ak_0123456789abcdef0123456789abcdef",
            apiPolicyId: formatPublicId("policy", 11n),
            subaccountPolicyId: formatPublicId("policy", 12n),
        });
        expect(transport.calls[0]?.method.localName).toBe("setStrategyBotAccess");
        expect(transport.calls[0]?.message).toEqual({
            deployOperationId: "deploy:42",
            subaccountId: 42n,
            publicKeyEd25519: publicKey,
            strategyBotId: 7n,
            limits: {
                spotMarkets: [{ symbolId: 1 }],
                spotMarketScope: PolicyProto.MarketScope_Value.ALLOWLIST,
                maxOrderNotional: 250_500_000n,
                maxOpenOrders: 20,
            },
        });
        expect(stepUpHeader(transport.calls[0])).toBe("fresh");
    });

    it("defaults limits to every market without caps", async () => {
        const { transport, service } = serviceWith([
            { keyId: "ak_1", apiPolicyId: 1n, subaccountPolicyId: 2n },
        ]);

        await service.setStrategyBotAccess({
            deployOperationId: "op",
            subaccountId: formatPublicId("account", 42n),
            publicKeyEd25519: publicKey,
            strategyBotId: formatPublicId("bot", 7n),
            limits: {},
        });

        expect(transport.calls[0]?.message).toMatchObject({
            limits: {
                spotMarkets: [],
                spotMarketScope: PolicyProto.MarketScope_Value.ALL,
                maxOrderNotional: 0n,
                maxOpenOrders: 0,
            },
        });
    });

    it("refuses a key that isn't 32 bytes and a blank operation before sending", async () => {
        const { transport, service } = serviceWith([]);
        const base = {
            deployOperationId: "op",
            subaccountId: formatPublicId("account", 42n),
            strategyBotId: formatPublicId("bot", 7n),
            limits: {},
        };

        await expect(
            service.setStrategyBotAccess({ ...base, publicKeyEd25519: new Uint8Array(64) }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
            service.setStrategyBotAccess({
                ...base,
                deployOperationId: "",
                publicKeyEd25519: publicKey,
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
            service.endStrategyBotAccess({ deployOperationId: "" }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
            service.setStrategyBotAccess({
                ...base,
                publicKeyEd25519: publicKey,
                limits: { maxOrderSize: "18446744073709.551616" },
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(transport.calls).toHaveLength(0);
    });

    it("ends access and returns the revoked key, or null when nothing was revoked", async () => {
        const { transport, service } = serviceWith([
            { revokedKeyId: "ak_1" },
            { revokedKeyId: "" },
        ]);

        await expect(service.endStrategyBotAccess({ deployOperationId: " op " })).resolves.toBe(
            "ak_1",
        );
        await expect(service.endStrategyBotAccess({ deployOperationId: "op" })).resolves.toBeNull();
        // The operation identifier is sent as given, never trimmed.
        expect(transport.calls[0]?.message).toEqual({ deployOperationId: " op " });
    });
});
