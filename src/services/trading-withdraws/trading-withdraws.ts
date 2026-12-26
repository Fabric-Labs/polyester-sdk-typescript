import * as v from "valibot";
import {
    ConfigurationError,
    OutcomeUnknownError,
    RequestError,
    ValidationError,
    WithdrawDeadlineExpiredError,
} from "../../shared/errors.js";
import { create, toBinary } from "@bufbuild/protobuf";
import { createClient, type Client } from "@connectrpc/connect";
import type { Address, Hex } from "viem";
import { checksumEvmAddress, evmHexToBytes } from "../../utils/evm.js";
import type { ClientCatalog } from "../../catalogs/types.js";
import * as Proto from "../../gen/chain/withdraw/v1/withdraw_pb.js";
import { requireCanonicalPublicId } from "../../utils/public-id.js";
import { removeUndefined } from "../../utils/remove-undefined.js";
import {
    toConnectCallOptions,
    type PolyesterMutationOptions,
    type PolyesterRequestOptions,
} from "../../shared/request-options.js";
import {
    type SubaccountResolver,
    readyAccountCall,
    resolveAccountScopedInput,
} from "../subaccount-resolver.js";
import type { SdkScales } from "../../shared/decimal-surface.js";
import {
    signApiKeyEd25519Payload,
    type ApiKeyEd25519AuthProvider,
    type AuthApiTransports,
    type JwtAuthProvider,
} from "../../shared/transports.js";
import { parse } from "../../shared/validation.js";
import {
    createCreateTradingToFundingBatchInputSchema,
    CreateTradingToFundingBatchResultSchema,
    type CreateTradingToFundingBatchInput,
    type CreateTradingToFundingBatchResult,
    createCreateTradingWithdrawToExternalChainInputSchema,
    createCreateTradingWithdrawToFundingInputSchema,
    CreateTradingWithdrawResultSchema,
    CreateWalletTradingWithdrawResultSchema,
    GetWalletBalancesInputSchema,
    GetWalletBalancesResultSchema,
    ValidateWithdrawDestinationInputSchema,
    ValidateWithdrawDestinationResultSchema,
    renewTradingWithdrawPayload,
    type CreateTradingWithdrawResult,
    type CreateTradingWithdrawToExternalChainInput,
    type CreateTradingWithdrawToExternalChainRequest,
    type CreateTradingWithdrawToFundingInput,
    type CreateTradingWithdrawToFundingRequest,
    type GetWalletBalancesInput,
    type GetWalletBalancesResult,
    type TradingWithdrawIntentPayloadRequest,
    type ValidateWithdrawDestinationInput,
    type ValidateWithdrawDestinationResult,
} from "./trading-withdraws.schemas.js";
import { toU128 } from "../../utils/u128.js";
import {
    buildTradingToFundingBatchWalletMessage,
    buildTradingWithdrawWalletMessage,
} from "./wallet-message.js";

export type TradingWithdrawWalletSigner = {
    signerWallet: string;
    accountId: string;
    /**
     * Signs the UTF-8 message directly using EIP-191 personal_sign, without pre-hashing or switching chains.
     * For a viem account, use `(message) => account.signMessage({ message })`.
     */
    signMessage: (message: string) => Promise<Hex>;
};

export type TradingWithdrawSigningConfig = {
    chainId: number;
    tradingGatewayAddress: Address;
};

export type CreateTradingWithdrawToFundingServiceInput = CreateTradingWithdrawToFundingInput & {
    walletSigner?: TradingWithdrawWalletSigner;
};

export type CreateTradingWithdrawToExternalChainServiceInput =
    CreateTradingWithdrawToExternalChainInput & {
        walletSigner?: TradingWithdrawWalletSigner;
    };

export type CreateTradingToFundingBatchServiceInput = CreateTradingToFundingBatchInput & {
    walletSigner: TradingWithdrawWalletSigner;
};

/**
 * A signed batch. `submit` always sends the same signed request, so it can be repeated after
 * an MFA step-up, or, also past the `deadline`, whenever the outcome is not known: a timeout,
 * a `ServiceUnavailableError`, `RequestDeadlineExceededError`, `RateLimitError`,
 * `InternalServerError` or `OutcomeUnknownError`. The server then answers the first outcome
 * for the key. It never signs again; a refused batch is final for its key, so moving the funds
 * needs a new batch with a new `idempotencyKey`.
 */
export type PreparedTradingToFundingBatch = Readonly<{
    /** When the backend stops accepting a new submission of this batch. */
    deadline: Date;
    submit: (options?: PolyesterMutationOptions) => Promise<CreateTradingToFundingBatchResult>;
}>;

export type PreparedTradingWithdraw = Readonly<{
    /** When the backend stops accepting the currently signed request. */
    deadline: Date;
    /**
     * True once the deadline is less than a minute away. From then on `submit` signs again,
     * e.g. after a slow MFA step-up, unless an earlier submission may have been accepted.
     */
    isExpired: () => boolean;
    /**
     * Submits the payload and signature produced during preparation. Whenever the outcome is not
     * known (a timeout, a `ServiceUnavailableError`, `RequestDeadlineExceededError`,
     * `RateLimitError`, `InternalServerError`, or an `OutcomeUnknownError` other than
     * `WITHDRAWAL_UNRESOLVED`), call it again until it answers, also past the deadline: it sends
     * the identical request, which returns the withdrawal it started and never starts a second.
     * Never retry with a new idempotency key instead.
     *
     * When every earlier submission was refused, such as for a missing step-up, and the deadline
     * is near, it signs a fresh deadline and nonce with the same idempotency key. A
     * `WithdrawDeadlineExpiredError` means the key holds no withdrawal: the next call signs again.
     */
    submit: (options?: PolyesterMutationOptions) => Promise<CreateTradingWithdrawResult>;
}>;

type SignedTradingWithdraw = {
    payload: TradingWithdrawIntentPayloadRequest;
    send: (options?: PolyesterMutationOptions) => Promise<CreateTradingWithdrawResult>;
};

// Leaves room for the request to reach the backend and for modest clock skew.
const PREPARED_WITHDRAW_EXPIRY_MARGIN_MS = 60_000;

function deadlineMs(payload: TradingWithdrawIntentPayloadRequest): number {
    return Number(payload.deadlineTsSec) * 1000;
}

/** True when the server refused the submission; a response it cannot read is not a refusal. */
function isRefusal(error: unknown): boolean {
    return (
        error instanceof RequestError &&
        !(error instanceof OutcomeUnknownError) &&
        !v.isValiError(error.cause)
    );
}

function preparedWithdraw(
    signed: SignedTradingWithdraw,
    resign: (payload: TradingWithdrawIntentPayloadRequest) => Promise<SignedTradingWithdraw>,
): PreparedTradingWithdraw {
    let current = signed;
    // Submissions that may have started the withdraw. A new deadline under the same key is a
    // different request, refused with IDEMPOTENCY_CONFLICT even though the withdraw was accepted.
    const undecided = new Set<object>();
    const isExpired = () =>
        Date.now() >= deadlineMs(current.payload) - PREPARED_WITHDRAW_EXPIRY_MARGIN_MS;
    return {
        get deadline() {
            return new Date(deadlineMs(current.payload));
        },
        isExpired,
        submit: async (options) => {
            if (undecided.size === 0 && isExpired()) {
                current = await resign(renewTradingWithdrawPayload(current.payload));
            }
            const submission = {};
            undecided.add(submission);
            try {
                return await current.send(options);
            } catch (error) {
                if (error instanceof WithdrawDeadlineExpiredError) undecided.clear();
                else if (isRefusal(error)) undecided.delete(submission);
                throw error;
            }
        },
    };
}

type TradingWithdrawRequest =
    | CreateTradingWithdrawToFundingRequest
    | CreateTradingWithdrawToExternalChainRequest;

function walletSignatureBytes(signature: Hex): Uint8Array {
    if (!/^0x[0-9a-fA-F]{128}(?:00|01|1[bBcC])$/.test(signature)) {
        throw new ValidationError(
            "Trading withdraw wallet signature must be 65 bytes with recovery byte 0, 1, 27, or 28.",
        );
    }
    return evmHexToBytes(signature);
}

function resolveTradingWithdrawTargetAccountId(params: {
    subaccountId: bigint | undefined;
    rootAccountId: string;
}): bigint {
    if (params.subaccountId !== undefined) return params.subaccountId;
    return requireCanonicalPublicId("account", params.rootAccountId, "targetAccountId").value;
}

async function resolveTradingWithdrawSigningConfig(params: {
    fallback: TradingWithdrawSigningConfig;
    catalog?: ClientCatalog;
}): Promise<TradingWithdrawSigningConfig> {
    if (!params.catalog) return params.fallback;

    try {
        await params.catalog.ensureReady();
        const gateway = params.catalog.zipper.getContractByName("tradingGateway");
        const address = gateway?.address?.trim();
        if (!address?.startsWith("0x")) return params.fallback;

        return {
            chainId: params.fallback.chainId,
            tradingGatewayAddress: checksumEvmAddress(address),
        };
    } catch {
        return params.fallback;
    }
}

async function resolveWalletSignature(params: {
    signingConfig: TradingWithdrawSigningConfig;
    payload: TradingWithdrawIntentPayloadRequest;
    walletSigner: TradingWithdrawWalletSigner;
    targetAccountId: bigint;
}): Promise<{ signerWallet: string; payloadSignature: Uint8Array }> {
    const signerWallet = params.walletSigner.signerWallet.trim().toLowerCase();
    const accountId = requireCanonicalPublicId(
        "account",
        params.walletSigner.accountId,
        "accountId",
    ).value;
    const signature = await params.walletSigner.signMessage(
        buildTradingWithdrawWalletMessage({
            signingConfig: params.signingConfig,
            payload: params.payload,
            signerWallet,
            accountId,
            targetAccountId: params.targetAccountId,
        }),
    );
    return { signerWallet, payloadSignature: walletSignatureBytes(signature) };
}

/**
 * Creates durable Trading withdrawal intents, signed by the client's API key or a wallet (EIP-191).
 */
export class TradingWithdrawsService {
    #client: Client<typeof Proto.WithdrawService>;
    #resolver?: SubaccountResolver;
    #signingConfig: TradingWithdrawSigningConfig;
    #catalog?: ClientCatalog;
    #scales: SdkScales;
    #auth?: JwtAuthProvider | ApiKeyEd25519AuthProvider;
    #toFundingInputSchema: ReturnType<typeof createCreateTradingWithdrawToFundingInputSchema>;
    #toExternalChainInputSchema: ReturnType<
        typeof createCreateTradingWithdrawToExternalChainInputSchema
    >;
    #toFundingBatchInputSchema: ReturnType<typeof createCreateTradingToFundingBatchInputSchema>;

    constructor(
        transports: AuthApiTransports,
        resolver: SubaccountResolver | undefined,
        signingConfig: TradingWithdrawSigningConfig,
        scales: SdkScales,
        catalog?: ClientCatalog,
        auth?: JwtAuthProvider | ApiKeyEd25519AuthProvider,
    ) {
        this.#client = createClient(Proto.WithdrawService, transports.authApi);
        this.#auth = auth;
        this.#resolver = resolver;
        this.#signingConfig = signingConfig;
        this.#catalog = catalog;
        this.#scales = scales;
        this.#toFundingInputSchema = createCreateTradingWithdrawToFundingInputSchema(scales);
        this.#toExternalChainInputSchema =
            createCreateTradingWithdrawToExternalChainInputSchema(scales);
        this.#toFundingBatchInputSchema = createCreateTradingToFundingBatchInputSchema(scales);
    }

    /**
     * Reads the zTokens the account's smart account wallet holds on Polyester Chain, such as a
     * rejected withdrawal's refund (see the lifecycle step's `refundAddress`), which stays there
     * until moved. Balances that could not be read are listed in `unavailableAssets`, not
     * reported as zero. API keys need `read-balances`.
     */
    async getWalletBalances(
        input: GetWalletBalancesInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<GetWalletBalancesResult> {
        const request = parse(
            GetWalletBalancesInputSchema,
            resolveAccountScopedInput(input, this.#resolver),
        );
        const response = await this.#client.getWalletBalances(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return parse(GetWalletBalancesResultSchema, response);
    }

    /**
     * Checks whether an external-chain destination can receive a withdrawal without creating, signing, or reserving one. API keys need `read-withdraw-validation`.
     */
    async validateDestination(
        input: ValidateWithdrawDestinationInput,
        options?: PolyesterRequestOptions,
    ): Promise<ValidateWithdrawDestinationResult> {
        const request = parse(ValidateWithdrawDestinationInputSchema, input);
        const response = await this.#client.validateWithdrawDestination(
            request,
            toConnectCallOptions(options),
        );
        return parse(ValidateWithdrawDestinationResultSchema, response);
    }

    /**
     * Builds a Trading-to-Funding withdraw intent payload with asset id, decimal amount, destination address, five-minute deadline, nonce, and idempotency key. If a wallet signer is provided, it signs the canonical EIP-191 message and calls the wallet endpoint; otherwise the client's API key signs the payload for the API-key endpoint.
     *
     * The returned `intentId` means the withdrawal was accepted, not that it succeeded. When the
     * outcome is not known (see `PreparedTradingWithdraw.submit`), call it again with the same
     * `idempotencyKey`, never with a new one: `AlreadyExistsError` (`IDEMPOTENCY_CONFLICT`) then
     * means an earlier call may have been accepted. Use `prepareToFunding` to resend the identical
     * request and get its `intentId`. Only `WITHDRAWAL_NOT_ACCEPTED` and
     * `WITHDRAWAL_CAPACITY_EXCEEDED` ask for a new key.
     */
    async createToFunding(
        input: CreateTradingWithdrawToFundingServiceInput,
        options?: PolyesterMutationOptions,
    ): Promise<CreateTradingWithdrawResult> {
        const { prepared, timeoutMs } = await this.#prepareToFunding(input, options);
        return prepared.submit({ ...options, timeoutMs });
    }

    /**
     * Builds and signs a Trading-to-Funding withdrawal once so the exact request can be
     * resubmitted after backend-directed authorization such as MFA step-up.
     */
    async prepareToFunding(
        input: CreateTradingWithdrawToFundingServiceInput,
    ): Promise<PreparedTradingWithdraw> {
        return (await this.#prepareToFunding(input)).prepared;
    }

    async #prepareToFunding(
        input: CreateTradingWithdrawToFundingServiceInput,
        options?: PolyesterMutationOptions,
    ): Promise<{ prepared: PreparedTradingWithdraw; timeoutMs?: number }> {
        const { walletSigner, ...inputForValidation } = input;
        const { resolved: resolvedInput, callOptions } = await readyAccountCall(
            this.#scales,
            inputForValidation,
            this.#resolver,
            options,
        );
        const validated = parse(this.#toFundingInputSchema, resolvedInput);
        const prepared = await this.#prepareWithdraw(validated, walletSigner);
        return { prepared, timeoutMs: callOptions?.timeoutMs };
    }

    /**
     * Builds a Trading-to-external-chain withdraw intent payload with asset id, decimal gross amount, destination network, destination address, five-minute deadline, nonce, and idempotency key. If a wallet signer is provided, it signs the canonical EIP-191 message and calls the wallet endpoint; otherwise the client's API key signs the payload for the API-key endpoint. The result and retry rules are those of `createToFunding`; `prepareToExternalChain` can resend the identical request.
     */
    async createToExternalChain(
        input: CreateTradingWithdrawToExternalChainServiceInput,
        options?: PolyesterMutationOptions,
    ): Promise<CreateTradingWithdrawResult> {
        const { prepared, timeoutMs } = await this.#prepareToExternalChain(input, options);
        return prepared.submit({ ...options, timeoutMs });
    }

    /**
     * Builds and signs a Trading-to-external-chain withdrawal once so the exact request can
     * be resubmitted after backend-directed authorization such as MFA step-up.
     */
    async prepareToExternalChain(
        input: CreateTradingWithdrawToExternalChainServiceInput,
    ): Promise<PreparedTradingWithdraw> {
        return (await this.#prepareToExternalChain(input)).prepared;
    }

    async #prepareToExternalChain(
        input: CreateTradingWithdrawToExternalChainServiceInput,
        options?: PolyesterMutationOptions,
    ): Promise<{ prepared: PreparedTradingWithdraw; timeoutMs?: number }> {
        const { walletSigner, ...inputForValidation } = input;
        const { resolved: resolvedInput, callOptions } = await readyAccountCall(
            this.#scales,
            inputForValidation,
            this.#resolver,
            options,
        );
        const validated = parse(this.#toExternalChainInputSchema, resolvedInput);
        const prepared = await this.#prepareWithdraw(validated, walletSigner);
        return { prepared, timeoutMs: callOptions?.timeoutMs };
    }

    /**
     * Moves up to 100 amounts from one Trading account to Funding accounts with one wallet
     * signature and one MFA check. All legs are accepted or none, and an accepted batch is paid
     * as one or refunded in full. When every leg goes to the caller's own accounts, an
     * MFA-elevated session is enough; any other leg needs a fresh `stepUpToken`. Wallet signers
     * only. Use `prepareToFundingBatch` to resend the identical batch when its outcome is not known.
     */
    async createToFundingBatch(
        input: CreateTradingToFundingBatchServiceInput,
        options?: PolyesterMutationOptions,
    ): Promise<CreateTradingToFundingBatchResult> {
        const { prepared, timeoutMs } = await this.#prepareToFundingBatch(input, options);
        return prepared.submit({ ...options, timeoutMs });
    }

    /**
     * Builds and signs a Trading-to-Funding batch once, so the exact request can be resubmitted
     * after an MFA step-up or a transient failure.
     */
    async prepareToFundingBatch(
        input: CreateTradingToFundingBatchServiceInput,
    ): Promise<PreparedTradingToFundingBatch> {
        return (await this.#prepareToFundingBatch(input)).prepared;
    }

    async #prepareToFundingBatch(
        input: CreateTradingToFundingBatchServiceInput,
        options?: PolyesterMutationOptions,
    ): Promise<{ prepared: PreparedTradingToFundingBatch; timeoutMs?: number }> {
        const { walletSigner, ...inputForValidation } = input;
        const { resolved: resolvedInput, callOptions } = await readyAccountCall(
            this.#scales,
            inputForValidation,
            this.#resolver,
            options,
        );
        const validated = parse(this.#toFundingBatchInputSchema, resolvedInput);
        const signingConfig = await resolveTradingWithdrawSigningConfig({
            fallback: this.#signingConfig,
            catalog: this.#catalog,
        });
        const signerWallet = walletSigner.signerWallet.trim().toLowerCase();
        const signature = await walletSigner.signMessage(
            buildTradingToFundingBatchWalletMessage({
                signingConfig,
                signerWallet,
                accountId: requireCanonicalPublicId("account", walletSigner.accountId, "accountId")
                    .value,
                targetAccountId: resolveTradingWithdrawTargetAccountId({
                    subaccountId: validated.subaccountId,
                    rootAccountId: walletSigner.accountId,
                }),
                deadlineTsSec: validated.deadlineTsSec,
                nonce: validated.nonce,
                idempotencyKey: validated.idempotencyKey,
                legs: validated.legs,
            }),
        );
        const request = removeUndefined({
            legs: validated.legs.map((leg) => ({
                assetId: leg.assetId,
                amountE18: toU128(leg.amountE18),
                destinationAddress: leg.destinationAddress,
            })),
            subaccountId: validated.subaccountId,
            deadlineTsSec: validated.deadlineTsSec,
            nonce: toU128(validated.nonce),
            idempotencyKey: validated.idempotencyKey,
            signerWallet,
            payloadSignature: walletSignatureBytes(signature),
        });
        const prepared: PreparedTradingToFundingBatch = {
            deadline: new Date(Number(validated.deadlineTsSec) * 1000),
            submit: async (options) => {
                const response = await this.#client.createWalletTradingToFundingBatch(
                    request,
                    toConnectCallOptions(options),
                );
                return parse(CreateTradingToFundingBatchResultSchema, response);
            },
        };
        return { prepared, timeoutMs: callOptions?.timeoutMs };
    }

    async #prepareWithdraw(
        validated: TradingWithdrawRequest,
        walletSigner: TradingWithdrawWalletSigner | undefined,
    ): Promise<PreparedTradingWithdraw> {
        if (walletSigner) {
            const signingConfig = await resolveTradingWithdrawSigningConfig({
                fallback: this.#signingConfig,
                catalog: this.#catalog,
            });
            const targetAccountId = resolveTradingWithdrawTargetAccountId({
                subaccountId: validated.subaccountId,
                rootAccountId: walletSigner.accountId,
            });
            const sign = async (
                payload: TradingWithdrawIntentPayloadRequest,
            ): Promise<SignedTradingWithdraw> => {
                const walletSignature = await resolveWalletSignature({
                    signingConfig,
                    payload,
                    walletSigner,
                    targetAccountId,
                });
                const request = removeUndefined({
                    payload,
                    subaccountId: validated.subaccountId,
                    signerWallet: walletSignature.signerWallet,
                    payloadSignature: walletSignature.payloadSignature,
                });
                return {
                    payload,
                    send: async (options) => {
                        const response = await this.#client.createWalletTradingWithdraw(
                            request,
                            toConnectCallOptions(options),
                        );
                        return parse(CreateWalletTradingWithdrawResultSchema, response);
                    },
                };
            };
            return preparedWithdraw(await sign(validated.payload), sign);
        }

        const auth = this.#auth;
        if (auth?.kind !== "api-key-ed25519") {
            throw new ConfigurationError(
                "Trading withdraw requires a wallet signer or API-key auth.",
            );
        }
        // CreateTradingWithdrawRequest has no subaccount field: the API key decides the account.
        if (validated.subaccountId !== undefined) {
            throw new ValidationError(
                'API-key trading withdraws cannot target a subaccount. Use `account: "main"` or a wallet signer.',
            );
        }
        const sign = async (
            payload: TradingWithdrawIntentPayloadRequest,
        ): Promise<SignedTradingWithdraw> => {
            // The backend verifies the signature over the payload's protobuf encoding.
            const payloadSignature = await signApiKeyEd25519Payload(
                auth,
                toBinary(
                    Proto.TradingWithdrawIntentPayloadSchema,
                    create(Proto.TradingWithdrawIntentPayloadSchema, payload),
                ),
            );
            return {
                payload,
                send: async (options) => {
                    const response = await this.#client.createTradingWithdraw(
                        { payload, payloadSignature },
                        toConnectCallOptions(options),
                    );
                    return parse(CreateTradingWithdrawResultSchema, response);
                },
            };
        };
        return preparedWithdraw(await sign(validated.payload), sign);
    }
}
