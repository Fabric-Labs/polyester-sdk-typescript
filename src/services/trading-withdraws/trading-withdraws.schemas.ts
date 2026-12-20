import * as v from "valibot";
import { IdempotencyKeyInputSchema, PositiveUint32InputSchema } from "../shared.js";
import {
    E18_SCALE,
    positiveDecimalInputToE18,
    scaledToDecimalOutput,
    type SdkScales,
} from "../../shared/decimal-surface.js";
import {
    AccountScopeInputEntries,
    accountScopeToSubaccountId,
} from "../../shared/account-scope.js";
import type * as Proto from "../../gen/chain/withdraw/v1/withdraw_pb.js";
import { WithdrawDestinationValidationCode } from "../../gen/chain/withdraw/v1/withdraw_pb.js";
import { fromU128, toU128, type U128Value } from "../../utils/u128.js";
import { U128Schema } from "../../shared/schemas.js";
import { ConfigurationError } from "../../shared/errors.js";
import { enumLabelSchema } from "../../shared/proto-enum-codec.js";
import {
    TradingWithdrawActionCodec,
    WalletAssetUnavailableReasonCodec,
    WithdrawDestinationValidationCodeCodec,
} from "./trading-withdraws.codecs.js";

const DEFAULT_DEADLINE_SECONDS = 5 * 60;

export type TradingWithdrawIntentPayloadRequest = {
    action: Proto.TradingWithdrawAction;
    assetId: number;
    destinationChainId: bigint;
    amountE18: U128Value;
    deadlineTsSec: bigint;
    nonce: U128Value;
    destinationAddress: string;
    idempotencyKey: string;
};

type CreateTradingWithdrawRequestBase = {
    subaccountId: bigint | undefined;
    payload: TradingWithdrawIntentPayloadRequest;
};

function createNonce(): bigint {
    const random = globalThis.crypto?.getRandomValues?.bind(globalThis.crypto);
    if (!random) {
        throw new ConfigurationError("Secure nonce generation requires crypto.getRandomValues.");
    }

    const bytes = new BigUint64Array(1);
    random(bytes);
    const nonce = bytes[0]!;
    return nonce === 0n ? 1n : nonce;
}

function createTradingWithdrawPayload(input: {
    action: Proto.TradingWithdrawAction;
    assetId: number;
    destinationChainId: bigint;
    quantityScaled: bigint;
    destinationAddress: string;
    idempotencyKey: string;
    deadline: Date | undefined;
}): TradingWithdrawIntentPayloadRequest {
    return {
        action: input.action,
        assetId: input.assetId,
        destinationChainId: input.destinationChainId,
        amountE18: toU128(input.quantityScaled),
        deadlineTsSec: BigInt(
            input.deadline
                ? Math.floor(input.deadline.getTime() / 1000)
                : Math.floor(Date.now() / 1000) + DEFAULT_DEADLINE_SECONDS,
        ),
        nonce: toU128(createNonce()),
        destinationAddress: input.destinationAddress,
        idempotencyKey: input.idempotencyKey,
    };
}

/** The same withdraw with a fresh default deadline and nonce, for signing again. */
export function renewTradingWithdrawPayload(
    payload: TradingWithdrawIntentPayloadRequest,
): TradingWithdrawIntentPayloadRequest {
    return {
        ...payload,
        deadlineTsSec: BigInt(Math.floor(Date.now() / 1000) + DEFAULT_DEADLINE_SECONDS),
        nonce: toU128(createNonce()),
    };
}

// refuse surrounding whitespace instead of trimming so signed payloads and wire keys never diverge.
const TradingWithdrawIdempotencyKeySchema = v.pipe(
    IdempotencyKeyInputSchema,
    v.check(
        (value) => value === value.trim(),
        "idempotencyKey must not have leading or trailing whitespace.",
    ),
);

// `_scales` is unused: kept so the public factory signature does not break.
export function createCreateTradingWithdrawToFundingInputSchema(_scales?: SdkScales) {
    return v.pipe(
        v.strictObject({
            ...AccountScopeInputEntries,
            assetId: PositiveUint32InputSchema,
            quantity: v.string(),
            idempotencyKey: TradingWithdrawIdempotencyKeySchema,
            destinationAddress: v.optional(v.pipe(v.string(), v.trim()), ""),
            signerWallet: v.optional(v.pipe(v.string(), v.trim()), ""),
            /**
             * When the signed authorization lapses. Defaults to five minutes from now
             * on the device clock.
             */
            deadline: v.optional(v.date()),
        }),
        v.transform((input): CreateTradingWithdrawRequestBase => {
            // amount_e18 is full 18-decimal, not the asset's order-quantity scale.
            const quantityScaled = positiveDecimalInputToE18("quantity", input.quantity);
            return {
                subaccountId: accountScopeToSubaccountId(input.account),
                payload: createTradingWithdrawPayload({
                    action: TradingWithdrawActionCodec.inputToProto.to_funding,
                    assetId: input.assetId,
                    destinationChainId: 0n,
                    quantityScaled,
                    destinationAddress: input.destinationAddress,
                    idempotencyKey: input.idempotencyKey,
                    deadline: input.deadline,
                }),
            };
        }),
    );
}

// `_scales` is unused: kept so the public factory signature does not break.
export function createCreateTradingWithdrawToExternalChainInputSchema(_scales?: SdkScales) {
    return v.pipe(
        v.strictObject({
            ...AccountScopeInputEntries,
            assetId: PositiveUint32InputSchema,
            quantity: v.string(),
            /** Polyester chain ID of the network: a Zipper chain's `chainId`, not its `nativeChainId`. */
            destinationChainId: v.pipe(
                v.number(),
                v.integer(),
                v.gtValue(0),
                v.maxValue(Number.MAX_SAFE_INTEGER),
            ),
            destinationAddress: v.pipe(v.string(), v.trim(), v.minLength(1)),
            idempotencyKey: TradingWithdrawIdempotencyKeySchema,
            signerWallet: v.optional(v.pipe(v.string(), v.trim()), ""),
            /**
             * When the signed authorization lapses. Defaults to five minutes from now
             * on the device clock.
             */
            deadline: v.optional(v.date()),
        }),
        v.transform((input): CreateTradingWithdrawRequestBase => {
            // amount_e18 is full 18-decimal, not the asset's order-quantity scale.
            const quantityScaled = positiveDecimalInputToE18("quantity", input.quantity);
            return {
                subaccountId: accountScopeToSubaccountId(input.account),
                payload: createTradingWithdrawPayload({
                    action: TradingWithdrawActionCodec.inputToProto.to_external_chain,
                    assetId: input.assetId,
                    destinationChainId: BigInt(input.destinationChainId),
                    quantityScaled,
                    destinationAddress: input.destinationAddress,
                    idempotencyKey: input.idempotencyKey,
                    deadline: input.deadline,
                }),
            };
        }),
    );
}

// `_scales` is unused: kept so the public factory signature does not break.
export function createCreateTradingToFundingBatchInputSchema(_scales?: SdkScales) {
    return v.pipe(
        v.strictObject({
            ...AccountScopeInputEntries,
            /** Moves to make, in order: 1 to 100. Legs may repeat an asset or a destination. */
            legs: v.pipe(
                v.array(
                    v.strictObject({
                        assetId: PositiveUint32InputSchema,
                        quantity: v.string(),
                        /**
                         * A Polyester Funding address, signed in the letter case given. Omit it
                         * to credit the source account's own Funding account; another account's
                         * address must be on the internal whitelist.
                         */
                        destinationAddress: v.optional(v.pipe(v.string(), v.trim()), ""),
                    }),
                ),
                v.minLength(1),
                v.maxLength(100),
            ),
            /** Scoped to the source account; 1 to 128 characters. */
            idempotencyKey: v.pipe(TradingWithdrawIdempotencyKeySchema, v.maxLength(128)),
            /**
             * When the signed batch lapses, at most 15 minutes ahead. Defaults to five minutes
             * from now on the device clock.
             */
            deadline: v.optional(v.date()),
        }),
        v.transform((input) => ({
            subaccountId: accountScopeToSubaccountId(input.account),
            legs: input.legs.map((leg) => ({
                assetId: leg.assetId,
                amountE18: positiveDecimalInputToE18("quantity", leg.quantity),
                destinationAddress: leg.destinationAddress,
            })),
            idempotencyKey: input.idempotencyKey,
            deadlineTsSec: BigInt(
                input.deadline
                    ? Math.floor(input.deadline.getTime() / 1000)
                    : Math.floor(Date.now() / 1000) + DEFAULT_DEADLINE_SECONDS,
            ),
            nonce: createNonce(),
        })),
    );
}

export type CreateTradingToFundingBatchInput = v.InferInput<
    ReturnType<typeof createCreateTradingToFundingBatchInputSchema>
>;

export const CreateTradingToFundingBatchResultSchema = v.object({
    batchId: v.pipe(v.string(), v.trim(), v.minLength(1)),
    /** Every leg, in request order; follow each `intentId` like a single withdraw's. */
    legs: v.array(
        v.pipe(
            v.object({
                legIndex: v.number(),
                intentId: v.pipe(v.string(), v.trim(), v.minLength(1)),
                assetId: v.number(),
                amountE18: v.optional(U128Schema),
                destinationAddress: v.string(),
            }),
            v.transform(({ amountE18, ...leg }) => ({
                legIndex: leg.legIndex,
                intentId: leg.intentId,
                assetId: leg.assetId,
                amount: scaledToDecimalOutput(fromU128(amountE18), E18_SCALE),
                /** Empty when the leg credits the source account's own Funding account. */
                destinationAddress: leg.destinationAddress,
            })),
        ),
    ),
});

export type CreateTradingToFundingBatchResult = v.InferOutput<
    typeof CreateTradingToFundingBatchResultSchema
>;

export type CreateTradingWithdrawToFundingInput = v.InferInput<
    ReturnType<typeof createCreateTradingWithdrawToFundingInputSchema>
>;

export type CreateTradingWithdrawToFundingRequest = v.InferOutput<
    ReturnType<typeof createCreateTradingWithdrawToFundingInputSchema>
>;

export type CreateTradingWithdrawToExternalChainInput = v.InferInput<
    ReturnType<typeof createCreateTradingWithdrawToExternalChainInputSchema>
>;

export type CreateTradingWithdrawToExternalChainRequest = v.InferOutput<
    ReturnType<typeof createCreateTradingWithdrawToExternalChainInputSchema>
>;

export const CreateTradingWithdrawResultSchema = v.object({
    intentId: v.pipe(v.string(), v.trim(), v.minLength(1)),
});

export type CreateTradingWithdrawResult = v.InferOutput<typeof CreateTradingWithdrawResultSchema>;

export const CreateWalletTradingWithdrawResultSchema = CreateTradingWithdrawResultSchema;
export type CreateWalletTradingWithdrawResult = v.InferOutput<
    typeof CreateWalletTradingWithdrawResultSchema
>;

export const ValidateWithdrawDestinationInputSchema = v.pipe(
    v.strictObject({
        /** Polyester chain ID of the network: a Zipper chain's `chainId`, not its `nativeChainId`. */
        destinationChainId: v.pipe(
            v.number(),
            v.integer(),
            v.gtValue(0),
            v.maxValue(Number.MAX_SAFE_INTEGER),
        ),
        destinationAddress: v.pipe(v.string(), v.trim(), v.minLength(1)),
    }),
    v.transform((input) => ({
        destinationChainId: BigInt(input.destinationChainId),
        destinationAddress: input.destinationAddress,
    })),
);

export type ValidateWithdrawDestinationInput = v.InferInput<
    typeof ValidateWithdrawDestinationInputSchema
>;
export type ValidateWithdrawDestinationRequest = v.InferOutput<
    typeof ValidateWithdrawDestinationInputSchema
>;

const ValidWithdrawDestinationResultSchema = v.pipe(
    v.object({
        valid: v.literal(true),
        code: v.literal(WithdrawDestinationValidationCode.VALID),
        message: v.string(),
        canonicalDestinationAddress: v.pipe(v.string(), v.trim(), v.minLength(1)),
    }),
    v.transform((result) => ({
        ...result,
        code: WithdrawDestinationValidationCodeCodec.protoToOutput[result.code],
    })),
);

const {
    [WithdrawDestinationValidationCode.VALID]: _validWithdrawDestinationCode,
    ...InvalidWithdrawDestinationCodeCodec
} = WithdrawDestinationValidationCodeCodec.protoToOutput;

const InvalidWithdrawDestinationResultSchema = v.pipe(
    v.object({
        valid: v.literal(false),
        code: v.picklist([
            WithdrawDestinationValidationCode.RESULT_UNSPECIFIED,
            WithdrawDestinationValidationCode.INVALID_ADDRESS,
            WithdrawDestinationValidationCode.UNSUPPORTED_CHAIN,
            WithdrawDestinationValidationCode.POLYESTER_SMART_ACCOUNT,
            WithdrawDestinationValidationCode.TOKEN_CONTRACT,
            WithdrawDestinationValidationCode.DENYLISTED_ADDRESS,
            WithdrawDestinationValidationCode.SWAP_DEPOSIT_ADDRESS,
        ]),
        message: v.string(),
        canonicalDestinationAddress: v.string(),
    }),
    v.transform((result) => ({
        ...result,
        code: InvalidWithdrawDestinationCodeCodec[result.code],
    })),
);

export const ValidateWithdrawDestinationResultSchema = v.union([
    ValidWithdrawDestinationResultSchema,
    InvalidWithdrawDestinationResultSchema,
]);

export type ValidateWithdrawDestinationResult = v.InferOutput<
    typeof ValidateWithdrawDestinationResultSchema
>;

const WalletBalancesInputObjectSchema = v.strictObject({ ...AccountScopeInputEntries });

export const GetWalletBalancesInputSchema = v.pipe(
    WalletBalancesInputObjectSchema,
    v.transform(({ account }) => ({ subaccountId: accountScopeToSubaccountId(account) })),
);

export type GetWalletBalancesInput = v.InferInput<typeof WalletBalancesInputObjectSchema>;

export const GetWalletBalancesResultSchema = v.object({
    smartAccountAddress: v.string(),
    balances: v.array(
        v.pipe(
            v.object({
                zippedAssetId: v.number(),
                unifiedAssetId: v.number(),
                chainId: v.number(),
                ztokenAddress: v.string(),
                amountE18: v.optional(U128Schema),
            }),
            v.transform(({ amountE18, ...balance }) => ({
                ...balance,
                amount: scaledToDecimalOutput(fromU128(amountE18), E18_SCALE),
            })),
        ),
    ),
    /**
     * zTokens whose balance could not be read: unknown, not zero. Read again later; the read is
     * complete only when this is empty.
     */
    unavailableAssets: v.array(
        v.object({
            zippedAssetId: v.number(),
            unifiedAssetId: v.number(),
            chainId: v.number(),
            ztokenAddress: v.string(),
            reason: v.optional(enumLabelSchema(WalletAssetUnavailableReasonCodec.protoToOutput), 0),
        }),
    ),
});

/**
 * zTokens the account's smart account wallet holds on Polyester Chain, read live from the
 * chain: for example a rejected withdrawal's refund, which stays there until moved. `amount`
 * is a decimal string (zTokens have 18 decimals); `chainId` is a `GetDepositWithdrawConfig`
 * chain. `balances` lists nonzero balances by `zippedAssetId` and is empty when there are none.
 * An asset whose balance could not be read is in `unavailableAssets` instead, never in `balances`
 * as zero.
 */
export type GetWalletBalancesResult = v.InferOutput<typeof GetWalletBalancesResultSchema>;
