import type { SafeVersion } from "permissionless/accounts";
import { ConfigurationError } from "./shared/errors.js";
import type { Address, Chain } from "viem";
import { checksumEvmAddress, evmUtf8ToBytes, isEvmAddress, keccak256Hex } from "./utils/evm.js";

export interface PolyesterEntryPointConfig {
    readonly address: Address;
    readonly version: "0.7";
}

export interface PolyesterSafeDeploymentConfig {
    readonly version: SafeVersion;
    readonly safeModuleSetupAddress: Address;
    readonly safe4337ModuleAddress: Address;
    readonly safeProxyFactoryAddress: Address;
    readonly safeSingletonAddress: Address;
    readonly multiSendAddress: Address;
    readonly multiSendCallOnlyAddress?: Address;
}

export interface PolyesterAccountAbstractionEnvironment {
    readonly bundlerUrl: string;
    readonly paymasterUrl: string;
    readonly entryPoint: PolyesterEntryPointConfig;
    readonly safe: PolyesterSafeDeploymentConfig;
}

export interface PolyesterContractsEnvironment {
    readonly tradingGatewayAddress: Address;
}

export interface PolyesterEnvironment {
    readonly name: string;
    readonly fingerprint: string;
    readonly apiUrl: string;
    readonly websocketUrl: string;
    readonly rpcUrl: string;
    readonly chain: Chain;
    readonly accountAbstraction: PolyesterAccountAbstractionEnvironment;
    readonly contracts: PolyesterContractsEnvironment;
}

export interface CreatePolyesterEnvironmentParams {
    readonly name: string;
    readonly apiUrl: string;
    readonly websocketUrl: string;
    readonly rpcUrl: string;
    readonly chain: Chain;
    readonly accountAbstraction: {
        readonly bundlerUrl: string;
        readonly paymasterUrl: string;
        readonly entryPoint: PolyesterEntryPointConfig;
        readonly safe: PolyesterSafeDeploymentConfig;
    };
    readonly contracts: PolyesterContractsEnvironment;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function requireObject(value: unknown, label: string): asserts value is Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new ConfigurationError(`${label} must be an object.`);
    }
}

function requireNonEmptyString(value: unknown, label: string): asserts value is string {
    if (typeof value !== "string" || value.trim().length === 0) {
        throw new ConfigurationError(`${label} must be a non-empty string.`);
    }
}

function isLocalHost(hostname: string): boolean {
    return LOCAL_HOSTS.has(hostname);
}

function normalizeUrl(
    value: string,
    label: string,
    allowedProtocols: readonly string[],
    options?: { allowSearch?: boolean },
): string {
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        throw new ConfigurationError(`${label} must be a valid URL.`);
    }

    if (!allowedProtocols.includes(url.protocol)) {
        throw new ConfigurationError(`${label} must use ${allowedProtocols.join(" or ")}.`);
    }

    const insecureRemote =
        (url.protocol === "http:" || url.protocol === "ws:") && !isLocalHost(url.hostname);
    if (insecureRemote) {
        throw new ConfigurationError(`${label} must use a secure protocol for remote hosts.`);
    }

    if (options?.allowSearch === false && url.search) {
        throw new ConfigurationError(`${label} must not include query parameters.`);
    }

    url.hash = "";
    return url.toString().replace(/\/+$/u, "");
}

function normalizeAddress(value: Address, label: string): Address {
    if (!isEvmAddress(value)) {
        throw new ConfigurationError(`${label} must be a valid address.`);
    }
    return checksumEvmAddress(value);
}

function normalizeEntryPoint(entryPoint: PolyesterEntryPointConfig): PolyesterEntryPointConfig {
    requireObject(entryPoint, "accountAbstraction.entryPoint");
    if (entryPoint.version !== "0.7") {
        throw new ConfigurationError("accountAbstraction.entryPoint.version must be 0.7.");
    }
    return Object.freeze({
        address: normalizeAddress(entryPoint.address, "accountAbstraction.entryPoint.address"),
        version: entryPoint.version,
    });
}

function normalizeSafeConfig(safe: PolyesterSafeDeploymentConfig): PolyesterSafeDeploymentConfig {
    requireObject(safe, "accountAbstraction.safe");
    if (safe.version !== "1.4.1" && safe.version !== "1.5.0") {
        throw new ConfigurationError(
            'accountAbstraction.safe.version must be either "1.4.1" or "1.5.0".',
        );
    }
    return Object.freeze({
        version: safe.version,
        safeModuleSetupAddress: normalizeAddress(
            safe.safeModuleSetupAddress,
            "accountAbstraction.safe.safeModuleSetupAddress",
        ),
        safe4337ModuleAddress: normalizeAddress(
            safe.safe4337ModuleAddress,
            "accountAbstraction.safe.safe4337ModuleAddress",
        ),
        safeProxyFactoryAddress: normalizeAddress(
            safe.safeProxyFactoryAddress,
            "accountAbstraction.safe.safeProxyFactoryAddress",
        ),
        safeSingletonAddress: normalizeAddress(
            safe.safeSingletonAddress,
            "accountAbstraction.safe.safeSingletonAddress",
        ),
        multiSendAddress: normalizeAddress(
            safe.multiSendAddress,
            "accountAbstraction.safe.multiSendAddress",
        ),
        multiSendCallOnlyAddress: safe.multiSendCallOnlyAddress
            ? normalizeAddress(
                  safe.multiSendCallOnlyAddress,
                  "accountAbstraction.safe.multiSendCallOnlyAddress",
              )
            : undefined,
    });
}

function normalizeChain(chain: Chain, rpcUrl: string): Chain {
    requireObject(chain, "chain");
    if (!Number.isInteger(chain.id) || chain.id <= 0) {
        throw new ConfigurationError("chain.id must be a positive integer.");
    }
    requireNonEmptyString(chain.name, "chain.name");
    requireObject(chain.nativeCurrency, "chain.nativeCurrency");
    if (!Number.isInteger(chain.nativeCurrency.decimals) || chain.nativeCurrency.decimals < 0) {
        throw new ConfigurationError(
            "chain.nativeCurrency.decimals must be a non-negative integer.",
        );
    }
    requireNonEmptyString(chain.nativeCurrency.name, "chain.nativeCurrency.name");
    requireNonEmptyString(chain.nativeCurrency.symbol, "chain.nativeCurrency.symbol");
    requireObject(chain.rpcUrls, "chain.rpcUrls");
    requireObject(chain.rpcUrls.default, "chain.rpcUrls.default");
    if (!Array.isArray(chain.rpcUrls.default.http)) {
        throw new ConfigurationError("chain.rpcUrls.default.http must be an array.");
    }

    // Shape parity with viem's defineChain: spread over undefined defaults.
    return Object.freeze({
        formatters: undefined,
        fees: undefined,
        serializers: undefined,
        ...chain,
        rpcUrls: {
            ...chain.rpcUrls,
            default: {
                ...chain.rpcUrls.default,
                http: [rpcUrl],
            },
        },
    });
}

function environmentFingerprint(input: {
    rpcUrl: string;
    chainId: number;
    accountAbstraction: PolyesterAccountAbstractionEnvironment;
    contracts: PolyesterContractsEnvironment;
}): string {
    return keccak256Hex(
        evmUtf8ToBytes(
            JSON.stringify({
                rpcUrl: input.rpcUrl,
                chainId: input.chainId,
                bundlerUrl: input.accountAbstraction.bundlerUrl,
                paymasterUrl: input.accountAbstraction.paymasterUrl,
                entryPoint: input.accountAbstraction.entryPoint,
                safe: input.accountAbstraction.safe,
                contracts: input.contracts,
            }),
        ),
    );
}

/**
 * Creates a complete SDK environment configuration from entrypoint and contract settings.
 */
export function createPolyesterEnvironment(
    params: CreatePolyesterEnvironmentParams,
): PolyesterEnvironment {
    requireObject(params, "Environment configuration");
    requireNonEmptyString(params.name, "name");
    requireObject(params.accountAbstraction, "accountAbstraction");
    requireObject(params.contracts, "contracts");
    const apiUrl = normalizeUrl(params.apiUrl, "apiUrl", ["https:", "http:"], {
        allowSearch: false,
    });
    const websocketUrl = normalizeUrl(params.websocketUrl, "websocketUrl", ["wss:", "ws:"]);
    const rpcUrl = normalizeUrl(params.rpcUrl, "rpcUrl", ["https:", "http:"]);
    const bundlerUrl = normalizeUrl(params.accountAbstraction.bundlerUrl, "bundlerUrl", [
        "https:",
        "http:",
    ]);
    const paymasterUrl = normalizeUrl(params.accountAbstraction.paymasterUrl, "paymasterUrl", [
        "https:",
        "http:",
    ]);
    const chain = normalizeChain(params.chain, rpcUrl);
    const accountAbstraction = Object.freeze({
        bundlerUrl,
        paymasterUrl,
        entryPoint: normalizeEntryPoint(params.accountAbstraction.entryPoint),
        safe: normalizeSafeConfig(params.accountAbstraction.safe),
    });
    const contracts = Object.freeze({
        tradingGatewayAddress: normalizeAddress(
            params.contracts.tradingGatewayAddress,
            "contracts.tradingGatewayAddress",
        ),
    });
    const fingerprint = environmentFingerprint({
        rpcUrl,
        chainId: chain.id,
        accountAbstraction,
        contracts,
    });

    return Object.freeze({
        name: params.name,
        fingerprint,
        apiUrl,
        websocketUrl,
        rpcUrl,
        chain,
        accountAbstraction,
        contracts,
    });
}

/**
 * Parses a complete environment supplied to a public SDK client constructor.
 */
export function parsePolyesterEnvironment(environment: PolyesterEnvironment): PolyesterEnvironment {
    requireObject(environment, "environment");
    const parsed = createPolyesterEnvironment(environment);
    if (environment.fingerprint !== parsed.fingerprint) {
        throw new ConfigurationError(
            "environment.fingerprint must match the environment configuration.",
        );
    }
    return parsed;
}

export const POLYESTER_DEVNET_ENVIRONMENT = createPolyesterEnvironment({
    name: "polyester-devnet",
    apiUrl: "https://api.devnet.polyester.com",
    websocketUrl: "wss://api.devnet.polyester.com",
    rpcUrl: "https://rpc.polyester.tech",
    chain: {
        id: 888168,
        name: "Polyester Chain Devnet",
        nativeCurrency: {
            decimals: 18,
            name: "POL",
            symbol: "POL",
        },
        rpcUrls: {
            default: {
                http: ["https://rpc.polyester.tech"],
            },
        },
        blockExplorers: {
            default: {
                name: "Polyester Scan",
                url: "https://devnet.polyesterscan.com",
            },
        },
        contracts: {
            multicall3: {
                address: "0xF35A6AE5408fa1356064849D0BC3855f801aa6aC",
                blockCreated: 563457,
            },
        },
    },
    accountAbstraction: {
        bundlerUrl: "https://bundler.polyester.tech",
        paymasterUrl: "https://paymaster.polyester.tech",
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
            multiSendCallOnlyAddress: "0x375C86a08DA98d1944D7B3c736307A72186CcAf1",
        },
    },
    contracts: {
        tradingGatewayAddress: "0xD3fecf5D39131e23b6B0f872cA0a21c8A5a30932",
    },
});

export const POLYESTER_TESTNET_ENVIRONMENT = createPolyesterEnvironment({
    name: "polyester-testnet",
    apiUrl: "https://api.testnet.polyester.com",
    websocketUrl: "wss://api.testnet.polyester.com",
    rpcUrl: "https://rpc.polyester.live",
    chain: {
        id: 888169,
        name: "Polyester Chain Testnet",
        nativeCurrency: {
            decimals: 18,
            name: "POL",
            symbol: "POL",
        },
        rpcUrls: {
            default: {
                http: ["https://rpc.polyester.live"],
            },
        },
        blockExplorers: {
            default: {
                name: "Polyester Scan",
                url: "https://testnet.polyesterscan.com",
            },
        },
        contracts: {
            multicall3: {
                address: "0xfc9B0991DC84E419C9b164dE89795958a5B0A0cF",
                blockCreated: 179823,
            },
        },
    },
    accountAbstraction: {
        bundlerUrl: "https://bundler.polyester.live",
        paymasterUrl: "https://paymaster.polyester.live",
        entryPoint: {
            address: "0x35c524a72ffb4D348d616cDD340D176c8f3C8B2C",
            version: "0.7",
        },
        safe: {
            version: "1.4.1",
            safeModuleSetupAddress: "0xdA9510c95Ab50EAd5A3DD28FA6BACce497dCF1fB",
            safe4337ModuleAddress: "0xE278E4BCb71b095f7dAaa1bcEc1950696Fc40C74",
            safeProxyFactoryAddress: "0x2b8250158D58dD6D5e89313fa940586C9054A547",
            safeSingletonAddress: "0x6f00AB12B6A8aFf400F14f4Cd738549f0F53390d",
            multiSendAddress: "0xA38fEFA19ff5d8E3d988b2a0e6C8A2ae099fd97D",
            multiSendCallOnlyAddress: "0xE99b6c6d550B322347EeE11f4e8643377D8475A8",
        },
    },
    contracts: {
        tradingGatewayAddress: "0x20ef1BCeE69D73Ce1649E688dAA9A7AcF441f0EE",
    },
});

/** Beta chain deployment. Supply the exchange endpoints separately from the chain RPC. */
export function createPolyesterBetaEnvironment(
    endpoints: Pick<CreatePolyesterEnvironmentParams, "apiUrl" | "websocketUrl">,
): PolyesterEnvironment {
    const rpcUrl = "https://rpc.polyester.trade";
    return createPolyesterEnvironment({
        name: "polyester-beta",
        apiUrl: endpoints.apiUrl,
        websocketUrl: endpoints.websocketUrl,
        rpcUrl,
        chain: {
            id: 888170,
            name: "Polyester Chain Beta",
            nativeCurrency: { name: "P", symbol: "P", decimals: 18 },
            rpcUrls: { default: { http: [rpcUrl], webSocket: ["wss://rpc-ws.polyester.trade"] } },
            blockExplorers: {
                default: { name: "Polyester Scan", url: "https://scan.polyester.trade" },
            },
            contracts: {
                multicall3: {
                    address: "0x8705e6341073263dc29d730abCfFA4a7CDf4B6C0",
                    blockCreated: 28922,
                },
            },
        },
        accountAbstraction: {
            bundlerUrl: "https://bundler.polyester.trade",
            paymasterUrl: "https://paymaster.polyester.trade",
            entryPoint: { address: "0x8DB358d5d1D52A16B411BAca506EBC9E9cAF390a", version: "0.7" },
            safe: {
                version: "1.4.1",
                safeModuleSetupAddress: "0xed3b02fd1fEfCfecF4b6f7654438985b4d200026",
                safe4337ModuleAddress: "0xc759EF42C7faFfDf34138038970dAEBe6762ABc3",
                safeProxyFactoryAddress: "0x9fA4f8D656c01bc6431588772E991f8dc4Ab8F13",
                safeSingletonAddress: "0x84d34556aCb9BABe1144d5904443fE170cDa0010",
                multiSendAddress: "0x60754781F9D4C80EB0F131fC831C2DC722311356",
                multiSendCallOnlyAddress: "0x3004aAfbd2A14aA3A4120Bc9A005b107B9C3cC0f",
            },
        },
        contracts: { tradingGatewayAddress: "0xCC63bf05678aeA98560EEF6b5A140055E11af017" },
    });
}
