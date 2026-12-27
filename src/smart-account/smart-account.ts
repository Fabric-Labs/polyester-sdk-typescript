import type {
    Address,
    Hex,
    HttpTransport,
    HttpTransportConfig,
    LocalAccount,
    PublicClient,
} from "viem";
import {
    BaseError,
    createPublicClient,
    hexToNumber,
    http,
    HttpRequestError,
    RpcRequestError,
    size,
    slice,
    TimeoutError,
    withTimeout,
} from "viem";
import type { EstimateUserOperationGasParameters, UserOperation } from "viem/account-abstraction";
import {
    estimateUserOperationGas,
    getUserOperationHash,
    prepareUserOperation,
} from "viem/account-abstraction";
import { createSmartAccountClient } from "permissionless";
import { getUserOperationStatus } from "permissionless/actions/pimlico";
import { toSafeSmartAccount } from "permissionless/accounts";
import { createPimlicoClient } from "permissionless/clients/pimlico";
import type { PolyesterEnvironment } from "../environment.js";
import { predictSafeAddress } from "../account-signer/predict-safe-address.js";
import {
    UserOperationAlreadyKnownError,
    UserOperationNotExecutedError,
    UserOperationSendTimeoutError,
} from "../shared/errors.js";

export type SafeSmartAccountInstance = Awaited<ReturnType<typeof toSafeSmartAccount>>;
export type PolyesterSmartAccountClient = ReturnType<typeof buildPolyesterSmartAccountClient>;

const smartAccountEnvironmentFingerprints = new WeakMap<SafeSmartAccountInstance, string>();
const smartAccountClientPrimers = new WeakMap<object, () => Promise<unknown>>();
const smartAccountClientCacheResets = new WeakMap<object, () => void>();
const smartAccountClients = new WeakMap<
    SafeSmartAccountInstance,
    Map<string, PolyesterSmartAccountClient>
>();
const USER_OPERATION_GAS_PRICE_TTL_MS = 60_000;
const USER_OPERATION_GAS_BUFFER_BPS = 2_000n;
const USER_OPERATION_MIN_GAS_BUFFER = 50_000n;
const USER_OPERATION_RECEIPT_POLLING_INTERVAL_MS = 250;
/**
 * Bundler request deadline. viem's 10s default is shorter than
 * `eth_sendUserOperation` takes under load, and viem never retries that
 * method, so a slow but successful send would surface as a timeout.
 */
const BUNDLER_REQUEST_TIMEOUT_MS = 30_000;
/**
 * While the bundler reports `not_found`, the chain is checked for a receipt
 * on every Nth poll (once per second at the default interval). `not_found` is
 * not definitive — a bundler restart forgets ops whose bundle is still
 * pending — so polling continues until the deadline.
 */
const NOT_FOUND_RECEIPT_CHECK_EVERY = 4;

/**
 * viem's `http`, except that the errors it throws name `url` by its origin only: hosted RPC
 * providers put their key in the path or query, and viem prints the whole URL in every error.
 */
function endpointTransport(url: string, config?: HttpTransportConfig): HttpTransport {
    const transport = http(url, config);
    return (parameters) => {
        const instance = transport(parameters);
        return {
            ...instance,
            request: (async (args, options) => {
                try {
                    return await instance.request(args, options);
                } catch (error) {
                    hideEndpointSecrets(error, url);
                    throw error;
                }
            }) as typeof instance.request,
        };
    };
}

/** Rewrites every text of the error and its causes in place, so classes and `cause` stay intact. */
function hideEndpointSecrets(error: unknown, url: string): void {
    const { pathname, search } = new URL(url);
    const userInfo = /^https?:\/\/([^/?#]*@)/u.exec(url)?.[1] ?? "";
    // Not only within the URL: a gateway's own page can quote the path on its own.
    const secrets = [userInfo, `${pathname}${search}`].filter((part) => part.length > 1);
    const hide = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(hide);
        if (typeof value !== "string") return value;
        return secrets.reduce((text, secret) => text.replaceAll(secret, ""), value);
    };
    let current = error;
    for (let depth = 0; depth < 10 && current instanceof Error; depth++) {
        for (const key of new Set([...Object.getOwnPropertyNames(current), "stack"])) {
            const value: unknown = Reflect.get(current, key);
            if (typeof value === "string" || Array.isArray(value)) {
                Reflect.set(current, key, hide(value));
            }
        }
        current = current.cause;
    }
}

export interface CreateSmartAccountParams {
    environment: PolyesterEnvironment;
    owner: LocalAccount;
    saltNonce?: bigint;
    publicClient?: PublicClient;
}

export interface PredictPolyesterSmartAccountAddressParams {
    environment: PolyesterEnvironment;
    ownerAddress: Address;
    saltNonce?: bigint;
}

export function predictPolyesterSmartAccountAddress({
    environment,
    ownerAddress,
    saltNonce = 0n,
}: PredictPolyesterSmartAccountAddressParams): Address {
    const {
        safeProxyFactoryAddress,
        safeSingletonAddress,
        safeModuleSetupAddress,
        safe4337ModuleAddress,
        multiSendAddress,
    } = environment.accountAbstraction.safe;

    return predictSafeAddress({
        owners: [ownerAddress],
        saltNonce,
        safeProxyFactoryAddress,
        safeSingletonAddress,
        safeModuleSetupAddress,
        safe4337ModuleAddress,
        multiSendAddress,
    });
}

/**
 * Creates a Polyester smart account instance.
 */
export async function createPolyesterSmartAccount({
    environment,
    owner,
    saltNonce,
    publicClient,
}: CreateSmartAccountParams): Promise<SafeSmartAccountInstance> {
    const client =
        publicClient ??
        createPublicClient({
            chain: environment.chain,
            transport: endpointTransport(environment.rpcUrl),
        });

    if (client.chain?.id && client.chain.id !== environment.chain.id) {
        throw new Error("Smart account public client chain does not match environment.");
    }

    const account = await toSafeSmartAccount({
        client,
        owners: [owner],
        saltNonce,
        entryPoint: environment.accountAbstraction.entryPoint,
        ...environment.accountAbstraction.safe,
    });
    smartAccountEnvironmentFingerprints.set(account, environment.fingerprint);
    return account;
}

export interface PolyesterSmartAccountClientOptions {
    /** How long a fetched gas price is reused, in milliseconds. Defaults to 60s. */
    gasPriceCacheTtlMs?: number;
    /** How often to poll for UserOperation inclusion, in milliseconds. Defaults to 250ms. */
    pollingIntervalMs?: number;
}

/**
 * Creates a viem client bound to a Polyester smart account. Memoized per
 * (account, environment, options): repeat calls return the same client, so
 * the gas price cache and warmed connections survive across submissions.
 */
export function createPolyesterSmartAccountClient(
    account: SafeSmartAccountInstance,
    params: {
        environment: PolyesterEnvironment;
        options?: PolyesterSmartAccountClientOptions;
    },
) {
    const { environment, options } = params;
    const accountEnvironmentFingerprint = smartAccountEnvironmentFingerprints.get(account);
    if (
        accountEnvironmentFingerprint &&
        accountEnvironmentFingerprint !== environment.fingerprint
    ) {
        throw new Error("Smart account environment does not match client environment.");
    }
    let clients = smartAccountClients.get(account);
    if (!clients) smartAccountClients.set(account, (clients = new Map()));
    const key = JSON.stringify([
        environment.fingerprint,
        options?.gasPriceCacheTtlMs ?? USER_OPERATION_GAS_PRICE_TTL_MS,
        options?.pollingIntervalMs ?? USER_OPERATION_RECEIPT_POLLING_INTERVAL_MS,
    ]);
    let client = clients.get(key);
    if (!client) {
        client = buildPolyesterSmartAccountClient(account, environment, options);
        clients.set(key, client);
    }
    return client;
}

function buildPolyesterSmartAccountClient(
    account: SafeSmartAccountInstance,
    environment: PolyesterEnvironment,
    options: PolyesterSmartAccountClientOptions | undefined,
) {
    const {
        gasPriceCacheTtlMs = USER_OPERATION_GAS_PRICE_TTL_MS,
        pollingIntervalMs = USER_OPERATION_RECEIPT_POLLING_INTERVAL_MS,
    } = options ?? {};

    const paymaster = createPimlicoClient({
        chain: environment.chain,
        transport: endpointTransport(environment.accountAbstraction.paymasterUrl),
        entryPoint: environment.accountAbstraction.entryPoint,
    });

    const gasPrice = cachedForTtl(() => paymaster.getUserOperationGasPrice(), gasPriceCacheTtlMs);
    const getGasPrice = gasPrice.get;

    const client = createSmartAccountClient({
        account,
        chain: environment.chain,
        paymaster: {
            getPaymasterStubData: (parameters) => paymaster.getPaymasterStubData(parameters),
            getPaymasterData: (parameters) => paymaster.getPaymasterData(parameters),
        },
        bundlerTransport: endpointTransport(environment.accountAbstraction.bundlerUrl, {
            timeout: BUNDLER_REQUEST_TIMEOUT_MS,
        }),
        pollingInterval: pollingIntervalMs,
        userOperation: {
            estimateFeesPerGas: async () => (await getGasPrice()).fast,
            // Single prepare pass: viem resolves gas estimation via
            // `getAction(client, estimateUserOperationGas, ...)`, so handing
            // `prepareUserOperation` a client whose estimate action buffers the
            // result makes the buffered limits flow into getPaymasterData
            // before signing — the sponsorship signature commits to them.
            prepareUserOperation: (prepareClient, prepareParameters) => {
                const bufferingClient = {
                    ...prepareClient,
                    estimateUserOperationGas: async (
                        estimateParameters: EstimateUserOperationGasParameters,
                    ) =>
                        bufferPolyesterUserOperationGas(
                            await estimateUserOperationGas(prepareClient, estimateParameters),
                        ),
                };
                return prepareUserOperation(
                    bufferingClient as typeof prepareClient,
                    prepareParameters as Parameters<typeof prepareUserOperation>[1],
                );
            },
        },
    });
    smartAccountClientPrimers.set(client, () => Promise.allSettled([getGasPrice()]));
    smartAccountClientCacheResets.set(client, () => {
        gasPrice.clear();
    });
    return client;
}

/** Memoizes a promise-returning fetch for `ttlMs`; a rejected fetch is not cached. */
function cachedForTtl<T>(
    fetch: () => Promise<T>,
    ttlMs: number,
): { get: () => Promise<T>; clear: () => void } {
    let cached: { fetchedAt: number; result: Promise<T> } | undefined;
    return {
        get: () => {
            if (!cached || Date.now() - cached.fetchedAt >= ttlMs) {
                const entry = { fetchedAt: Date.now(), result: fetch() };
                cached = entry;
                entry.result.catch(() => {
                    if (cached === entry) cached = undefined;
                });
            }
            return cached.result;
        },
        clear: () => {
            cached = undefined;
        },
    };
}

function addUserOperationGasBuffer(gas: bigint): bigint {
    const percentBuffer = (gas * USER_OPERATION_GAS_BUFFER_BPS) / 10_000n;
    return (
        gas +
        (percentBuffer > USER_OPERATION_MIN_GAS_BUFFER
            ? percentBuffer
            : USER_OPERATION_MIN_GAS_BUFFER)
    );
}

/**
 * Pads account and paymaster gas limits (+20%, 50k floor) before getPaymasterData.
 */
function bufferPolyesterUserOperationGas<
    T extends {
        callGasLimit?: bigint;
        preVerificationGas?: bigint;
        verificationGasLimit?: bigint;
        paymasterPostOpGasLimit?: bigint;
        paymasterVerificationGasLimit?: bigint;
    },
>(gas: T): T {
    return {
        ...gas,
        ...(typeof gas.callGasLimit === "bigint"
            ? { callGasLimit: addUserOperationGasBuffer(gas.callGasLimit) }
            : {}),
        ...(typeof gas.preVerificationGas === "bigint"
            ? { preVerificationGas: addUserOperationGasBuffer(gas.preVerificationGas) }
            : {}),
        ...(typeof gas.verificationGasLimit === "bigint"
            ? { verificationGasLimit: addUserOperationGasBuffer(gas.verificationGasLimit) }
            : {}),
        ...(typeof gas.paymasterPostOpGasLimit === "bigint"
            ? { paymasterPostOpGasLimit: addUserOperationGasBuffer(gas.paymasterPostOpGasLimit) }
            : {}),
        ...(typeof gas.paymasterVerificationGasLimit === "bigint"
            ? {
                  paymasterVerificationGasLimit: addUserOperationGasBuffer(
                      gas.paymasterVerificationGasLimit,
                  ),
              }
            : {}),
    };
}

/**
 * Warms the network path for an upcoming submission: primes the gas-price
 * cache and opens connections to the RPC endpoint. Never
 * throws; the nonce is intentionally not cached — fetching it here is
 * connection warm-up only.
 */
export async function warmPolyesterSmartAccountClient(
    client: PolyesterSmartAccountClient,
): Promise<void> {
    await Promise.allSettled([
        smartAccountClientPrimers.get(client)?.(),
        client.account.getNonce(),
        client.account.isDeployed(),
    ]);
}

export type PolyesterUserOperationPhase = "prepare" | "sign" | "send" | "receipt";

/** A signed UserOperation that has not been sent yet. */
export interface SignedPolyesterUserOperation {
    /** The hash the operation has once sent; wait on it to learn the result. */
    userOpHash: Hex;
    /**
     * The operation's nonce. At most one operation with it ever executes, so sending again with
     * the same `nonce` cannot pay twice.
     */
    nonce: bigint;
    /**
     * The last time the operation can execute, in Unix seconds and by the chain's block
     * timestamps: the earlier of the account's limit and the paymaster's. Undefined when neither
     * sets one, or when the paymaster is not Polyester's and its limit cannot be read.
     */
    validUntil: number | undefined;
}

export interface SendPolyesterUserOperationOptions {
    /**
     * Fires once per submission, immediately before the wallet is asked to
     * sign the fully prepared operation — the prepare→sign boundary.
     */
    onWalletSignatureRequested?: () => void;
    /**
     * Runs once the operation is signed and is awaited before it is sent, so an app can store it
     * and still find out what happened if the tab closes during the send. If it throws, nothing is
     * sent and its error reaches the caller. Not called when the wallet declines to sign.
     */
    onSigned?: (signed: SignedPolyesterUserOperation) => void | Promise<void>;
    /**
     * Reports how long each submission phase took. `prepare` covers nonce,
     * fees and sponsorship; `sign` the wallet signature; `send`
     * `eth_sendUserOperation`. Pass the same callback to
     * {@link waitForPolyesterUserOperationReceipt} to get `receipt`.
     */
    onPhase?: (phase: PolyesterUserOperationPhase, ms: number) => void;
}

export async function sendPolyesterUserOperation(
    client: PolyesterSmartAccountClient,
    parameters: Parameters<PolyesterSmartAccountClient["sendUserOperation"]>[0],
    options: SendPolyesterUserOperationOptions = {},
): Promise<Awaited<ReturnType<PolyesterSmartAccountClient["sendUserOperation"]>>> {
    const { onWalletSignatureRequested, onSigned, onPhase } = options;
    const account =
        (parameters as { account?: SafeSmartAccountInstance }).account ?? client.account;
    let phaseStartedAt = Date.now();
    const endPhase = (phase: PolyesterUserOperationPhase) => {
        const now = Date.now();
        reportPhase(onPhase, phase, now - phaseStartedAt);
        phaseStartedAt = now;
    };
    // The hash is deterministic: known once signed, before the bundler has answered.
    const hashOf = (userOperation: UserOperation) =>
        getUserOperationHash({
            chainId: client.chain.id,
            entryPointAddress: account.entryPoint.address,
            entryPointVersion: account.entryPoint.version,
            userOperation,
        });
    // Set once the operation goes out: every failure before that is certain to have sent nothing.
    let signedUserOperation: UserOperation | undefined;
    try {
        const hash = await client.sendUserOperation({
            ...parameters,
            account: {
                ...account,
                signUserOperation: async (
                    userOperation: Parameters<SafeSmartAccountInstance["signUserOperation"]>[0],
                ) => {
                    endPhase("prepare");
                    onWalletSignatureRequested?.();
                    const signature = await account.signUserOperation(userOperation);
                    endPhase("sign");
                    if (onSigned) {
                        await onSigned({
                            userOpHash: hashOf(userOperation as UserOperation),
                            nonce: userOperation.nonce,
                            validUntil: earliestValidUntil(signature, userOperation.paymasterData),
                        });
                        phaseStartedAt = Date.now();
                    }
                    signedUserOperation = userOperation as UserOperation;
                    return signature;
                },
            },
        } as Parameters<PolyesterSmartAccountClient["sendUserOperation"]>[0]);
        endPhase("send");
        return hash;
    } catch (error) {
        const userOperation = signedUserOperation;
        if (!userOperation) throw error;
        // In the cases below the caller can wait on the hash rather than sign a second operation.
        const userOpHash = () => hashOf(userOperation);
        // "Already known": this exact operation is already in the bundler's
        // mempool (e.g. a replayed send).
        if (isAlreadyKnownError(error)) {
            const hash = userOpHash();
            throw new UserOperationAlreadyKnownError(
                `UserOperation ${hash} is already pending.`,
                hash,
                { cause: error },
            );
        }
        // A timeout leaves the outcome unknown: the bundler may have accepted
        // the operation after the deadline. It says nothing about the gas price.
        if (isTimeoutError(error)) {
            const hash = userOpHash();
            throw new UserOperationSendTimeoutError(
                `Sending UserOperation ${hash} timed out; it may still be pending.`,
                hash,
                { cause: error },
            );
        }
        // a gateway 5xx/408 or lost reply after signing also leaves the outcome unknown.
        const uncertainHttpError = getUncertainSendHttpError(error);
        if (uncertainHttpError !== null) {
            const hash = userOpHash();
            const statusText =
                uncertainHttpError.status !== undefined
                    ? ` (HTTP ${uncertainHttpError.status})`
                    : "";
            throw new UserOperationSendTimeoutError(
                `Sending UserOperation ${hash} ended with an uncertain response${statusText}; it may still be pending.`,
                hash,
                { cause: error, status: uncertainHttpError.status },
            );
        }
        // Only a failure after signing (i.e. from `eth_sendUserOperation`) can
        // mean the bundler rejected the cached gas price. Earlier
        // failures — a canceled wallet prompt above all — keep the cache so
        // the retry stays cheap.
        smartAccountClientCacheResets.get(client)?.();
        throw error;
    }
}

// Polyester's paymaster in sponsoring mode: mode (1 byte, its lowest bit a bundler flag),
// validUntil (6), validAfter (6), signature (65).
const SPONSOR_PAYMASTER_DATA_BYTES = 78;

/**
 * The earlier `validUntil` of the Safe signature (validAfter, then validUntil, 6 bytes each) and
 * the paymaster data, in Unix seconds. ERC-4337 writes "no limit" as 0.
 */
function earliestValidUntil(signature: Hex, paymasterData: Hex | undefined): number | undefined {
    const limits = [hexToNumber(slice(signature, 6, 12))];
    if (
        paymasterData &&
        size(paymasterData) === SPONSOR_PAYMASTER_DATA_BYTES &&
        hexToNumber(slice(paymasterData, 0, 1)) >> 1 === 0
    ) {
        limits.push(hexToNumber(slice(paymasterData, 1, 7)));
    }
    const set = limits.filter((limit) => limit > 0);
    return set.length > 0 ? Math.min(...set) : undefined;
}

function isAlreadyKnownError(error: unknown): boolean {
    return (
        error instanceof BaseError &&
        error.walk((cause) => /\balready known\b/iu.test((cause as BaseError).details ?? "")) !==
            null
    );
}

function isTimeoutError(error: unknown): boolean {
    return (
        error instanceof BaseError && error.walk((cause) => cause instanceof TimeoutError) !== null
    );
}

function getUncertainSendHttpError(error: unknown): HttpRequestError | null {
    if (!(error instanceof BaseError)) return null;
    // a JSON-RPC error response means the bundler answered with a structured refusal.
    if (error.walk((cause) => cause instanceof RpcRequestError) !== null) return null;
    const httpError = error.walk(
        (cause) => cause instanceof HttpRequestError,
    ) as HttpRequestError | null;
    if (httpError === null) return null;
    if (httpError.status === undefined || httpError.status === 408 || httpError.status >= 500) {
        return httpError;
    }
    return null;
}

/** Observers must never affect the result: a throwing `onPhase` is swallowed. */
function reportPhase(
    onPhase: SendPolyesterUserOperationOptions["onPhase"],
    phase: PolyesterUserOperationPhase,
    ms: number,
): void {
    try {
        onPhase?.(phase, ms);
    } catch {
        // ignore
    }
}

export interface WaitForPolyesterUserOperationReceiptOptions {
    /** Overall deadline in milliseconds. Defaults to viem's 120s. */
    timeoutMs?: number;
    /** Receives `("receipt", ms)` once the receipt is available. */
    onPhase?: SendPolyesterUserOperationOptions["onPhase"];
}

/**
 * Waits for a UserOperation to land. Polls the bundler's cheap
 * `pimlico_getUserOperationStatus` at the client's polling interval, checking
 * immediately, and only fetches the receipt once the bundler reports it has
 * been mined. Status lives in bundler memory, so `not_found` (e.g. after a
 * bundler restart) also checks the chain for a receipt until the deadline.
 * `timeoutMs` bounds every request, not just the gaps between them.
 */
export async function waitForPolyesterUserOperationReceipt(
    client: PolyesterSmartAccountClient,
    hash: `0x${string}`,
    options: WaitForPolyesterUserOperationReceiptOptions = {},
): Promise<Awaited<ReturnType<PolyesterSmartAccountClient["waitForUserOperationReceipt"]>>> {
    const { timeoutMs = 120_000, onPhase } = options;
    const startedAt = Date.now();
    const deadline = startedAt + timeoutMs;
    const timedOut = () => new Error(`Timed out waiting for UserOperation ${hash}.`);
    const untilDeadline = <T>(fn: () => Promise<T>): Promise<T> => {
        const timeout = deadline - Date.now();
        if (timeout <= 0) return Promise.reject(timedOut());
        return withTimeout(fn, { timeout, errorInstance: timedOut() });
    };
    const statusClient = client as unknown as Parameters<typeof getUserOperationStatus>[0];

    let consecutiveNotFound = 0;
    for (;;) {
        const { status } = await untilDeadline(() =>
            getUserOperationStatus(statusClient, { hash }),
        );
        if (status === "included" || status === "reverted") {
            const receipt = await untilDeadline(() =>
                client.waitForUserOperationReceipt({ hash, timeout: deadline - Date.now() }),
            );
            reportPhase(onPhase, "receipt", Date.now() - startedAt);
            return receipt;
        }
        if (status === "failed") {
            throw new UserOperationNotExecutedError(
                `UserOperation ${hash} was bundled but the bundle transaction reverted; it was not executed.`,
                hash,
                "failed",
            );
        }
        if (status === "rejected") {
            // Re-simulation failures are often fee-too-low: drop cached prices.
            smartAccountClientCacheResets.get(client)?.();
            throw new UserOperationNotExecutedError(
                `UserOperation ${hash} was rejected by the bundler; it was not executed.`,
                hash,
                "rejected",
            );
        }
        if (status === "not_found") {
            if (consecutiveNotFound++ % NOT_FOUND_RECEIPT_CHECK_EVERY === 0) {
                const receipt = await untilDeadline(() =>
                    client.getUserOperationReceipt({ hash }),
                ).catch((error: Error) => {
                    if (error.name === "UserOperationReceiptNotFoundError") return undefined;
                    throw error;
                });
                if (receipt) {
                    reportPhase(onPhase, "receipt", Date.now() - startedAt);
                    return receipt;
                }
            }
        } else {
            consecutiveNotFound = 0;
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw timedOut();
        await new Promise((resolve) =>
            setTimeout(resolve, Math.min(client.pollingInterval, remaining)),
        );
    }
}
