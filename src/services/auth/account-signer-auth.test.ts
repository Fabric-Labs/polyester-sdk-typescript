import { Code, ConnectError, type Transport } from "@connectrpc/connect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyMessage } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { unaryTransport } from "../../testing/service-harness.js";
import { WalletChallengePurpose } from "../../gen/auth/v1/auth_pb.js";
import type { AccountSigner, AccountSignerConfig } from "../../account-signer/index.js";
import { POLYESTER_DEVNET_ENVIRONMENT } from "../../environment.js";
import { RealtimeClient } from "../../realtime/index.js";
import { formatPublicId } from "../../utils/public-id.js";
import { SubaccountsService } from "../subaccounts/index.js";
import { AccountSignerAuthService } from "./account-signer-auth.js";
import {
    AuthenticationError,
    ConfigurationError,
    ServiceUnavailableError,
    ValidationError,
} from "../../shared/errors.js";
import type { LoginWithWalletInput, LoginWithWalletResponse, Me } from "./auth.js";
import { polyesterSession } from "./session.js";
import { createMemoryAuthTokenStorage, type AuthTokenStorage } from "./token-storage.js";

const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");

function base64UrlEncode(value: string): string {
    return btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

function jwtWithExp(exp: number): string {
    return ["header", base64UrlEncode(JSON.stringify({ exp })), "signature"].join(".");
}

function installDocument(cookie = ""): void {
    Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: { cookie },
        writable: true,
    });
}

function noopTransport(): Transport {
    return {
        unary: vi.fn(),
        stream: vi.fn(),
    } as unknown as Transport;
}

function createTestStorage(initialToken: string | null = null) {
    let token = initialToken;
    return {
        get: vi.fn(() => token),
        set: vi.fn((nextToken: string) => {
            token = nextToken;
        }),
        clear: vi.fn(() => {
            token = null;
        }),
    } satisfies AuthTokenStorage;
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

function authFixture(
    accountSigner?: AccountSignerConfig,
    tokenStorage?: AuthTokenStorage,
    publicApi: Transport = noopTransport(),
) {
    const authApi = noopTransport();
    const realtime = new RealtimeClient({
        wsUrl: POLYESTER_DEVNET_ENVIRONMENT.websocketUrl,
        tokenEndpoint: `${POLYESTER_DEVNET_ENVIRONMENT.apiUrl}/v1/rt/token`,
        subscribeEndpoint: `${POLYESTER_DEVNET_ENVIRONMENT.apiUrl}/v1/rt/subscribe`,
        privateWsUrl: "wss://api.example.test/v1/ws/private",
        hasAuth: () => false,
    });
    const subaccounts = new SubaccountsService({ publicApi, authApi }, realtime);

    const auth = new AccountSignerAuthService({
        transports: { publicApi, authApi },
        accountSignerConfig: accountSigner,
        environment: POLYESTER_DEVNET_ENVIRONMENT,
        subaccounts,
        realtime,
        tokenStorage: tokenStorage ?? createMemoryAuthTokenStorage(),
    });

    return { auth, realtime, subaccounts };
}

function authService(accountSigner?: AccountSigner) {
    return authFixture(accountSigner).auth;
}

function signer(params: Partial<AccountSigner> = {}): AccountSigner {
    const signMessage = vi.fn(async (_message: string): Promise<`0x${string}`> => "0x1234");

    return {
        environmentFingerprint: POLYESTER_DEVNET_ENVIRONMENT.fingerprint,
        accountAddress: "0x1111111111111111111111111111111111111111",
        ownerAddress: "0x2222222222222222222222222222222222222222",
        signMessage,
        ...params,
    };
}

function mockSubaccountChallenge(subaccounts: SubaccountsService, smartAccountAddress: string) {
    return vi.spyOn(subaccounts, "createChallenge").mockResolvedValue({
        message: "subaccount server message",
        smartAccountAddress,
        smartAccountSaltNonce: 1,
        expiresAt: 1_000,
        polyesterChainId: 1,
    });
}

function mockLogin(auth: AccountSignerAuthService) {
    const createWalletChallenge = vi
        .spyOn(auth, "createWalletChallenge")
        .mockResolvedValue({ message: "server-issued message ☃\nexact bytes" });
    const loginWithWallet = vi
        .spyOn(
            auth as unknown as {
                loginWithWallet(input: LoginWithWalletInput): Promise<LoginWithWalletResponse>;
            },
            "loginWithWallet",
        )
        .mockResolvedValue({
            accessToken: "token-1",
            accountId: "acc_2",
            username: "hunter",
            expiresAt: {
                seconds: 1n,
                nanos: 0,
            },
        });

    return { createWalletChallenge, loginWithWallet };
}

describe("AccountSignerAuthService", () => {
    afterEach(() => {
        polyesterSession.clear();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        vi.useRealTimers();
        if (originalDocument) {
            Object.defineProperty(globalThis, "document", originalDocument);
        } else {
            Reflect.deleteProperty(globalThis, "document");
        }
    });

    it("uses the current browser origin for login, refresh, and subaccount challenges", async () => {
        vi.stubGlobal("location", { origin: "https://browser.example:8443" });
        const accountSigner = signer();
        const { auth, subaccounts } = authFixture(accountSigner);
        const { createWalletChallenge } = mockLogin(auth);
        const createChallenge = mockSubaccountChallenge(subaccounts, accountSigner.accountAddress);
        vi.spyOn(subaccounts, "create").mockResolvedValue({
            subaccountId: "sub",
            totalCreated: 1,
            smartAccountSaltNonce: 1,
            revision: "1",
            replayed: false,
        });
        await auth.login({ provider: "other" });
        await auth.refreshSession();
        await auth.createSubaccount({ accountSigner });
        expect(createWalletChallenge).toHaveBeenCalledTimes(2);
        expect(createChallenge).toHaveBeenCalledTimes(1);
        for (const [input] of [
            ...createWalletChallenge.mock.calls,
            ...createChallenge.mock.calls,
        ]) {
            expect(input.uri).toBe("https://browser.example:8443");
        }
    });

    it("requires an explicit origin outside a browser before requesting or signing a challenge", async () => {
        vi.stubGlobal("location", undefined);
        const accountSigner = signer();
        const auth = authService(accountSigner);
        const { createWalletChallenge } = mockLogin(auth);
        await expect(auth.login({ provider: "other" })).rejects.toThrow(
            "Pass uri outside a browser",
        );
        expect(createWalletChallenge).not.toHaveBeenCalled();
        expect(accountSigner.signMessage).not.toHaveBeenCalled();
    });

    it("reuses the login origin for refresh and subaccount challenges outside a browser", async () => {
        vi.stubGlobal("location", undefined);
        const accountSigner = signer();
        const auth = authService(accountSigner);
        const { createWalletChallenge } = mockLogin(auth);
        await auth.login({ uri: "https://app.example", provider: "other" });
        await auth.refreshSession();
        expect(createWalletChallenge).toHaveBeenLastCalledWith(
            expect.objectContaining({ uri: "https://app.example" }),
        );
        await auth.refreshSession({ uri: "https://other.example" });
        expect(createWalletChallenge).toHaveBeenLastCalledWith(
            expect.objectContaining({ uri: "https://other.example" }),
        );
        await auth.logout();
        await expect(auth.login({ provider: "other" })).rejects.toThrow(
            "Pass uri outside a browser",
        );
    });

    it("does not sign or commit a session after challenge failure and can retry", async () => {
        const accountSigner = signer();
        const tokenStorage = createTestStorage();
        const auth = authFixture(accountSigner, tokenStorage).auth;
        const { createWalletChallenge, loginWithWallet } = mockLogin(auth);
        const failure = new Error("challenge unavailable");
        createWalletChallenge.mockRejectedValueOnce(failure);
        await expect(auth.login({ uri: "https://app.example", provider: "other" })).rejects.toBe(
            failure,
        );
        expect(accountSigner.signMessage).not.toHaveBeenCalled();
        expect(loginWithWallet).not.toHaveBeenCalled();
        expect(tokenStorage.set).not.toHaveBeenCalled();
        await auth.login({ uri: "https://app.example", provider: "other" });
        expect(accountSigner.signMessage).toHaveBeenCalledOnce();
        expect(tokenStorage.set).toHaveBeenCalledOnce();
    });

    it("preserves chain-1 SIWE and Polyester resources through Phantom login and refresh", async () => {
        installDocument();
        const owner = privateKeyToAccount(`0x${"11".repeat(32)}`);
        const accountSigner = signer({
            ownerAddress: owner.address,
            signMessage: vi.fn((message: string) => owner.signMessage({ message })),
        });
        const message = [
            "app.example wants you to sign in with your Ethereum account:",
            owner.address,
            "",
            "Sign in to Polyester.",
            "",
            "URI: https://app.example",
            "Version: 1",
            "Chain ID: 1",
            "Nonce: abcdef123456",
            "Issued At: 2026-09-21T14:00:00.000Z",
            "Resources:",
            `- urn:polyester:${POLYESTER_DEVNET_ENVIRONMENT.chain.id}:login:${accountSigner.accountAddress}`,
        ].join("\n");
        const publicApi = unaryTransport(async (call) => {
            if (call.method.localName === "createWalletChallenge") return { message };
            expect(call.method.localName).toBe("loginWithWallet");
            const payload = call.message as { message: string; signature: `0x${string}` };
            expect(payload.message).toBe(message);
            expect(await verifyMessage({ address: owner.address, ...payload })).toBe(true);
            return {
                accessToken: jwtWithExp(Math.floor(Date.now() / 1000) + 3600),
                accountId: 1n,
                username: "phantom-user",
            };
        });
        const { auth } = authFixture(accountSigner, undefined, publicApi.transport);

        expect(POLYESTER_DEVNET_ENVIRONMENT.chain.id).not.toBe(1);
        await auth.login({
            uri: "https://app.example",
            provider: "phantom",
            installationId: "install-1",
            invitationCode: "invite-1",
        });
        await auth.refreshSession();

        expect(accountSigner.signMessage).toHaveBeenCalledTimes(2);
        expect(accountSigner.signMessage).toHaveBeenNthCalledWith(1, message);
        expect(accountSigner.signMessage).toHaveBeenNthCalledWith(2, message);
        expect(publicApi.calls).toHaveLength(4);
        for (const call of publicApi.calls) {
            if (call.method.localName === "createWalletChallenge") {
                expect(call.message).toEqual({
                    smartAccountAddress: accountSigner.accountAddress,
                    signerAddress: owner.address,
                    uri: "https://app.example",
                    purpose: WalletChallengePurpose.LOGIN,
                });
            } else {
                expect(call.message).toMatchObject({
                    smartAccountAddress: accountSigner.accountAddress,
                    message,
                    walletProvider: "phantom",
                    installationId: "install-1",
                });
            }
        }
        // Single-use, so only the login it was given to sends it.
        expect(
            publicApi.calls
                .filter((call) => call.method.localName === "loginWithWallet")
                .map((call) => (call.message as { invitationCode: string }).invitationCode),
        ).toEqual(["invite-1", ""]);
        expect(polyesterSession.get()).toMatchObject({
            environmentFingerprint: POLYESTER_DEVNET_ENVIRONMENT.fingerprint,
            provider: "phantom",
            loginMethod: "phantom",
        });
        expect(auth.getState().isAuthenticated).toBe(true);
    });

    it("refreshes with an installation id passed after a restore", async () => {
        const auth = authService(signer());
        const { loginWithWallet } = mockLogin(auth);
        await auth.login({ uri: "https://app.example", provider: "other" });

        await auth.refreshSession({ installationId: "install-2" });

        expect(loginWithWallet).toHaveBeenLastCalledWith(
            expect.objectContaining({ installationId: "install-2" }),
        );
    });

    it("never asks the signer to sign a challenge for another site", async () => {
        const accountSigner = signer();
        const message = [
            "evil.example wants you to sign in with your Ethereum account:",
            accountSigner.ownerAddress,
            "",
            "URI: https://evil.example",
            "Version: 1",
            "Chain ID: 1",
            "Nonce: abcdef123456",
            "Issued At: 2026-09-21T14:00:00.000Z",
        ].join("\n");
        const publicApi = unaryTransport({ message });
        const { auth } = authFixture(accountSigner, undefined, publicApi.transport);

        await expect(
            auth.login({ uri: "https://app.example", provider: "other" }),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(accountSigner.signMessage).not.toHaveBeenCalled();
        expect(publicApi.calls).toHaveLength(1);
        expect(auth.getState().isAuthenticated).toBe(false);
    });

    it("maps account signer fields to the backend wallet login payload", async () => {
        const accountSigner = signer();
        const auth = authService(accountSigner);
        const { createWalletChallenge, loginWithWallet } = mockLogin(auth);

        await auth.login({ uri: "https://app.example", provider: "turnkey" });

        expect(createWalletChallenge).toHaveBeenCalledWith({
            smartAccountAddress: accountSigner.accountAddress,
            signerAddress: accountSigner.ownerAddress,
            uri: "https://app.example",
        });
        expect(accountSigner.signMessage).toHaveBeenCalledWith(
            "server-issued message ☃\nexact bytes",
        );
        expect(loginWithWallet).toHaveBeenCalledWith({
            smartAccountAddress: accountSigner.accountAddress,
            message: "server-issued message ☃\nexact bytes",
            signature: "0x1234",
            walletProvider: "turnkey",
        });
        expect(auth.getState()).toMatchObject({
            isAuthenticated: true,
            accountAddress: accountSigner.accountAddress,
            ownerAddress: accountSigner.ownerAddress,
        });
    });

    it("declares the distinct EOA as the LOGIN signer and keeps the Safe as the smart account on login and refresh", async () => {
        const accountSigner = signer({
            accountAddress: "0x3333333333333333333333333333333333333333",
            ownerAddress: "0x4444444444444444444444444444444444444444",
        });
        const auth = authService(accountSigner);
        const { createWalletChallenge, loginWithWallet } = mockLogin(auth);

        await auth.login({ uri: "https://app.example", provider: "metamask" });
        await auth.refreshSession();

        expect(createWalletChallenge).toHaveBeenCalledTimes(2);
        for (const [input] of createWalletChallenge.mock.calls) {
            expect(input).toEqual({
                smartAccountAddress: "0x3333333333333333333333333333333333333333",
                signerAddress: "0x4444444444444444444444444444444444444444",
                uri: "https://app.example",
            });
        }
        expect(accountSigner.signMessage).toHaveBeenCalledTimes(2);
        expect(accountSigner.signMessage).toHaveBeenCalledWith(
            "server-issued message ☃\nexact bytes",
        );
        for (const [input] of loginWithWallet.mock.calls) {
            expect(input).toMatchObject({
                smartAccountAddress: "0x3333333333333333333333333333333333333333",
                message: "server-issued message ☃\nexact bytes",
                signature: "0x1234",
            });
        }
    });

    it("signs the LOGIN challenge with accountAddress when ownerAddress is absent", async () => {
        const accountSigner = signer({ ownerAddress: undefined });
        const auth = authService(accountSigner);
        const { createWalletChallenge, loginWithWallet } = mockLogin(auth);

        await auth.login({ uri: "https://app.example", provider: "other" });

        expect(createWalletChallenge).toHaveBeenCalledWith({
            smartAccountAddress: accountSigner.accountAddress,
            signerAddress: accountSigner.accountAddress,
            uri: "https://app.example",
        });
        expect(loginWithWallet.mock.calls[0]?.[0]).toMatchObject({
            smartAccountAddress: accountSigner.accountAddress,
        });
    });

    it("uses the replacement signer after setAccountSigner", async () => {
        const initialSigner = signer({
            accountAddress: "0x1111111111111111111111111111111111111111",
        });
        const replacementSigner = signer({
            accountAddress: "0x5555555555555555555555555555555555555555",
        });
        const auth = authService(initialSigner);
        const { createWalletChallenge } = mockLogin(auth);

        auth.setAccountSigner(replacementSigner);
        await auth.login({ uri: "https://app.example", provider: "other" });

        expect(createWalletChallenge).toHaveBeenCalledWith({
            smartAccountAddress: replacementSigner.accountAddress,
            signerAddress: replacementSigner.ownerAddress,
            uri: "https://app.example",
        });
    });

    it("clears a constructor signer on setAccountSigner(null) so login and restoreSession do not invoke it", async () => {
        const constructorSigner = signer();
        const auth = authService(constructorSigner);
        const { createWalletChallenge } = mockLogin(auth);

        auth.setAccountSigner(constructorSigner);
        auth.setAccountSigner(null);

        expect(auth.getAccountSigner()).toBeNull();
        expect(auth.getState().accountAddress).toBeNull();

        await expect(
            auth.login({ uri: "https://app.example", provider: "other" }),
        ).rejects.toBeInstanceOf(ConfigurationError);
        expect(createWalletChallenge).not.toHaveBeenCalled();
        expect(constructorSigner.signMessage).not.toHaveBeenCalled();

        // Also when cleared directly without an intermediate setAccountSigner(signer) call,
        // and with a lazy constructor factory across both login and restoreSession.
        const factory = vi.fn(() => constructorSigner);
        const validToken = jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
        const tokenStorage = createTestStorage(validToken);
        const { auth: factoryAuth } = authFixture(factory, tokenStorage);
        const factoryMocks = mockLogin(factoryAuth);
        vi.spyOn(factoryAuth, "me").mockResolvedValue({
            accountId: "acc_2",
            username: "hunter",
        } as Me);

        factoryAuth.setAccountSigner(null);

        await expect(
            factoryAuth.login({ uri: "https://app.example", provider: "other" }),
        ).rejects.toBeInstanceOf(ConfigurationError);
        expect(factoryMocks.createWalletChallenge).not.toHaveBeenCalled();
        expect(factory).not.toHaveBeenCalled();

        await expect(factoryAuth.restoreSession()).resolves.toEqual({
            accountId: "acc_2",
            username: "hunter",
        });
        expect(factory).not.toHaveBeenCalled();
        expect(factoryAuth.getAccountSigner()).toBeNull();
        expect(factoryAuth.getState().accountAddress).toBeNull();
    });

    it("stores login tokens through the configured token storage", async () => {
        const accountSigner = signer();
        const tokenStorage = createTestStorage();
        const auth = authFixture(accountSigner, tokenStorage).auth;
        mockLogin(auth);

        await auth.login({ uri: "https://app.example", provider: "turnkey" });

        expect(tokenStorage.set).toHaveBeenCalledWith("token-1", {
            expiresAt: null,
            maxAgeSeconds: null,
        });
    });

    it("replaces the configured token storage token on refresh", async () => {
        const accountSigner = signer();
        const tokenStorage = createTestStorage();
        const auth = authFixture(accountSigner, tokenStorage).auth;
        const { loginWithWallet } = mockLogin(auth);

        await auth.login({ uri: "https://app.example", provider: "turnkey" });
        loginWithWallet.mockResolvedValueOnce({
            accessToken: "token-2",
            accountId: "acc_2",
            username: "hunter",
            expiresAt: {
                seconds: 1n,
                nanos: 0,
            },
        });
        await auth.refreshSession({ uri: "https://app.example" });

        expect(tokenStorage.set).toHaveBeenNthCalledWith(1, "token-1", {
            expiresAt: null,
            maxAgeSeconds: null,
        });
        expect(tokenStorage.set).toHaveBeenNthCalledWith(2, "token-2", {
            expiresAt: null,
            maxAgeSeconds: null,
        });
    });

    it("preserves the active subaccount in runtime and display-session state on refresh", async () => {
        const accountSigner = signer();
        const auth = authService(accountSigner);
        const { loginWithWallet } = mockLogin(auth);
        installDocument();

        await auth.login({ uri: "https://app.example", provider: "turnkey" });
        auth.switchAccount("acc_4", {
            label: "Operations",
            smartAccountAddress: "0x3333333333333333333333333333333333333333",
        });
        loginWithWallet.mockResolvedValueOnce({
            accessToken: "token-2",
            accountId: "acc_2",
            username: "hunter",
            expiresAt: { seconds: 2n, nanos: 0 },
        });

        await auth.refreshSession({ uri: "https://app.example" });

        expect(auth.getState().activeAccount).toEqual({
            accountId: "acc_4",
            isMain: false,
            mainAccountId: "acc_2",
            label: "Operations",
            smartAccountAddress: "0x3333333333333333333333333333333333333333",
        });
        expect(polyesterSession.get()?.activeAccount).toEqual({
            accountId: "acc_4",
            isMain: false,
            mainAccountId: "acc_2",
            label: "Operations",
            smartAccountAddress: "0x3333333333333333333333333333333333333333",
        });
    });

    it("reports the subaccount smartAccountAddress and label in getState and stateChange across switchAccount and refreshSession", async () => {
        const accountSigner = signer();
        const auth = authService(accountSigner);
        const { loginWithWallet } = mockLogin(auth);
        const subaccountAddress = "0x3333333333333333333333333333333333333333";
        const stateChanges: ReturnType<typeof auth.getState>[] = [];
        auth.events.on("stateChange", (state) => stateChanges.push(state));
        installDocument();

        await auth.login({ uri: "https://app.example", provider: "metamask" });
        expect(auth.getState().accountAddress).toBe(accountSigner.accountAddress);
        expect(auth.getState().activeAccount).toEqual({
            accountId: "acc_2",
            isMain: true,
            mainAccountId: "acc_2",
            smartAccountAddress: accountSigner.accountAddress,
        });

        auth.switchAccount("acc_4", {
            smartAccountAddress: subaccountAddress,
            label: "SergioTest",
        });
        const expectedSubaccount = {
            accountId: "acc_4",
            isMain: false,
            mainAccountId: "acc_2",
            smartAccountAddress: subaccountAddress,
            label: "SergioTest",
        };
        expect(auth.getState().accountAddress).toBe(accountSigner.accountAddress);
        expect(auth.getState().activeAccount).toEqual(expectedSubaccount);
        expect(stateChanges.at(-1)?.activeAccount).toEqual(expectedSubaccount);
        expect(polyesterSession.get()?.activeAccount).toEqual(expectedSubaccount);

        loginWithWallet.mockResolvedValueOnce({
            accessToken: "token-2",
            accountId: "acc_2",
            username: "hunter",
            expiresAt: { seconds: 2n, nanos: 0 },
        });
        await auth.refreshSession({ uri: "https://app.example" });
        expect(auth.getState().accountAddress).toBe(accountSigner.accountAddress);
        expect(auth.getState().activeAccount).toEqual(expectedSubaccount);
        expect(stateChanges.at(-1)?.activeAccount).toEqual(expectedSubaccount);
        expect(polyesterSession.get()?.activeAccount).toEqual(expectedSubaccount);

        // Switching to a subaccount without an address must not fall back to the main address.
        auth.switchAccount("acc_5");
        expect(auth.getState().activeAccount).toEqual({
            accountId: "acc_5",
            isMain: false,
            mainAccountId: "acc_2",
        });
        expect(stateChanges.at(-1)?.activeAccount).toEqual({
            accountId: "acc_5",
            isMain: false,
            mainAccountId: "acc_2",
        });

        // Control: switching back to the main account restores the main address and drops label.
        auth.switchAccount("acc_2", {
            smartAccountAddress: subaccountAddress,
            label: "ShouldNotAppearOnMain",
        });
        const expectedMain = {
            accountId: "acc_2",
            isMain: true,
            mainAccountId: "acc_2",
            smartAccountAddress: accountSigner.accountAddress,
        };
        expect(auth.getState().activeAccount).toEqual(expectedMain);
        expect(stateChanges.at(-1)?.activeAccount).toEqual(expectedMain);
        expect(polyesterSession.get()?.activeAccount).toEqual(expectedMain);
    });

    it("restores subaccount smartAccountAddress and label from the display-session cookie on hydrateAuthState and restoreSession", async () => {
        const accountSigner = signer();
        const subaccountAddress = "0x3333333333333333333333333333333333333333";
        const token = jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
        const tokenStorage = createTestStorage(token);
        const auth = authFixture(accountSigner, tokenStorage).auth;
        installDocument();
        polyesterSession.set({
            environmentFingerprint: POLYESTER_DEVNET_ENVIRONMENT.fingerprint,
            provider: "metamask",
            loginMethod: "metamask",
            primaryWallet: accountSigner.ownerAddress ?? accountSigner.accountAddress,
            smartAccount: accountSigner.accountAddress,
            activeAccount: {
                accountId: "acc_4",
                isMain: false,
                mainAccountId: "acc_2",
                smartAccountAddress: subaccountAddress,
                label: "SergioTest",
            },
            username: "hunter",
        });

        auth.hydrateAuthState({
            mainAccountId: "acc_2",
            activeAccountId: "acc_4",
            smartAccountAddress: accountSigner.accountAddress,
            ownerAddress: accountSigner.ownerAddress,
            username: "hunter",
        });
        expect(auth.getState().accountAddress).toBe(accountSigner.accountAddress);
        expect(auth.getState().activeAccount).toEqual({
            accountId: "acc_4",
            isMain: false,
            mainAccountId: "acc_2",
            smartAccountAddress: subaccountAddress,
            label: "SergioTest",
        });

        const freshAuth = authFixture(accountSigner, tokenStorage).auth;
        vi.spyOn(freshAuth, "me").mockResolvedValue({
            accountId: "acc_2",
            username: "hunter",
            rootSmartAccountAddress: accountSigner.accountAddress,
            apiKeyScope: "unspecified",
        });
        await freshAuth.restoreSession();
        expect(freshAuth.getState().accountAddress).toBe(accountSigner.accountAddress);
        expect(freshAuth.getState().activeAccount).toEqual({
            accountId: "acc_4",
            isMain: false,
            mainAccountId: "acc_2",
            smartAccountAddress: subaccountAddress,
            label: "SergioTest",
        });
    });

    it("preserves the active subaccount on refresh when the display session is unreadable", async () => {
        const auth = authService(signer());
        const { loginWithWallet } = mockLogin(auth);

        await auth.login({ uri: "https://app.example", provider: "turnkey" });
        auth.switchAccount("acc_4");
        loginWithWallet.mockResolvedValueOnce({
            accessToken: "token-2",
            accountId: "acc_2",
            username: "hunter",
            expiresAt: { seconds: 2n, nanos: 0 },
        });

        await auth.refreshSession({ uri: "https://app.example" });

        expect(polyesterSession.get()).toBeNull();
        expect(auth.getState().activeAccount).toMatchObject({
            accountId: "acc_4",
            isMain: false,
            mainAccountId: "acc_2",
        });
    });

    it("keeps an account switched to while the refresh is in flight", async () => {
        const auth = authService(signer());
        const { loginWithWallet } = mockLogin(auth);
        installDocument();

        await auth.login({ uri: "https://app.example", provider: "turnkey" });
        auth.switchAccount("acc_4");
        const refreshed = deferred<LoginWithWalletResponse>();
        loginWithWallet.mockReturnValueOnce(refreshed.promise);

        const refresh = auth.refreshSession({ uri: "https://app.example" });
        await vi.waitFor(() => expect(loginWithWallet).toHaveBeenCalledTimes(2));
        auth.switchAccount("acc_5", { label: "Treasury" });
        refreshed.resolve({
            accessToken: "token-2",
            accountId: "acc_2",
            username: "hunter",
            expiresAt: { seconds: 2n, nanos: 0 },
        });
        await refresh;

        expect(auth.getState().activeAccount).toMatchObject({
            accountId: "acc_5",
            isMain: false,
            mainAccountId: "acc_2",
        });
        expect(polyesterSession.get()?.activeAccount).toMatchObject({
            accountId: "acc_5",
            label: "Treasury",
        });
    });

    it("resets the active account when refresh resolves a different main account", async () => {
        const auth = authService(signer());
        const { loginWithWallet } = mockLogin(auth);
        installDocument();

        await auth.login({ uri: "https://app.example", provider: "turnkey" });
        auth.switchAccount("acc_4", { label: "Operations" });
        loginWithWallet.mockResolvedValueOnce({
            accessToken: "token-2",
            accountId: "acc_3",
            username: "hunter",
            expiresAt: { seconds: 2n, nanos: 0 },
        });

        await auth.refreshSession({ uri: "https://app.example" });

        expect(auth.getState().activeAccount).toMatchObject({
            accountId: "acc_3",
            isMain: true,
            mainAccountId: "acc_3",
        });
        expect(polyesterSession.get()?.activeAccount).toMatchObject({
            accountId: "acc_3",
            isMain: true,
            mainAccountId: "acc_3",
        });
    });

    it("clears the configured token storage on logout", async () => {
        const accountSigner = signer();
        const tokenStorage = createTestStorage();
        const { auth, realtime } = authFixture(accountSigner, tokenStorage);
        const disconnectPrivate = vi.spyOn(realtime, "disconnectPrivate");
        mockLogin(auth);

        await auth.login({ uri: "https://app.example", provider: "turnkey" });
        await auth.logout();

        expect(tokenStorage.clear).toHaveBeenCalledTimes(1);
        expect(disconnectPrivate).toHaveBeenCalledTimes(1);
    });

    it("resolves logout and notifies every listener when one listener throws", async () => {
        const tokenStorage = createTestStorage();
        const auth = authFixture(signer(), tokenStorage).auth;
        const laterListener = vi.fn();
        mockLogin(auth);
        await auth.login({ uri: "https://app.example", provider: "turnkey" });

        auth.events.on("loggedOut", () => {
            throw new Error("listener failed");
        });
        auth.events.on("loggedOut", laterListener);

        await expect(auth.logout()).resolves.toBeUndefined();
        expect(tokenStorage.get()).toBeNull();
        expect(auth.getState().isAuthenticated).toBe(false);
        expect(laterListener).toHaveBeenCalledOnce();
    });

    it("restores a valid stored token through the configured token storage", async () => {
        const accountSigner = signer();
        const token = jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
        const tokenStorage = createTestStorage(token);
        const auth = authFixture(accountSigner, tokenStorage).auth;
        installDocument();
        polyesterSession.set({
            environmentFingerprint: POLYESTER_DEVNET_ENVIRONMENT.fingerprint,
            provider: "turnkey",
            loginMethod: null,
            primaryWallet: accountSigner.ownerAddress ?? accountSigner.accountAddress,
            smartAccount: accountSigner.accountAddress,
            activeAccount: {
                accountId: "acc_2",
                isMain: true,
                mainAccountId: "acc_2",
            },
            username: "stale-name",
        });
        vi.spyOn(auth, "me").mockResolvedValue({
            accountId: "acc_2",
            username: "hunter",
            rootSmartAccountAddress: "",
            apiKeyScope: "unspecified",
        });

        await expect(auth.restoreSession()).resolves.toEqual({
            accountId: "acc_2",
            username: "hunter",
        });

        expect(tokenStorage.clear).not.toHaveBeenCalled();
        expect(polyesterSession.get()?.username).toBe("hunter");
        expect(auth.getState()).toMatchObject({
            isAuthenticated: true,
            mainAccountId: "acc_2",
        });
    });

    it("keeps a valid session after a transient restore failure", async () => {
        const accountSigner = signer();
        const token = jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
        const tokenStorage = createTestStorage(token);
        const { auth, realtime } = authFixture(accountSigner, tokenStorage);
        const disconnectPrivate = vi.spyOn(realtime, "disconnectPrivate");
        installDocument();
        polyesterSession.set({
            environmentFingerprint: POLYESTER_DEVNET_ENVIRONMENT.fingerprint,
            provider: "turnkey",
            loginMethod: null,
            primaryWallet: accountSigner.ownerAddress ?? accountSigner.accountAddress,
            smartAccount: accountSigner.accountAddress,
        });
        auth.hydrateAuthState({ mainAccountId: "acc_2", username: "user" });
        const stateChange = vi.fn();
        const loggedOut = vi.fn();
        auth.events.on("stateChange", stateChange);
        auth.events.on("loggedOut", loggedOut);
        vi.spyOn(auth, "me").mockRejectedValue(
            new ServiceUnavailableError("temporarily unavailable"),
        );

        await expect(auth.restoreSession()).rejects.toBeInstanceOf(ServiceUnavailableError);

        expect(tokenStorage.get()).toBe(token);
        expect(tokenStorage.clear).not.toHaveBeenCalled();
        expect(disconnectPrivate).not.toHaveBeenCalled();
        expect(polyesterSession.get()).not.toBeNull();
        expect(auth.getState().isAuthenticated).toBe(true);
        expect(stateChange).not.toHaveBeenCalled();
        expect(loggedOut).not.toHaveBeenCalled();
    });

    it("does not let a stale restore rejection clear a newer login", async () => {
        const accountSigner = signer();
        const previousToken = jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
        const freshToken = jwtWithExp(Math.floor(Date.now() / 1000) + 7200);
        const tokenStorage = createTestStorage(previousToken);
        const { auth } = authFixture(accountSigner, tokenStorage);
        installDocument();
        polyesterSession.set({
            environmentFingerprint: POLYESTER_DEVNET_ENVIRONMENT.fingerprint,
            provider: "turnkey",
            loginMethod: null,
            primaryWallet: accountSigner.ownerAddress ?? accountSigner.accountAddress,
            smartAccount: accountSigner.accountAddress,
        });
        const restore = deferred<Me>();
        vi.spyOn(auth, "me").mockReturnValue(restore.promise);
        const { loginWithWallet } = mockLogin(auth);
        loginWithWallet.mockResolvedValue({
            accessToken: freshToken,
            accountId: "acc_5",
            username: "fresh-user",
        });

        const restoring = auth.restoreSession();
        await auth.login({ uri: "https://app.example", provider: "turnkey" });
        restore.reject(new AuthenticationError("session rejected"));

        await expect(restoring).resolves.toBeNull();
        expect(tokenStorage.get()).toBe(freshToken);
        expect(auth.getState()).toMatchObject({
            isAuthenticated: true,
            mainAccountId: "acc_5",
        });
        expect(polyesterSession.get()?.username).toBe("fresh-user");
    });

    it("does not let an older login replace a newer login", async () => {
        installDocument();
        const accountSigner = signer();
        const { auth } = authFixture(accountSigner);
        const firstResponse = deferred<LoginWithWalletResponse>();
        const freshToken = jwtWithExp(Math.floor(Date.now() / 1000) + 7200);
        const { loginWithWallet } = mockLogin(auth);
        loginWithWallet
            .mockImplementationOnce(() => firstResponse.promise)
            .mockResolvedValueOnce({
                accessToken: freshToken,
                accountId: "acc_5",
                username: "fresh-user",
            });

        const firstLogin = auth.login({ uri: "https://app.example", provider: "turnkey" });
        await vi.waitFor(() => expect(loginWithWallet).toHaveBeenCalledOnce());
        const secondLogin = auth.login({ uri: "https://app.example", provider: "turnkey" });
        await secondLogin;
        firstResponse.resolve({
            accessToken: jwtWithExp(Math.floor(Date.now() / 1000) + 3600),
            accountId: "old-account",
            username: "old-user",
        });

        await expect(firstLogin).rejects.toMatchObject({ name: "AbortError" });
        expect(auth.getState()).toMatchObject({
            isAuthenticated: true,
            mainAccountId: "acc_5",
        });
        expect(polyesterSession.get()?.username).toBe("fresh-user");
    });

    it.each(["logout", "clearSigner"] as const)(
        "rejects a superseded login with AbortError when signMessage later rejects after %s",
        async (superseder) => {
            const pendingSignature = deferred<`0x${string}`>();
            const accountSigner = signer({
                signMessage: vi.fn(() => pendingSignature.promise),
            });
            const { auth } = authFixture(accountSigner);
            const { loginWithWallet } = mockLogin(auth);

            const loginPromise = auth.login({ uri: "https://app.example", provider: "other" });
            await vi.waitFor(() => expect(accountSigner.signMessage).toHaveBeenCalledOnce());

            if (superseder === "logout") await auth.logout();
            else auth.setAccountSigner(null);

            pendingSignature.reject(new Error("User rejected old wallet request"));

            await expect(loginPromise).rejects.toMatchObject({ name: "AbortError" });
            expect(loginWithWallet).not.toHaveBeenCalled();
            expect(auth.getState().isAuthenticated).toBe(false);
        },
    );

    it("does not call loginWithWallet when a login is superseded while awaiting signMessage", async () => {
        const pendingSignature = deferred<`0x${string}`>();
        const accountSigner = signer({
            signMessage: vi.fn(() => pendingSignature.promise),
        });
        const { auth } = authFixture(accountSigner);
        const { loginWithWallet } = mockLogin(auth);

        const loginPromise = auth.login({ uri: "https://app.example", provider: "other" });
        await vi.waitFor(() => expect(accountSigner.signMessage).toHaveBeenCalledOnce());

        await auth.logout();
        pendingSignature.resolve("0xsig");

        await expect(loginPromise).rejects.toMatchObject({ name: "AbortError" });
        expect(loginWithWallet).not.toHaveBeenCalled();
    });

    it.each(["success", "rejection"])(
        "ignores stale restore %s after token replacement",
        async (outcome) => {
            installDocument();
            const previous = jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
            const fresh = jwtWithExp(Math.floor(Date.now() / 1000) + 7200);
            const storage = createTestStorage(previous);
            const { auth } = authFixture(signer(), storage);
            const pending = deferred<Me>();
            vi.spyOn(auth, "me").mockReturnValue(pending.promise);
            const stateChange = vi.fn();
            const loggedOut = vi.fn();
            auth.events.on("stateChange", stateChange);
            auth.events.on("loggedOut", loggedOut);
            const restoring = auth.restoreSession();
            storage.set(fresh);
            if (outcome === "success")
                pending.resolve({
                    accountId: "old",
                    username: "old",
                    rootSmartAccountAddress: "",
                    apiKeyScope: "unspecified",
                });
            else pending.reject(new AuthenticationError("rejected"));
            await expect(restoring).resolves.toBeNull();
            expect(storage.get()).toBe(fresh);
            expect(stateChange).not.toHaveBeenCalled();
            expect(loggedOut).not.toHaveBeenCalled();
        },
    );

    it("does not let delayed signer resolution overwrite a fresh login", async () => {
        installDocument();
        const pendingSigner = deferred<AccountSigner>();
        const token = jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
        const storage = createTestStorage(token);
        const { auth } = authFixture(() => pendingSigner.promise, storage);
        vi.spyOn(auth, "me").mockResolvedValue({
            accountId: "old",
            username: "old",
            rootSmartAccountAddress: "",
            apiKeyScope: "unspecified",
        });
        const restoring = auth.restoreSession();
        await Promise.resolve();
        const freshSigner = signer({
            accountAddress: "0x3333333333333333333333333333333333333333",
        });
        auth.setAccountSigner(freshSigner);
        const { loginWithWallet } = mockLogin(auth);
        loginWithWallet.mockResolvedValue({
            accessToken: token,
            accountId: "acc_6",
            username: "fresh",
        });
        await auth.login({ provider: "other", uri: "https://app.example" });
        pendingSigner.resolve(signer());
        await expect(restoring).resolves.toBeNull();
        expect(auth.getAccountSigner()).toBe(freshSigner);
        expect(auth.getState().mainAccountId).toBe("acc_6");
    });

    it.each(["rejected", "expired-during-request"])(
        "clears genuine %s sessions and emits logout",
        async (reason) => {
            vi.useFakeTimers();
            const token = jwtWithExp(Math.floor(Date.now() / 1000) + 60);
            const storage = createTestStorage(token);
            const { auth } = authFixture(signer(), storage);
            auth.hydrateAuthState({ mainAccountId: "acc_2", username: "user" });
            const stateChange = vi.fn();
            const loggedOut = vi.fn();
            auth.events.on("stateChange", stateChange);
            auth.events.on("loggedOut", loggedOut);
            const pending = deferred<Me>();
            vi.spyOn(auth, "me").mockReturnValue(pending.promise);
            const restoring = auth.restoreSession();
            if (reason === "rejected")
                pending.reject(new ConnectError("rejected", Code.Unauthenticated));
            else {
                vi.advanceTimersByTime(61000);
                pending.resolve({
                    accountId: "acc_2",
                    username: "user",
                    rootSmartAccountAddress: "",
                    apiKeyScope: "unspecified",
                });
            }
            await expect(restoring).resolves.toBeNull();
            expect(storage.get()).toBeNull();
            expect(auth.getState().isAuthenticated).toBe(false);
            expect(stateChange).toHaveBeenCalledOnce();
            expect(loggedOut).toHaveBeenCalledOnce();
        },
    );

    it("does not clear bearer authentication when signer restoration fails", async () => {
        const storage = createTestStorage(jwtWithExp(Math.floor(Date.now() / 1000) + 3600));
        const failure = new AuthenticationError("signer unavailable");
        const { auth } = authFixture(async () => {
            throw failure;
        }, storage);
        vi.spyOn(auth, "me").mockResolvedValue({
            accountId: "acc_2",
            username: "user",
            rootSmartAccountAddress: "",
            apiKeyScope: "unspecified",
        });
        await expect(auth.restoreSession()).rejects.toBe(failure);
        expect(storage.clear).not.toHaveBeenCalled();
        expect(auth.getState().isAuthenticated).toBe(false);
    });

    it("hydrates identity without exposing a fake account signer", async () => {
        const accountSigner = signer();
        const token = jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
        const tokenStorage = createTestStorage(token);
        const auth = authFixture(accountSigner, tokenStorage).auth;
        installDocument();
        polyesterSession.set({
            environmentFingerprint: POLYESTER_DEVNET_ENVIRONMENT.fingerprint,
            provider: "turnkey",
            loginMethod: null,
            primaryWallet: accountSigner.ownerAddress ?? accountSigner.accountAddress,
            smartAccount: accountSigner.accountAddress,
            activeAccount: {
                accountId: "acc_2",
                isMain: true,
                mainAccountId: "acc_2",
            },
            username: "hunter",
        });

        auth.hydrateAuthState({
            mainAccountId: "acc_2",
            username: "hunter",
            smartAccountAddress: accountSigner.accountAddress,
            ownerAddress: accountSigner.ownerAddress,
        });

        expect(auth.getAccountSigner()).toBeNull();
        expect(auth.getState()).toMatchObject({
            isAuthenticated: true,
            accountAddress: accountSigner.accountAddress,
            ownerAddress: accountSigner.ownerAddress,
            mainAccountId: "acc_2",
        });

        const { createWalletChallenge } = mockLogin(auth);
        await auth.login({ uri: "https://app.example", provider: "turnkey" });

        expect(createWalletChallenge).toHaveBeenCalledWith({
            smartAccountAddress: accountSigner.accountAddress,
            signerAddress: accountSigner.ownerAddress,
            uri: "https://app.example",
        });
        expect(accountSigner.signMessage).toHaveBeenCalledWith(
            "server-issued message ☃\nexact bytes",
        );
        expect(auth.getAccountSigner()).toBe(accountSigner);
    });

    it("clears configured token storage when restore sees no matching display session", async () => {
        const token = jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
        const tokenStorage = createTestStorage(token);
        const { auth, realtime } = authFixture(signer(), tokenStorage);
        const disconnectPrivate = vi.spyOn(realtime, "disconnectPrivate");
        vi.spyOn(auth, "me").mockRejectedValue(new AuthenticationError("session rejected"));

        await expect(auth.restoreSession()).resolves.toBeNull();

        expect(tokenStorage.clear).toHaveBeenCalled();
        expect(disconnectPrivate).toHaveBeenCalledTimes(1);
    });

    it("reports session time to expiry from the configured token storage", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
        const accountSigner = signer();
        const token = jwtWithExp(Math.floor(Date.now() / 1000) + 90);
        const auth = authFixture(accountSigner, createTestStorage(token)).auth;
        installDocument();
        polyesterSession.set({
            environmentFingerprint: POLYESTER_DEVNET_ENVIRONMENT.fingerprint,
            provider: "turnkey",
            loginMethod: null,
            primaryWallet: accountSigner.ownerAddress ?? accountSigner.accountAddress,
            smartAccount: accountSigner.accountAddress,
        });

        expect(auth.getSessionTimeToExpiry()).toBe(90_000);
    });

    it("reports zero session lifetime for a malformed stored token", () => {
        const auth = authFixture(signer(), createTestStorage("not-a-jwt")).auth;

        expect(auth.getSessionTimeToExpiry()).toBe(0);
    });

    it("rejects a signer from another environment before requesting a challenge", async () => {
        const accountSigner = signer({ environmentFingerprint: "0xother" });
        const auth = authService(accountSigner);
        const createWalletChallenge = vi.spyOn(auth, "createWalletChallenge");

        await expect(auth.login({ uri: "https://app.example", provider: "other" })).rejects.toThrow(
            "Account signer environment does not match client environment.",
        );
        expect(createWalletChallenge).not.toHaveBeenCalled();
    });

    it("creates a subaccount with the provided account signer", async () => {
        const rootSigner = signer();
        const subaccountSigner = signer({
            accountAddress: "0x6666666666666666666666666666666666666666",
            ownerAddress: "0x7777777777777777777777777777777777777777",
        });
        const { auth: subaccountAuth, subaccounts } = authFixture(rootSigner);
        mockLogin(subaccountAuth);
        await subaccountAuth.login({ uri: "https://app.example", provider: "turnkey" });
        const createChallenge = mockSubaccountChallenge(
            subaccounts,
            subaccountSigner.accountAddress,
        );
        const create = vi.spyOn(subaccounts, "create");
        const subaccountId = formatPublicId("account", 123n);

        create.mockResolvedValue({
            subaccountId,
            totalCreated: 1,
            smartAccountSaltNonce: 1,
            revision: "9",
            replayed: false,
        });

        await expect(
            subaccountAuth.createSubaccount({
                uri: "https://app.example",
                accountSigner: subaccountSigner,
                label: "Trading",
            }),
        ).resolves.toEqual({ subaccountId, smartAccountSaltNonce: 1, revision: "9" });

        expect(createChallenge).toHaveBeenCalledWith({
            ownerAddress: rootSigner.ownerAddress,
            uri: "https://app.example",
        });
        expect(subaccountSigner.signMessage).toHaveBeenCalledWith("subaccount server message");
        expect(create).toHaveBeenCalledWith({
            label: "Trading",
            smartAccountAddress: subaccountSigner.accountAddress,
            message: "subaccount server message",
            signature: "0x1234",
        });
    });

    it("creates a subaccount when the main signer is absent", async () => {
        const rootSigner = signer();
        const subaccountSigner = signer({
            accountAddress: "0x6666666666666666666666666666666666666666",
            ownerAddress: "0x7777777777777777777777777777777777777777",
        });
        const { auth: subaccountAuth, subaccounts } = authFixture(rootSigner);
        mockLogin(subaccountAuth);
        await subaccountAuth.login({ uri: "https://app.example", provider: "turnkey" });
        subaccountAuth.setAccountSigner(null);
        await expect(
            subaccountAuth.createSubaccount({
                uri: "https://app.example",
                accountSigner: subaccountSigner,
            }),
        ).rejects.toBeInstanceOf(ConfigurationError);
        const createChallenge = mockSubaccountChallenge(
            subaccounts,
            subaccountSigner.accountAddress,
        );
        const create = vi.spyOn(subaccounts, "create");
        const subaccountId = formatPublicId("account", 123n);

        create.mockResolvedValue({
            subaccountId,
            totalCreated: 1,
            smartAccountSaltNonce: 1,
            revision: "9",
            replayed: false,
        });

        await expect(
            subaccountAuth.createSubaccount({
                uri: "https://app.example",
                accountSigner: subaccountSigner,
                label: "Trading",
                ownerAddress: rootSigner.ownerAddress,
            }),
        ).resolves.toEqual({ subaccountId, smartAccountSaltNonce: 1, revision: "9" });

        expect(createChallenge).toHaveBeenCalledWith({
            ownerAddress: rootSigner.ownerAddress,
            uri: "https://app.example",
        });
        expect(create).toHaveBeenCalledWith({
            label: "Trading",
            smartAccountAddress: subaccountSigner.accountAddress,
            message: "subaccount server message",
            signature: "0x1234",
        });
    });

    it("derives the subaccount signer from the server challenge and rejects address mismatches", async () => {
        const rootSigner = signer();
        const subaccountSigner = signer({
            accountAddress: "0x6666666666666666666666666666666666666666",
        });
        const { auth: subaccountAuth, subaccounts } = authFixture(rootSigner);
        mockLogin(subaccountAuth);
        await subaccountAuth.login({ uri: "https://app.example", provider: "turnkey" });
        mockSubaccountChallenge(subaccounts, subaccountSigner.accountAddress);
        const create = vi.spyOn(subaccounts, "create").mockResolvedValue({
            subaccountId: "sub",
            totalCreated: 1,
            smartAccountSaltNonce: 1,
            revision: "9",
            replayed: false,
        });
        const factory = vi.fn(async (challenge: { smartAccountSaltNonce: number }) => {
            expect(challenge.smartAccountSaltNonce).toBe(1);
            return subaccountSigner;
        });

        await subaccountAuth.createSubaccount({
            uri: "https://app.example",
            accountSigner: factory,
        });
        expect(factory).toHaveBeenCalledTimes(1);
        expect(create).toHaveBeenCalledTimes(1);

        await expect(
            subaccountAuth.createSubaccount({
                uri: "https://app.example",
                accountSigner: rootSigner,
            }),
        ).rejects.toBeInstanceOf(ConfigurationError);
        expect(rootSigner.signMessage).toHaveBeenCalledTimes(1);
        expect(create).toHaveBeenCalledTimes(1);
    });

    describe("handleRejectedToken", () => {
        function rejectedSession() {
            const token = jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
            const tokenStorage = createTestStorage(token);
            const { auth } = authFixture(signer(), tokenStorage);
            installDocument();
            auth.hydrateAuthState({ mainAccountId: "acc_2", username: "hunter" });
            const loggedOut = vi.fn();
            auth.events.on("loggedOut", loggedOut);
            const me = vi.spyOn(auth, "me");
            return { auth, token, tokenStorage, loggedOut, me };
        }

        it("ends the session once when me() confirms the rejection", async () => {
            const { auth, token, tokenStorage, loggedOut, me } = rejectedSession();
            me.mockRejectedValue(new AuthenticationError("HTTP 401"));

            await Promise.all([auth.handleRejectedToken(token), auth.handleRejectedToken(token)]);
            await auth.handleRejectedToken(token);

            expect(me).toHaveBeenCalledOnce();
            expect(loggedOut).toHaveBeenCalledOnce();
            expect(tokenStorage.get()).toBeNull();
            expect(auth.getState().isAuthenticated).toBe(false);
        });

        it("keeps the session when me() still accepts the token", async () => {
            const { auth, token, loggedOut, me } = rejectedSession();
            me.mockResolvedValue({
                accountId: "acc_2",
                username: "hunter",
                rootSmartAccountAddress: "",
                apiKeyScope: "unspecified",
            });

            await auth.handleRejectedToken(token);

            expect(me).toHaveBeenCalledOnce();
            expect(loggedOut).not.toHaveBeenCalled();
            expect(auth.getState().isAuthenticated).toBe(true);
        });

        it("keeps the session when me() fails for a non-auth reason", async () => {
            const { auth, token, loggedOut, me } = rejectedSession();
            me.mockRejectedValue(new ServiceUnavailableError("temporarily unavailable"));

            await auth.handleRejectedToken(token);

            expect(loggedOut).not.toHaveBeenCalled();
            expect(auth.getState().isAuthenticated).toBe(true);
        });

        it("ignores a token that is no longer current", async () => {
            const { auth, loggedOut, me } = rejectedSession();

            await auth.handleRejectedToken(jwtWithExp(Math.floor(Date.now() / 1000) + 60));

            expect(me).not.toHaveBeenCalled();
            expect(loggedOut).not.toHaveBeenCalled();
            expect(auth.getState().isAuthenticated).toBe(true);
        });

        it("keeps a token replaced while me() was confirming", async () => {
            const { auth, token, tokenStorage, loggedOut, me } = rejectedSession();
            me.mockImplementation(async () => {
                tokenStorage.set(jwtWithExp(Math.floor(Date.now() / 1000) + 7200));
                throw new AuthenticationError("HTTP 401");
            });

            await auth.handleRejectedToken(token);

            expect(loggedOut).not.toHaveBeenCalled();
            expect(auth.getState().isAuthenticated).toBe(true);
        });

        it("ignores rejections after logout", async () => {
            const { auth, token, loggedOut, me } = rejectedSession();
            await auth.logout();
            loggedOut.mockClear();

            await auth.handleRejectedToken(token);

            expect(me).not.toHaveBeenCalled();
            expect(loggedOut).not.toHaveBeenCalled();
        });
    });

    describe("prefixed public ID validation and v5 session cookie upgrade", () => {
        it("validates and canonicalizes account IDs in switchAccount and hydrateAuthState", () => {
            installDocument();
            const token = jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
            const tokenStorage = createMemoryAuthTokenStorage(token);
            const { auth } = authFixture(undefined, tokenStorage);

            expect(() => auth.hydrateAuthState({ mainAccountId: "2", username: "hunter" })).toThrow(
                ValidationError,
            );
            expect(() =>
                auth.hydrateAuthState({ mainAccountId: "ord_2", username: "hunter" }),
            ).toThrow(ValidationError);
            expect(() =>
                auth.hydrateAuthState({ mainAccountId: "acc_1", username: "hunter" }),
            ).toThrow(ValidationError);
            expect(() =>
                auth.hydrateAuthState({
                    mainAccountId: "acc_2",
                    activeAccountId: "3",
                    username: "hunter",
                }),
            ).toThrow(ValidationError);

            auth.hydrateAuthState({
                mainAccountId: " acc_2 ",
                activeAccountId: " acc_3 ",
                username: "hunter",
            });
            expect(auth.getState().activeAccount).toEqual({
                accountId: "acc_3",
                isMain: false,
                mainAccountId: "acc_2",
            });

            expect(() => auth.switchAccount("2")).toThrow(ValidationError);
            expect(() => auth.switchAccount("ord_2")).toThrow(ValidationError);
            expect(() => auth.switchAccount("acc_1")).toThrow(ValidationError);

            const switched = auth.switchAccount(" acc_2 ");
            expect(switched).toEqual({ accountId: "acc_2", isMain: true });
            expect(auth.getState().activeAccount).toMatchObject({
                accountId: "acc_2",
                isMain: true,
                mainAccountId: "acc_2",
            });
        });

        it("restores cleanly from me() when only a legacy v4 bare-ID cookie is present", async () => {
            installDocument();
            const token = jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
            const tokenStorage = createMemoryAuthTokenStorage(token);
            document.cookie = `polyester_session_4=${encodeURIComponent(
                JSON.stringify({
                    environmentFingerprint: POLYESTER_DEVNET_ENVIRONMENT.fingerprint,
                    provider: "metamask",
                    loginMethod: "metamask",
                    primaryWallet: "0xowner",
                    smartAccount: "0xsmart",
                    activeAccount: {
                        accountId: "2",
                        isMain: true,
                        mainAccountId: "2",
                    },
                }),
            )}`;
            const { auth } = authFixture(signer(), tokenStorage);
            vi.spyOn(auth, "me").mockResolvedValue({
                accountId: "acc_2",
                username: "hunter",
                rootSmartAccountAddress: "0xsmart",
                apiKeyScope: "unspecified",
            });

            await expect(auth.restoreSession()).resolves.toEqual({
                accountId: "acc_2",
                username: "hunter",
            });
            expect(auth.getState().activeAccount).toMatchObject({
                accountId: "acc_2",
                isMain: true,
                mainAccountId: "acc_2",
            });
            expect(polyesterSession.get()?.activeAccount).toEqual({
                accountId: "acc_2",
                isMain: true,
                mainAccountId: "acc_2",
            });
        });

        it("replaces a mismatched v5 display cookie and discards prior hydrated subaccount state on restoreSession", async () => {
            installDocument();
            const token = jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
            const tokenStorage = createMemoryAuthTokenStorage(token);
            polyesterSession.set({
                environmentFingerprint: POLYESTER_DEVNET_ENVIRONMENT.fingerprint,
                provider: "metamask",
                loginMethod: "metamask",
                primaryWallet: "0xold",
                smartAccount: "0xoldsmart",
                activeAccount: {
                    accountId: "acc_3",
                    isMain: false,
                    mainAccountId: "acc_2",
                },
                username: "old-user",
            });

            // With signer: hydrates old account first, then restoreSession() sees token belongs to acc_5.
            const { auth } = authFixture(signer(), tokenStorage);
            auth.hydrateAuthState({
                mainAccountId: "acc_2",
                activeAccountId: "acc_3",
                username: "old-user",
            });
            vi.spyOn(auth, "me").mockResolvedValue({
                accountId: "acc_5",
                username: "new-user",
                rootSmartAccountAddress: "0x1111111111111111111111111111111111111111",
                apiKeyScope: "unspecified",
            });

            await expect(auth.restoreSession()).resolves.toEqual({
                accountId: "acc_5",
                username: "new-user",
            });
            expect(auth.getState().activeAccount).toMatchObject({
                accountId: "acc_5",
                isMain: true,
                mainAccountId: "acc_5",
            });
            expect(polyesterSession.get()?.activeAccount).toEqual({
                accountId: "acc_5",
                isMain: true,
                mainAccountId: "acc_5",
            });

            // Switching accounts afterward persists mainAccountId: "acc_5", not the stale "acc_2".
            auth.switchAccount("acc_6");
            expect(polyesterSession.get()?.activeAccount).toEqual({
                accountId: "acc_6",
                isMain: false,
                mainAccountId: "acc_5",
            });
        });

        it("clears a mismatched v5 display cookie without clearing the JWT when restoring without a signer", async () => {
            installDocument();
            const token = jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
            const tokenStorage = createMemoryAuthTokenStorage(token);
            polyesterSession.set({
                environmentFingerprint: POLYESTER_DEVNET_ENVIRONMENT.fingerprint,
                provider: "metamask",
                loginMethod: "metamask",
                primaryWallet: "0xold",
                smartAccount: "0xoldsmart",
                activeAccount: {
                    accountId: "acc_3",
                    isMain: false,
                    mainAccountId: "acc_2",
                },
                username: "old-user",
            });
            const { auth } = authFixture(undefined, tokenStorage);
            vi.spyOn(auth, "me").mockResolvedValue({
                accountId: "acc_5",
                username: "new-user",
                rootSmartAccountAddress: "0xsmart",
                apiKeyScope: "unspecified",
            });

            await expect(auth.restoreSession()).resolves.toEqual({
                accountId: "acc_5",
                username: "new-user",
            });
            expect(auth.getState().activeAccount).toMatchObject({
                accountId: "acc_5",
                isMain: true,
                mainAccountId: "acc_5",
            });
            expect(polyesterSession.get()).toBeNull();
            expect(tokenStorage.get()).toBe(token);
        });
    });
});
