import { afterEach, describe, expect, it, vi } from "vitest";
import { createCatalogSdkScales } from "../../shared/decimal-surface.js";
import { CatalogConversionError } from "../../catalogs/types.js";
import { ConfigurationError } from "../../shared/errors.js";
import { createTestCatalog } from "../../testing/catalog.js";
import { formatPublicId } from "../../utils/public-id.js";
import { fromU128 } from "../../utils/u128.js";
import { WithdrawDestinationValidationCode } from "../../gen/chain/withdraw/v1/withdraw_pb.js";
import {
    createCreateTradingWithdrawToExternalChainInputSchema,
    createCreateTradingWithdrawToFundingInputSchema,
    CreateTradingWithdrawResultSchema,
    ValidateWithdrawDestinationInputSchema,
    ValidateWithdrawDestinationResultSchema,
} from "./trading-withdraws.schemas.js";
import * as v from "valibot";

const usdc = {
    symbol: "USDC",
    ledgerId: 1,
    name: "USD Coin",
    quantityDisplayDecimals: 2,
    quantityScale: 6,
};

function testScales() {
    const catalog = createTestCatalog({ assets: [usdc] });
    return createCatalogSdkScales(() => catalog);
}

const CreateTradingWithdrawToFundingInputSchema =
    createCreateTradingWithdrawToFundingInputSchema(testScales());
const CreateTradingWithdrawToExternalChainInputSchema =
    createCreateTradingWithdrawToExternalChainInputSchema(testScales());

afterEach(() => {
    vi.unstubAllGlobals();
});

function stubSecureNonce(nonce: bigint): void {
    vi.stubGlobal("crypto", {
        getRandomValues: (values: BigUint64Array) => {
            values[0] = nonce;
            return values;
        },
    });
}

describe("CreateTradingWithdrawToFundingInputSchema", () => {
    it("rejects payload creation when secure nonce generation is unavailable", () => {
        vi.stubGlobal("crypto", {});

        expect(() =>
            v.parse(CreateTradingWithdrawToFundingInputSchema, {
                assetId: 1,
                quantity: "1",
                idempotencyKey: "withdraw-crypto-unavailable",
            }),
        ).toThrow(ConfigurationError);
    });

    it("converts decimal quantities and source subaccount to proto fields", () => {
        stubSecureNonce(42n);
        const input = v.parse(CreateTradingWithdrawToFundingInputSchema, {
            account: { subaccountId: formatPublicId("account", 11n) },
            assetId: 1,
            quantity: "1.25",
            idempotencyKey: "withdraw-1",
            destinationAddress: " 0xabc123 ",
        });

        expect(input).toMatchObject({
            subaccountId: 11n,
            payload: {
                assetId: 1,
                destinationChainId: 0n,
                // "1.25" at the E18 ledger scale, not the USDC quantityScale (6).
                amountE18: {
                    hi: 1_250_000_000_000_000_000n >> 64n,
                    lo: 1_250_000_000_000_000_000n & ((1n << 64n) - 1n),
                },
                idempotencyKey: "withdraw-1",
                destinationAddress: "0xabc123",
                nonce: { hi: 0n, lo: 42n },
            },
        });
    });

    it("converts whole-number quantities at the E18 ledger scale", () => {
        stubSecureNonce(0n);
        const input = v.parse(CreateTradingWithdrawToFundingInputSchema, {
            assetId: 1,
            quantity: "1",
            idempotencyKey: "withdraw-2",
        });

        expect(input.payload.amountE18).toMatchObject({
            hi: 1_000_000_000_000_000_000n >> 64n,
            lo: 1_000_000_000_000_000_000n & ((1n << 64n) - 1n),
        });
        expect(input.subaccountId).toBeUndefined();
        expect(input.payload.destinationAddress).toBe("");
        expect(input.payload.nonce).toMatchObject({ hi: 0n, lo: 1n });
    });

    it("rejects invalid payloads", () => {
        expect(() =>
            v.parse(CreateTradingWithdrawToFundingInputSchema, {
                assetId: 1,
                quantity: "not-a-number",
                idempotencyKey: "withdraw-3",
            }),
        ).toThrow(/quantity must be a non-negative decimal number/);
        expect(() =>
            v.parse(CreateTradingWithdrawToFundingInputSchema, {
                assetId: 1,
                quantity: "0",
                idempotencyKey: "withdraw-4",
            }),
        ).toThrow(/quantity must be greater than 0/);
        expect(() =>
            v.parse(CreateTradingWithdrawToFundingInputSchema, {
                assetId: 1,
                quantity: "1.0000000000000000001",
                idempotencyKey: "withdraw-5",
            }),
        ).toThrow(/quantity supports at most 18 decimal places/);
        // u128 max is 340282366920938463463.374607431768211455 at E18.
        expect(() =>
            v.parse(CreateTradingWithdrawToFundingInputSchema, {
                assetId: 1,
                quantity: "340282366920938463464",
                idempotencyKey: "withdraw-6",
            }),
        ).toThrow(CatalogConversionError);
        expect(() =>
            v.parse(CreateTradingWithdrawToFundingInputSchema, {
                assetId: 1,
                quantity: "340282366920938463463",
                idempotencyKey: "withdraw-7",
            }),
        ).not.toThrow();
        expect(() =>
            v.parse(CreateTradingWithdrawToFundingInputSchema, {
                assetId: 1,
                quantity: "1",
                idempotencyKey: "",
            }),
        ).toThrow();
        expect(() =>
            v.parse(CreateTradingWithdrawToFundingInputSchema, {
                assetId: 1,
                quantity: "1",
                idempotencyKey: " withdraw-1 ",
            }),
        ).toThrow(/leading or trailing whitespace/);
    });
});

describe("CreateTradingWithdrawToExternalChainInputSchema", () => {
    it("encodes 18-decimal external withdrawal quantities beyond the asset quantityScale", () => {
        stubSecureNonce(1n);
        const input = v.parse(CreateTradingWithdrawToExternalChainInputSchema, {
            assetId: 1,
            quantity: "10.000000123456789123",
            destinationChainId: 4,
            destinationAddress: "0x52908400098527886E0F7030069857D2E4169EE7",
            idempotencyKey: "withdraw-e18",
        });

        expect(fromU128(input.payload.amountE18)).toBe(10_000_000_123_456_789_123n);
    });

    it("requires destination chain details and converts decimal quantities", () => {
        stubSecureNonce(1n);
        const input = v.parse(CreateTradingWithdrawToExternalChainInputSchema, {
            account: { subaccountId: formatPublicId("account", 11n) },
            assetId: 1,
            quantity: "1.25",
            destinationChainId: 10_009,
            destinationAddress: " rAddress:123 ",
            idempotencyKey: "withdraw-1",
        });

        expect(input).toMatchObject({
            subaccountId: 11n,
            payload: {
                assetId: 1,
                destinationChainId: 10_009n,
                amountE18: {
                    hi: 1_250_000_000_000_000_000n >> 64n,
                    lo: 1_250_000_000_000_000_000n & ((1n << 64n) - 1n),
                },
                destinationAddress: "rAddress:123",
                idempotencyKey: "withdraw-1",
            },
        });
    });

    it("rejects missing external destination fields", () => {
        expect(() =>
            v.parse(CreateTradingWithdrawToExternalChainInputSchema, {
                assetId: 1,
                quantity: "1",
                destinationChainId: 0,
                destinationAddress: "0xabc123",
                idempotencyKey: "withdraw-1",
            }),
        ).toThrow();
        expect(() =>
            v.parse(CreateTradingWithdrawToExternalChainInputSchema, {
                assetId: 1,
                quantity: "1",
                destinationChainId: 1,
                destinationAddress: "",
                idempotencyKey: "withdraw-1",
            }),
        ).toThrow();
    });
});

describe("CreateTradingWithdrawResultSchema", () => {
    it("trims and preserves accepted intent IDs", () => {
        const result = v.parse(CreateTradingWithdrawResultSchema, {
            intentId: " intent-1 ",
        });

        expect(result).toEqual({ intentId: "intent-1" });
    });

    it("rejects empty backend intent IDs", () => {
        expect(() => v.parse(CreateTradingWithdrawResultSchema, { intentId: "" })).toThrow();
    });
});

describe("ValidateWithdrawDestinationInputSchema", () => {
    it("trims the address and converts the chain id to uint64-compatible bigint", () => {
        expect(
            v.parse(ValidateWithdrawDestinationInputSchema, {
                destinationChainId: 10_009,
                destinationAddress: " rAddress:123 ",
            }),
        ).toEqual({
            destinationChainId: 10_009n,
            destinationAddress: "rAddress:123",
        });
    });

    it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
        "rejects invalid chain id %s",
        (destinationChainId) => {
            expect(() =>
                v.parse(ValidateWithdrawDestinationInputSchema, {
                    destinationChainId,
                    destinationAddress: "rAddress:123",
                }),
            ).toThrow();
        },
    );

    it("rejects an empty destination address", () => {
        expect(() =>
            v.parse(ValidateWithdrawDestinationInputSchema, {
                destinationChainId: 10_009,
                destinationAddress: "   ",
            }),
        ).toThrow();
    });
});

describe("ValidateWithdrawDestinationResultSchema", () => {
    it("decodes a valid destination with its canonical address", () => {
        expect(
            v.parse(ValidateWithdrawDestinationResultSchema, {
                valid: true,
                code: WithdrawDestinationValidationCode.VALID,
                message: "Destination is valid.",
                canonicalDestinationAddress: " 0xabc123 ",
            }),
        ).toEqual({
            valid: true,
            code: "valid",
            message: "Destination is valid.",
            canonicalDestinationAddress: "0xabc123",
        });
    });

    it.each([
        [WithdrawDestinationValidationCode.RESULT_UNSPECIFIED, "unspecified"],
        [WithdrawDestinationValidationCode.INVALID_ADDRESS, "invalid_address"],
        [WithdrawDestinationValidationCode.UNSUPPORTED_CHAIN, "unsupported_chain"],
        [WithdrawDestinationValidationCode.POLYESTER_SMART_ACCOUNT, "polyester_smart_account"],
        [WithdrawDestinationValidationCode.TOKEN_CONTRACT, "token_contract"],
        [WithdrawDestinationValidationCode.DENYLISTED_ADDRESS, "denylisted_address"],
        [WithdrawDestinationValidationCode.SWAP_DEPOSIT_ADDRESS, "swap_deposit_address"],
    ] as const)("decodes failure code %i as %s", (code, expected) => {
        expect(
            v.parse(ValidateWithdrawDestinationResultSchema, {
                valid: false,
                code,
                message: "Destination cannot be used.",
                canonicalDestinationAddress: "",
            }),
        ).toMatchObject({ valid: false, code: expected });
    });

    it("preserves a canonical address returned with a failed validation", () => {
        expect(
            v.parse(ValidateWithdrawDestinationResultSchema, {
                valid: false,
                code: WithdrawDestinationValidationCode.DENYLISTED_ADDRESS,
                message: "Destination cannot be used.",
                canonicalDestinationAddress: "0xabc123",
            }),
        ).toMatchObject({
            valid: false,
            canonicalDestinationAddress: "0xabc123",
        });
    });

    it("rejects inconsistent or unknown backend outcomes", () => {
        const base = {
            message: "Invalid response.",
            canonicalDestinationAddress: "",
        };
        expect(() =>
            v.parse(ValidateWithdrawDestinationResultSchema, {
                ...base,
                valid: false,
                code: WithdrawDestinationValidationCode.VALID,
            }),
        ).toThrow();
        expect(() =>
            v.parse(ValidateWithdrawDestinationResultSchema, {
                ...base,
                valid: false,
                code: 999,
            }),
        ).toThrow();
    });
});
