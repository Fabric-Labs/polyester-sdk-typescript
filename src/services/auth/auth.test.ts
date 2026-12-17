import { AccountScopeType } from "../../gen/auth/v1/account_scope_pb.js";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
    realtimeClientStub,
    unaryTransport,
    unaryTransportByMethod,
    unaryTransportSequence,
} from "../../testing/service-harness.js";
import { create } from "@bufbuild/protobuf";
import * as ProtoSessions from "../../gen/auth/v1/sessions_pb.js";
import { formatPublicId } from "../../utils/public-id.js";
import { WalletChallengePurpose } from "../../gen/auth/v1/auth_pb.js";
import { SessionLevel } from "../../gen/auth/v1/mfa_pb.js";
import { ValidationError, ServiceUnavailableError } from "../../shared/errors.js";
import {
    LoginWithWalletInputSchema,
    type LoginWithWalletInput,
    type LoginWithWalletResponse,
} from "./auth.js";
import { CreateSubaccountInputSchema } from "../subaccounts/subaccounts.schemas.js";
import { parse } from "../../shared/validation.js";
import { AuthService } from "./auth.js";

describe("AuthService", () => {
    it("accepts terms explicitly through the auth transport and recovers after failure", async () => {
        const failure = new Error("temporary failure");
        const transport = unaryTransport((_call, index) => {
            if (index === 0) throw failure;
            return {};
        });
        const publicTransport = unaryTransport({});
        const service = new AuthService(
            { publicApi: publicTransport.transport, authApi: transport.transport },
            realtimeClientStub().realtime,
        );
        const signal = new AbortController().signal;

        expect(transport.calls).toHaveLength(0);
        await expect(service.acceptTerms()).rejects.toBe(failure);
        await expect(service.acceptTerms({ signal })).resolves.toBeUndefined();
        await expect(service.acceptTerms()).resolves.toBeUndefined();
        expect(transport.calls).toHaveLength(3);
        expect(transport.calls[1]).toMatchObject({
            method: { localName: "acceptTerms" },
            message: {},
            signal,
        });
        expect(publicTransport.calls).toHaveLength(0);
    });

    it("returns the stable public API key ID and root smart account from caller introspection", async () => {
        const transport = unaryTransportSequence([
            {
                accountId: 1n,
                apiKeyId: "ak_0123456789abcdef0123456789abcdef",
                username: "alice",
                rootSmartAccountAddress: "0x5de42d558e4250bc4baeedbf872e130ad2dd7ea8",
                apiKeyScope: AccountScopeType.SCOPE_SUBACCOUNT,
                subaccountId: 2n,
            },
            { accountId: 1n, username: "alice", rootSmartAccountAddress: "" },
        ]);
        const service = new AuthService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtimeClientStub().realtime,
        );

        await expect(service.me()).resolves.toEqual({
            accountId: formatPublicId("account", 1n),
            apiKeyId: "ak_0123456789abcdef0123456789abcdef",
            username: "alice",
            rootSmartAccountAddress: "0x5de42d558e4250bc4baeedbf872e130ad2dd7ea8",
            apiKeyScope: "subaccount",
            subaccountId: formatPublicId("account", 2n),
        });
        await expect(service.me()).resolves.toEqual({
            accountId: formatPublicId("account", 1n),
            username: "alice",
            rootSmartAccountAddress: "",
            apiKeyScope: "unspecified",
        });
    });

    it("returns the issued token's session assurance details from wallet login", async () => {
        const transport = unaryTransportSequence([
            {
                accessToken: "token",
                accountId: 1n,
                username: "",
                session: {
                    sessionId: "922f56d8e5aa89f899fae8323791777c",
                    sessionLevel: SessionLevel.PRIMARY_AUTHENTICATED,
                    authenticationMethods: ["wallet"],
                    authTime: { seconds: 1_794_000_000n, nanos: 0 },
                },
            },
            { accessToken: "token", accountId: 1n, username: "" },
        ]);
        const service = new AuthService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtimeClientStub().realtime,
        ) as unknown as {
            loginWithWallet(input: LoginWithWalletInput): Promise<LoginWithWalletResponse>;
        };
        const input = {
            smartAccountAddress: "0x1111111111111111111111111111111111111111",
            message: "server message",
            signature: `0x${"11".repeat(65)}`,
        };

        await expect(service.loginWithWallet(input)).resolves.toMatchObject({
            session: {
                sessionId: "922f56d8e5aa89f899fae8323791777c",
                sessionLevel: "primaryAuthenticated",
                authenticationMethods: ["wallet"],
                authTimeMs: 1_794_000_000_000,
            },
        });
        const withoutSession = await service.loginWithWallet(input);
        expect(withoutSession.session).toBeUndefined();
    });

    it("returns a JSON-safe epoch-millisecond challenge expiry", async () => {
        const message = siweMessage();
        const transport = unaryTransport({
            message,
            expiresAt: { seconds: 1_785_940_604n, nanos: 369_342_000 },
        });
        const service = new AuthService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtimeClientStub().realtime,
        );

        const challenge = await service.createWalletChallenge(challengeInput);

        expect(challenge).toEqual({ message, expiresAt: 1_785_940_604_369 });
        expectTypeOf(challenge.expiresAt).toEqualTypeOf<number | undefined>();
        expect(new Date(challenge.expiresAt ?? NaN).getTime()).toBe(1_785_940_604_369);
        expect(JSON.stringify(challenge)).toBe(
            JSON.stringify({ message, expiresAt: 1785940604369 }),
        );
    });

    it("lists, ends and signs out sessions over the auth transport", async () => {
        const acknowledgement = create(ProtoSessions.SessionEndAcknowledgementSchema, {
            endedAt: { seconds: 1_700_000_000n, nanos: 5_000_000 },
            endedSessionCount: 2,
            currentSessionEnded: true,
        });
        const transport = unaryTransportByMethod({
            listSessions: create(ProtoSessions.ListSessionsResponseSchema, {
                devices: [
                    {
                        deviceId: "dev_1",
                        current: true,
                        sessions: [
                            {
                                sessionId: "s1",
                                current: true,
                                browser: "Chrome",
                                maskedIp: "203.0.113.x",
                                location: { countryCode: "CH", city: "Zurich" },
                                authenticationMethods: ["wallet"],
                                signedInAt: { seconds: 1_700_000_000n, nanos: 0 },
                            },
                        ],
                    },
                ],
                nextPageToken: "next",
            }),
            endSessions: create(ProtoSessions.EndSessionsResponseSchema, { acknowledgement }),
            signOut: create(ProtoSessions.SignOutResponseSchema, { acknowledgement }),
        });
        const publicTransport = unaryTransport({});
        const service = new AuthService(
            { publicApi: publicTransport.transport, authApi: transport.transport },
            realtimeClientStub().realtime,
        );

        await expect(service.listSessions({ limit: 10, pageToken: "p" })).resolves.toEqual({
            devices: [
                {
                    deviceId: "dev_1",
                    current: true,
                    sessions: [
                        {
                            sessionId: "s1",
                            current: true,
                            browser: "Chrome",
                            os: "",
                            maskedIp: "203.0.113.x",
                            location: { countryCode: "CH", city: "Zurich" },
                            authenticationMethods: ["wallet"],
                            signedInAt: 1_700_000_000_000,
                            lastActiveAt: undefined,
                            expiresAt: undefined,
                            mfaAt: undefined,
                        },
                    ],
                },
            ],
            nextPageToken: "next",
        });
        expect(transport.lastCall()?.message).toEqual({ limit: 10, pageToken: "p" });

        const ended = {
            endedAt: 1_700_000_000_005,
            endedSessionCount: 2,
            currentSessionEnded: true,
            replayed: false,
        };
        await expect(
            service.endSessions({ scope: "device", targetId: "dev_1", idempotencyKey: "k1" }),
        ).resolves.toEqual(ended);
        expect(transport.lastCall()?.message).toEqual({
            idempotencyKey: "k1",
            scope: ProtoSessions.SessionEndScope.DEVICE,
            targetId: "dev_1",
        });

        await service.endSessions({ scope: "other_sessions" });
        expect(transport.lastCall()?.message).toMatchObject({
            idempotencyKey: expect.stringMatching(/.+/),
            scope: ProtoSessions.SessionEndScope.OTHER_SESSIONS,
            targetId: "",
        });

        await expect(service.signOut()).resolves.toEqual(ended);
        expect(transport.lastCall()).toMatchObject({ method: { localName: "signOut" } });
        expect(publicTransport.calls).toHaveLength(0);
    });

    it("refuses a session end scope endSessions does not take", async () => {
        const transport = unaryTransport({});
        const service = new AuthService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtimeClientStub().realtime,
        );
        await expect(
            service.endSessions({ scope: "sign_out" as "session" }),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(transport.calls).toHaveLength(0);
    });
});

const challengeInput = {
    smartAccountAddress: "0x1111111111111111111111111111111111111111",
    signerAddress: "0x2222222222222222222222222222222222222222",
    uri: "https://app.example:8443",
};

/** An EIP-4361 login message as the backend issues it for `challengeInput`. */
function siweMessage({
    domain = "app.example:8443",
    address = challengeInput.signerAddress,
    statement = "Sign in to Polyester.",
    uri = challengeInput.uri,
    nonce = "abcdef123456",
} = {}): string {
    return [
        `${domain} wants you to sign in with your Ethereum account:`,
        address,
        "",
        statement,
        "",
        `URI: ${uri}`,
        "Version: 1",
        "Chain ID: 1",
        `Nonce: ${nonce}`,
        "Issued At: 2026-09-21T14:00:00.000Z",
        "Expiration Time: 2026-09-21T14:05:00.000Z",
        "Resources:",
        `- urn:polyester:888168:login:${challengeInput.smartAccountAddress}`,
    ].join("\n");
}

function challengeService(response: Parameters<typeof unaryTransport>[0]) {
    const publicApi = unaryTransport(response);
    const authApi = unaryTransport({});
    const service = new AuthService(
        { publicApi: publicApi.transport, authApi: authApi.transport },
        realtimeClientStub().realtime,
    );
    return { service, publicApi, authApi };
}

describe("wallet challenges", () => {
    it("maps login challenges through the public transport and preserves exact message bytes", async () => {
        const message = `${siweMessage({ statement: "Sign in ☃ " })}\n`;
        const { service, publicApi, authApi } = challengeService({ message });
        const signal = new AbortController().signal;
        await expect(service.createWalletChallenge(challengeInput, { signal })).resolves.toEqual({
            message,
        });
        expect(publicApi.calls[0]).toMatchObject({
            method: { localName: "createWalletChallenge" },
            signal,
            message: { ...challengeInput, purpose: WalletChallengePurpose.LOGIN },
        });
        expect(authApi.calls).toHaveLength(0);
    });

    it.each([
        "https://app.example/path",
        "https://app.example/",
        "https://app.example?q=1",
        "https://app.example#fragment",
        "https://user:pass@app.example",
        "file:///tmp",
        "not-an-origin",
    ])("rejects invalid origin %s before transport", async (uri) => {
        const { service, publicApi } = challengeService({ message: "message" });
        await expect(
            service.createWalletChallenge({ ...challengeInput, uri }),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(publicApi.calls).toHaveLength(0);
    });

    it("rejects the removed purpose field before transport", async () => {
        const { service, publicApi } = challengeService({ message: "message" });
        for (const purpose of ["login", "create_subaccount"]) {
            await expect(
                // @ts-expect-error Exercise untyped consumers.
                service.createWalletChallenge({ ...challengeInput, purpose }),
            ).rejects.toBeInstanceOf(ValidationError);
        }
        expect(publicApi.calls).toHaveLength(0);
    });

    it("enforces the 4096-byte message bound for responses and both consuming inputs", async () => {
        const statement = "é".repeat(1500);
        const unpadded = new TextEncoder().encode(siweMessage({ statement, nonce: "" })).length;
        const atLimit = siweMessage({ statement, nonce: "a".repeat(4096 - unpadded) });
        const overLimit = atLimit + "a";
        const { service } = challengeService((_call, index) => ({
            message: index === 0 ? atLimit : overLimit,
        }));
        await expect(service.createWalletChallenge(challengeInput)).resolves.toMatchObject({
            message: atLimit,
        });
        await expect(service.createWalletChallenge(challengeInput)).rejects.toBeInstanceOf(
            ValidationError,
        );
        const input = {
            smartAccountAddress: challengeInput.smartAccountAddress,
            message: atLimit,
            signature: "0x" + "a".repeat(130),
        };
        for (const schema of [LoginWithWalletInputSchema, CreateSubaccountInputSchema]) {
            expect(parse(schema, input).message).toBe(atLimit);
            expect(() => parse(schema, { ...input, message: overLimit })).toThrow(ValidationError);
            expect(() => parse(schema, { ...input, nonce: "obsolete" })).toThrow(ValidationError);
            expect(() =>
                parse(schema, { ...input, primaryWalletAddress: challengeInput.signerAddress }),
            ).toThrow(ValidationError);
        }
    });

    it("requires a 65-byte hexadecimal EOA signature for login", () => {
        const input = {
            smartAccountAddress: challengeInput.smartAccountAddress,
            message: "message",
            signature: "a".repeat(130),
        };
        expect(parse(LoginWithWalletInputSchema, input).signature).toBe(input.signature);
        expect(
            parse(LoginWithWalletInputSchema, { ...input, signature: `0x${input.signature}` })
                .signature,
        ).toBe(`0x${input.signature}`);
        for (const signature of [
            "a".repeat(128),
            "a".repeat(132),
            "g".repeat(130),
            "a".repeat(8192),
            "",
        ]) {
            expect(() => parse(LoginWithWalletInputSchema, { ...input, signature })).toThrow(
                ValidationError,
            );
        }
    });

    it("preserves universal signatures up to 8192 characters for subaccount creation", () => {
        const input = {
            smartAccountAddress: challengeInput.smartAccountAddress,
            message: "message",
            signature: "a".repeat(8192),
        };
        expect(parse(CreateSubaccountInputSchema, input).signature).toHaveLength(8192);
        expect(() =>
            parse(CreateSubaccountInputSchema, { ...input, signature: input.signature + "a" }),
        ).toThrow(ValidationError);
        expect(() => parse(CreateSubaccountInputSchema, { ...input, signature: "" })).toThrow(
            ValidationError,
        );
    });

    it("preserves typed failures and permits a subsequent challenge request", async () => {
        const failure = new ServiceUnavailableError("temporarily unavailable");
        const { service } = challengeService((_call, index) => {
            if (index === 0) throw failure;
            return { message: siweMessage({ nonce: "fresh" }) };
        });
        await expect(service.createWalletChallenge(challengeInput)).rejects.toBe(failure);
        await expect(service.createWalletChallenge(challengeInput)).resolves.toMatchObject({
            message: siweMessage({ nonce: "fresh" }),
        });
    });

    it.each([
        ["another site", siweMessage({ domain: "evil.example" })],
        ["another port", siweMessage({ domain: "app.example" })],
        ["another scheme", `http://${siweMessage()}`],
        ["another URI", siweMessage({ uri: "https://evil.example" })],
        ["another signer", siweMessage({ address: challengeInput.smartAccountAddress })],
        ["no sign-in at all", "Approve transfer of all funds"],
    ])("refuses a challenge for %s", async (_case, message) => {
        const { service } = challengeService({ message });
        await expect(service.createWalletChallenge(challengeInput)).rejects.toThrow(
            /not a sign-in to https:\/\/app\.example:8443/,
        );
    });

    it("accepts the requested origin and signer whatever their case, default port or URI path", async () => {
        const signerAddress = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd";
        const message = siweMessage({
            domain: "App.Example:443",
            address: `0x${signerAddress.slice(2).toUpperCase()}`,
            uri: "https://APP.example:443/login",
        });
        const { service } = challengeService({ message });
        await expect(
            service.createWalletChallenge({
                ...challengeInput,
                signerAddress,
                uri: "https://app.example",
            }),
        ).resolves.toEqual({ message });
    });
});
