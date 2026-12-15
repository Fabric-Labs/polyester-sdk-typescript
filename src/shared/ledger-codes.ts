import { AccountCode, TransferCode } from "../gen/ledger/v1/catalog_pb.js";
import type { DecodedEnum, InputToProto, ProtoToOutput } from "../utils/types.js";

export const ACCOUNT_CODE_VALUES = ["funding", "trading"] as const;
export type AccountCodeValue = (typeof ACCOUNT_CODE_VALUES)[number];

export const TRANSFER_CODE_VALUES = [
    "deposit",
    "withdraw",
    "maker_fee",
    "taker_fee",
    "internal_transfer",
    "trade_base",
    "trade_quote",
    "rebate",
    "funding_to_trading",
    "trading_to_funding",
    "trading_withdraw_reserve",
    "funding_user_transfer",
    "funding_opening_balance",
    "trading_withdraw_request_fee",
    "trading_withdraw_fee_leg",
    "quickswap_polyester_fee",
    "quickswap_broker_fee",
    "quickswap_affiliate_fee",
    "fee_sweep",
    "fee_refill",
    "system_adjustment",
    "withdraw_failed",
    "dust_convert",
    "internal_batch",
    "lending_borrow",
    "lending_supply",
    "lending_withdraw",
    "lending_repay",
    "lending_liquidation_purchase",
    "lending_liquidation_penalty",
    "lending_backstop_release",
    "lending_treasury_reserve_credit",
    "lending_revenue_sweep",
    "lending_emergency_fund_credit",
    "lending_credit_line_draw",
    "lending_yield_reserve_credit",
    "lending_credit_line_recovery",
    "lending_yield_reserve_return",
    "lending_takeover_collateral",
    "integrator_fee",
] as const;
/**
 * Ledger transfer type. `system_adjustment` can credit or debit the account (a seeding credit
 * or a correction), so read the row's `isDebit` for its direction. `withdraw_failed` (Funding)
 * and `trading_withdraw_request_fee` (Trading), despite its name, are the whole debit of a
 * withdrawal that Zipper rejected or that failed to execute, request fee included, not a fee. A
 * rejected withdrawal refunds that amount less the request fee to the user's own wallet; one that
 * failed to execute is not refunded, and Zipper settles it with the user outside Polyester Chain.
 * `internal_batch` is one leg of an all-or-nothing internal transfer batch between Trading
 * accounts, credited together with the batch's other legs. `funding_opening_balance` credits a
 * Funding account with what it held on Polyester Chain when its transfer history starts.
 * `dust_convert` is one leg of a dust conversion: a source asset's dust debited, or the target
 * asset's payout credited after the fee. A conversion's legs can arrive separately; read the
 * conversion itself from `dustConversion` for its sources, payout and fee.
 */
export type TransferCodeValue = (typeof TRANSFER_CODE_VALUES)[number];

export const AccountCodeCodec = {
    inputToProto: {
        funding: AccountCode.FUNDING,
        trading: AccountCode.TRADING,
    } satisfies InputToProto<AccountCodeValue, AccountCode>,
    protoToOutput: {
        [AccountCode.ACCOUNT_CODE_UNSPECIFIED]: "unspecified",
        [AccountCode.FUNDING]: "funding",
        [AccountCode.TRADING]: "trading",
    } satisfies ProtoToOutput<AccountCode, AccountCodeValue>,
} as const;

export const TransferCodeCodec = {
    inputToProto: {
        deposit: TransferCode.DEPOSIT,
        withdraw: TransferCode.WITHDRAW,
        maker_fee: TransferCode.MAKER_FEE,
        taker_fee: TransferCode.TAKER_FEE,
        internal_transfer: TransferCode.INTERNAL_TRANSFER,
        trade_base: TransferCode.TRADE_BASE,
        trade_quote: TransferCode.TRADE_QUOTE,
        rebate: TransferCode.REBATE,
        funding_to_trading: TransferCode.FUNDING_TO_TRADING,
        trading_to_funding: TransferCode.TRADING_TO_FUNDING,
        trading_withdraw_reserve: TransferCode.TRADING_WITHDRAW_RESERVE,
        funding_user_transfer: TransferCode.FUNDING_USER_TRANSFER,
        funding_opening_balance: TransferCode.FUNDING_OPENING_BALANCE,
        trading_withdraw_request_fee: TransferCode.TRADING_WITHDRAW_REQUEST_FEE,
        trading_withdraw_fee_leg: TransferCode.TRADING_WITHDRAW_FEE_LEG,
        quickswap_polyester_fee: TransferCode.QUICKSWAP_POLYESTER_FEE,
        quickswap_broker_fee: TransferCode.QUICKSWAP_BROKER_FEE,
        quickswap_affiliate_fee: TransferCode.QUICKSWAP_AFFILIATE_FEE,
        fee_sweep: TransferCode.FEE_SWEEP,
        fee_refill: TransferCode.FEE_REFILL,
        system_adjustment: TransferCode.SYSTEM_ADJUSTMENT,
        withdraw_failed: TransferCode.WITHDRAW_FAILED,
        dust_convert: TransferCode.DUST_CONVERT,
        internal_batch: TransferCode.INTERNAL_BATCH,
        lending_borrow: TransferCode.LENDING_BORROW,
        lending_supply: TransferCode.LENDING_SUPPLY,
        lending_withdraw: TransferCode.LENDING_WITHDRAW,
        lending_repay: TransferCode.LENDING_REPAY,
        lending_liquidation_purchase: TransferCode.LENDING_LIQUIDATION_PURCHASE,
        lending_liquidation_penalty: TransferCode.LENDING_LIQUIDATION_PENALTY,
        lending_backstop_release: TransferCode.LENDING_BACKSTOP_RELEASE,
        lending_treasury_reserve_credit: TransferCode.LENDING_TREASURY_RESERVE_CREDIT,
        lending_revenue_sweep: TransferCode.LENDING_REVENUE_SWEEP,
        lending_emergency_fund_credit: TransferCode.LENDING_EMERGENCY_FUND_CREDIT,
        lending_credit_line_draw: TransferCode.LENDING_CREDIT_LINE_DRAW,
        lending_yield_reserve_credit: TransferCode.LENDING_YIELD_RESERVE_CREDIT,
        lending_credit_line_recovery: TransferCode.LENDING_CREDIT_LINE_RECOVERY,
        lending_yield_reserve_return: TransferCode.LENDING_YIELD_RESERVE_RETURN,
        lending_takeover_collateral: TransferCode.LENDING_TAKEOVER_COLLATERAL,
        integrator_fee: TransferCode.INTEGRATOR_FEE,
    } satisfies InputToProto<TransferCodeValue, TransferCode>,
    protoToOutput: {
        [TransferCode.TRANSFER_CODE_UNSPECIFIED]: "unspecified",
        [TransferCode.DEPOSIT]: "deposit",
        [TransferCode.WITHDRAW]: "withdraw",
        [TransferCode.MAKER_FEE]: "maker_fee",
        [TransferCode.TAKER_FEE]: "taker_fee",
        [TransferCode.INTERNAL_TRANSFER]: "internal_transfer",
        [TransferCode.TRADE_BASE]: "trade_base",
        [TransferCode.TRADE_QUOTE]: "trade_quote",
        [TransferCode.REBATE]: "rebate",
        [TransferCode.FUNDING_TO_TRADING]: "funding_to_trading",
        [TransferCode.TRADING_TO_FUNDING]: "trading_to_funding",
        [TransferCode.TRADING_WITHDRAW_RESERVE]: "trading_withdraw_reserve",
        [TransferCode.FUNDING_USER_TRANSFER]: "funding_user_transfer",
        [TransferCode.FUNDING_OPENING_BALANCE]: "funding_opening_balance",
        [TransferCode.TRADING_WITHDRAW_REQUEST_FEE]: "trading_withdraw_request_fee",
        [TransferCode.TRADING_WITHDRAW_FEE_LEG]: "trading_withdraw_fee_leg",
        [TransferCode.QUICKSWAP_POLYESTER_FEE]: "quickswap_polyester_fee",
        [TransferCode.QUICKSWAP_BROKER_FEE]: "quickswap_broker_fee",
        [TransferCode.QUICKSWAP_AFFILIATE_FEE]: "quickswap_affiliate_fee",
        [TransferCode.FEE_SWEEP]: "fee_sweep",
        [TransferCode.FEE_REFILL]: "fee_refill",
        [TransferCode.SYSTEM_ADJUSTMENT]: "system_adjustment",
        [TransferCode.WITHDRAW_FAILED]: "withdraw_failed",
        [TransferCode.DUST_CONVERT]: "dust_convert",
        [TransferCode.INTERNAL_BATCH]: "internal_batch",
        [TransferCode.LENDING_BORROW]: "lending_borrow",
        [TransferCode.LENDING_SUPPLY]: "lending_supply",
        [TransferCode.LENDING_WITHDRAW]: "lending_withdraw",
        [TransferCode.LENDING_REPAY]: "lending_repay",
        [TransferCode.LENDING_LIQUIDATION_PURCHASE]: "lending_liquidation_purchase",
        [TransferCode.LENDING_LIQUIDATION_PENALTY]: "lending_liquidation_penalty",
        [TransferCode.LENDING_BACKSTOP_RELEASE]: "lending_backstop_release",
        [TransferCode.LENDING_TREASURY_RESERVE_CREDIT]: "lending_treasury_reserve_credit",
        [TransferCode.LENDING_REVENUE_SWEEP]: "lending_revenue_sweep",
        [TransferCode.LENDING_EMERGENCY_FUND_CREDIT]: "lending_emergency_fund_credit",
        [TransferCode.LENDING_CREDIT_LINE_DRAW]: "lending_credit_line_draw",
        [TransferCode.LENDING_YIELD_RESERVE_CREDIT]: "lending_yield_reserve_credit",
        [TransferCode.LENDING_CREDIT_LINE_RECOVERY]: "lending_credit_line_recovery",
        [TransferCode.LENDING_YIELD_RESERVE_RETURN]: "lending_yield_reserve_return",
        [TransferCode.LENDING_TAKEOVER_COLLATERAL]: "lending_takeover_collateral",
        [TransferCode.INTEGRATOR_FEE]: "integrator_fee",
    } satisfies ProtoToOutput<TransferCode, TransferCodeValue>,
} as const;

/** Label of a transfer code this SDK build has no name for, such as `code_1200`. */
export type UnknownTransferCodeLabel = `code_${number}`;

/**
 * Public label of a ledger transfer code. A code this SDK build does not name yet (one the
 * backend added later) reads `code_<n>`, so it stays distinct from other unknown codes and
 * from a real `unspecified` (0).
 */
export function transferCodeLabel(
    code: number,
): DecodedEnum<TransferCodeValue> | UnknownTransferCodeLabel {
    const labels: Readonly<Partial<Record<number, DecodedEnum<TransferCodeValue>>>> =
        TransferCodeCodec.protoToOutput;
    return labels[code] ?? `code_${code}`;
}
