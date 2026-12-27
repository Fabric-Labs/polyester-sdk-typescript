/// <reference types="node" />
import { inspect } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
    concat,
    encodeAbiParameters,
    encodePacked,
    numberToHex,
    slice,
    TimeoutError,
    toFunctionSelector,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { formatUserOperation, getUserOperationHash } from "viem/account-abstraction";
import { createPolyesterEnvironment } from "../environment.js";
import {
    OutcomeUnknownError,
    UserOperationAlreadyKnownError,
    UserOperationNotExecutedError,
    UserOperationSendTimeoutError,
} from "../shared/errors.js";
import {
    createPolyesterSmartAccount,
    createPolyesterSmartAccountClient,
    sendPolyesterUserOperation,
    type SignedPolyesterUserOperation,
    waitForPolyesterUserOperationReceipt,
    warmPolyesterSmartAccountClient,
} from "./smart-account.js";

const GET_NONCE_SELECTOR = toFunctionSelector(
    "function getNonce(address, uint192) view returns (uint256)",
);
const PROXY_CREATION_CODE_SELECTOR = toFunctionSelector(
    "function proxyCreationCode() pure returns (bytes)",
);
const PAYMASTER_ADDRESS = "0x2222222222222222222222222222222222222222";
const USER_OPERATION_HASH = `0x${"11".repeat(32)}` as const;

const requests: { method: string; params: readonly Record<string, string>[] }[] = [];
let failGasPrice = false;
let failSend = false;
/** Set to answer with Polyester's sponsoring paymaster data instead of a placeholder. */
let sponsorValidUntil: number | undefined;
let sponsorMode = 1;
let sendAlreadyKnown = false;
let rejectUrlsWith: ((requested: string) => Error | Response | undefined) | undefined;
let sendTimesOut = false;
let sendHttpFailure:
    | { kind: "status"; status: number; body?: string; contentType?: string }
    | { kind: "network" }
    | undefined;
let statusDelayMs = 0;
let statusQueue: string[] = [];
let receiptQueue: (object | null)[] = [];
// Bundler estimate, then the +20% / 50k-floor buffer the client applies.
const ESTIMATED_GAS = {
    callGasLimit: numberToHex(16_323n),
    preVerificationGas: numberToHex(61_806n),
    verificationGasLimit: numberToHex(440_164n),
    paymasterVerificationGasLimit: numberToHex(40_262n),
    paymasterPostOpGasLimit: numberToHex(1n),
};
const BUFFERED_ACCOUNT_GAS = {
    callGasLimit: numberToHex(66_323n),
    preVerificationGas: numberToHex(111_806n),
    verificationGasLimit: numberToHex(528_196n),
};
// The live paymaster sets its own paymaster limits regardless of input.
const FINAL_PAYMASTER_GAS = {
    paymasterVerificationGasLimit: numberToHex(50_000n),
    paymasterPostOpGasLimit: numberToHex(100_000n),
};

function rpcResult(method: string, params: readonly Record<string, string>[]): unknown {
    switch (method) {
        case "eth_chainId":
            return numberToHex(31_337);
        case "eth_call": {
            const data = params[0]?.data ?? "0x";
            if (data.startsWith(PROXY_CREATION_CODE_SELECTOR)) {
                return encodeAbiParameters([{ type: "bytes" }], ["0x60806040"]);
            }
            if (data.startsWith(GET_NONCE_SELECTOR)) return numberToHex(7n, { size: 32 });
            throw new Error(`unexpected eth_call: ${data}`);
        }
        case "eth_getCode":
            return "0x6080";
        case "pimlico_getUserOperationGasPrice": {
            if (failGasPrice) throw new Error("gas price unavailable");
            const fee = {
                maxFeePerGas: numberToHex(1_000_000_000n),
                maxPriorityFeePerGas: numberToHex(1_000_000_000n),
            };
            return { slow: fee, standard: fee, fast: fee };
        }
        case "pm_getPaymasterStubData": {
            const op = params[0] ?? {};
            return {
                paymaster: PAYMASTER_ADDRESS,
                paymasterData: `0xstub${(op.nonce ?? "0x0").slice(2)}${(op.callData ?? "0x").slice(2, 10)}`,
                paymasterVerificationGasLimit: numberToHex(50_000n),
                paymasterPostOpGasLimit: numberToHex(100_000n),
                isFinal: false,
            };
        }
        case "eth_estimateUserOperationGas":
            return ESTIMATED_GAS;
        case "pm_getPaymasterData": {
            // Mirrors the live paymaster: account limits are honored as sent,
            // paymaster limits are replaced.
            const op = params[0] ?? {};
            return {
                callGasLimit: op.callGasLimit,
                preVerificationGas: op.preVerificationGas,
                verificationGasLimit: op.verificationGasLimit,
                ...FINAL_PAYMASTER_GAS,
                paymaster: PAYMASTER_ADDRESS,
                paymasterData:
                    sponsorValidUntil !== undefined
                        ? encodePacked(
                              ["uint8", "uint48", "uint48", "bytes"],
                              [sponsorMode, sponsorValidUntil, 0, `0x${"5c".repeat(65)}`],
                          )
                        : `0xdata${(op.nonce ?? "0x0").slice(2)}${(op.callData ?? "0x").slice(2, 10)}`,
            };
        }
        case "eth_sendUserOperation":
            if (failSend) throw new Error("maxFeePerGas too low");
            return USER_OPERATION_HASH;
        case "pimlico_getUserOperationStatus":
            return { status: statusQueue.shift() ?? "included", transactionHash: null };
        case "eth_getUserOperationReceipt":
            return receiptQueue.length > 0 ? receiptQueue.shift() : { success: true, logs: [] };
        default:
            throw new Error(`unexpected method: ${method}`);
    }
}

beforeAll(() => {
    // Stub HTTP transport: answers every JSON-RPC POST viem/permissionless make.
    vi.stubGlobal("fetch", async (requested: unknown, init?: { body?: string }) => {
        const rejected = rejectUrlsWith?.(String(requested));
        if (rejected instanceof Error) throw rejected;
        if (rejected) return rejected;
        const {
            id,
            method,
            params = [],
        } = JSON.parse(init?.body ?? "{}") as {
            id: number;
            method: string;
            params?: Record<string, string>[];
        };
        requests.push({ method, params });
        if (method === "pimlico_getUserOperationStatus" && statusDelayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, statusDelayMs));
        }
        let payload: unknown;
        if (method === "eth_sendUserOperation" && sendTimesOut) {
            // What viem's http transport throws once the request deadline passes.
            throw new TimeoutError({ body: { method }, url: "https://bundler.test" });
        }
        if (method === "eth_sendUserOperation" && sendHttpFailure) {
            if (sendHttpFailure.kind === "network") {
                throw new TypeError("fetch failed: socket hang up");
            }
            return new Response(sendHttpFailure.body ?? "<html>504 Gateway Timeout</html>", {
                status: sendHttpFailure.status,
                headers: sendHttpFailure.contentType
                    ? { "content-type": sendHttpFailure.contentType }
                    : { "content-type": "text/html" },
            });
        }
        if (method === "eth_sendUserOperation" && sendAlreadyKnown) {
            // What the bundler answers when this exact UserOperation is already pending.
            return new Response(
                JSON.stringify({
                    jsonrpc: "2.0",
                    id,
                    error: { code: -32602, message: "Already known" },
                }),
                { headers: { "content-type": "application/json" } },
            );
        }
        try {
            payload = { jsonrpc: "2.0", id, result: rpcResult(method, params) };
        } catch (error) {
            payload = { jsonrpc: "2.0", id, error: { code: -32601, message: String(error) } };
        }
        return new Response(JSON.stringify(payload), {
            headers: { "content-type": "application/json" },
        });
    });
});

afterAll(() => {
    vi.unstubAllGlobals();
});

const url = "http://127.0.0.1:1";
const environment = createPolyesterEnvironment({
    name: "smart-account-test",
    apiUrl: url,
    websocketUrl: "ws://127.0.0.1:1",
    rpcUrl: `${url}/rpc`,
    chain: {
        id: 31_337,
        name: "Test Chain",
        nativeCurrency: { decimals: 18, name: "Test", symbol: "TST" },
        rpcUrls: { default: { http: [`${url}/rpc`] } },
    },
    accountAbstraction: {
        bundlerUrl: `${url}/bundler`,
        paymasterUrl: `${url}/paymaster`,
        entryPoint: {
            address: "0x59a4B77766509c4507D79eFF8089474eC3daC174",
            version: "0.7",
        },
        safe: {
            version: "1.4.1",
            safeModuleSetupAddress: "0x80791683D9C079A37Debc67EaDdbFcBC6f0FF2bB",
            safe4337ModuleAddress: "0x0713FF3d4c1b4f177833a372b1e3cb977540EA11",
            safeProxyFactoryAddress: "0xF8F0F649Dd3bFa9095206691E9fb2356c26216dE",
            safeSingletonAddress: "0x92abEa238FEA8908c397cE65366ea9278f0AeC7A",
            multiSendAddress: "0x70C8a8CcB45a8E2589B0f019374fc923dA34E4c7",
        },
    },
    contracts: {
        tradingGatewayAddress: "0xD3fecf5D39131e23b6B0f872cA0a21c8A5a30932",
    },
});

async function setup() {
    const owner = privateKeyToAccount(`0x${"00".repeat(31)}01`);
    const account = await createPolyesterSmartAccount({ environment, owner });
    const client = createPolyesterSmartAccountClient(account, { environment });
    requests.length = 0;
    statusQueue = [];
    receiptQueue = [];
    statusDelayMs = 0;
    return { account, client };
}

const byMethod = (method: string) => requests.filter((request) => request.method === method);
const nonceReads = () =>
    requests.filter(
        (request) =>
            request.method === "eth_call" &&
            (request.params[0]?.data ?? "").startsWith(GET_NONCE_SELECTOR),
    );
const sendParameters = {
    calls: [{ to: "0x1111111111111111111111111111111111111111", data: "0x" }],
} as never;

describe("sendPolyesterUserOperation", () => {
    it("buffers account gas and preserves stub paymaster limits for getPaymasterData with the real UserOp", async () => {
        const { client } = await setup();

        await expect(sendPolyesterUserOperation(client, sendParameters)).resolves.toBe(
            USER_OPERATION_HASH,
        );

        expect(byMethod("pm_getPaymasterStubData")).toHaveLength(1);
        expect(byMethod("eth_estimateUserOperationGas")).toHaveLength(1);
        expect(byMethod("pm_sponsorUserOperation")).toHaveLength(0);
        expect(byMethod("pm_getPaymasterData")).toHaveLength(1);
        expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(1);
        expect(byMethod("eth_sendUserOperation")).toHaveLength(1);
        expect(nonceReads()).toHaveLength(1);

        const stub = byMethod("pm_getPaymasterStubData")[0]?.params[0];
        expect(BigInt(stub!.nonce!)).not.toBe(0n);
        expect(stub?.callData).not.toBe("0x");
        const dataRequest = byMethod("pm_getPaymasterData")[0]?.params[0];
        // Viem preserves the stub's paymaster limits over the buffered estimate.
        expect(dataRequest).toMatchObject({
            ...BUFFERED_ACCOUNT_GAS,
            paymasterVerificationGasLimit: numberToHex(50_000n),
            paymasterPostOpGasLimit: numberToHex(100_000n),
        });
        expect(dataRequest?.maxFeePerGas).toBe(numberToHex(1_000_000_000n));
        expect(dataRequest?.signature?.length).toBeGreaterThan(2);
        expect(Object.keys(dataRequest ?? {})).not.toContain("calls");
        expect(Object.keys(dataRequest ?? {})).not.toContain("chainId");

        const signedOperation = byMethod("eth_sendUserOperation")[0]?.params[0];
        expect(signedOperation).toMatchObject({
            ...BUFFERED_ACCOUNT_GAS,
            ...FINAL_PAYMASTER_GAS,
            paymasterData: `0xdata${dataRequest!.nonce!.slice(2)}${dataRequest!.callData!.slice(2, 10)}`,
        });
        expect(signedOperation?.signature?.length).toBeGreaterThan(2);
    });

    it("clears the cached gas price when a submission fails, so a retry refetches it", async () => {
        const { client } = await setup();
        await sendPolyesterUserOperation(client, sendParameters);
        expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(1);

        failSend = true;
        try {
            await expect(sendPolyesterUserOperation(client, sendParameters)).rejects.toThrow();
        } finally {
            failSend = false;
        }
        // Still cached during the failed attempt itself.
        expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(1);

        await sendPolyesterUserOperation(client, sendParameters);
        expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(2);
        expect(byMethod("pm_getPaymasterStubData")).toHaveLength(3);
    });

    it("throws the computed hash when the bundler already knows the UserOperation", async () => {
        const { client } = await setup();
        await sendPolyesterUserOperation(client, sendParameters);

        sendAlreadyKnown = true;
        let error: unknown;
        try {
            error = await sendPolyesterUserOperation(client, sendParameters).catch((e) => e);
        } finally {
            sendAlreadyKnown = false;
        }

        const sent = byMethod("eth_sendUserOperation")[1]?.params[0];
        expect(error).toBeInstanceOf(UserOperationAlreadyKnownError);
        expect((error as UserOperationAlreadyKnownError).userOpHash).toBe(
            getUserOperationHash({
                chainId: environment.chain.id,
                entryPointAddress: environment.accountAbstraction.entryPoint.address,
                entryPointVersion: "0.7",
                userOperation: formatUserOperation(sent as never),
            }),
        );
        // Not a fee rejection: the gas-price cache survives.
        expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(1);
    });

    it("throws the computed hash when sending a signed UserOperation times out", async () => {
        const { client } = await setup();
        await sendPolyesterUserOperation(client, sendParameters);

        sendTimesOut = true;
        let error: unknown;
        try {
            error = await sendPolyesterUserOperation(client, sendParameters).catch((e) => e);
        } finally {
            sendTimesOut = false;
        }

        const sent = byMethod("eth_sendUserOperation")[1]?.params[0];
        expect(error).toBeInstanceOf(UserOperationSendTimeoutError);
        expect(error).toBeInstanceOf(OutcomeUnknownError);
        expect((error as UserOperationSendTimeoutError).retryable).toBe(false);
        expect((error as UserOperationSendTimeoutError).userOpHash).toBe(
            getUserOperationHash({
                chainId: environment.chain.id,
                entryPointAddress: environment.accountAbstraction.entryPoint.address,
                entryPointVersion: "0.7",
                userOperation: formatUserOperation(sent as never),
            }),
        );
        // Not a fee rejection: the gas-price cache survives.
        expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(1);
    });

    it.each([
        ["gateway 504", { kind: "status", status: 504 } as const, 504],
        ["gateway 502", { kind: "status", status: 502 } as const, 502],
        ["gateway 503", { kind: "status", status: 503 } as const, 503],
        ["non-JSON-RPC 500", { kind: "status", status: 500, body: "Internal Error" } as const, 500],
        ["request timeout 408", { kind: "status", status: 408 } as const, 408],
        ["dropped connection", { kind: "network" } as const, undefined],
    ])(
        "throws UserOperationSendTimeoutError (OutcomeUnknownError) with userOpHash on %s after signing",
        async (_label, failure, expectedStatus) => {
            const { client } = await setup();
            await sendPolyesterUserOperation(client, sendParameters);

            sendHttpFailure = failure;
            let error: unknown;
            try {
                error = await sendPolyesterUserOperation(client, sendParameters).catch((e) => e);
            } finally {
                sendHttpFailure = undefined;
            }

            const sent = byMethod("eth_sendUserOperation")[1]?.params[0];
            expect(error).toBeInstanceOf(UserOperationSendTimeoutError);
            expect(error).toBeInstanceOf(OutcomeUnknownError);
            expect((error as UserOperationSendTimeoutError).retryable).toBe(false);
            expect((error as UserOperationSendTimeoutError).status).toBe(expectedStatus);
            expect((error as UserOperationSendTimeoutError).userOpHash).toBe(
                getUserOperationHash({
                    chainId: environment.chain.id,
                    entryPointAddress: environment.accountAbstraction.entryPoint.address,
                    entryPointVersion: "0.7",
                    userOperation: formatUserOperation(sent as never),
                }),
            );
            // uncertain response says nothing about the gas price, so the cache survives
            expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(1);
        },
    );

    it("keeps a structured JSON-RPC error on HTTP 500 as a refusal and clears the gas-price cache", async () => {
        const { client } = await setup();
        await sendPolyesterUserOperation(client, sendParameters);

        sendHttpFailure = {
            kind: "status",
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                error: { code: -32602, message: "AA25 invalid account nonce" },
            }),
        };
        let error: unknown;
        try {
            error = await sendPolyesterUserOperation(client, sendParameters).catch((e) => e);
        } finally {
            sendHttpFailure = undefined;
        }

        expect(error).not.toBeInstanceOf(UserOperationSendTimeoutError);
        expect(error).not.toBeInstanceOf(OutcomeUnknownError);

        await sendPolyesterUserOperation(client, sendParameters);
        // cache was cleared after the structured refusal
        expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(2);
    });

    it("keeps the gas-price cache when the wallet prompt is canceled before signing", async () => {
        const { account, client } = await setup();
        await warmPolyesterSmartAccountClient(client);
        account.signUserOperation = (() =>
            Promise.reject(new Error("user rejected"))) as typeof account.signUserOperation;

        await expect(sendPolyesterUserOperation(client, sendParameters)).rejects.toThrow(
            /user rejected/,
        );
        await warmPolyesterSmartAccountClient(client);
        expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(1);
        expect(byMethod("pm_getPaymasterStubData")).toHaveLength(1);
    });

    it("still returns the hash when an onPhase observer throws", async () => {
        const { client } = await setup();
        await expect(
            sendPolyesterUserOperation(client, sendParameters, {
                onPhase: () => {
                    throw new Error("telemetry down");
                },
            }),
        ).resolves.toBe(USER_OPERATION_HASH);
        expect(byMethod("eth_sendUserOperation")).toHaveLength(1);
    });

    it("fetches a stub with each submission's nonce and calldata", async () => {
        const { client } = await setup();
        await warmPolyesterSmartAccountClient(client);
        expect(byMethod("pm_getPaymasterStubData")).toHaveLength(0);
        await sendPolyesterUserOperation(client, sendParameters);
        await sendPolyesterUserOperation(client, {
            nonce: 8n,
            calls: [{ to: PAYMASTER_ADDRESS, data: "0x1234" }],
        });
        const stubs = byMethod("pm_getPaymasterStubData");
        const estimates = byMethod("eth_estimateUserOperationGas");
        const sends = byMethod("eth_sendUserOperation");
        expect(stubs).toHaveLength(2);
        expect(estimates).toHaveLength(2);
        expect(byMethod("pm_getPaymasterData")).toHaveLength(2);
        expect(byMethod("pm_sponsorUserOperation")).toHaveLength(0);
        expect(stubs[0]?.params[0]?.nonce).toBe(numberToHex(7n));
        expect(stubs[1]?.params[0]?.nonce).toBe(numberToHex(8n));
        expect(stubs[0]?.params[0]?.callData).not.toBe(stubs[1]?.params[0]?.callData);
        for (const [index, request] of stubs.entries()) {
            const stub = request.params[0]!;
            expect(stub).toMatchObject({
                nonce: sends[index]?.params[0]?.nonce,
                callData: sends[index]?.params[0]?.callData,
            });
            expect(estimates[index]?.params[0]?.paymasterData).toBe(
                `0xstub${stub.nonce!.slice(2)}${stub.callData!.slice(2, 10)}`,
            );
        }
    });

    it("does not estimate against a synthetic nonce=0 empty-calldata stub", async () => {
        const { client } = await setup();
        await sendPolyesterUserOperation(client, sendParameters);
        const stub = byMethod("pm_getPaymasterStubData")[0]?.params[0];
        expect(BigInt(stub!.nonce!)).not.toBe(0n);
        expect(stub?.callData).not.toBe("0x");
        expect(BigInt(stub!.maxFeePerGas!)).not.toBe(0n);
        expect(byMethod("pm_sponsorUserOperation")).toHaveLength(0);
        expect(byMethod("pm_getPaymasterData")).toHaveLength(1);
        const data = byMethod("pm_getPaymasterData")[0]?.params[0];
        const sendOp = byMethod("eth_sendUserOperation")[0]?.params[0];
        expect(sendOp?.paymasterData).toBe(
            `0xdata${data!.nonce!.slice(2)}${data!.callData!.slice(2, 10)}`,
        );
        expect(sendOp?.paymasterData?.startsWith("0xdata")).toBe(true);
    });

    it("fires onWalletSignatureRequested once, after all prep and before signing", async () => {
        const { account, client } = await setup();
        const originalSign = account.signUserOperation;
        account.signUserOperation = ((userOperation) => {
            requests.push({ method: "signUserOperation", params: [] });
            return originalSign(userOperation);
        }) as typeof account.signUserOperation;

        await sendPolyesterUserOperation(client, sendParameters, {
            onWalletSignatureRequested: () =>
                requests.push({ method: "onWalletSignatureRequested", params: [] }),
        });

        expect(byMethod("onWalletSignatureRequested")).toHaveLength(1);
        const order = requests.map((request) => request.method);
        const callbackIndex = order.indexOf("onWalletSignatureRequested");
        for (const method of [
            "eth_call",
            "eth_getCode",
            "pimlico_getUserOperationGasPrice",
            "pm_getPaymasterStubData",
            "eth_estimateUserOperationGas",
            "pm_getPaymasterData",
        ]) {
            expect(order.lastIndexOf(method), method).toBeLessThan(callbackIndex);
        }
        expect(order[callbackIndex + 1]).toBe("signUserOperation");
        expect(order.indexOf("eth_sendUserOperation")).toBeGreaterThan(callbackIndex);
    });

    it("reports prepare, sign and send phase durations in order", async () => {
        const { account, client } = await setup();
        const originalSign = account.signUserOperation;
        account.signUserOperation = (async (userOperation) => {
            await new Promise((resolve) => setTimeout(resolve, 20));
            return originalSign(userOperation);
        }) as typeof account.signUserOperation;
        const phases: [string, number][] = [];

        await sendPolyesterUserOperation(client, sendParameters, {
            onPhase: (phase, ms) => phases.push([phase, ms]),
        });

        expect(phases.map(([phase]) => phase)).toEqual(["prepare", "sign", "send"]);
        for (const [, ms] of phases) expect(ms).toBeGreaterThanOrEqual(0);
        expect(phases[1]?.[1]).toBeGreaterThanOrEqual(15);
    });
});

describe("sendPolyesterUserOperation onSigned", () => {
    const VALID_UNTIL = 1_798_382_400;

    beforeEach(() => {
        sponsorValidUntil = VALID_UNTIL;
        sponsorMode = 1;
    });
    afterEach(() => {
        sponsorValidUntil = undefined;
        sendHttpFailure = undefined;
    });

    it("is awaited with the hash, nonce and last valid time before the operation is sent", async () => {
        const { client } = await setup();
        const signed: SignedPolyesterUserOperation[] = [];
        let sentWhileWaiting: number | undefined;

        await sendPolyesterUserOperation(client, sendParameters, {
            onSigned: async (operation) => {
                await new Promise((resolve) => setTimeout(resolve, 5));
                sentWhileWaiting = byMethod("eth_sendUserOperation").length;
                signed.push(operation);
            },
        });

        expect(sentWhileWaiting).toBe(0);
        const sent = byMethod("eth_sendUserOperation");
        expect(sent).toHaveLength(1);
        expect(signed).toEqual([
            {
                userOpHash: getUserOperationHash({
                    chainId: environment.chain.id,
                    entryPointAddress: environment.accountAbstraction.entryPoint.address,
                    entryPointVersion: "0.7",
                    userOperation: formatUserOperation(sent[0]?.params[0] as never),
                }),
                nonce: 7n,
                validUntil: VALID_UNTIL,
            },
        ]);
    });

    it.each([
        ["the account's when it ends first", VALID_UNTIL - 60, 1, VALID_UNTIL - 60],
        ["the paymaster's when it ends first", VALID_UNTIL + 60, 1, VALID_UNTIL],
        [
            "the account's when the paymaster's data has another format",
            VALID_UNTIL + 60,
            2,
            VALID_UNTIL + 60,
        ],
        ["none when the account sets none and the paymaster's cannot be read", 0, 2, undefined],
    ])("reports %s", async (_case, accountValidUntil, mode, expected) => {
        const { account, client } = await setup();
        sponsorMode = mode;
        const sign = account.signUserOperation;
        account.signUserOperation = async (parameters) => {
            const signature = await sign(parameters);
            return concat([
                slice(signature, 0, 6),
                numberToHex(accountValidUntil, { size: 6 }),
                slice(signature, 12),
            ]);
        };
        const onSigned = vi.fn();

        await sendPolyesterUserOperation(client, sendParameters, { onSigned });

        expect(onSigned.mock.calls[0]?.[0].validUntil).toBe(expected);
    });

    it.each([
        ["an ordinary error", new Error("storage is full")],
        [
            "a request timeout of its own",
            new TimeoutError({ body: {}, url: "https://storage.test" }),
        ],
    ])("sends nothing and rethrows when it throws %s", async (_case, failure) => {
        const { client } = await setup();

        await expect(
            sendPolyesterUserOperation(client, sendParameters, {
                onSigned: () => Promise.reject(failure),
            }),
        ).rejects.toBe(failure);

        expect(byMethod("eth_sendUserOperation")).toHaveLength(0);
    });

    it("is not called when the wallet declines to sign", async () => {
        const { account, client } = await setup();
        account.signUserOperation = () => Promise.reject(new Error("user rejected"));
        const onSigned = vi.fn();

        await expect(
            sendPolyesterUserOperation(client, sendParameters, { onSigned }),
        ).rejects.toThrow(/user rejected/);

        expect(onSigned).not.toHaveBeenCalled();
        expect(byMethod("eth_sendUserOperation")).toHaveLength(0);
    });

    it("reports the hash that a lost answer carries too", async () => {
        const { client } = await setup();
        sendHttpFailure = { kind: "network" };
        const onSigned = vi.fn();

        const error = await sendPolyesterUserOperation(client, sendParameters, { onSigned }).catch(
            (e: unknown) => e,
        );

        expect(error).toBeInstanceOf(UserOperationSendTimeoutError);
        expect((error as UserOperationSendTimeoutError).userOpHash).toBe(
            onSigned.mock.calls[0]?.[0].userOpHash,
        );
    });
});

describe("endpoint credentials in errors", () => {
    const KEY = "SECRETKEY_abc123XYZ";
    const owner = privateKeyToAccount(`0x${"00".repeat(31)}01`);

    /** Everything a log or error reporter prints of an error: its texts, and those of its causes. */
    function printed(error: unknown): string {
        const parts: unknown[] = [];
        for (let e = error; e instanceof Error; e = e.cause) {
            parts.push(String(e), e.message, e.stack, inspect(e, { depth: 10 }), { ...e });
        }
        return parts.map((part) => (typeof part === "string" ? part : inspect(part))).join("\n");
    }
    const withUrls = (rpcUrl: string, bundlerUrl = rpcUrl, paymasterUrl = rpcUrl) =>
        createPolyesterEnvironment({
            ...environment,
            rpcUrl,
            accountAbstraction: { ...environment.accountAbstraction, bundlerUrl, paymasterUrl },
        });

    afterEach(() => {
        rejectUrlsWith = undefined;
        sendHttpFailure = undefined;
    });

    it.each([
        ["path", `${url}/v2/${KEY}`],
        ["query", `${url}/v2?apikey=${KEY}`],
        ["query without a path", `${url}/?apikey=${KEY}`],
        ["user info", `http://user:${KEY}@127.0.0.1:1/v2`],
    ])(
        "keeps a key in the rpcUrl's %s out of createPolyesterSmartAccount's error",
        async (_where, rpcUrl) => {
            for (const failure of [
                (requested: string) => new TypeError(`Failed to fetch ${requested}`),
                (requested: string) =>
                    new Response(`Cannot POST ${requested.slice(url.length)}`, { status: 404 }),
                () =>
                    new Response(`{"error":{"code":-32000,"message":"refused"}}`, { status: 401 }),
            ]) {
                rejectUrlsWith = failure;
                const error = await createPolyesterSmartAccount({
                    environment: withUrls(rpcUrl),
                    owner,
                }).catch((e: unknown) => e);

                expect(error).toBeInstanceOf(Error);
                expect(printed(error)).not.toContain(KEY);
                expect(printed(error)).toContain(url);
            }
        },
    );

    it("keeps the bundler's and paymaster's keys out of sendPolyesterUserOperation's errors", async () => {
        const keyed = withUrls(`${url}/rpc`, `${url}/bundler/${KEY}`, `${url}/paymaster?k=${KEY}`);
        const account = await createPolyesterSmartAccount({ environment: keyed, owner });
        const client = createPolyesterSmartAccountClient(account, { environment: keyed });

        sendHttpFailure = { kind: "status", status: 504 };
        const sendError = await sendPolyesterUserOperation(client, sendParameters).catch(
            (e: unknown) => e,
        );
        expect(sendError).toBeInstanceOf(UserOperationSendTimeoutError);
        expect(printed(sendError)).not.toContain(KEY);

        rejectUrlsWith = (requested) =>
            requested.includes("/paymaster") ? new TypeError("Failed to fetch") : undefined;
        const paymasterError = await sendPolyesterUserOperation(client, sendParameters).catch(
            (e: unknown) => e,
        );
        expect(paymasterError).toBeInstanceOf(Error);
        expect(printed(paymasterError)).not.toContain(KEY);
        expect(printed(paymasterError)).toContain(url);
    });
});

describe("waitForPolyesterUserOperationReceipt", () => {
    it("checks status immediately and only fetches the receipt once included", async () => {
        const { client } = await setup();
        statusQueue = ["not_submitted", "submitted", "included"];
        const phases: [string, number][] = [];

        vi.useFakeTimers();
        try {
            const pending = waitForPolyesterUserOperationReceipt(client, USER_OPERATION_HASH, {
                onPhase: (phase, ms) => phases.push([phase, ms]),
            });
            // First status check happens before any timer fires.
            await vi.advanceTimersByTimeAsync(0);
            expect(byMethod("pimlico_getUserOperationStatus")).toHaveLength(1);
            await vi.advanceTimersByTimeAsync(249);
            expect(byMethod("pimlico_getUserOperationStatus")).toHaveLength(1);
            await vi.advanceTimersByTimeAsync(1);
            expect(byMethod("pimlico_getUserOperationStatus")).toHaveLength(2);
            expect(byMethod("eth_getUserOperationReceipt")).toHaveLength(0);
            await vi.advanceTimersByTimeAsync(250);
            expect(byMethod("pimlico_getUserOperationStatus")).toHaveLength(3);

            const receipt = await pending;
            expect(receipt).toMatchObject({ success: true });
            expect(byMethod("eth_getUserOperationReceipt")).toHaveLength(1);
            expect(phases).toEqual([["receipt", 500]]);
        } finally {
            vi.useRealTimers();
        }
    });

    it("fails fast on `failed`: the bundle reverted, so no receipt will exist", async () => {
        const { client } = await setup();
        statusQueue = ["failed"];
        await expect(
            waitForPolyesterUserOperationReceipt(client, USER_OPERATION_HASH),
        ).rejects.toThrow(
            expect.objectContaining({
                constructor: UserOperationNotExecutedError,
                userOpHash: USER_OPERATION_HASH,
                bundlerStatus: "failed",
            }),
        );
        expect(byMethod("eth_getUserOperationReceipt")).toHaveLength(0);
    });

    it("keeps polling an unknown operation until the deadline, checking the chain once a second", async () => {
        const { client } = await setup();
        statusQueue = Array.from({ length: 30 }, () => "not_found");
        // Receipt appears on the 6th chain check, i.e. the 21st poll.
        receiptQueue = [null, null, null, null, null, { success: true, logs: [] }];

        vi.useFakeTimers();
        try {
            const pending = waitForPolyesterUserOperationReceipt(client, USER_OPERATION_HASH);
            await vi.advanceTimersByTimeAsync(250 * 20);
            expect(await pending).toMatchObject({ success: true });
            expect(byMethod("pimlico_getUserOperationStatus")).toHaveLength(21);
            expect(byMethod("eth_getUserOperationReceipt")).toHaveLength(6);
        } finally {
            vi.useRealTimers();
        }
    });

    it("times out an operation the bundler never learns about", async () => {
        const { client } = await setup();
        statusQueue = Array.from({ length: 30 }, () => "not_found");
        receiptQueue = Array.from({ length: 30 }, () => null);

        vi.useFakeTimers();
        try {
            const pending = waitForPolyesterUserOperationReceipt(client, USER_OPERATION_HASH, {
                timeoutMs: 2_000,
            });
            const assertion = expect(pending).rejects.toThrow(/Timed out/);
            await vi.advanceTimersByTimeAsync(2_500);
            await assertion;
            // Polls at 0, 250, ..., 1750ms; chain checked on polls 1 and 5.
            expect(byMethod("pimlico_getUserOperationStatus")).toHaveLength(8);
            expect(byMethod("eth_getUserOperationReceipt")).toHaveLength(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it("enforces timeoutMs across in-flight requests, not just between polls", async () => {
        const { client } = await setup();
        statusDelayMs = 200;
        const startedAt = Date.now();
        await expect(
            waitForPolyesterUserOperationReceipt(client, USER_OPERATION_HASH, { timeoutMs: 20 }),
        ).rejects.toThrow(/Timed out/);
        expect(Date.now() - startedAt).toBeLessThan(150);
    });

    it("falls back to the chain receipt when the bundler no longer knows the operation", async () => {
        const { client } = await setup();
        statusQueue = Array.from({ length: 10 }, () => "not_found");
        receiptQueue = [null, { success: true, logs: [] }];

        vi.useFakeTimers();
        try {
            const pending = waitForPolyesterUserOperationReceipt(client, USER_OPERATION_HASH);
            await vi.advanceTimersByTimeAsync(250 * 4);
            expect(await pending).toMatchObject({ success: true });
            // Chain checked on polls 1 and 5.
            expect(byMethod("pimlico_getUserOperationStatus")).toHaveLength(5);
            expect(byMethod("eth_getUserOperationReceipt")).toHaveLength(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it("rejects when the bundler rejects the operation and drops the cached gas price", async () => {
        const { client } = await setup();
        await warmPolyesterSmartAccountClient(client);
        expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(1);

        statusQueue = ["rejected"];
        await expect(
            waitForPolyesterUserOperationReceipt(client, USER_OPERATION_HASH),
        ).rejects.toThrow(
            expect.objectContaining({
                constructor: UserOperationNotExecutedError,
                userOpHash: USER_OPERATION_HASH,
                bundlerStatus: "rejected",
            }),
        );
        expect(byMethod("eth_getUserOperationReceipt")).toHaveLength(0);

        await warmPolyesterSmartAccountClient(client);
        expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(2);
    });
});

describe("createPolyesterSmartAccountClient", () => {
    it("returns the same client per account, environment and options", async () => {
        const { account, client } = await setup();
        expect(client.pollingInterval).toBe(250);

        const again = createPolyesterSmartAccountClient(account, {
            environment,
            options: { pollingIntervalMs: 250, gasPriceCacheTtlMs: 60_000 },
        });
        expect(again).toBe(client);
        const tuned = createPolyesterSmartAccountClient(account, {
            environment,
            options: { pollingIntervalMs: 5_000 },
        });
        expect(tuned).not.toBe(client);
        expect(tuned.pollingInterval).toBe(5_000);
        expect(
            createPolyesterSmartAccountClient(account, {
                environment,
                options: { pollingIntervalMs: 5_000 },
            }),
        ).toBe(tuned);

        await warmPolyesterSmartAccountClient(client);
        await warmPolyesterSmartAccountClient(again);
        expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(1);

        const other = await createPolyesterSmartAccount({
            environment,
            owner: privateKeyToAccount(`0x${"00".repeat(31)}02`),
        });
        expect(createPolyesterSmartAccountClient(other, { environment })).not.toBe(client);
    });

    it("lets consumers override the gas price cache TTL and polling interval", async () => {
        const owner = privateKeyToAccount(`0x${"00".repeat(31)}03`);
        const account = await createPolyesterSmartAccount({ environment, owner });
        requests.length = 0;
        const tuned = createPolyesterSmartAccountClient(account, {
            environment,
            options: { gasPriceCacheTtlMs: 5_000, pollingIntervalMs: 1_000 },
        });
        expect(tuned.pollingInterval).toBe(1_000);

        vi.useFakeTimers({ toFake: ["Date"] });
        try {
            await warmPolyesterSmartAccountClient(tuned);
            vi.setSystemTime(Date.now() + 4_999);
            await warmPolyesterSmartAccountClient(tuned);
            expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(1);

            vi.setSystemTime(Date.now() + 2);
            await warmPolyesterSmartAccountClient(tuned);
            expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(2);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe("warmPolyesterSmartAccountClient", () => {
    it("caches the gas price for 60s, refetches after it, and never caches the nonce", async () => {
        const { client } = await setup();
        vi.useFakeTimers({ toFake: ["Date"] });
        try {
            await warmPolyesterSmartAccountClient(client);
            vi.setSystemTime(Date.now() + 59_999);
            await warmPolyesterSmartAccountClient(client);
            expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(1);
            expect(byMethod("pm_getPaymasterStubData")).toHaveLength(0);
            expect(nonceReads()).toHaveLength(2);
            await sendPolyesterUserOperation(client, sendParameters);
            expect(byMethod("pm_getPaymasterStubData")).toHaveLength(1);

            vi.setSystemTime(Date.now() + 2);
            await warmPolyesterSmartAccountClient(client);
            expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(2);
            expect(byMethod("pm_getPaymasterStubData")).toHaveLength(1);
            expect(nonceReads()).toHaveLength(4);
            await sendPolyesterUserOperation(client, sendParameters);
            expect(byMethod("pm_getPaymasterStubData")).toHaveLength(2);

            vi.setSystemTime(Date.now() + 60_001);
            failGasPrice = true;
            await expect(warmPolyesterSmartAccountClient(client)).resolves.toBeUndefined();
            expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(3);

            // A failed fetch is not cached: the next warm-up retries.
            failGasPrice = false;
            await warmPolyesterSmartAccountClient(client);
            expect(byMethod("pimlico_getUserOperationGasPrice")).toHaveLength(4);
        } finally {
            failGasPrice = false;
            vi.useRealTimers();
        }
    });
});
