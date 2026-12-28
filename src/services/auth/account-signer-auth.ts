import { AuthService, type LoginWithWalletResponse } from "./auth.js";
import type { MfaSessionInfo } from "../mfa/mfa.schemas.js";
import { AuthenticationError, ConfigurationError } from "../../shared/errors.js";
import { toPolyesterError } from "../../shared/connect-error-mapping.js";
import { AuthSessionStore } from "./session.js";
import type { AccountSigner, AccountSignerConfig, HexAddress } from "../../account-signer/types.js";
import { assertAccountSigner, resolveAccountSigner } from "../../account-signer/types.js";
import { EventEmitter } from "../../utils/event-emitter.js";
import { isJwtValid, getJwtTimeToExpiry } from "../../utils/jwt.js";
import { requireCanonicalPublicId } from "../../utils/public-id.js";
import type { SubaccountChallenge, SubaccountsService } from "../subaccounts/index.js";
import type {
    AuthState,
    AuthHydrationData,
    AuthLoginMethod,
    SessionData,
    ActiveAccountInfo,
} from "./session.types.js";
import type { PolyesterRealtime } from "../../realtime/index.js";
import type { PolyesterEnvironment } from "../../environment.js";
import type { AuthAndPublicApiTransports } from "../../shared/transports.js";
import {
    createAuthTokenStorageSetOptions,
    type AuthTokenStorage,
    type AuthTokenStorageSetOptions,
} from "./token-storage.js";

export interface AccountSignerAuthEvents {
    authenticated: { accountId: string; username: string };
    loggedOut: void;
    stateChange: AuthState;
}

export interface LoginResult {
    accountId: string;
    username: string;
    expiresAt: Date;
    /** Session assurance details for the issued token, such as its level and authentication methods. */
    session?: MfaSessionInfo;
}

export interface LoginOptions {
    /**
     * The wallet provider to use for login.
     */
    provider: SessionData["provider"];
    /** Browser origin requesting the signature; defaults to location.origin in browsers. Required outside browsers. */
    uri?: string;
    loginMethod?: AuthLoginMethod | null;
    /**
     * Stable identifier this install stores and sends on every sign-in, so `auth.listSessions`
     * groups its sessions as one device. Remembered for `refreshSession`; omit to list each
     * session on its own.
     */
    installationId?: string;
    /**
     * Single-use code for creating an account when signup requires an invitation; signing in to
     * an existing account ignores it. A missing or refused code throws a `PermissionError` with
     * code `AUTH_INVITATION_CODE_REQUIRED` and creates nothing: log in again with a valid one.
     */
    invitationCode?: string;
}

export interface CreateSubaccountParams {
    /**
     * Signer for the new subaccount, or a factory that derives it from the server challenge
     * (for example via Turnkey with `challenge.smartAccountSaltNonce`). Its accountAddress must
     * equal `challenge.smartAccountAddress`.
     */
    accountSigner:
        | AccountSigner
        | ((challenge: SubaccountChallenge) => AccountSigner | Promise<AccountSigner>);
    /** Optional human-readable label for this subaccount */
    label?: string;
    /** Browser origin requesting the signature; defaults to location.origin in browsers. Required outside browsers. */
    uri?: string;
    /** Root owner EOA bound to the authenticated account; defaults to the configured signer's owner. */
    ownerAddress?: HexAddress;
    /**
     * Passed to `subaccounts.create`. Every call signs a new challenge, so a retry under the same
     * key never creates a second sub-account: it throws `AlreadyExistsError`
     * (`AUTH_SUBACCOUNT_IDEMPOTENCY_CONFLICT`) when the first call did create one, which
     * `subaccounts.list()` then shows with this `idempotencyKey`.
     */
    idempotencyKey?: string;
}

export interface CreateSubaccountResult {
    subaccountId: string;
    smartAccountSaltNonce: number;
    revision: string;
}

/** A subaccounts service, or a loader that resolves it when a subaccount is first created. */
export type SubaccountsServiceSource = SubaccountsService | (() => Promise<SubaccountsService>);

interface AccountIdentity {
    accountAddress: HexAddress;
    ownerAddress?: HexAddress;
}

/**
 * Coordinates wallet/account-signer authentication, session storage, subaccount selection, and session refresh.
 */
export class AccountSignerAuthService extends AuthService {
    readonly events = new EventEmitter<AccountSignerAuthEvents>();

    #accountSignerConfig: AccountSignerConfig | undefined;
    #accountSigner: AccountSigner | null = null;
    #accountIdentity: AccountIdentity | null = null;
    #isAuthenticated = false;
    #mainAccountId: string | null = null;
    #activeAccountId: string | null = null;
    #activeAccountSmartAccountAddress: string | undefined = undefined;
    #activeAccountLabel: string | undefined = undefined;
    #subaccounts: SubaccountsServiceSource;
    #walletProvider: SessionData["provider"] | undefined = undefined;
    #loginMethod: AuthLoginMethod | null = null;
    #challengeUri: string | undefined = undefined;
    /** Install-scoped, so it outlives logout; `refreshSession` signs in with it again. */
    #installationId: string | undefined = undefined;
    #environmentFingerprint: string;
    #tokenStorage: AuthTokenStorage;
    #sessionStore: AuthSessionStore;
    #realtime: PolyesterRealtime;
    // Every asynchronous auth transition captures this generation. A later login,
    // logout, signer change, or restore makes older work observational only.
    #authOperationGeneration = 0;
    // A login or refresh in flight is about to replace the token, so a 401 for
    // the outgoing token must not end the session underneath it.
    #loginsInFlight = 0;
    #rejectedTokenCheck: Promise<void> | null = null;

    constructor({
        transports,
        accountSignerConfig,
        environment,
        subaccounts,
        realtime,
        tokenStorage,
        sessionStore,
    }: {
        transports: AuthAndPublicApiTransports;
        accountSignerConfig?: AccountSignerConfig;
        environment: PolyesterEnvironment;
        subaccounts: SubaccountsServiceSource;
        realtime: PolyesterRealtime;
        tokenStorage: AuthTokenStorage;
        sessionStore?: AuthSessionStore;
    }) {
        super(transports, realtime);

        this.#accountSignerConfig = accountSignerConfig;
        this.#environmentFingerprint = environment.fingerprint;
        this.#subaccounts = subaccounts;
        this.#tokenStorage = tokenStorage;
        this.#realtime = realtime;
        this.#sessionStore =
            sessionStore ??
            new AuthSessionStore({
                environmentFingerprint: environment.fingerprint,
            });
    }

    /**
     * Attaches the subaccounts service used when creating a subaccount during authenticated flows.
     */
    setSubaccountsService(subaccounts: SubaccountsService): void {
        this.#subaccounts = subaccounts;
    }

    /**
     * Sets the account signer used to sign login and account-switch challenges.
     */
    setAccountSigner(accountSigner: AccountSigner | null): void {
        if (accountSigner) this.#assertAccountSignerEnvironment(accountSigner);
        this.#beginAuthOperation();
        this.#accountSignerConfig = undefined;
        this.#accountSigner = accountSigner;
        this.#accountIdentity = accountSigner ? this.#identityFromSigner(accountSigner) : null;
        this.#notifyStateChange();
    }

    /**
     * Returns the active account signer, throwing if one has not been configured.
     */
    getAccountSigner(): AccountSigner | null {
        return this.#accountSigner;
    }

    /**
     * Signs a server-issued SIWE message with the configured account signer, exchanges it for a session token, and stores the hydrated account/subaccount session state.
     */
    async login(options: LoginOptions): Promise<LoginResult> {
        return this.#login(options);
    }

    async #login(
        options: LoginOptions,
        currentActiveAccount?: () => ActiveAccountInfo | undefined,
    ): Promise<LoginResult> {
        this.#loginsInFlight += 1;
        try {
            return await this.#performLogin(options, currentActiveAccount);
        } finally {
            this.#loginsInFlight -= 1;
        }
    }

    async #performLogin(
        options: LoginOptions,
        currentActiveAccount?: () => ActiveAccountInfo | undefined,
    ): Promise<LoginResult> {
        const generation = this.#beginAuthOperation();
        const startingToken = this.#tokenStorage.get();
        const { provider, loginMethod } = options;

        let accountSigner: AccountSigner | null;
        let smartAccountAddress: HexAddress;
        let ownerAddress: HexAddress;
        let uri: string;
        let installationId: string | undefined;
        let response: LoginWithWalletResponse;

        try {
            accountSigner = await this.#resolveAccountSigner();
            this.#assertCurrentLoginOperation(generation, startingToken);

            if (!accountSigner) {
                throw new ConfigurationError(
                    "No account signer configured. Call setAccountSigner() or pass accountSigner in config.",
                );
            }

            smartAccountAddress = accountSigner.accountAddress;
            ownerAddress = accountSigner.ownerAddress ?? accountSigner.accountAddress;

            uri = resolveChallengeUri(options.uri ?? this.#challengeUri);
            installationId = options.installationId ?? this.#installationId;
            const { message } = await this.createWalletChallenge({
                smartAccountAddress,
                signerAddress: ownerAddress,
                uri,
            });
            this.#assertCurrentLoginOperation(generation, startingToken);

            const signature = await accountSigner.signMessage(message);
            this.#assertCurrentLoginOperation(generation, startingToken);

            response = await this.loginWithWallet({
                smartAccountAddress,
                message,
                signature,
                walletProvider: provider,
                installationId,
                invitationCode: options.invitationCode,
            });
            this.#assertCurrentLoginOperation(generation, startingToken);
        } catch (error) {
            this.#assertCurrentLoginOperation(generation, startingToken);
            throw error;
        }
        const environmentSession = this.#getEnvironmentSession();
        const resolvedLoginMethod =
            loginMethod ??
            this.#loginMethod ??
            environmentSession?.loginMethod ??
            (provider === "metamask" || provider === "phantom" ? provider : null);

        const tokenOptions = createAuthTokenStorageSetOptions(response.accessToken);
        // Read at commit, not at start: a switchAccount() during the login must survive it.
        const previousActiveAccount = currentActiveAccount?.();
        const activeAccount =
            previousActiveAccount?.mainAccountId === response.accountId
                ? previousActiveAccount
                : undefined;
        this.#sessionStore.commitLogin(
            {
                accessToken: response.accessToken,
                tokenOptions,
                provider,
                loginMethod: resolvedLoginMethod,
                primaryWallet: ownerAddress,
                smartAccount: smartAccountAddress,
                accountId: response.accountId,
                activeAccount,
                username: response.username ?? undefined,
            },
            this.#tokenStorage,
        );
        this.#isAuthenticated = true;
        this.#mainAccountId = response.accountId;
        this.#activeAccountId = activeAccount?.accountId ?? response.accountId;
        const isMain = this.#activeAccountId === response.accountId;
        this.#activeAccountSmartAccountAddress = isMain
            ? undefined
            : activeAccount?.smartAccountAddress;
        this.#activeAccountLabel = isMain ? undefined : activeAccount?.label;
        this.#walletProvider = provider;
        this.#loginMethod = resolvedLoginMethod;
        this.#challengeUri = uri;
        this.#installationId = installationId;
        this.#accountSigner = accountSigner;
        this.#accountIdentity = this.#identityFromSigner(accountSigner);

        this.#notifyStateChange();

        this.events.emit("authenticated", {
            accountId: response.accountId,
            username: response.username,
        });

        return this.#loginResult(response);
    }

    /**
     * Builds auth state from a session token and optional active account override.
     */
    hydrateAuthState(state: AuthHydrationData): void {
        const { id: mainAccountId } = requireCanonicalPublicId(
            "account",
            state.mainAccountId,
            "mainAccountId",
        );
        const activeAccountId =
            state.activeAccountId !== undefined
                ? requireCanonicalPublicId("account", state.activeAccountId, "activeAccountId").id
                : mainAccountId;

        this.#beginAuthOperation();
        const existingToken = this.#getEnvironmentBoundToken();
        if (!existingToken || !isJwtValid(existingToken)) return;

        const existingSession = this.#getEnvironmentSession();
        this.#walletProvider = existingSession?.provider ?? this.#walletProvider;
        this.#loginMethod = existingSession?.loginMethod ?? this.#loginMethod;

        const persistedActiveAccount =
            existingSession?.activeAccount?.mainAccountId === mainAccountId &&
            existingSession.activeAccount.accountId === activeAccountId
                ? existingSession.activeAccount
                : undefined;

        this.#isAuthenticated = true;
        this.#mainAccountId = mainAccountId;
        this.#activeAccountId = activeAccountId;
        const isMain = activeAccountId === mainAccountId;
        this.#activeAccountSmartAccountAddress = isMain
            ? undefined
            : persistedActiveAccount?.smartAccountAddress;
        this.#activeAccountLabel = isMain ? undefined : persistedActiveAccount?.label;
        this.#accountIdentity = state.smartAccountAddress
            ? {
                  accountAddress: state.smartAccountAddress,
                  ownerAddress: state.ownerAddress,
              }
            : null;

        this.#notifyStateChange();
    }

    /**
     * Loads the stored token, validates that it still belongs to this environment, and restores auth state when possible.
     */
    async restoreSession(): Promise<{ accountId: string; username: string } | null> {
        const generation = this.#beginAuthOperation();
        const existingToken = this.#getEnvironmentBoundToken();

        if (!existingToken || !isJwtValid(existingToken)) {
            if (this.#isCurrentAuthOperation(generation)) this.#clearExpiredSessionState();
            return null;
        }

        let me: Awaited<ReturnType<AuthService["me"]>>;
        try {
            me = await this.me();
        } catch (error) {
            if (!this.#isCurrentAuthOperation(generation, existingToken)) return null;
            const mappedError = toPolyesterError(error);
            if (mappedError instanceof AuthenticationError) {
                this.#clearExpiredSessionState();
                return null;
            }
            throw mappedError;
        }
        if (!this.#isCurrentAuthOperation(generation, existingToken)) return null;

        let accountSigner = this.#accountSigner;
        if (!accountSigner) {
            try {
                accountSigner = await resolveAccountSigner(this.#accountSignerConfig);
            } catch (error) {
                if (!this.#isCurrentAuthOperation(generation, existingToken)) return null;
                throw error;
            }
            if (!this.#isCurrentAuthOperation(generation, existingToken)) return null;
            if (accountSigner) this.#assertAccountSignerEnvironment(accountSigner);
        }

        if (!isJwtValid(existingToken) || this.#getEnvironmentBoundToken() !== existingToken) {
            this.#clearExpiredSessionState();
            return null;
        }

        const existingSession = this.#getEnvironmentSession();
        const walletProvider = existingSession?.provider ?? this.#walletProvider;
        const loginMethod = existingSession?.loginMethod ?? this.#loginMethod;
        const inMemoryActiveAccountId =
            this.#mainAccountId === me.accountId ? this.#activeAccountId : null;
        const persistedActiveAccount =
            existingSession?.activeAccount?.mainAccountId === me.accountId
                ? existingSession.activeAccount
                : undefined;
        const activeAccountId =
            inMemoryActiveAccountId ?? persistedActiveAccount?.accountId ?? me.accountId;
        const matchingPersistedActiveAccount =
            persistedActiveAccount?.accountId === activeAccountId
                ? persistedActiveAccount
                : undefined;

        // Publish runtime state only after asynchronous restoration has completed.
        if (accountSigner) {
            this.#sessionStore.ensureSession(
                {
                    provider: walletProvider ?? "other",
                    loginMethod: loginMethod ?? (walletProvider === "metamask" ? "metamask" : null),
                    primaryWallet: accountSigner.ownerAddress ?? accountSigner.accountAddress,
                    smartAccount: accountSigner.accountAddress,
                    accountId: me.accountId,
                    username: me.username ?? undefined,
                },
                { maxAgeSeconds: this.#getCurrentTokenStorageOptions().maxAgeSeconds },
            );
            this.#accountSigner = accountSigner;
            this.#accountIdentity = this.#identityFromSigner(accountSigner);
        } else if (
            existingSession?.activeAccount &&
            existingSession.activeAccount.mainAccountId !== me.accountId
        ) {
            // Clear a stale display cookie belonging to a different account without touching the JWT.
            this.#sessionStore.clear();
        }
        this.#isAuthenticated = true;
        this.#mainAccountId = me.accountId;
        this.#activeAccountId = activeAccountId;
        if (activeAccountId === me.accountId) {
            this.#activeAccountSmartAccountAddress = undefined;
            this.#activeAccountLabel = undefined;
        } else if (inMemoryActiveAccountId === activeAccountId) {
            this.#activeAccountSmartAccountAddress ??=
                matchingPersistedActiveAccount?.smartAccountAddress;
            this.#activeAccountLabel ??= matchingPersistedActiveAccount?.label;
        } else {
            this.#activeAccountSmartAccountAddress =
                matchingPersistedActiveAccount?.smartAccountAddress;
            this.#activeAccountLabel = matchingPersistedActiveAccount?.label;
        }
        this.#walletProvider = walletProvider ?? (accountSigner ? "other" : undefined);
        this.#loginMethod = loginMethod;
        this.#notifyStateChange();
        return { accountId: me.accountId, username: me.username };
    }

    /**
     * Clears stored auth state and removes the persisted auth token.
     */
    async logout(): Promise<void> {
        this.#beginAuthOperation();
        this.#realtime.disconnectPrivate();
        this.#tokenStorage.clear();
        this.#isAuthenticated = false;
        this.#mainAccountId = null;
        this.#activeAccountId = null;
        this.#activeAccountSmartAccountAddress = undefined;
        this.#activeAccountLabel = undefined;
        this.#loginMethod = null;
        this.#challengeUri = undefined;
        this.#accountIdentity = null;

        this.#sessionStore.clear();

        this.#notifyStateChange();
        this.events.emit("loggedOut", undefined);
    }

    /**
     * Ends the session after the backend rejected `token` as unauthenticated (revoked,
     * or expired despite a lagging local clock), once `me()` confirms the rejection so
     * one misbehaving endpoint cannot sign the user out. Ignored when the token has
     * since been replaced or a login/refresh is in flight; concurrent rejections share
     * one confirmation. Browser clients call this automatically.
     */
    handleRejectedToken(token: string): Promise<void> {
        if (!this.#isRejectableToken(token)) return Promise.resolve();
        // The confirming me() may itself be rejected and re-enter here; it joins this check.
        return (this.#rejectedTokenCheck ??= this.#confirmRejectedToken(token).finally(() => {
            this.#rejectedTokenCheck = null;
        }));
    }

    async #confirmRejectedToken(token: string): Promise<void> {
        try {
            await this.me();
            return;
        } catch (error) {
            if (!(toPolyesterError(error) instanceof AuthenticationError)) return;
        }
        if (!this.#isRejectableToken(token)) return;
        this.#beginAuthOperation();
        this.#clearExpiredSessionState();
    }

    #isRejectableToken(token: string): boolean {
        return this.#loginsInFlight === 0 && this.#getEnvironmentBoundToken() === token;
    }

    #clearExpiredSessionState(): void {
        const shouldEmitLoggedOut = this.#isAuthenticated;
        this.#realtime.disconnectPrivate();
        this.#tokenStorage.clear();
        this.#sessionStore.clear();
        this.#isAuthenticated = false;
        this.#mainAccountId = null;
        this.#activeAccountId = null;
        this.#activeAccountSmartAccountAddress = undefined;
        this.#activeAccountLabel = undefined;
        this.#loginMethod = null;
        this.#challengeUri = undefined;
        this.#accountIdentity = null;
        this.#notifyStateChange();
        if (shouldEmitLoggedOut) {
            this.events.emit("loggedOut", undefined);
        }
    }

    /**
     * Returns the remaining lifetime of the stored session token in milliseconds.
     */
    getSessionTimeToExpiry(): number {
        const token = this.#getEnvironmentBoundToken();
        if (!token || !isJwtValid(token)) return 0;
        return getJwtTimeToExpiry(token);
    }

    /**
     * Refreshes the active account-signer session and updates persisted auth state.
     */
    async refreshSession(params?: {
        /** Overrides the origin remembered from login. */
        uri?: string;
        provider?: SessionData["provider"];
        loginMethod?: AuthLoginMethod | null;
        /** Overrides the installation id remembered from login; pass it after a reload, which forgets it. */
        installationId?: string;
    }): Promise<LoginResult> {
        if (!this.#isAuthenticated) {
            throw new AuthenticationError("Must be authenticated to refresh session");
        }

        // The in-memory selection is authoritative; the display-session cookie may be unreadable
        // (no `document`, cookies blocked).
        const activeAccount = (): ActiveAccountInfo | undefined =>
            this.#getActiveAccount() ?? undefined;
        return this.#login(
            {
                provider: this.#resolveRefreshProvider(params?.provider),
                uri: params?.uri,
                loginMethod: params?.loginMethod ?? this.#loginMethod,
                installationId: params?.installationId,
            },
            activeAccount,
        );
    }

    /**
     * Switches the active account/subaccount by signing the required account switch flow.
     */
    switchAccount(
        accountId: string,
        options?: { smartAccountAddress?: string; label?: string },
    ): { accountId: string; isMain: boolean } {
        if (!this.#isAuthenticated || !this.#mainAccountId) {
            throw new AuthenticationError("Must be authenticated to switch accounts");
        }

        const { id: canonicalAccountId } = requireCanonicalPublicId(
            "account",
            accountId,
            "accountId",
        );
        this.#activeAccountId = canonicalAccountId;
        const isMain = canonicalAccountId === this.#mainAccountId;
        this.#activeAccountSmartAccountAddress = isMain ? undefined : options?.smartAccountAddress;
        this.#activeAccountLabel = isMain ? undefined : options?.label;

        this.#sessionStore.setActiveAccount(
            {
                accountId: canonicalAccountId,
                isMain,
                smartAccountAddress: options?.smartAccountAddress,
                label: options?.label,
            },
            { maxAgeSeconds: this.#getCurrentTokenStorageOptions().maxAgeSeconds },
        );
        this.#notifyStateChange();

        return { accountId: canonicalAccountId, isMain };
    }

    /** Keeps the display-session identity current for the next server render. */
    syncSessionUsername(username: string | null): void {
        this.#sessionStore.setUsername(username, {
            maxAgeSeconds: this.#getCurrentTokenStorageOptions().maxAgeSeconds,
        });
    }

    /**
     * Creates a subaccount for the authenticated account and makes it available to the session state.
     */
    async createSubaccount(params: CreateSubaccountParams): Promise<CreateSubaccountResult> {
        if (!this.#isAuthenticated) {
            throw new AuthenticationError("Must be authenticated to create subaccounts");
        }

        if (!this.#subaccounts) {
            throw new ConfigurationError(
                "SubaccountsService not configured. Pass it to constructor or call setSubaccountsService().",
            );
        }

        const identity = this.#accountSigner ?? this.#accountIdentity;
        const ownerAddress =
            params.ownerAddress ?? identity?.ownerAddress ?? identity?.accountAddress;
        if (!ownerAddress) {
            throw new ConfigurationError(
                "No root owner address available. Pass ownerAddress or configure an account signer.",
            );
        }

        const { label = "" } = params;
        const subaccounts =
            typeof this.#subaccounts === "function" ? await this.#subaccounts() : this.#subaccounts;
        const challenge = await subaccounts.createChallenge({
            ownerAddress,
            uri: resolveChallengeUri(params.uri ?? this.#challengeUri),
        });
        const accountSigner =
            typeof params.accountSigner === "function"
                ? await params.accountSigner(challenge)
                : params.accountSigner;
        this.#assertAccountSignerEnvironment(accountSigner);
        if (
            accountSigner.accountAddress.toLowerCase() !==
            challenge.smartAccountAddress.toLowerCase()
        ) {
            throw new ConfigurationError(
                `Subaccount signer address ${accountSigner.accountAddress} does not match the server-derived smart account ${challenge.smartAccountAddress}.`,
            );
        }
        const signature = await accountSigner.signMessage(challenge.message);

        const response = await subaccounts.create({
            label,
            smartAccountAddress: challenge.smartAccountAddress,
            message: challenge.message,
            signature,
            ...(params.idempotencyKey !== undefined && { idempotencyKey: params.idempotencyKey }),
        });

        return {
            subaccountId: response.subaccountId,
            smartAccountSaltNonce: response.smartAccountSaltNonce,
            revision: response.revision,
        };
    }

    /**
     * Returns the current account-signer auth state snapshot.
     */
    getState(): AuthState {
        const accountIdentity = this.#accountSigner ?? this.#accountIdentity;

        return {
            isAuthenticated: this.#isAuthenticated,
            accountAddress: accountIdentity?.accountAddress ?? null,
            ownerAddress: accountIdentity?.ownerAddress ?? null,
            mainAccountId: this.#mainAccountId,
            activeAccount: this.#getActiveAccount(),
        };
    }

    #getActiveAccount(): ActiveAccountInfo | null {
        if (!this.#activeAccountId || !this.#mainAccountId) return null;

        const isMain = this.#activeAccountId === this.#mainAccountId;
        if (isMain) {
            const accountIdentity = this.#accountSigner ?? this.#accountIdentity;
            const smartAccountAddress = accountIdentity?.accountAddress;
            return {
                accountId: this.#activeAccountId,
                isMain: true,
                mainAccountId: this.#mainAccountId,
                ...(smartAccountAddress !== undefined && { smartAccountAddress }),
            };
        }

        return {
            accountId: this.#activeAccountId,
            isMain: false,
            mainAccountId: this.#mainAccountId,
            ...(this.#activeAccountSmartAccountAddress !== undefined && {
                smartAccountAddress: this.#activeAccountSmartAccountAddress,
            }),
            ...(this.#activeAccountLabel !== undefined && {
                label: this.#activeAccountLabel,
            }),
        };
    }

    async #resolveAccountSigner(): Promise<AccountSigner | null> {
        if (this.#accountSigner) {
            this.#assertAccountSignerEnvironment(this.#accountSigner);
            return this.#accountSigner;
        }

        const resolved = await resolveAccountSigner(this.#accountSignerConfig);
        if (resolved) {
            this.#assertAccountSignerEnvironment(resolved);
        }
        return resolved;
    }

    #notifyStateChange(): void {
        this.events.emit("stateChange", this.getState());
    }

    #beginAuthOperation(): number {
        this.#authOperationGeneration += 1;
        return this.#authOperationGeneration;
    }

    #isCurrentAuthOperation(generation: number, token?: string | null): boolean {
        return (
            generation === this.#authOperationGeneration &&
            (token === undefined || this.#tokenStorage.get() === token)
        );
    }

    #assertCurrentLoginOperation(generation: number, token: string | null): void {
        if (!this.#isCurrentAuthOperation(generation, token)) {
            throw new DOMException("Authentication operation superseded", "AbortError");
        }
    }

    #loginResult(response: LoginWithWalletResponse): LoginResult {
        const expiresAt = response.expiresAt
            ? new Date(
                  Number(response.expiresAt.seconds) * 1000 +
                      (response.expiresAt.nanos ?? 0) / 1_000_000,
              )
            : new Date();
        return {
            accountId: response.accountId,
            username: response.username,
            expiresAt,
            session: response.session,
        };
    }

    #getEnvironmentBoundToken(): string | null {
        return this.#sessionStore.getEnvironmentBoundToken(this.#tokenStorage);
    }

    #getCurrentTokenStorageOptions(): AuthTokenStorageSetOptions {
        const token = this.#tokenStorage.get();
        if (!token) return { expiresAt: null, maxAgeSeconds: null };
        return createAuthTokenStorageSetOptions(token);
    }

    #resolveRefreshProvider(provider?: SessionData["provider"]): SessionData["provider"] {
        return (
            provider ?? this.#walletProvider ?? this.#getEnvironmentSession()?.provider ?? "other"
        );
    }

    #assertAccountSignerEnvironment(accountSigner: AccountSigner): void {
        assertAccountSigner(accountSigner);
        if (accountSigner.environmentFingerprint !== this.#environmentFingerprint) {
            throw new ConfigurationError(
                "Account signer environment does not match client environment.",
            );
        }
    }

    #identityFromSigner(accountSigner: AccountSigner): AccountIdentity {
        return {
            accountAddress: accountSigner.accountAddress,
            ownerAddress: accountSigner.ownerAddress,
        };
    }

    #getEnvironmentSession(): SessionData | null {
        return this.#sessionStore.get();
    }
}

function resolveChallengeUri(uri: string | undefined): string {
    const resolved = uri ?? (typeof location === "undefined" ? undefined : location.origin);
    if (!resolved)
        throw new ConfigurationError(
            "Wallet authentication requires a browser origin URI. Pass uri outside a browser.",
        );
    return resolved;
}
