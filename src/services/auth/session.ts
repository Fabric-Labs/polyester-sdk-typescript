import {
    setCookie,
    deleteCookie,
    getCookie,
    getCookieValue,
    shouldSecureCookies,
    type CookieGetter,
} from "../../utils/cookies.js";
import {
    POLYESTER_AUTH_TOKEN_COOKIE_NAME,
    POLYESTER_SESSION_COOKIE_NAME,
    POLYESTER_LOGIN_COOKIE_MAX_AGE,
    resolveAuthCookieName,
    type AuthCookieLocation,
} from "./cookie-constants.js";
import { SessionCodec } from "./session-codec.js";
import type { PolyesterEnvironment } from "../../environment.js";
import type { AuthTokenStorage, AuthTokenStorageSetOptions } from "./token-storage.js";
import type {
    ActiveAccountInfo,
    AuthLoginMethod,
    ServerSessionSnapshot,
    SessionData,
} from "./session.types.js";

export type { ActiveAccountInfo, AuthLoginMethod, ServerSessionSnapshot, SessionData };

export interface SessionCookieOptions {
    maxAgeSeconds?: number | null;
}

/** Options for reading browser auth cookies from a server runtime. */
export interface ServerSessionCookieOptions {
    /** Location of the page or request that supplied the cookies. */
    cookieLocation?: AuthCookieLocation;
    /** Base name configured for the browser bearer-token cookie. */
    tokenCookieName?: string;
}

export interface CommitLoginSessionParams {
    accessToken: string;
    tokenOptions: AuthTokenStorageSetOptions;
    provider: SessionData["provider"];
    loginMethod: AuthLoginMethod | null;
    primaryWallet: string;
    smartAccount: string;
    accountId: string;
    activeAccount?: ActiveAccountInfo;
    username?: string;
}

export interface EnsureSessionParams {
    provider: SessionData["provider"];
    loginMethod: AuthLoginMethod | null;
    primaryWallet: string;
    smartAccount: string;
    accountId: string;
    username?: string;
}

function resolveSessionCookieMaxAge(options?: SessionCookieOptions): number | undefined {
    if (!options) return POLYESTER_LOGIN_COOKIE_MAX_AGE;
    return options.maxAgeSeconds ?? undefined;
}

/**
 * Reads and writes the browser display-session cookie.
 */
class PolyesterSessionManager {
    /**
     * Replaces the current session state.
     */
    set(session: SessionData, options?: SessionCookieOptions): void {
        setCookie({
            name: resolveAuthCookieName(POLYESTER_SESSION_COOKIE_NAME),
            value: SessionCodec.encode(session),
            options: {
                path: "/",
                maxAge: resolveSessionCookieMaxAge(options),
                secure: shouldSecureCookies(),
                sameSite: "lax",
            },
        });
    }

    // The session is re-read on every authenticated RPC; memoize the decode
    // (JSON.parse + schema validation) on the raw cookie value.
    #lastRawValue: string | null = null;
    #lastDecoded: SessionData | null = null;

    /**
     * Returns the current session state, or null when no session is active.
     */
    get(): SessionData | null {
        const value = getCookie(resolveAuthCookieName(POLYESTER_SESSION_COOKIE_NAME));
        if (!value) {
            this.#lastRawValue = null;
            this.#lastDecoded = null;
            return null;
        }
        if (value === this.#lastRawValue) return this.#lastDecoded;

        const session = SessionCodec.decode(value);
        if (!session) {
            this.clear();
            this.#lastRawValue = null;
            this.#lastDecoded = null;
            return null;
        }

        this.#lastRawValue = value;
        this.#lastDecoded = session;
        return session;
    }

    /**
     * Clears the current session state.
     */
    clear(): void {
        deleteCookie(resolveAuthCookieName(POLYESTER_SESSION_COOKIE_NAME));
    }
}

export const polyesterSession = new PolyesterSessionManager();

export function emptyServerSessionSnapshot(): ServerSessionSnapshot {
    return {
        environmentFingerprint: null,
        hasDisplaySession: false,
        provider: null,
        loginMethod: null,
        accountAddresses: null,
        activeAccount: null,
        bearerToken: null,
        username: null,
    };
}

/**
 * Parses bearer authentication and display-only session cookies into a server snapshot.
 */
export function parseServerSessionSnapshot(
    cookies: CookieGetter,
    environment: PolyesterEnvironment,
    options: ServerSessionCookieOptions = {},
): ServerSessionSnapshot {
    const cookieLocation =
        options.cookieLocation ?? (cookies instanceof Request ? new URL(cookies.url) : undefined);
    const sessionValue = getCookieValue(
        cookies,
        resolveAuthCookieName(POLYESTER_SESSION_COOKIE_NAME, cookieLocation),
    );
    const bearerToken =
        getCookieValue(
            cookies,
            resolveAuthCookieName(
                options.tokenCookieName ?? POLYESTER_AUTH_TOKEN_COOKIE_NAME,
                cookieLocation,
            ),
        ) ?? null;
    const session = sessionValue ? SessionCodec.decode(sessionValue) : null;

    if (!session) {
        return { ...emptyServerSessionSnapshot(), bearerToken };
    }

    if (session.environmentFingerprint !== environment.fingerprint) {
        return emptyServerSessionSnapshot();
    }

    return {
        environmentFingerprint: session.environmentFingerprint,
        hasDisplaySession: true,
        provider: session.provider,
        loginMethod: session.loginMethod,
        accountAddresses: {
            ownerAddress: session.primaryWallet,
            accountAddress: session.smartAccount,
        },
        activeAccount: session.activeAccount ?? null,
        bearerToken,
        username: session.username ?? null,
    };
}

/**
 * Owns environment-bound auth session transitions for browser clients.
 */
export class AuthSessionStore {
    #environmentFingerprint: string;
    #session: PolyesterSessionManager;

    constructor({ environmentFingerprint }: { environmentFingerprint: string }) {
        this.#environmentFingerprint = environmentFingerprint;
        this.#session = polyesterSession;
    }

    get(): SessionData | null {
        const session = this.#session.get();
        if (!session) return null;
        if (session.environmentFingerprint !== this.#environmentFingerprint) {
            // Retain the binding until the token read can discard both cookies.
            return null;
        }
        return session;
    }

    getEnvironmentBoundToken(tokenStorage: AuthTokenStorage): string | null {
        const token = tokenStorage.get();
        if (!token) return null;

        const session = this.#session.get();
        if (!session) return token;

        if (session.environmentFingerprint !== this.#environmentFingerprint) {
            this.#session.clear();
            tokenStorage.clear();
            return null;
        }

        return token;
    }

    commitLogin(params: CommitLoginSessionParams, tokenStorage: AuthTokenStorage): void {
        tokenStorage.set(params.accessToken, params.tokenOptions);
        this.#session.set(
            {
                environmentFingerprint: this.#environmentFingerprint,
                provider: params.provider,
                loginMethod: params.loginMethod,
                primaryWallet: params.primaryWallet,
                smartAccount: params.smartAccount,
                activeAccount: {
                    accountId: params.activeAccount?.accountId ?? params.accountId,
                    isMain: params.activeAccount?.isMain ?? true,
                    mainAccountId: params.accountId,
                    smartAccountAddress: params.activeAccount?.smartAccountAddress,
                    label: params.activeAccount?.label,
                },
                username: params.username,
            },
            { maxAgeSeconds: params.tokenOptions.maxAgeSeconds },
        );
    }

    ensureSession(params: EnsureSessionParams, options?: SessionCookieOptions): SessionData {
        const existingSession = this.get();
        if (existingSession && existingSession.activeAccount?.mainAccountId === params.accountId) {
            const username = params.username || undefined;
            if (username === undefined || username === existingSession.username) {
                return existingSession;
            }

            const session = { ...existingSession, username };
            this.#session.set(session, options);
            return session;
        }

        const session: SessionData = {
            environmentFingerprint: this.#environmentFingerprint,
            provider: params.provider,
            loginMethod: params.loginMethod,
            primaryWallet: params.primaryWallet,
            smartAccount: params.smartAccount,
            activeAccount: {
                accountId: params.accountId,
                isMain: true,
                mainAccountId: params.accountId,
            },
            username: params.username,
        };
        this.#session.set(session, options);
        return session;
    }

    setUsername(username: string | null, options?: SessionCookieOptions): void {
        const session = this.get();
        if (!session) return;

        this.#session.set({ ...session, username: username || undefined }, options);
    }

    setActiveAccount(
        activeAccount: Omit<ActiveAccountInfo, "mainAccountId">,
        options?: SessionCookieOptions,
    ): void {
        const session = this.get();
        if (!session) return;

        const mainAccountId = session.activeAccount?.mainAccountId ?? activeAccount.accountId;
        const smartAccountAddress = activeAccount.isMain
            ? session.smartAccount
            : activeAccount.smartAccountAddress;
        const label = activeAccount.isMain ? undefined : activeAccount.label;
        this.#session.set(
            {
                ...session,
                activeAccount: { ...activeAccount, mainAccountId, smartAccountAddress, label },
                username: session.username,
            },
            options,
        );
    }

    clear(): void {
        this.#session.clear();
    }
}
