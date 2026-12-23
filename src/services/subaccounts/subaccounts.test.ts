import { create, type MessageInitShape } from "@bufbuild/protobuf";
import * as ProtoApiKeys from "../../gen/auth/v1/api_keys_pb.js";
import * as ProtoPolicies from "../../gen/auth/v1/policies_pb.js";
import * as Proto from "../../gen/auth/v1/subaccounts_pb.js";
import { AUTH_STEP_UP_HEADER_NAME } from "../../shared/request-options.js";
import { realtimeClientStub, unaryTransport } from "../../testing/service-harness.js";
import { formatPublicId } from "../../utils/public-id.js";
import { describe, expect, it, vi } from "vitest";
import { SubaccountsService } from "./subaccounts.js";

const timestamp = { seconds: 0n, nanos: 0 };
const policyCreatedAt = { seconds: 1n, nanos: 234_567_890 };
const policyUpdatedAt = { seconds: 2n, nanos: 345_678_901 };

function subaccount(id = 42n) {
    return {
        id,
        role: Proto.SubaccountRole.OWNER,
        label: "Treasury",
        icon: "vault",
        color: "gold",
        status: Proto.SubaccountStatus.ACTIVE,
        smartAccountAddress: "0x1111111111111111111111111111111111111111",
        smartAccountSaltNonce: Number(id),
        ownerUsername: "owner",
        ownerAvatarUrl: "",
        ownerRootSmartAccountAddress: "0x2222222222222222222222222222222222222222",
        subaccountPolicyId: 11n,
        requireMemberMfa: true,
        updatedAt: { seconds: 2n, nanos: 123 },
        revision: 7n,
    };
}

function invite(subaccountId = 42n) {
    return {
        id: 5n,
        subaccountId,
        granteeAccountId: 6n,
        inviterAccountId: 7n,
        role: Proto.SubaccountRole.TRADER,
        status: Proto.SubaccountInviteStatus.PENDING,
        createdAt: timestamp,
        granteeUsername: "grantee",
        inviterUsername: "inviter",
        subaccountLabel: "Treasury",
        inviterRootSmartAccountAddress: "0x1111111111111111111111111111111111111111",
        granteeRootSmartAccountAddress: "0x2222222222222222222222222222222222222222",
        requireMemberMfa: true,
    };
}

function member() {
    return {
        accountId: 6n,
        role: Proto.SubaccountRole.TRADER,
        username: "member",
        smartAccountAddress: "0x3333333333333333333333333333333333333333",
        avatarUrl: "",
        mfaEnrolled: true,
    };
}

function subaccountPolicy() {
    return {
        id: 11n,
        name: "Trading policy",
        description: "Template",
        spotMarkets: [],
        spotMarketScope: ProtoPolicies.MarketScope_Value.ALL,
        actions: [ProtoPolicies.PolicyAction.READ_BALANCES],
        isTemplate: false,
        sourceTemplateId: 0n,
        maxOrderNotional: 25n,
        maxOpenOrders: 5,
        tradingHalted: false,
        locked: false,
        createdAt: policyCreatedAt,
        updatedAt: policyUpdatedAt,
        revision: 8n,
    };
}

function apiKey() {
    return {
        keyId: "ak_1234567890abcdef1234567890abcdef",
        label: "read key",
        ipWhitelist: ["127.0.0.1/32"],
        subaccountId: 42n,
        policyId: 11n,
        createdAt: timestamp,
        publicKeyEd25519: new Uint8Array([1, 2, 3]),
        status: ProtoApiKeys.ApiKeyStatus.ACTIVE,
        createdByActor: "owner",
        revision: 9n,
    };
}

describe("SubaccountsService", () => {
    it("lists subaccounts and propagates read call options", async () => {
        const transport = unaryTransport({ totalCreated: 3, subaccounts: [subaccount()] });
        const realtime = realtimeClientStub();
        const service = new SubaccountsService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtime.realtime,
        );
        const signal = new AbortController().signal;

        await expect(service.list({ signal })).resolves.toMatchObject({
            totalCreated: 3,
            subaccounts: [
                {
                    id: formatPublicId("account", 42n),
                    role: "owner",
                    icon: "vault",
                    color: "gold",
                    status: "active",
                    smartAccountSaltNonce: 42,
                    requireMemberMfa: true,
                    updatedAt: 2000,
                    updatedAtNs: "2000000123",
                },
            ],
        });

        expect(transport.lastCall()?.message).toEqual({});
        expect(transport.lastCall()?.signal).toBe(signal);
    });

    it("builds composite get requests, defaults missing related data, and filters invites", async () => {
        const transport = unaryTransport({
            subaccount: subaccount(),
            invites: [invite(42n), invite(99n)],
        });
        const realtime = realtimeClientStub();
        const service = new SubaccountsService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtime.realtime,
        );

        const result = await service.get({ subaccountId: ` ${formatPublicId("account", 42n)} ` });
        expect(result).toMatchObject({
            id: formatPublicId("account", 42n),
            apiKeys: [],
            members: [],
            invites: [
                {
                    id: formatPublicId("invite", 5n),
                    subaccountId: formatPublicId("account", 42n),
                    role: "trader",
                    status: "pending",
                },
            ],
        });
        expect(result).not.toHaveProperty("balances");
        expect(result).not.toHaveProperty("policy");
        expect(() => JSON.stringify(result)).not.toThrow();

        expect(transport.lastCall()?.message).toEqual({
            subaccountId: 42n,
            includeApiKeys: true,
            includeMembers: true,
            includeInvites: true,
            includePolicy: true,
            invitesDirection: Proto.SubaccountInviteDirection.OUTGOING,
        });
    });

    it("parses composite get response models when present", async () => {
        const transport = unaryTransport({
            subaccount: subaccount(),
            policy: subaccountPolicy(),
            apiKeys: [apiKey()],
            members: [member()],
            invites: [invite()],
        });
        const realtime = realtimeClientStub();
        const service = new SubaccountsService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtime.realtime,
        );

        const result = await service.get({ subaccountId: formatPublicId("account", 42n) });
        expect(result).toMatchObject({
            policy: {
                id: formatPublicId("policy", 11n),
                actions: ["read-balances"],
                createdAt: 1_234,
                updatedAt: 2_345,
                updatedAtNs: "2345678901",
            },
            apiKeys: [{ keyId: "ak_1234567890abcdef1234567890abcdef", publicKeyHex: "010203" }],
            members: [
                { accountId: formatPublicId("account", 6n), role: "trader", mfaEnrolled: true },
            ],
        });
        expect(() => JSON.stringify(result)).not.toThrow();
    });

    it("requests and parses balances only when includeBalances is set", async () => {
        const transport = unaryTransport({
            subaccount: subaccount(),
            balances: {
                balances: [
                    {
                        assetId: 1,
                        trading: { hi: 0n, lo: 1_500_000_000_000_000_000n },
                        funding: { hi: 0n, lo: 0n },
                        reserved: { hi: 0n, lo: 0n },
                        available: { hi: 0n, lo: 1_500_000_000_000_000_000n },
                    },
                ],
            },
        });
        const realtime = realtimeClientStub();
        const service = new SubaccountsService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtime.realtime,
        );

        const result = await service.get({
            subaccountId: formatPublicId("account", 42n),
            includeBalances: true,
        });
        expect(transport.lastCall()?.message).toMatchObject({ includeBalances: true });
        expect(result.balances).toEqual([
            {
                assetId: 1,
                trading: "1.5",
                funding: "0",
                reserved: "0",
                available: "1.5",
                fundingRevision: "0",
            },
        ]);
    });

    it("throws when get omits the subaccount model", async () => {
        const transport = unaryTransport({});
        const realtime = realtimeClientStub();
        const service = new SubaccountsService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtime.realtime,
        );

        await expect(service.get({ subaccountId: formatPublicId("account", 42n) })).rejects.toThrow(
            `Subaccount not found: ${formatPublicId("account", 42n)}`,
        );
    });

    it("normalizes mutation requests, invite/member methods, and step-up call metadata", async () => {
        const transport = unaryTransport({
            subaccountId: 43n,
            totalCreated: 4,
            smartAccountSaltNonce: 4,
            revision: 9n,
            invite: invite(),
            subaccount: subaccount(),
        });
        const realtime = realtimeClientStub();
        const service = new SubaccountsService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtime.realtime,
        );
        const cases = [
            {
                run: () =>
                    service.create(
                        {
                            label: "Trading",
                            icon: "chart",
                            color: "green",
                            smartAccountAddress: "0x1111111111111111111111111111111111111111",
                            message: "server message",
                            signature: "signature",
                        },
                        { stepUpToken: " fresh-token " },
                    ),
                expected: {
                    label: "Trading",
                    icon: "chart",
                    color: "green",
                    smartAccountAddress: "0x1111111111111111111111111111111111111111",
                    message: "server message",
                    signature: "signature",
                },
            },
            {
                run: () =>
                    service.update(
                        {
                            subaccountId: formatPublicId("account", 42n),
                            expectedRevision: "7",
                            label: "Disabled",
                            icon: "pause",
                            color: "gray",
                            status: "disabled",
                        },
                        { stepUpToken: " fresh-token " },
                    ),
                expected: {
                    subaccountId: 42n,
                    subaccount: {
                        label: "Disabled",
                        icon: "pause",
                        color: "gray",
                        status: Proto.SubaccountStatus.DISABLED,
                    },
                    updateMask: { paths: ["label", "icon", "color", "status"] },
                    expectedRevision: 7n,
                },
            },
            {
                run: () =>
                    service.inviteMember(
                        {
                            subaccountId: formatPublicId("account", 42n),
                            granteeAccountId: formatPublicId("account", 6n),
                            role: "trader",
                        },
                        { stepUpToken: " fresh-token " },
                    ),
                expected: {
                    subaccountId: 42n,
                    granteeAccountId: 6n,
                    role: Proto.SubaccountRole.TRADER,
                },
            },
            {
                run: () =>
                    service.removeMember(
                        {
                            subaccountId: formatPublicId("account", 42n),
                            granteeAccountId: formatPublicId("account", 6n),
                        },
                        { stepUpToken: " fresh-token " },
                    ),
                expected: { subaccountId: 42n, granteeAccountId: 6n },
            },
            {
                run: () =>
                    service.updateMemberRole(
                        {
                            subaccountId: formatPublicId("account", 42n),
                            granteeAccountId: formatPublicId("account", 6n),
                            role: "viewer",
                        },
                        { stepUpToken: " fresh-token " },
                    ),
                expected: {
                    subaccountId: 42n,
                    granteeAccountId: 6n,
                    role: Proto.SubaccountRole.VIEWER,
                },
            },
            {
                run: () =>
                    service.setMemberMfaRequirement(
                        { subaccountId: formatPublicId("account", 42n), requireMemberMfa: true },
                        { stepUpToken: " fresh-token " },
                    ),
                expected: { subaccountId: 42n, requireMemberMfa: true },
            },
            {
                run: () =>
                    service.respondInvite(
                        { inviteId: formatPublicId("invite", 5n), action: "accept" },
                        { stepUpToken: " fresh-token " },
                    ),
                expected: { inviteId: 5n, action: Proto.SubaccountInviteAction.ACCEPT },
            },
        ];

        for (const testCase of cases) {
            await testCase.run();
            const call = transport.lastCall();
            expect(call?.message).toMatchObject(testCase.expected);
            expect(new Headers(call?.headers).get(AUTH_STEP_UP_HEADER_NAME)).toBe("fresh-token");
        }

        await expect(
            service.create({
                label: "Trading",
                smartAccountAddress: "0x1111111111111111111111111111111111111111",
                message: "server message",
                signature: "signature",
            }),
        ).resolves.toEqual({
            subaccountId: formatPublicId("account", 43n),
            totalCreated: 4,
            smartAccountSaltNonce: 4,
            revision: "9",
            replayed: false,
        });
        await expect(
            service.inviteMember({
                subaccountId: formatPublicId("account", 42n),
                granteeAccountId: formatPublicId("account", 6n),
                role: "trader",
            }),
        ).resolves.toMatchObject({ id: formatPublicId("invite", 5n), status: "pending" });
    });

    it("requests a subaccount challenge and normalizes the response", async () => {
        const transport = unaryTransport({
            message: "authorize subaccount ☃",
            smartAccountAddress: "0x4444444444444444444444444444444444444444",
            smartAccountSaltNonce: 3,
            expiresAt: { seconds: 5n, nanos: 0 },
            polyesterChainId: 8453n,
        });
        const service = new SubaccountsService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtimeClientStub().realtime,
        );
        await expect(
            service.createChallenge({
                ownerAddress: "0x2222222222222222222222222222222222222222",
                uri: "https://app.example:8443",
            }),
        ).resolves.toEqual({
            message: "authorize subaccount ☃",
            smartAccountAddress: "0x4444444444444444444444444444444444444444",
            smartAccountSaltNonce: 3,
            expiresAt: 5_000,
            polyesterChainId: 8453,
        });
        expect(transport.lastCall()).toMatchObject({
            method: { localName: "createSubaccountChallenge" },
            message: {
                ownerAddress: "0x2222222222222222222222222222222222222222",
                uri: "https://app.example:8443",
            },
        });
        await expect(
            service.createChallenge({
                ownerAddress: "0x2222222222222222222222222222222222222222",
                uri: "https://app.example/path",
            }),
        ).rejects.toThrow();
    });

    it("sends a create idempotency key as given and returns a replay", async () => {
        const transport = unaryTransport({
            subaccountId: 43n,
            totalCreated: 4,
            smartAccountSaltNonce: 4,
            revision: 12n,
            replayed: true,
        });
        const service = new SubaccountsService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtimeClientStub().realtime,
        );

        await expect(
            service.create({
                smartAccountAddress: "0x1111111111111111111111111111111111111111",
                message: "server message",
                signature: "signature",
                idempotencyKey: "deploy-1842",
            }),
        ).resolves.toEqual({
            subaccountId: formatPublicId("account", 43n),
            totalCreated: 4,
            smartAccountSaltNonce: 4,
            revision: "12",
            replayed: true,
        });
        expect(transport.lastCall()?.message).toMatchObject({ idempotencyKey: "deploy-1842" });
    });

    it("returns the idempotency key a listed subaccount was created with", async () => {
        const transport = unaryTransport({
            totalCreated: 2,
            subaccounts: [{ ...subaccount(42n), idempotencyKey: "deploy-1842" }, subaccount(43n)],
        });
        const service = new SubaccountsService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtimeClientStub().realtime,
        );

        const { subaccounts } = await service.list();
        expect(subaccounts.map((s) => s.idempotencyKey)).toEqual(["deploy-1842", ""]);
    });

    it("returns the subaccount limit, and no key when the backend leaves it out", async () => {
        const list = (init: { subaccountLimit?: { limit: number; used: number } }) => {
            const { transport } = unaryTransport(create(Proto.ListSubaccountsResponseSchema, init));
            return new SubaccountsService(
                { publicApi: transport, authApi: transport },
                realtimeClientStub().realtime,
            ).list();
        };

        expect((await list({ subaccountLimit: { limit: 3, used: 5 } })).subaccountLimit).toEqual({
            limit: 3,
            used: 5,
        });
        expect(await list({})).not.toHaveProperty("subaccountLimit");
    });

    it("normalizes list invite/member/activity requests and parses responses", async () => {
        const responses = [
            { invites: [invite()] },
            { members: [member()] },
            {
                events: [
                    create(Proto.ActivityEventSchema, {
                        entityKind: Proto.ActivityEntityKind.ACTIVITY_ENTITY_DESTINATION,
                        eventAction: Proto.ActivityEventAction.ACTIVITY_ACTION_CREATED,
                        source: Proto.ActivityEventSource.ACTIVITY_SOURCE_WEB,
                        subaccountId: 42n,
                        actor: { kind: Proto.ActivityActorKind.ACTIVITY_ACTOR_USER, accountId: 7n },
                        item: { id: { case: "addressBookEntryId", value: 8n }, name: "Cold" },
                        details: {
                            kind: { case: "destination", value: { label: { to: "Cold" } } },
                        },
                    }),
                ],
                nextPageToken: "next",
            } satisfies MessageInitShape<typeof Proto.ListSubaccountEventsResponseSchema>,
        ];
        const transport = unaryTransport((_call, index) => responses[index] ?? {});
        const realtime = realtimeClientStub();
        const service = new SubaccountsService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtime.realtime,
        );

        await expect(service.listInvites({ direction: "incoming" })).resolves.toMatchObject([
            { id: formatPublicId("invite", 5n), role: "trader" },
        ]);
        await expect(
            service.listMembers({ subaccountId: formatPublicId("account", 42n) }),
        ).resolves.toMatchObject([{ accountId: formatPublicId("account", 6n), role: "trader" }]);
        await expect(
            service.listEvents({
                subaccountId: formatPublicId("account", 42n),
                limit: 25,
                pageToken: "cursor-1",
            }),
        ).resolves.toEqual({
            events: [
                {
                    createdAt: undefined,
                    entityKind: "destination",
                    eventAction: "created",
                    source: "web",
                    ip: "",
                    userAgent: "",
                    subaccountId: formatPublicId("account", 42n),
                    actor: {
                        kind: "user",
                        accountId: formatPublicId("account", 7n),
                        username: "",
                        apiKeyId: "",
                        apiKeyKind: "unspecified",
                        apiKeyLabel: "",
                        systemReason: "unspecified",
                    },
                    item: {
                        type: "address_book_entry",
                        id: formatPublicId("addressBookEntry", 8n),
                        name: "Cold",
                    },
                    details: {
                        type: "destination",
                        label: { from: "", to: "Cold" },
                        noteChanged: false,
                        tagIds: undefined,
                    },
                },
            ],
            nextPageToken: "next",
        });

        expect(transport.calls.map((call) => call.message)).toEqual([
            { direction: Proto.SubaccountInviteDirection.INCOMING },
            { subaccountId: 42n },
            { subaccountId: 42n, limit: 25, pageToken: "cursor-1" },
        ]);
    });

    it("lists the role catalog and parses permission/role definitions", async () => {
        const publicApi = unaryTransport({
            permissions: [
                {
                    permission: Proto.SubaccountPermission.TRADE_SPOT,
                    displayName: "Trade spot",
                    description: "Place and manage spot orders.",
                    policyAction: ProtoPolicies.PolicyAction.TRADE_SPOT,
                },
                {
                    permission: Proto.SubaccountPermission.READ_SUBACCOUNT,
                    displayName: "Read sub-account",
                    description: "Read sub-account metadata.",
                    policyAction: ProtoPolicies.PolicyAction.UNSPECIFIED,
                },
            ],
            roles: [
                {
                    role: Proto.SubaccountRole.TRADER,
                    displayName: "Trader",
                    description: "Trades spot.",
                    assignable: true,
                    permissions: [
                        Proto.SubaccountPermission.READ_SUBACCOUNT,
                        Proto.SubaccountPermission.TRADE_SPOT,
                    ],
                },
            ],
        } satisfies MessageInitShape<typeof Proto.ListSubaccountRolesResponseSchema>);
        const authApi = unaryTransport({});
        const realtime = realtimeClientStub();
        const service = new SubaccountsService(
            { publicApi: publicApi.transport, authApi: authApi.transport },
            realtime.realtime,
        );

        await expect(service.listRoles()).resolves.toEqual({
            permissions: [
                {
                    permission: "trade_spot",
                    displayName: "Trade spot",
                    description: "Place and manage spot orders.",
                    policyAction: "trade-spot",
                },
                {
                    permission: "read_subaccount",
                    displayName: "Read sub-account",
                    description: "Read sub-account metadata.",
                    policyAction: "unspecified",
                },
            ],
            roles: [
                {
                    role: "trader",
                    displayName: "Trader",
                    description: "Trades spot.",
                    assignable: true,
                    permissions: ["read_subaccount", "trade_spot"],
                },
            ],
        });
        expect(publicApi.lastCall()?.message).toEqual({});
        expect(authApi.calls).toHaveLength(0);
    });

    it("gets effective permissions for a subaccount and normalizes the request ID", async () => {
        const publicApi = unaryTransport({});
        const authApi = unaryTransport({
            role: Proto.SubaccountRole.ADMIN,
            permissions: [Proto.SubaccountPermission.READ_BALANCES],
            subaccountPolicyId: 11n,
        } satisfies MessageInitShape<typeof Proto.GetEffectiveSubaccountPermissionsResponseSchema>);
        const realtime = realtimeClientStub();
        const service = new SubaccountsService(
            { publicApi: publicApi.transport, authApi: authApi.transport },
            realtime.realtime,
        );

        await expect(
            service.getEffectivePermissions({
                subaccountId: ` ${formatPublicId("account", 42n)} `,
            }),
        ).resolves.toEqual({
            role: "admin",
            permissions: ["read_balances"],
            subaccountPolicyId: formatPublicId("policy", 11n),
        });
        expect(authApi.lastCall()?.message).toEqual({ subaccountId: 42n });
        expect(publicApi.calls).toHaveLength(0);
    });

    it.each([-1, 1.5])("rejects an invalid activity limit before transport: %s", async (limit) => {
        const transport = unaryTransport({});
        const realtime = realtimeClientStub();
        const service = new SubaccountsService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtime.realtime,
        );

        await expect(
            service.listEvents({ subaccountId: formatPublicId("account", 42n), limit }),
        ).rejects.toMatchObject({
            name: "ValidationError",
        });
        expect(transport.unary).not.toHaveBeenCalled();
    });

    it("subscribes to delegated subaccounts on their own channel", () => {
        const transport = unaryTransport({});
        const realtime = realtimeClientStub();
        const service = new SubaccountsService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtime.realtime,
        );

        const accountId = formatPublicId("account", 1n);
        service.subscribe({ accountId, delegated: true, onEvent: vi.fn() });
        expect(realtime.params?.channel).toBe(
            `private:auth:subaccounts:delegated:${accountId}:proto`,
        );
    });

    it("subscribes to subaccount and API key channels and parses publications", () => {
        const transport = unaryTransport({});
        const realtime = realtimeClientStub();
        const service = new SubaccountsService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtime.realtime,
        );
        const onSubaccount = vi.fn();
        const onApiKey = vi.fn();
        const accountId = formatPublicId("account", 1n);

        service.subscribe({ accountId, onEvent: onSubaccount });
        expect(realtime.params?.channel).toBe(`private:auth:subaccounts:${accountId}:proto`);
        expect(realtime.params?.schema).toBe(Proto.SubaccountSchema);
        realtime.params?.onPublication(subaccount() as never);
        expect(onSubaccount).toHaveBeenCalledWith(
            expect.objectContaining({
                id: formatPublicId("account", 42n),
                role: "owner",
                removed: false,
            }),
        );

        realtime.params?.onPublication({
            ...subaccount(),
            role: Proto.SubaccountRole.SUBACCOUNT_ROLE_UNSPECIFIED,
            removed: true,
        } as never);
        expect(onSubaccount).toHaveBeenLastCalledWith(
            expect.objectContaining({
                id: formatPublicId("account", 42n),
                role: "unspecified",
                removed: true,
            }),
        );

        service.subscribeApiKeys({ accountId, onEvent: onApiKey });
        expect(realtime.params?.channel).toBe(`private:auth:api-keys:${accountId}:proto`);
        expect(realtime.params?.schema).toBe(ProtoApiKeys.ApiKeySchema);
        realtime.params?.onPublication(apiKey() as never);
        expect(onApiKey).toHaveBeenCalledWith(
            expect.objectContaining({
                keyId: "ak_1234567890abcdef1234567890abcdef",
                publicKeyHex: "010203",
            }),
        );
    });
});
