import {
    create,
    fromBinary,
    type DescMessage,
    type MessageInitShape,
    type MessageShape,
} from "@bufbuild/protobuf";
import { ConnectError } from "@connectrpc/connect";
// Type-only: decoders (and the descriptors they need) load on demand, so the
// transport layer doesn't pin every service's file descriptors into the bundle.
import type { ErrorCode as AssistantErrorCode } from "../gen/ai/v1/assistant_pb.js";
import type { AssistantUiToolStatus } from "../services/assistant/assistant.codecs.js";
import type { DustAssetEligibility } from "../services/dust-conversion/dust-conversion.codecs.js";
import type { ErrorCode as PriceAlertErrorCode } from "../gen/alerts/v1/price_alerts_pb.js";
import type { AuthErrorCode } from "../gen/auth/v1/auth_pb.js";
import type { ProfileErrorCode } from "../gen/auth/v1/profile_pb.js";
import type { ErrorCode as ClaimsErrorCode } from "../gen/claims/v1/claims_pb.js";
import type { ErrorCode as LifecycleErrorCode } from "../gen/chain/lifecycle/v1/lifecycle_read_pb.js";
import type { ErrorCode as WithdrawErrorCode } from "../gen/chain/withdraw/v1/withdraw_pb.js";
import type { IntegratorErrorCode } from "../gen/integrators/v1/integrators_pb.js";
import type { ErrorCode as LedgerErrorCode } from "../gen/ledger/read/v1/ledger_read_pb.js";
import type { ErrorCode as LendingErrorCode } from "../gen/lending/v1/lending_pb.js";
import type { ErrorCode as MarketDataErrorCode } from "../gen/marketdata/v1/marketdata_pb.js";
import type { ErrorCode as MarketOverviewErrorCode } from "../gen/marketoverview/v1/marketoverview_pb.js";
import type { ErrorCode as NotificationErrorCode } from "../gen/notifications/v1/notifications_pb.js";
import type { ErrorCode as OrderbookErrorCode } from "../gen/orderbook/v1/orderbook_pb.js";
import type { ErrorCode as SwapErrorCode } from "../gen/swap/v1/swap_pb.js";
import type { ErrorCode as StrategiesErrorCode } from "../gen/strategies/v1/strategies_pb.js";
import type { StrategyNotBacktestableReason } from "../services/strategies/strategies.codecs.js";
import type { ErrorCode as InternalTransferErrorCode } from "../gen/transfer/v1/internal_transfer_pb.js";
import type { OrderErrorDetail } from "../services/orders/order-errors.schemas.js";
import type { RateLimitDetail } from "./rate-limit.schemas.js";

type NamedCode<Enum extends Record<number, string>> = keyof Enum;

export type PolyesterErrorDetail =
    | {
          service: "auth";
          code: NamedCode<typeof AuthErrorCode>;
          message: string;
          /**
           * Epoch ms from which the same request may succeed; with `AUTH_SOCIAL_ACCOUNT_COOLDOWN`
           * and `AUTH_SOCIAL_CHANGE_LIMIT_REACHED`.
           */
          retryAfter?: number;
          /**
           * With `AUTH_TIMESTAMP_SKEW`: the server time (epoch ms) and the window a signed
           * request's timestamp must fall in, from `serverTimeMs - recvWindowMs` to
           * `serverTimeMs + maxFutureMs`. Compare `serverTimeMs` with the signing clock.
           */
          timestampWindow?: { serverTimeMs: number; recvWindowMs: number; maxFutureMs: number };
      }
    | {
          service: "profile";
          code: NamedCode<typeof ProfileErrorCode>;
          field: string;
          message: string;
      }
    | ({ service: "orders" } & OrderErrorDetail)
    | {
          service: "withdraw";
          code: NamedCode<typeof WithdrawErrorCode>;
          /** Request field the refusal concerns, such as `sweep.destinations[0].min_amount_e18`. */
          fieldPath?: string;
          /**
           * Least amount accepted, as a decimal: the least sweep `minAmount` with
           * `MIN_AMOUNT_BELOW_FLOOR`, the route minimum less the current fee with
           * `FIXED_AMOUNT_BELOW_MINIMUM`.
           */
          minFloor?: string;
          /** Epoch ms when a cooling-down destination can be paid; retry after it. */
          payableFrom?: number;
          /** Maximum auto-withdraw rules the account may hold; with `AUTO_WITHDRAW_RULE_LIMIT_REACHED`. */
          maxRules?: number;
          /** Largest page size accepted; with `LIMIT_OUT_OF_RANGE`. */
          maxLimit?: number;
          /** Smallest whole destination unit, as a decimal; with `FIXED_AMOUNT_NOT_WHOLE_UNIT`. */
          unit?: string;
      }
    | {
          service: "internal_transfer";
          code: NamedCode<typeof InternalTransferErrorCode>;
          /**
           * With `DUST_NOT_ELIGIBLE` over ConnectRPC: the quoted or selected balances that do not
           * convert as dust, or `payoutRoundsToZero: true` when their combined payout rounds down
           * to zero in the target asset's quantity precision.
           */
          dustNotEligible?: {
              sources: { assetId: number; eligibility: DustAssetEligibility | "unspecified" }[];
              payoutRoundsToZero: boolean;
          };
      }
    | {
          service: "ledger";
          code: NamedCode<typeof LedgerErrorCode>;
          /**
           * With `STATEMENT_HISTORY_UNAVAILABLE`: where the account history starts, epoch ms. Create
           * the `balances` or `pdf` export again with a start at or after it.
           */
          historyAvailableFrom?: number;
      }
    | {
          service: "market_overview";
          code: NamedCode<typeof MarketOverviewErrorCode>;
      }
    | {
          service: "market_data";
          /**
           * Code of a market data or heatmap error. With `PAGE_TOKEN_INVALID`, drop the stored
           * page token and request the first page again.
           */
          code: NamedCode<typeof MarketDataErrorCode>;
          /**
           * What to correct, for display (then also the error's message); never branch on it.
           * Empty for a heatmap error and for one the caller cannot correct.
           */
          reason: string;
      }
    | { service: "orderbook"; code: NamedCode<typeof OrderbookErrorCode> }
    | {
          service: "claims";
          code: NamedCode<typeof ClaimsErrorCode>;
          /** Claim the error concerns; set only with `CLAIM_OUTCOME_UNKNOWN`. */
          claimId?: string;
      }
    | {
          service: "swap";
          code: NamedCode<typeof SwapErrorCode>;
          /** The swap bound to the idempotency key (`IDEMPOTENCY_CONFLICT`), or the swap that ended (`SWAP_ALREADY_FINAL`). */
          swapId?: string;
          /**
           * With `AMOUNT_OUT_OF_RANGE`, when known: the smallest source amount that quotes and the
           * largest current depth absorbs, as decimals. Guidance, not a guarantee.
           */
          minAmount?: string;
          maxAmount?: string;
          /** With `OPEN_SWAP_LIMIT`: maximum number of concurrent open swaps per funding account. */
          maxOpenSwaps?: number;
          /**
           * With `AMOUNT_OUT_OF_RANGE` on a multi-slice TWAP, and always with
           * `SLICE_COUNT_EXCEEDS_DEPTH`: the smallest amount one slice currently accepts for the
           * refused request's terms, as a decimal of the source asset.
           */
          minSliceAmount?: string;
          /**
           * With `SLICE_COUNT_EXCEEDS_DEPTH`: a slice count to quote again with, for the amount
           * capped at `maxAmount`. Below 2, quote a market swap instead.
           */
          maxSlices?: number;
          /**
           * With `MIN_AMOUNT_OUT_BELOW_ROUTE_MINIMUM`: the smallest `minAmountOut` the route
           * currently accepts, as a decimal of the destination asset.
           */
          routeMinimumAmountOut?: string;
      }
    | { service: "lifecycle"; code: NamedCode<typeof LifecycleErrorCode> }
    | {
          service: "integrators";
          code: NamedCode<typeof IntegratorErrorCode>;
          message: string;
      }
    | {
          service: "lending";
          code: NamedCode<typeof LendingErrorCode>;
          /**
           * With `POSITION_CHANGED` only: the position's current revision, a uint64 decimal string.
           * Below it, `expectedPositionRevision` can never match: read the account and decide again.
           */
          currentPositionRevision?: string;
      }
    | {
          service: "alerts";
          code: NamedCode<typeof PriceAlertErrorCode>;
          /** With `ALERT_ALREADY_EXISTS`: the caller's other active alert (`alr_…`) the request matches. */
          existingAlertId?: string;
      }
    | {
          service: "assistant";
          code: NamedCode<typeof AssistantErrorCode>;
          /**
           * With `RUN_ACTIVE`, while the run waits for a decision: the pending approval to show
           * Approve and Reject for, instead of a generic "busy" message.
           */
          pendingApprovalId?: string;
          /**
           * With `UI_TOOL_ALREADY_RESOLVED` only: the status the UI tool call already has.
           */
          uiToolStatus?: AssistantUiToolStatus | "unspecified";
      }
    | { service: "notifications"; code: NamedCode<typeof NotificationErrorCode> }
    | {
          service: "strategies";
          code: NamedCode<typeof StrategiesErrorCode>;
          /** Request field the error is about, e.g. `settings[0].value`; with `SETTINGS_INVALID`, `FUNDING_INVALID`, `FUNDING_BELOW_SPEND` and `MANIFEST_TOO_LARGE`. */
          fieldPath?: string;
          /**
           * Epoch ms when the same request may succeed; with `SCENARIO_RUN_LIMIT_REACHED`, and with
           * `PUBLISH_LIMIT_REACHED`, `REPORT_LIMIT_REACHED` and `BACKTEST_LIMIT_REACHED` for their
           * daily limits (when the
           * UTC day resets). The limit on backtests at once has none: retry when one finishes.
           */
          retryAfter?: number;
          /** With `BOT_CAP_REACHED`; the next tier fields are 0 when no tier lifts the cap. */
          botCap?: {
              vipTier: number;
              botCap: number;
              bots: number;
              nextVipTier: number;
              nextBotCap: number;
          };
          /** Markets not open to bots, as the manifest names them; with `MARKET_NOT_ALLOWED`. */
          markets?: string[];
          /** Amounts the funding account lacks, one per asset; with `INSUFFICIENT_FUNDS`. */
          shortfall?: { asset: string; amount: string }[];
          /** With `STRATEGY_CAP_REACHED`: the cap and how many strategies the account has. */
          strategyCap?: { strategyCap: number; strategies: number };
          /** With `LISTING_CAP_REACHED`: the cap and how many public listings the account has. */
          listingCap?: { listingCap: number; listings: number };
          /**
           * With `DRAFT_REVISION_CONFLICT`: the strategy's current revision, a decimal string, and
           * its version; a matching `headVersionId` means your own save already landed.
           */
          revisionConflict?: { revision: string; headVersionId: string };
          /**
           * With `NOTES_REVISION_CONFLICT`: the notes' current revision, a decimal string; `"0"`
           * when never saved.
           */
          notesConflict?: { notesRevision: string };
          /**
           * With `BACKTEST_LIMIT_REACHED`: backtests per UTC day and started today, and backtests
           * allowed queued or running at once and queued or running now. `dailyUsed` reaching
           * `dailyLimit` is the daily limit; `active` reaching `activeLimit` is the limit at once.
           */
          backtestLimit?: {
              dailyLimit: number;
              dailyUsed: number;
              activeLimit: number;
              active: number;
          };
          /** Why the bot cannot be backtested; with `NOT_BACKTESTABLE`. */
          notBacktestableReason?: StrategyNotBacktestableReason | "unspecified";
          /** Least funding of the quote asset the settings need, fees included; with `FUNDING_BELOW_SPEND`. */
          requiredFunding?: { asset: string; amount: string };
      }
    /** A request over the API's size limit; `limitBytes` is the limit it exceeded. */
    | { service: "request"; code: "REQUEST_TOO_LARGE"; limitBytes: number }
    /** The SDK sending the request is older than the oldest version the environment accepts. */
    | { service: "request"; code: "SDK_VERSION_UNSUPPORTED" }
    /** A service's quota refusal sent as a bare `RateLimitDetail`, e.g. wallet sign-in. */
    | { service: "rate_limit"; code: "RATE_LIMIT_EXCEEDED"; rateLimit: RateLimitDetail };

export type ConnectErrorDetail = ConnectError["details"][number];

type ErrorDetailDecoder = (
    raw: ConnectErrorDetail,
    error: ConnectError,
) => PolyesterErrorDetail | undefined;

/** Loads each known detail decoder, keyed by its protobuf type name. */
const DECODER_LOADERS: Record<string, () => Promise<{ decode: ErrorDetailDecoder }>> = {
    "auth.v1.AuthErrorDetail": () => import("./error-details/auth.js"),
    "auth.v1.ProfileErrorDetail": () => import("./error-details/profile.js"),
    "orders.v1.ErrorDetail": () => import("./error-details/orders.js"),
    "chain.lifecycle.v1.ErrorDetail": () => import("./error-details/lifecycle.js"),
    "chain.withdraw.v1.ErrorDetail": () => import("./error-details/withdraw.js"),
    "integrators.v1.IntegratorErrorDetail": () => import("./error-details/integrators.js"),
    "transfer.v1.ErrorDetail": () => import("./error-details/internal-transfer.js"),
    "ledger.read.v1.ErrorDetail": () => import("./error-details/ledger.js"),
    "lending.v1.ErrorDetail": () => import("./error-details/lending.js"),
    "marketoverview.v1.ErrorDetail": () => import("./error-details/market-overview.js"),
    "marketdata.v1.ErrorDetail": () => import("./error-details/market-data.js"),
    "orderbook.v1.ErrorDetail": () => import("./error-details/orderbook.js"),
    "claims.v1.ErrorDetail": () => import("./error-details/claims.js"),
    "swap.v1.ErrorDetail": () => import("./error-details/swap.js"),
    "alerts.v1.ErrorDetail": () => import("./error-details/alerts.js"),
    "ai.v1.ErrorDetail": () => import("./error-details/assistant.js"),
    "notifications.v1.ErrorDetail": () => import("./error-details/notifications.js"),
    "strategies.v1.ErrorDetail": () => import("./error-details/strategies.js"),
    "polyester.ratelimit.v1.RateLimitDetail": () => import("./error-details/rate-limit.js"),
    "polyester.api.v1.RequestErrorDetail": () => import("./error-details/request.js"),
};

/** Known detail type names, exposed so tests can pin them to the generated descriptors. */
export const ERROR_DETAIL_TYPE_NAMES: readonly string[] = Object.keys(DECODER_LOADERS);

const decoders = new Map<string, ErrorDetailDecoder>();

function detailTypeName(raw: ConnectErrorDetail): string {
    return "desc" in raw ? raw.desc.typeName : raw.type;
}

/**
 * Loads the decoders for the details on `error`, or every decoder when called
 * without an error. SDK transports call this before mapping errors; call it
 * yourself before synchronously mapping a `ConnectError` that did not come
 * through an SDK transport.
 */
export async function loadErrorDetailDecoders(error?: unknown): Promise<void> {
    let typeNames: readonly string[];
    if (error === undefined) typeNames = ERROR_DETAIL_TYPE_NAMES;
    else if (error instanceof ConnectError) typeNames = error.details.map(detailTypeName);
    else return;

    await Promise.all(
        typeNames.map(async (typeName) => {
            const load = DECODER_LOADERS[typeName];
            if (!load || decoders.has(typeName)) return;
            try {
                decoders.set(typeName, (await load()).decode);
            } catch {
                // A failed chunk load only costs the structured detail; the error still maps.
            }
        }),
    );
}

export function codeName<Enum extends Record<number, string>>(
    codes: Enum,
    code: number,
): NamedCode<Enum> | undefined {
    if (typeof code !== "number") return undefined;
    const name = codes[code];
    return typeof name === "string" ? (name as NamedCode<Enum>) : undefined;
}

export function decodeDetail<Desc extends DescMessage>(
    detail: ConnectErrorDetail,
    schema: Desc,
): MessageShape<Desc> | undefined {
    try {
        if ("desc" in detail) {
            return create(schema, detail.value as MessageInitShape<Desc>);
        }
        return fromBinary(schema, detail.value);
    } catch {
        return undefined;
    }
}

/**
 * Whether `error` carries a structured backend error detail (a known detail
 * type or any `*.ErrorDetail`), even when its enum code is newer than this SDK
 * build so {@link parseConnectErrorDetail} returns `undefined`.
 */
export function hasConnectErrorDetail(error: ConnectError): boolean {
    return error.details.some((raw) => {
        const typeName = detailTypeName(raw);
        return typeName in DECODER_LOADERS || typeName.endsWith("ErrorDetail");
    });
}

/**
 * Decodes the first valid backend rejection detail, preserving wire-detail order.
 * Details decode once {@link loadErrorDetailDecoders} has loaded their decoders.
 */
export function parseConnectErrorDetail(error: ConnectError): PolyesterErrorDetail | undefined {
    for (const raw of error.details) {
        const detail = decoders.get(detailTypeName(raw))?.(raw, error);
        if (detail) return detail;
    }
    return undefined;
}
