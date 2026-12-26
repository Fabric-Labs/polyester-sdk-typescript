import { createClient, type Client } from "@connectrpc/connect";
import { parseSiweMessage } from "viem/siwe";
import * as Proto from "../../gen/auth/v1/auth_pb.js";
import * as v from "valibot";
import { ValidationError } from "../../shared/errors.js";
import { parse } from "../../shared/validation.js";
import { ProfileService } from "./profile/profile.js";
import { enumLabelSchema } from "../../shared/proto-enum-codec.js";
import { AccountScopeType } from "../../gen/auth/v1/account_scope_pb.js";
import {
    optionalPublicIdSchema,
    OptionalTimestampMsSchema,
    publicIdSchema,
    TimestampSchema,
} from "../../shared/schemas.js";
import {
    toConnectCallOptions,
    type PolyesterMutationOptions,
    type PolyesterRequestOptions,
} from "../../shared/request-options.js";
import { MfaSessionInfoSchema } from "../mfa/mfa.schemas.js";
import {
    EndSessionsInputSchema,
    ListSessionsInputSchema,
    SessionEndResponseSchema,
    SessionsPageSchema,
    type EndSessionsInput,
    type ListSessionsInput,
    type SessionEndAcknowledgement,
    type SessionsPage,
} from "./sessions.schemas.js";
import type { PolyesterRealtime } from "../../realtime/index.js";
import type { AuthAndPublicApiTransports } from "../../shared/transports.js";

import {
    WalletAddressSchema,
    WalletChallengeUriSchema,
    WalletChallengeMessageSchema,
} from "./wallet-challenge.schemas.js";

export const CreateWalletChallengeInputSchema = v.strictObject({
    smartAccountAddress: WalletAddressSchema,
    signerAddress: WalletAddressSchema,
    uri: WalletChallengeUriSchema,
});
export type CreateWalletChallengeInput = v.InferInput<typeof CreateWalletChallengeInputSchema>;

/** An EIP-191 EOA signature: 65 hexadecimal bytes, with an optional 0x prefix. */
const LoginEoaSignatureSchema = v.pipe(
    v.string(),
    v.regex(
        /^(?:0x)?[0-9a-fA-F]{130}$/,
        "Login signature must be a 65-byte hexadecimal EOA signature.",
    ),
);

export const LoginWithWalletInputSchema = v.strictObject({
    smartAccountAddress: WalletAddressSchema,
    message: WalletChallengeMessageSchema,
    signature: LoginEoaSignatureSchema,
    userAgent: v.optional(v.string(), ""),
    ip: v.optional(v.string(), ""),
    walletProvider: v.optional(v.string(), ""),
    /**
     * Stable per-install identifier the client stores, so the session list groups this
     * install's sessions as one device that `endSessions({ scope: "device" })` can end.
     */
    installationId: v.optional(v.string(), ""),
    /** Single-use code for creating an account when signup requires an invitation. */
    invitationCode: v.optional(v.string(), ""),
});

export type LoginWithWalletInput = v.InferInput<typeof LoginWithWalletInputSchema>;

// Inlined rather than imported from address-book, so a session-verifying core stays core + auth.
const API_KEY_SCOPE_LABELS = {
    [AccountScopeType.SCOPE_UNSPECIFIED]: "unspecified",
    [AccountScopeType.SCOPE_ROOT]: "root",
    [AccountScopeType.SCOPE_SUBACCOUNT]: "subaccount",
} as const;

const MeSchema = v.object({
    accountId: publicIdSchema("account"),
    apiKeyId: v.optional(v.string()),
    username: v.string(),
    /** Root smart-account EVM address (lowercase 0x hex); empty when not set, which a new account can briefly be. */
    rootSmartAccountAddress: v.optional(v.string(), ""),
    session: v.optional(MfaSessionInfoSchema),
    /** Scope of the API key that signed the request: `root`, `subaccount`, or `unspecified` for a session. */
    apiKeyScope: v.optional(enumLabelSchema(API_KEY_SCOPE_LABELS), 0),
    /** Sub-account a `subaccount` key is bound to; its private channels and account reads name this ID. */
    subaccountId: optionalPublicIdSchema("account"),
});

export type Me = v.InferOutput<typeof MeSchema>;

const LoginWithWalletResponseSchema = v.object({
    accessToken: v.string(),
    expiresAt: v.optional(TimestampSchema),
    accountId: publicIdSchema("account"),
    username: v.string(),
    session: v.optional(MfaSessionInfoSchema),
});

export type LoginWithWalletResponse = v.InferOutput<typeof LoginWithWalletResponseSchema>;

const WalletChallengeSchema = v.object({
    message: WalletChallengeMessageSchema,
    expiresAt: OptionalTimestampMsSchema,
});

export type WalletChallenge = v.InferOutput<typeof WalletChallengeSchema>;

/**
 * Handles wallet-based authentication, caller introspection, and authenticated profile operations.
 */
export class AuthService {
    #publicClient: Client<typeof Proto.AuthService>;
    #authClient: Client<typeof Proto.AuthService>;
    profile: ProfileService;

    constructor(transports: AuthAndPublicApiTransports, realtime: PolyesterRealtime) {
        this.#publicClient = createClient(Proto.AuthService, transports.publicApi);
        this.#authClient = createClient(Proto.AuthService, transports.authApi);
        this.profile = new ProfileService(transports, realtime);
    }

    /**
     * Returns the authenticated caller's account context, including account ID, optional API key ID, username, root smart-account address, and session assurance details from the presented token or API key.
     */
    async me(options?: PolyesterRequestOptions): Promise<Me> {
        const res = await this.#authClient.me({}, toConnectCallOptions(options));
        return parse(MeSchema, res);
    }

    /**
     * Records explicit consent to the current terms for the caller's root account.
     * Call only after the user consents. Requires an interactive JWT session;
     * API keys are not allowed. Repeated acceptance succeeds without changing
     * the first acceptance time. No MFA is required.
     */
    async acceptTerms(options?: PolyesterMutationOptions): Promise<void> {
        await this.#authClient.acceptTerms({}, toConnectCallOptions(options));
    }

    /**
     * Lists the caller's active sessions, grouped by device, for reviewing where the account
     * is signed in. Requires an interactive session. Rejects with `NotImplementedError` where
     * session management is off: hide session controls then.
     */
    async listSessions(
        input: ListSessionsInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<SessionsPage> {
        const res = await this.#authClient.listSessions(
            parse(ListSessionsInputSchema, input),
            toConnectCallOptions(options),
        );
        return parse(SessionsPageSchema, res);
    }

    /**
     * Ends the calling session on the server. Its credentials stop working; call `logout()`
     * to clear them locally. Needs no MFA. Rejects with `NotImplementedError` where session
     * management is off, and nothing is ended.
     */
    async signOut(options?: PolyesterMutationOptions): Promise<SessionEndAcknowledgement> {
        const res = await this.#authClient.signOut({}, toConnectCallOptions(options));
        return parse(SessionEndResponseSchema, res);
    }

    /**
     * Ends one session, one device's sessions, every other session, or every session.
     * API keys and connected apps are not affected. Needs a recent MFA check when the
     * account has a factor. When `currentSessionEnded` is true, discard this session's
     * credentials. Rejects with `NotImplementedError` where session management is off.
     */
    async endSessions(
        input: EndSessionsInput,
        options?: PolyesterMutationOptions,
    ): Promise<SessionEndAcknowledgement> {
        const res = await this.#authClient.endSessions(
            parse(EndSessionsInputSchema, input),
            toConnectCallOptions(options),
        );
        return parse(SessionEndResponseSchema, res);
    }

    /**
     * Requests a server-issued SIWE login message. Sign its exact UTF-8 bytes with
     * personal_sign; do not hash or reconstruct it. Expiry is epoch milliseconds.
     * The backend sets SIWE Chain ID to Ethereum mainnet (1) and binds the
     * Polyester chain in Resources. Do not send a chain ID or rewrite either binding.
     * Wallet adapters must select Ethereum mainnet before signing if required by the wallet.
     * Subaccount creation uses `subaccounts.createChallenge` instead.
     * Throws `ValidationError` when the message is not a sign-in to `uri` as `signerAddress`.
     */
    async createWalletChallenge(
        input: CreateWalletChallengeInput,
        options?: PolyesterRequestOptions,
    ): Promise<WalletChallenge> {
        const validated = parse(CreateWalletChallengeInputSchema, input);
        const challenge = parse(
            WalletChallengeSchema,
            await this.#publicClient.createWalletChallenge(
                { ...validated, purpose: Proto.WalletChallengePurpose.LOGIN },
                toConnectCallOptions(options),
            ),
        );
        assertSignInFor(challenge.message, validated);
        return challenge;
    }

    /**
     * Exchanges a signed SIWE message for an authenticated session token, account identity, and the token's session assurance details.
     */
    protected async loginWithWallet(
        input: LoginWithWalletInput,
        options?: PolyesterMutationOptions,
    ): Promise<LoginWithWalletResponse> {
        const validatedInput = parse(LoginWithWalletInputSchema, input);
        const res = await this.#publicClient.loginWithWallet(
            validatedInput,
            toConnectCallOptions(options),
        );
        return parse(LoginWithWalletResponseSchema, res);
    }
}

/**
 * Refuses a server-issued message that would sign the wallet in to another site or as
 * another address (EIP-4361 domain binding), so embedded signers never sign one. Expiry,
 * nonce and chain stay the server's to enforce: a skewed local clock must not block login.
 */
function assertSignInFor(message: string, { signerAddress, uri }: CreateWalletChallengeInput) {
    const siwe = parseSiweMessage(message);
    const { origin, protocol } = new URL(uri);
    if (
        siwe.address?.toLowerCase() !== signerAddress.toLowerCase() ||
        originOf(`${siwe.scheme ?? protocol.slice(0, -1)}://${siwe.domain}`) !== origin ||
        originOf(siwe.uri) !== origin
    ) {
        throw new ValidationError(
            `Wallet challenge is not a sign-in to ${origin} as ${signerAddress}; refusing to sign it.`,
        );
    }
}

/** Normalized origin (case, default port) of a URL, or undefined when it does not parse. */
function originOf(url: string | undefined): string | undefined {
    try {
        return url === undefined ? undefined : new URL(url).origin;
    } catch {
        return undefined;
    }
}
