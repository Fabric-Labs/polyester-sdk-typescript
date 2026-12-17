import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Code, ConnectError, type Interceptor } from "@connectrpc/connect";
import {
    createPolyesterServerClientFromCookies,
    createPolyesterServerClientFromRequest,
    PolyesterServerClient,
    type CreateServerClientFromCookiesParams,
    type CreateServerClientFromRequestParams,
    type PolyesterServerClientConfig,
} from "./server-client.js";
import {
    createPolyesterServerCoreFromCookies,
    createPolyesterServerCoreFromRequest,
    parseSessionCookie,
    PolyesterServerCore,
    POLYESTER_AUTH_TOKEN_COOKIE_NAME,
    POLYESTER_SESSION_COOKIE_NAME,
} from "./server-core.js";
import { POLYESTER_DEVNET_ENVIRONMENT } from "./environment.js";
import type { Me } from "./services/auth/auth.js";
import { MarketDataService } from "./services/market-data/index.js";
import { ZipperService } from "./services/zipper/index.js";
import { createTestCatalog } from "./testing/catalog.js";
import {
    AuthenticationError,
    ConfigurationError,
    ServiceUnavailableError,
} from "./shared/errors.js";
import type { CatalogSnapshot, CatalogSnapshotCell, ClientCatalog } from "./catalogs/index.js";
import { rejectingUnaryTransport, realtimeClientStub } from "./testing/service-harness.js";

type ExpectFalse<T extends false> = T;
type ExpectTrue<T extends true> = T;

type CatalogConflict = {
    environment: typeof POLYESTER_DEVNET_ENVIRONMENT;
    catalog: ClientCatalog;
    catalogCell: CatalogSnapshotCell;
};

type CatalogHydration = {
    environment: typeof POLYESTER_DEVNET_ENVIRONMENT;
    catalogSnapshot: CatalogSnapshot;
    catalogCell: CatalogSnapshotCell;
};

type ServerConfigCatalogExclusivityTests = [
    ExpectFalse<CatalogConflict extends PolyesterServerClientConfig ? true : false>,
    ExpectFalse<
        CatalogConflict & {
            cookies: Record<string, string>;
        } extends CreateServerClientFromCookiesParams
            ? true
            : false
    >,
    ExpectFalse<
        CatalogConflict & { request: Request } extends CreateServerClientFromRequestParams
            ? true
            : false
    >,
    ExpectTrue<CatalogHydration extends PolyesterServerClientConfig ? true : false>,
    ExpectTrue<
        CatalogHydration & {
            cookies: Record<string, string>;
        } extends CreateServerClientFromCookiesParams
            ? true
            : false
    >,
    ExpectTrue<
        CatalogHydration & { request: Request } extends CreateServerClientFromRequestParams
            ? true
            : false
    >,
];

const serverConfigCatalogExclusivityTests: ServerConfigCatalogExclusivityTests = [
    false,
    false,
    false,
    true,
    true,
    true,
];
void serverConfigCatalogExclusivityTests;

function base64UrlEncode(value: string): string {
    return btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

function jwtWithExp(exp: number): string {
    return ["header", base64UrlEncode(JSON.stringify({ exp })), "signature"].join(".");
}

function validJwt(): string {
    return jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
}

function expiredJwt(): string {
    return jwtWithExp(Math.floor(Date.now() / 1000) - 3600);
}

function displaySessionCookie(
    environmentFingerprint = POLYESTER_DEVNET_ENVIRONMENT.fingerprint,
): string {
    return JSON.stringify({
        environmentFingerprint,
        provider: "metamask",
        loginMethod: "metamask",
        primaryWallet: "0xprimary",
        smartAccount: "0xsmart",
        activeAccount: {
            accountId: "acc_3",
            isMain: false,
            mainAccountId: "acc_2",
        },
        username: "hunter",
    });
}

function encodedDisplaySessionCookie(): string {
    return encodeURIComponent(displaySessionCookie());
}

function legacyDoubleEncodedDisplaySessionCookie(): string {
    return encodeURIComponent(encodedDisplaySessionCookie());
}

function expectDisplaySession(session: ReturnType<typeof parseSessionCookie>): void {
    expect(session.hasDisplaySession).toBe(true);
    expect(session.bearerToken).toBeNull();
    expect(session.environmentFingerprint).toBe(POLYESTER_DEVNET_ENVIRONMENT.fingerprint);
    expect(session.provider).toBe("metamask");
    expect(session.loginMethod).toBe("metamask");
    expect(session.accountAddresses).toEqual({
        ownerAddress: "0xprimary",
        accountAddress: "0xsmart",
    });
    expect(session.activeAccount).toEqual({
        accountId: "acc_3",
        isMain: false,
        mainAccountId: "acc_2",
    });
    expect(session.username).toBe("hunter");
}

const emptySessionShape = {
    environmentFingerprint: null,
    hasDisplaySession: false,
    provider: null,
    loginMethod: null,
    accountAddresses: null,
    activeAccount: null,
    bearerToken: null,
    username: null,
} satisfies ReturnType<typeof parseSessionCookie>;

function expectEmptySession(session: ReturnType<typeof parseSessionCookie>): void {
    expect(session).toEqual(emptySessionShape);
}

class TestablePolyesterServerClient extends PolyesterServerCore {
    getDefaultSubaccountIdForTest(): string | null {
        return this.createSubaccountResolver().getDefaultSubaccountId();
    }
}

function mockCatalogRefreshEndpoints(): {
    getSpotConfig: ReturnType<typeof vi.spyOn>;
    getDepositWithdrawConfig: ReturnType<typeof vi.spyOn>;
} {
    return {
        getSpotConfig: vi
            .spyOn(MarketDataService.prototype, "getSpotConfig")
            .mockResolvedValue({ assets: [], pairs: [], tsSec: 0 }),
        getDepositWithdrawConfig: vi
            .spyOn(ZipperService.prototype, "getDepositWithdrawConfig")
            .mockResolvedValue({
                chains: [],
                assets: [],
                contracts: [],
                tsMs: 0,
            }),
    };
}

beforeEach(() => {
    vi.clearAllMocks();
});

afterEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    vi.restoreAllMocks();
});

describe("parseSessionCookie", () => {
    it("returns empty display and bearer state when no cookies are present", () => {
        const session = parseSessionCookie({}, POLYESTER_DEVNET_ENVIRONMENT);

        expectEmptySession(session);
    });

    it("parses unsigned display session metadata without implying auth", () => {
        const session = parseSessionCookie(
            {
                [POLYESTER_SESSION_COOKIE_NAME]: displaySessionCookie(),
            },
            POLYESTER_DEVNET_ENVIRONMENT,
        );

        expectDisplaySession(session);
    });

    it("parses encoded display session metadata from raw request cookies", () => {
        const request = new Request("https://example.test", {
            headers: {
                cookie: `${POLYESTER_SESSION_COOKIE_NAME}=${encodedDisplaySessionCookie()}`,
            },
        });

        const session = parseSessionCookie(request, POLYESTER_DEVNET_ENVIRONMENT);

        expectDisplaySession(session);
    });

    it("parses legacy double-encoded display session metadata", () => {
        const request = new Request("https://example.test", {
            headers: {
                cookie: `${POLYESTER_SESSION_COOKIE_NAME}=${legacyDoubleEncodedDisplaySessionCookie()}`,
            },
        });

        const session = parseSessionCookie(request, POLYESTER_DEVNET_ENVIRONMENT);

        expectDisplaySession(session);
    });

    it("preserves bearer token state without display session metadata", () => {
        const token = validJwt();
        const session = parseSessionCookie(
            {
                [POLYESTER_AUTH_TOKEN_COOKIE_NAME]: token,
            },
            POLYESTER_DEVNET_ENVIRONMENT,
        );

        expect(session.hasDisplaySession).toBe(false);
        expect(session.bearerToken).toBe(token);
    });

    it("discards auth when display session metadata belongs to another environment", () => {
        const token = validJwt();
        const session = parseSessionCookie(
            {
                [POLYESTER_SESSION_COOKIE_NAME]: displaySessionCookie("0xother"),
                [POLYESTER_AUTH_TOKEN_COOKIE_NAME]: token,
            },
            POLYESTER_DEVNET_ENVIRONMENT,
        );

        expectEmptySession(session);
    });

    it("ignores display session metadata that fails schema validation", () => {
        const token = validJwt();
        const invalidSession = {
            environmentFingerprint: POLYESTER_DEVNET_ENVIRONMENT.fingerprint,
            provider: "metamask",
            loginMethod: "metamask",
            primaryWallet: "0xprimary",
            smartAccount: "0xsmart",
            activeAccount: {
                accountId: "acc_3",
                isMain: "false",
                mainAccountId: "acc_2",
            },
            username: "hunter",
        };

        const session = parseSessionCookie(
            {
                [POLYESTER_SESSION_COOKIE_NAME]: JSON.stringify(invalidSession),
                [POLYESTER_AUTH_TOKEN_COOKIE_NAME]: token,
            },
            POLYESTER_DEVNET_ENVIRONMENT,
        );

        expect(session).toEqual({
            ...emptySessionShape,
            bearerToken: token,
        });
    });
});

// The full client and the tree-shakable core share one implementation; every
// behavior here must hold for both.
describe.each([
    {
        name: "PolyesterServerClient",
        ServerClient: PolyesterServerClient,
        fromCookies: createPolyesterServerClientFromCookies,
        fromRequest: createPolyesterServerClientFromRequest,
    },
    {
        name: "PolyesterServerCore",
        ServerClient: PolyesterServerCore,
        fromCookies: createPolyesterServerCoreFromCookies,
        fromRequest: createPolyesterServerCoreFromRequest,
    },
] as const)("$name", ({ ServerClient, fromCookies, fromRequest }) => {
    describe("PolyesterServerClient subaccount defaults", () => {
        it("rejects a non-object configuration with an SDK configuration error", () => {
            expect(() => new ServerClient(null as never)).toThrow(ConfigurationError);
            expect(() => new ServerClient(null as never)).toThrow(
                "Client configuration must be an object.",
            );
        });

        it("does not use display-session active account as a server default unless opted in", () => {
            const session = parseSessionCookie(
                {
                    [POLYESTER_SESSION_COOKIE_NAME]: displaySessionCookie(),
                },
                POLYESTER_DEVNET_ENVIRONMENT,
            );
            const client = new TestablePolyesterServerClient({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                session,
            });

            expect(client.getDefaultSubaccountIdForTest()).toBeNull();
        });

        it("uses display-session active account as a server default when explicitly opted in", () => {
            const session = parseSessionCookie(
                {
                    [POLYESTER_SESSION_COOKIE_NAME]: displaySessionCookie(),
                },
                POLYESTER_DEVNET_ENVIRONMENT,
            );
            const client = new TestablePolyesterServerClient({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                session,
                useDisplaySessionActiveAccountAsDefault: true,
            });

            expect(client.getDefaultSubaccountIdForTest()).toBe("acc_3");
        });
    });

    describe("PolyesterServerClient catalog refresh", () => {
        it("does not refresh catalogs during construction", () => {
            const refresh = mockCatalogRefreshEndpoints();

            new ServerClient({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
            });

            expect(refresh.getSpotConfig).not.toHaveBeenCalled();
            expect(refresh.getDepositWithdrawConfig).not.toHaveBeenCalled();
        });

        it("uses an injected catalog without starting runtime refresh", () => {
            const refresh = mockCatalogRefreshEndpoints();
            const catalog = createTestCatalog();

            const client = new ServerClient({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                catalog,
            });

            expect(client.catalog).toBe(catalog);
            expect(refresh.getSpotConfig).not.toHaveBeenCalled();
            expect(refresh.getDepositWithdrawConfig).not.toHaveBeenCalled();
        });

        it("refreshes catalogs explicitly", async () => {
            const refresh = mockCatalogRefreshEndpoints();
            const client = new ServerClient({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
            });

            await client.catalog.refresh();

            expect(refresh.getSpotConfig).toHaveBeenCalledTimes(1);
            expect(refresh.getDepositWithdrawConfig).toHaveBeenCalledTimes(1);
        });

        it("server helpers do not refresh catalogs during construction", () => {
            const refresh = mockCatalogRefreshEndpoints();

            fromCookies({
                cookies: {},
                environment: POLYESTER_DEVNET_ENVIRONMENT,
            });
            fromRequest({
                request: new Request("https://example.test"),
                environment: POLYESTER_DEVNET_ENVIRONMENT,
            });

            expect(refresh.getSpotConfig).not.toHaveBeenCalled();
            expect(refresh.getDepositWithdrawConfig).not.toHaveBeenCalled();
        });
    });

    describe("createPolyesterServerClientFromCookies", () => {
        it("accepts shared transport and realtime config", () => {
            const passthroughInterceptor: Interceptor = (next) => (req) => next(req);
            const client = fromCookies({
                cookies: {},
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                interceptors: [passthroughInterceptor],
                wireFormat: "json",
                realtime: {
                    getAuthHeaders: () => ({ authorization: "Bearer test" }),
                    hasAuth: () => true,
                },
            });

            expect(client).toBeInstanceOf(ServerClient);
        });

        it("does not install an auth provider without cookies", () => {
            const client = fromCookies({
                cookies: {},
                environment: POLYESTER_DEVNET_ENVIRONMENT,
            });

            expect(client.hasDisplaySession).toBe(false);
            expect(client.hasBearerToken).toBe(false);
            expect(client.hasUsableBearerToken).toBe(false);
            expect(client.hasAuthProvider).toBe(false);
        });

        it("keeps display session metadata without installing an auth provider", () => {
            const client = fromCookies({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                cookies: {
                    [POLYESTER_SESSION_COOKIE_NAME]: displaySessionCookie(),
                },
            });

            expect(client.hasDisplaySession).toBe(true);
            expect(client.hasBearerToken).toBe(false);
            expect(client.hasUsableBearerToken).toBe(false);
            expect(client.hasAuthProvider).toBe(false);
        });

        it("installs an auth provider for a usable bearer token", () => {
            const client = fromCookies({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                cookies: {
                    [POLYESTER_SESSION_COOKIE_NAME]: displaySessionCookie(),
                    [POLYESTER_AUTH_TOKEN_COOKIE_NAME]: validJwt(),
                },
            });

            expect(client.hasDisplaySession).toBe(true);
            expect(client.hasBearerToken).toBe(true);
            expect(client.hasUsableBearerToken).toBe(true);
            expect(client.hasAuthProvider).toBe(true);
        });

        it("does not install an auth provider for a bearer token bound to another environment", () => {
            const client = fromCookies({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                cookies: {
                    [POLYESTER_SESSION_COOKIE_NAME]: displaySessionCookie("0xother"),
                    [POLYESTER_AUTH_TOKEN_COOKIE_NAME]: validJwt(),
                },
            });

            expect(client.hasDisplaySession).toBe(false);
            expect(client.hasBearerToken).toBe(false);
            expect(client.hasUsableBearerToken).toBe(false);
            expect(client.hasAuthProvider).toBe(false);
        });

        it("accepts framework cookie getters that return cookie objects", () => {
            const values = new Map([
                [POLYESTER_SESSION_COOKIE_NAME, displaySessionCookie()],
                [POLYESTER_AUTH_TOKEN_COOKIE_NAME, validJwt()],
            ]);
            const client = fromCookies({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                cookies: {
                    get: (name) => {
                        const value = values.get(name);
                        return value === undefined ? undefined : { name, value };
                    },
                },
            });

            expect(client.session.username).toBe("hunter");
            expect(client.hasDisplaySession).toBe(true);
            expect(client.hasBearerToken).toBe(true);
            expect(client.hasUsableBearerToken).toBe(true);
            expect(client.hasAuthProvider).toBe(true);
        });

        it("installs an auth provider for a usable bearer token without a display session", () => {
            const client = fromCookies({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                cookies: {
                    [POLYESTER_AUTH_TOKEN_COOKIE_NAME]: validJwt(),
                },
            });

            expect(client.hasDisplaySession).toBe(false);
            expect(client.hasBearerToken).toBe(true);
            expect(client.hasUsableBearerToken).toBe(true);
            expect(client.hasAuthProvider).toBe(true);
        });

        it("installs an auth provider from a request without a display session", () => {
            const token = validJwt();
            const client = fromRequest({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                request: new Request("https://example.test", {
                    headers: {
                        cookie: `${POLYESTER_AUTH_TOKEN_COOKIE_NAME}=${token}`,
                    },
                }),
            });

            expect(client.hasDisplaySession).toBe(false);
            expect(client.hasBearerToken).toBe(true);
            expect(client.hasUsableBearerToken).toBe(true);
            expect(client.hasAuthProvider).toBe(true);
        });

        it("forwards a custom fetch from a request", async () => {
            const customFetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("offline"));
            const client = fromRequest({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                request: new Request("https://example.test", {
                    headers: { cookie: `${POLYESTER_AUTH_TOKEN_COOKIE_NAME}=${validJwt()}` },
                }),
                fetch: customFetch,
            });

            await expect(client.auth.me()).rejects.toThrow();
            expect(customFetch).toHaveBeenCalled();
        });

        it("reads only port-scoped local cookies from a request, including custom token names", () => {
            const token = validJwt();
            const request = new Request("http://localhost:3001", {
                headers: {
                    cookie: [
                        "polyester_session_5=legacy-session",
                        "polyester_auth_token=legacy-token",
                        `polyester_session_5_port_3001=${displaySessionCookie()}`,
                        `custom_auth_port_3001=${token}`,
                    ].join("; "),
                },
            });

            const client = fromRequest({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                request,
                tokenCookieName: "custom_auth",
            });

            expect(client.hasDisplaySession).toBe(true);
            expect(client.session.bearerToken).toBe(token);
            expect(client.hasAuthProvider).toBe(true);
        });

        it.each([
            ["http://localhost", "80"],
            ["https://localhost", "443"],
        ])("derives default port for %s", (url, port) => {
            const token = validJwt();
            const client = fromRequest({
                request: new Request(url, {
                    headers: { cookie: `custom_auth_port_${port}=${token}; custom_auth=legacy` },
                }),
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                tokenCookieName: "custom_auth",
            });
            expect(client.session.bearerToken).toBe(token);
        });

        it("reads local framework cookie stores only when given their request location", () => {
            const token = validJwt();
            const client = fromCookies({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                cookieLocation: new URL("http://localhost:3000"),
                cookies: {
                    polyester_session_5: "legacy-session",
                    polyester_auth_token: "legacy-token",
                    polyester_session_5_port_3000: displaySessionCookie(),
                    polyester_auth_token_port_3000: token,
                },
            });

            expect(client.hasDisplaySession).toBe(true);
            expect(client.session.bearerToken).toBe(token);
        });

        it("does not install an auth provider for expired or malformed bearer tokens", () => {
            const expired = fromCookies({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                cookies: {
                    [POLYESTER_SESSION_COOKIE_NAME]: displaySessionCookie(),
                    [POLYESTER_AUTH_TOKEN_COOKIE_NAME]: expiredJwt(),
                },
            });
            const malformed = fromCookies({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                cookies: {
                    [POLYESTER_SESSION_COOKIE_NAME]: displaySessionCookie(),
                    [POLYESTER_AUTH_TOKEN_COOKIE_NAME]: "not-a-jwt",
                },
            });

            expect(expired.hasBearerToken).toBe(true);
            expect(expired.hasUsableBearerToken).toBe(false);
            expect(expired.hasAuthProvider).toBe(false);
            expect(malformed.hasBearerToken).toBe(true);
            expect(malformed.hasUsableBearerToken).toBe(false);
            expect(malformed.hasAuthProvider).toBe(false);
        });
    });

    describe("createPolyesterServerClientFromRequest configuration", () => {
        it("rejects a missing request with an SDK configuration error", () => {
            expect(() =>
                fromRequest({
                    environment: POLYESTER_DEVNET_ENVIRONMENT,
                } as never),
            ).toThrow(ConfigurationError);
            expect(() =>
                fromRequest({
                    environment: POLYESTER_DEVNET_ENVIRONMENT,
                } as never),
            ).toThrow("request is required and must be a Request.");
        });
    });

    describe("PolyesterServerClient.verifySession", () => {
        afterEach(() => {
            vi.restoreAllMocks();
        });

        it("returns null when no auth provider is configured", async () => {
            const client = new ServerClient({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
            });
            const me = vi.spyOn(client.auth, "me");

            await expect(client.verifySession()).resolves.toBeNull();
            expect(me).not.toHaveBeenCalled();
        });

        it("returns the current user when the backend verifies the session", async () => {
            const client = fromCookies({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                cookies: {
                    [POLYESTER_SESSION_COOKIE_NAME]: displaySessionCookie(),
                    [POLYESTER_AUTH_TOKEN_COOKIE_NAME]: validJwt(),
                },
            });
            const user: Me = {
                accountId: "acc_2",
                username: "hunter",
                rootSmartAccountAddress: "",
                apiKeyScope: "unspecified",
            };
            vi.spyOn(client.auth, "me").mockResolvedValue(user);

            await expect(client.verifySession()).resolves.toBe(user);
        });

        it("returns null when the backend rejects the session as unauthenticated", async () => {
            const client = fromCookies({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                cookies: {
                    [POLYESTER_SESSION_COOKIE_NAME]: displaySessionCookie(),
                    [POLYESTER_AUTH_TOKEN_COOKIE_NAME]: validJwt(),
                },
            });
            vi.spyOn(client.auth, "me").mockRejectedValue(
                new AuthenticationError("Authentication required"),
            );

            await expect(client.verifySession()).resolves.toBeNull();
        });

        it("returns null when an injected transport rejects with raw unauthenticated", async () => {
            const transport = rejectingUnaryTransport(
                new ConnectError("expired", Code.Unauthenticated),
            );
            const client = new ServerClient({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                auth: { kind: "jwt", getToken: validJwt },
                transports: { publicApi: transport, authApi: transport },
                realtimeClient: realtimeClientStub().realtime,
            });

            await expect(client.verifySession()).resolves.toBeNull();
        });

        it("preserves transient verification failures", async () => {
            const client = fromCookies({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                cookies: {
                    [POLYESTER_SESSION_COOKIE_NAME]: displaySessionCookie(),
                    [POLYESTER_AUTH_TOKEN_COOKIE_NAME]: validJwt(),
                },
            });
            const failure = new ServiceUnavailableError("Service unavailable");
            vi.spyOn(client.auth, "me").mockRejectedValue(failure);

            await expect(client.verifySession()).rejects.toBe(failure);
        });

        it.each(["synchronous", "asynchronous"] as const)(
            "rethrows a %s JWT provider failure instead of reporting a logout",
            async (provider) => {
                const cause = new Error("credential store unavailable");
                const fetchSpy = vi.spyOn(globalThis, "fetch");
                const client = new ServerClient({
                    environment: POLYESTER_DEVNET_ENVIRONMENT,
                    auth: {
                        kind: "jwt",
                        getToken: () => {
                            if (provider === "asynchronous") return Promise.reject(cause);
                            throw cause;
                        },
                    },
                    realtimeClient: realtimeClientStub().realtime,
                });

                await expect(client.verifySession()).rejects.toMatchObject({
                    name: "AuthenticationError",
                    cause,
                });
                expect(fetchSpy).not.toHaveBeenCalled();
            },
        );

        it("maps and rethrows other raw injected transport failures", async () => {
            const transport = rejectingUnaryTransport(
                new ConnectError("backend unavailable", Code.Unavailable),
            );
            const client = new ServerClient({
                environment: POLYESTER_DEVNET_ENVIRONMENT,
                auth: { kind: "jwt", getToken: validJwt },
                transports: { publicApi: transport, authApi: transport },
                realtimeClient: realtimeClientStub().realtime,
            });

            await expect(client.verifySession()).rejects.toMatchObject({
                name: "ServiceUnavailableError",
                message: "backend unavailable",
            });
        });
    });
});
