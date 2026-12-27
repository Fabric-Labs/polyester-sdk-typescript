import { Code, ConnectError, type Interceptor, type Transport } from "@connectrpc/connect";
import {
    hasConnectErrorDetail,
    loadErrorDetailDecoders,
    parseConnectErrorDetail,
    type PolyesterErrorDetail,
} from "./error-detail.js";
import {
    AlreadyExistsError,
    AuthenticationError,
    ClaimOutcomeUnknownError,
    errorFromHttpStatus,
    InternalServerError,
    NotImplementedError,
    isAbortError,
    isFetchNetworkError,
    isTimeoutAbortError,
    MfaEnrollmentRequiredError,
    MfaLastFactorRequiredError,
    MfaVerificationError,
    type MfaVerificationFailureReason,
    NetworkError,
    normalizeErrorMessage,
    OutcomeUnknownError,
    PermissionError,
    PolicyInUseError,
    PolicyLockedError,
    PolicyScopeMismatchError,
    PolyesterError,
    type PolyesterErrorOptions,
    PreconditionFailedError,
    PriceAlertAlreadyExistsError,
    RateLimitError,
    RequestDeadlineExceededError,
    RequestTooLargeError,
    ResourceNotFoundError,
    RevisionConflictError,
    ServiceUnavailableError,
    SessionElevationRequiredError,
    StaleQuoteError,
    SubaccountChallengeInvalidError,
    StepUpRequiredError,
    TimeoutError,
    TimestampSkewError,
    TransientError,
    ValidationError,
    WithdrawDeadlineExpiredError,
} from "./errors.js";
import type { RateLimitDetail } from "./rate-limit.schemas.js";

/** Backend code for API-key signatures whose timestamp is outside the skew window. */
export const TIMESTAMP_SKEW_CODE = "TIMESTAMP_SKEW";
/**
 * Set by the SDK fetch on error responses. Connect drops the HTTP status when it reads a
 * JSON error body, and keeps the response headers as the error's metadata.
 */
export const HTTP_STATUS_HEADER = "x-polyester-sdk-http-status";

// The withdraw service has no structured code for this; match its message.
const WITHDRAW_DEADLINE_EXPIRED_MESSAGE = "deadline_ts_sec has expired";

// A body over the API's size limit arrives as ResourceExhausted with no detail; match its message.
const REQUEST_TOO_LARGE_MESSAGE = "request too large";

/**
 * Order and trigger refusals that changed nothing and may pass on a retry, with when to retry. The
 * code decides: the server moves many of them from 503 to 400, 409 or 429.
 */
export const RETRYABLE_ORDER_CODES: ReadonlyMap<string, "shortly" | "later" | "exit-order-ended"> =
    new Map([
        ["ORDER_MODIFY_IN_PROGRESS", "shortly"],
        ["ORDER_PLACEMENT_PENDING", "shortly"],
        ["TRIGGER_CONTROL_IN_PROGRESS", "shortly"],
        ["OVERLOADED", "shortly"],
        ["SETTLEMENT_BACKLOGGED", "shortly"],
        ["TRIGGER_CONTROLS_BUSY", "shortly"],
        ["PAIR_BACKLOGGED", "shortly"],
        ["CELL_BACKLOGGED", "shortly"],
        ["SHARD_BACKLOGGED", "shortly"],
        ["CAPITAL_VIEW_UNAVAILABLE", "shortly"],
        ["INDEX_PRICE_STALE", "shortly"],
        ["LENDING_POOL_UNAVAILABLE", "shortly"],
        ["QUICKSWAP_BROKER_FEE_TERMS_UNAVAILABLE", "shortly"],
        ["QUICKSWAP_BROKER_ACCOUNT_UNAVAILABLE", "shortly"],
        ["QUICKSWAP_ACCOUNT_OWNER_UNKNOWN", "shortly"],
        ["CELL_BOOK_FULL", "later"],
        ["FEE_SCHEDULE_UNAVAILABLE", "later"],
        ["POLICY_UNAVAILABLE", "later"],
        ["RATE_LIMIT_POLICY_UNAVAILABLE", "later"],
        ["ATTACHED_EXIT_WORKING", "exit-order-ended"],
        ["OCO_EXIT_WORKING", "exit-order-ended"],
    ]);

/** Order and trigger refusals that no retry gets past, whatever their status. */
const FINAL_ORDER_CODES: ReadonlySet<string> = new Set([
    "ACCOUNT_ROUTING_INVALID",
    "ORDER_REPAIRING",
]);

function hasTransientServiceError(detail: PolyesterErrorDetail | undefined): boolean {
    if (detail?.service === "orders") return RETRYABLE_ORDER_CODES.has(detail.code);
    if (detail?.service === "withdraw") {
        return [
            "SERVICE_UNAVAILABLE",
            "SOURCE_SMART_ACCOUNT_UNAVAILABLE",
            "CAPITAL_VIEW_UNAVAILABLE",
            "FEE_UNAVAILABLE",
            "SUPPLY_UNAVAILABLE",
            "STEP_UP_UNAVAILABLE",
            "DESTINATION_VALIDATION_UNAVAILABLE",
            "ACCOUNT_SHARD_UNAVAILABLE",
        ].includes(detail.code);
    }
    if (detail?.service === "internal_transfer") {
        return [
            "SERVICE_UNAVAILABLE",
            "SMART_ACCOUNT_UNAVAILABLE",
            "STEP_UP_UNAVAILABLE",
            "CAPITAL_VIEW_UNAVAILABLE",
            "ACCOUNT_SHARD_UNAVAILABLE",
            "BATCH_OUTCOME_UNAVAILABLE",
        ].includes(detail.code);
    }
    if (detail?.service === "swap") {
        return detail.code === "SERVICE_UNAVAILABLE" || detail.code === "QUOTE_UNAVAILABLE";
    }
    if (detail?.service === "claims") {
        return ["SERVICE_UNAVAILABLE", "CLAIM_TEMPORARILY_UNAVAILABLE"].includes(detail.code);
    }
    // The account request changed nothing; the same request can be retried.
    if (detail?.service === "auth") {
        return detail.code === "AUTH_TEMPORARILY_UNAVAILABLE";
    }
    return false;
}

function isRetryableAbortedDetail(detail: PolyesterErrorDetail | undefined): boolean {
    // Claims CONFLICT ("The request encountered concurrent claim activity. Retry the request.")
    // is the only contract-documented retryable ABORTED error detail.
    return detail?.service === "claims" && detail.code === "CONFLICT";
}

function safeRetryAfterMs(rateLimit: RateLimitDetail | undefined): number | undefined {
    if (rateLimit?.retryAfterMs === undefined) return undefined;
    const value = BigInt(rateLimit.retryAfterMs);
    return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : undefined;
}

const HTTP_WEEKDAY = "(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)";
const HTTP_WEEKDAY_LONG = "(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)";
const HTTP_MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)";
const HTTP_DATE_GMT_RE = new RegExp(
    `^(?:${HTTP_WEEKDAY}, \\d{2} ${HTTP_MONTH} \\d{4} \\d{2}:\\d{2}:\\d{2} GMT|${HTTP_WEEKDAY_LONG}, \\d{2}-${HTTP_MONTH}-\\d{2} \\d{2}:\\d{2}:\\d{2} GMT)$`,
    "u",
);
const HTTP_DATE_ASCTIME_RE = new RegExp(
    `^${HTTP_WEEKDAY} (${HTTP_MONTH}) {1,2}(\\d{1,2}) (\\d{2}:\\d{2}:\\d{2}) (\\d{4})$`,
    "u",
);

/**
 * Returns the error message without the leading "[code] " prefix that
 * `ConnectError` prepends, e.g. "[invalid_argument] Insufficient funds."
 * becomes "Insufficient funds.".
 */
export function getNormalizedConnectMessage(err: unknown): string {
    const ce = ConnectError.from(err);
    const raw = ce.message ?? "";
    return normalizeErrorMessage(raw);
}

export type MfaErrorKind = "session-elevation" | "enrollment" | "step-up";

/**
 * Classifies an error as one of the MFA flows the backend can demand.
 * Classification is based only on stable structured error details.
 */
export function detectMfaErrorKind(err: unknown): MfaErrorKind | null {
    const mapped = toPolyesterError(err);
    return mfaErrorKind(mapped instanceof PolyesterError ? mapped.detail : undefined);
}

function mfaErrorKind(detail: PolyesterErrorDetail | undefined): MfaErrorKind | null {
    if (
        (detail?.service === "auth" && detail.code === "AUTH_MFA_ELEVATION_REQUIRED") ||
        (detail?.service === "strategies" && detail.code === "MFA_ELEVATION_REQUIRED")
    ) {
        return "session-elevation";
    }
    if (
        (detail?.service === "auth" &&
            (detail.code === "AUTH_STEP_UP_REQUIRED" ||
                detail.code === "AUTH_STEP_UP_PROOF_CONSUMED")) ||
        (detail?.service === "lending" && detail.code === "STEP_UP_REQUIRED")
    ) {
        return "step-up";
    }
    if (detail?.service === "auth" && detail.code === "AUTH_MFA_NOT_ENROLLED") return "enrollment";
    return null;
}

function parseRetryAfterMs(ce: ConnectError): number | undefined {
    return parseRetryAfterHeader(ce.metadata.get("retry-after"));
}

/** Parses an HTTP `Retry-After` value (delay seconds or HTTP date) into milliseconds. */
export function parseRetryAfterHeader(value: string | null): number | undefined {
    if (!value) return undefined;
    if (/^\d+$/u.test(value)) {
        const seconds = BigInt(value);
        const maxSafeSeconds = BigInt(Math.floor(Number.MAX_SAFE_INTEGER / 1000));
        return seconds <= maxSafeSeconds ? Number(seconds) * 1000 : undefined;
    }
    let normalized: string;
    if (HTTP_DATE_GMT_RE.test(value)) {
        normalized = value;
    } else {
        // RFC 9110 §5.6.7: asctime-date carries no timezone suffix and is always UTC.
        const asctime = HTTP_DATE_ASCTIME_RE.exec(value);
        if (!asctime) return undefined;
        normalized = `${asctime[2]} ${asctime[1]} ${asctime[4]} ${asctime[3]} GMT`;
    }
    const date = Date.parse(normalized);
    if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
    return undefined;
}

const MFA_ERROR_CLASSES = {
    "session-elevation": SessionElevationRequiredError,
    enrollment: MfaEnrollmentRequiredError,
    "step-up": StepUpRequiredError,
} as const;

// Client-side failures (timeouts, fetch errors, aborts) carry no response metadata.
function hasResponseMetadata(ce: ConnectError): boolean {
    return !ce.metadata.keys().next().done;
}

// HTTP status Connect servers send for each error code
// (https://connectrpc.com/docs/protocol#error-codes). Connect's own
// codeToHttpStatus is internal and outside its semver.
const CONNECT_CODE_HTTP_STATUS: Record<Code, number> = {
    [Code.Canceled]: 499,
    [Code.Unknown]: 500,
    [Code.InvalidArgument]: 400,
    [Code.DeadlineExceeded]: 504,
    [Code.NotFound]: 404,
    [Code.AlreadyExists]: 409,
    [Code.PermissionDenied]: 403,
    [Code.ResourceExhausted]: 429,
    [Code.FailedPrecondition]: 400,
    [Code.Aborted]: 409,
    [Code.OutOfRange]: 400,
    [Code.Unimplemented]: 501,
    [Code.Internal]: 500,
    [Code.Unavailable]: 503,
    [Code.DataLoss]: 500,
    [Code.Unauthenticated]: 401,
};

function responseStatusFromCode(ce: ConnectError): number | undefined {
    return hasResponseMetadata(ce) ? CONNECT_CODE_HTTP_STATUS[ce.code] : undefined;
}

// Runtimes word AbortSignal.timeout() reasons differently ("signal timed out",
// "The operation timed out.", "The operation was aborted due to timeout"), and
// ConnectError.from keeps only the message. Only matched on client-side cancels,
// so a server-sent `canceled` mentioning a timeout passes through.
const TIMEOUT_ABORT_MESSAGE_RE = /timed out|due to timeout/iu;

/**
 * Maps a `ConnectError` from the Polyester backend onto the typed
 * {@link PolyesterError} tree. The original error is preserved as `cause`.
 */
export function connectErrorToPolyesterError(ce: ConnectError): PolyesterError {
    const detail = parseConnectErrorDetail(ce);
    // Market data sends its error code as the message; the reason, when set, is the readable text.
    const message =
        detail?.service === "market_data" && detail.reason
            ? detail.reason
            : getNormalizedConnectMessage(ce);
    const httpStatus = /^HTTP (\d{3})$/u.exec(ce.rawMessage)?.[1];
    const status = httpStatus ?? ce.metadata.get(HTTP_STATUS_HEADER);
    // The server never sent it; keep it out of the metadata callers see.
    ce.metadata.delete(HTTP_STATUS_HEADER);
    const options: PolyesterErrorOptions = {
        cause: ce,
        detail,
        status: status ? Number(status) : responseStatusFromCode(ce),
    };
    const withFallback = (fallback: string) => message || fallback;

    if (
        ce.rawMessage === TIMESTAMP_SKEW_CODE ||
        (detail?.service === "auth" && detail.code === "AUTH_TIMESTAMP_SKEW")
    ) {
        return new TimestampSkewError(
            "API key timestamp is outside the allowed skew window.",
            options,
        );
    }

    if (ce.code === Code.InvalidArgument && ce.rawMessage === WITHDRAW_DEADLINE_EXPIRED_MESSAGE) {
        return new WithdrawDeadlineExpiredError(
            "Withdraw signature deadline has passed. Prepare the withdraw again.",
            options,
        );
    }

    // Connect reports non-Connect HTTP error bodies as "HTTP <status>" with a lossy
    // code (e.g. 501 → Unknown), so map the real status. Bare 404 keeps Connect's
    // Unimplemented: it means the route is missing, not the resource.
    if (!detail && httpStatus && httpStatus !== "404") {
        return errorFromHttpStatus(Number(httpStatus), message, {
            ...options,
            retryAfterMs: parseRetryAfterMs(ce),
        });
    }

    // Not a rate limit: the same request is refused again, so it must not read as retryable.
    if (
        (detail?.service === "request" && detail.code === "REQUEST_TOO_LARGE") ||
        (ce.code === Code.ResourceExhausted &&
            !detail &&
            ce.rawMessage === REQUEST_TOO_LARGE_MESSAGE)
    ) {
        return new RequestTooLargeError(
            "Request is over the API's size limit. Send a smaller one.",
            options,
        );
    }

    // A malformed X-API-RECV-WINDOW arrives as unauthenticated, but the
    // credentials are fine: the request is wrong, so do not log the caller out.
    if (detail?.service === "auth" && detail.code === "AUTH_RECV_WINDOW_INVALID") {
        return new ValidationError(
            withFallback("API key receive window must be 1 to 60000 milliseconds."),
            options,
        );
    }

    if (detail?.service === "auth" && detail.code === "AUTH_RESOURCE_NOT_FOUND") {
        return new ResourceNotFoundError(withFallback("Resource not found."), options);
    }

    if (detail?.service === "auth" && detail.code === "AUTH_REVISION_CONFLICT") {
        return new RevisionConflictError(
            withFallback("Resource changed since it was last read."),
            options,
        );
    }

    // Shares AlreadyExists with IDEMPOTENCY_CONFLICT; mapped on its own so callers get the other alert.
    if (detail?.service === "alerts" && detail.code === "ALERT_ALREADY_EXISTS") {
        return new PriceAlertAlreadyExistsError(
            withFallback("An active price alert with the same condition already exists."),
            { ...options, existingAlertId: detail.existingAlertId },
        );
    }

    // Arrives as Aborted, which would otherwise map to a retryable TransientError.
    if (detail?.service === "alerts" && detail.code === "REVISION_CONFLICT") {
        return new RevisionConflictError(
            withFallback("Price alert changed since it was last read."),
            options,
        );
    }

    // Arrives as ResourceExhausted, which would otherwise map to a retryable RateLimitError;
    // it clears only when one of the account's exports finishes.
    if (detail?.service === "ledger" && detail.code === "STATEMENT_EXPORT_LIMIT_REACHED") {
        return new PreconditionFailedError(
            withFallback(
                "The account already has the most statement exports queued or in progress. Wait for one to finish (statementExports.list shows their status), then create a new one.",
            ),
            options,
        );
    }

    // Arrive as ResourceExhausted, but clear only after the account's 6 hour conversion window
    // or the target's daily limit, not on a quick retry. DUST_BUSY stays a RateLimitError.
    if (detail?.service === "internal_transfer" && detail.code === "DUST_WINDOW_ACTIVE") {
        return new PreconditionFailedError(
            withFallback(
                "The account converted dust in the last 6 hours, or a conversion is still processing. Try again once 6 hours have passed since the last conversion.",
            ),
            options,
        );
    }
    if (detail?.service === "internal_transfer" && detail.code === "DUST_DAILY_LIMIT") {
        return new PreconditionFailedError(
            withFallback(
                "The target asset reached its daily dust conversion limit. Try again tomorrow or pick another target asset.",
            ),
            options,
        );
    }
    if (detail?.service === "internal_transfer" && detail.code === "IDEMPOTENCY_KEY_ABANDONED") {
        return new PreconditionFailedError(
            withFallback(
                "Nothing moved under this idempotency key, and nothing will. Send the transfer or batch again under a new idempotency key.",
            ),
            options,
        );
    }
    if (detail?.service === "internal_transfer" && detail.code === "BATCH_REQUEST_HASH_MISMATCH") {
        return new PreconditionFailedError(
            withFallback(
                "The stored batch under this idempotency key has a different request fingerprint.",
            ),
            options,
        );
    }

    // Arrives as ResourceExhausted, which would otherwise map to a retryable RateLimitError;
    // it clears only when one of the funding account's open swaps ends.
    if (detail?.service === "swap" && detail.code === "OPEN_SWAP_LIMIT") {
        return new PreconditionFailedError(
            withFallback(
                "The funding account has reached its open swap limit. Retry once an open swap ends.",
            ),
            options,
        );
    }

    // Arrives as Aborted, which would otherwise map to a retryable TransientError.
    if (
        detail?.service === "assistant" &&
        detail.code === "TELEGRAM_APPROVAL_LIMITS_REVISION_CONFLICT"
    ) {
        return new RevisionConflictError(
            withFallback("Telegram approval limits changed since they were last read."),
            options,
        );
    }

    if (detail?.service === "strategies" && detail.code === "DRAFT_REVISION_CONFLICT") {
        return new RevisionConflictError(
            withFallback("Strategy draft changed since it was last read."),
            options,
        );
    }
    if (detail?.service === "strategies" && detail.code === "NOTES_REVISION_CONFLICT") {
        return new RevisionConflictError(
            withFallback("Strategy notes changed since they were last read."),
            options,
        );
    }
    // Arrives as Aborted, which would otherwise map to a retryable TransientError or generic conflict.
    if (detail?.service === "strategies" && detail.code === "BOT_PAUSE_ID_MISMATCH") {
        return new RevisionConflictError(
            withFallback(
                "Bot is no longer in the expected pause. Read the bot again before resuming.",
            ),
            options,
        );
    }
    if (detail?.service === "lending" && detail.code === "SETTINGS_REVISION_CONFLICT") {
        return new RevisionConflictError(
            withFallback("Lending settings changed since they were last read."),
            options,
        );
    }
    // Arrives as FailedPrecondition; detail.currentPositionRevision carries the current revision.
    if (detail?.service === "lending" && detail.code === "POSITION_CHANGED") {
        return new RevisionConflictError(
            withFallback("Lending position changed since the expected revision."),
            options,
        );
    }
    if (detail?.service === "lending" && detail.code === "SETTINGS_CHANGE_PENDING") {
        return new PreconditionFailedError(
            withFallback("A previous lending settings change is still being applied."),
            options,
        );
    }
    if (detail?.service === "orders" && detail.code === "TRIGGER_WRITE_VERSION_MISMATCH") {
        return new RevisionConflictError(
            withFallback("Trigger changed since it was last read."),
            options,
        );
    }
    if (detail?.service === "orders" && FINAL_ORDER_CODES.has(detail.code)) {
        return new PreconditionFailedError(withFallback("Precondition failed."), options);
    }
    // Arrives as ResourceExhausted, which would otherwise map to a retryable RateLimitError;
    // it clears only when another API key disarms its cancel-all-after timer.
    if (detail?.service === "orders" && detail.code === "CANCEL_ALL_AFTER_KEY_LIMIT_REACHED") {
        return new PreconditionFailedError(
            withFallback(
                "Eight other API keys already arm cancel-all-after timers on this account.",
            ),
            options,
        );
    }
    // Arrives as ResourceExhausted, which would otherwise map to a retryable RateLimitError;
    // it clears only when an existing auto-withdraw rule is deleted.
    if (detail?.service === "withdraw" && detail.code === "AUTO_WITHDRAW_RULE_LIMIT_REACHED") {
        return new PreconditionFailedError(
            withFallback("The account already holds the maximum number of auto-withdraw rules."),
            options,
        );
    }
    // Not transient whatever its transport code: nothing moves until the liquidation ends.
    if (detail?.service === "withdraw" && detail.code === "ACCOUNT_LIQUIDATING") {
        return new PreconditionFailedError(
            withFallback(
                "The account is being liquidated, so no collateral can leave it. Once the liquidation has ended, send a new request with a new idempotency key.",
            ),
            options,
        );
    }

    // The detail's retryAfter says when; it can be a day away for the daily backtest limit, and is
    // unset for the limit on backtests at once, which clears when one finishes.
    if (
        detail?.service === "strategies" &&
        (detail.code === "SCENARIO_RUN_LIMIT_REACHED" || detail.code === "BACKTEST_LIMIT_REACHED")
    ) {
        return new RateLimitError(withFallback("Rate limit exceeded."), {
            ...options,
            retryAfterMs:
                detail.retryAfter === undefined
                    ? parseRetryAfterMs(ce)
                    : Math.max(0, detail.retryAfter - Date.now()),
        });
    }

    if (detail?.service === "auth" && detail.code === "AUTH_SUBACCOUNT_CHALLENGE_INVALID") {
        return new SubaccountChallengeInvalidError(
            withFallback("Subaccount challenge is expired, replaced, or invalid."),
            options,
        );
    }
    if (detail?.service === "auth" && detail.code === "AUTH_SOCIAL_ACCOUNT_ALREADY_LINKED") {
        return new AlreadyExistsError(
            withFallback("Social account is already linked to another Polyester account."),
            options,
        );
    }
    if (detail?.service === "auth" && detail.code === "AUTH_WALLET_ALREADY_LINKED") {
        return new AlreadyExistsError(
            withFallback("Wallet is already linked to another Polyester account."),
            options,
        );
    }
    // HTTP 409 with no documented gRPC code: an Aborted one would map to a retryable
    // TransientError, but resending fails the same way.
    if (detail?.service === "auth" && detail.code === "AUTH_SUBACCOUNT_IDEMPOTENCY_CONFLICT") {
        return new AlreadyExistsError(
            withFallback(
                "Idempotency key was already used for a different sub-account request. Find the sub-account in subaccounts.list() by its idempotencyKey.",
            ),
            options,
        );
    }
    // Arrives as ResourceExhausted, which would otherwise map to a retryable RateLimitError;
    // it clears only when the main account's sub-account limit rises.
    if (detail?.service === "auth" && detail.code === "AUTH_SUBACCOUNT_LIMIT_REACHED") {
        return new PreconditionFailedError(
            withFallback("The main account has created the most sub-accounts it may have."),
            options,
        );
    }
    // Arrives as ResourceExhausted, which would otherwise map to a retryable RateLimitError;
    // Polyester cannot take another account right now, so an immediate retry does not help.
    if (detail?.service === "auth" && detail.code === "AUTH_ACCOUNT_CAPACITY_REACHED") {
        return new PreconditionFailedError(
            withFallback("Polyester cannot take another account right now. Nothing was created."),
            options,
        );
    }
    if (detail?.service === "auth" && detail.code === "AUTH_POLICY_IN_USE") {
        return new PolicyInUseError(withFallback("Policy is still in use."), options);
    }
    if (detail?.service === "auth" && detail.code === "AUTH_POLICY_LOCKED") {
        return new PolicyLockedError(withFallback("Policy is locked."), options);
    }
    if (detail?.service === "auth" && detail.code === "AUTH_POLICY_SCOPE_MISMATCH") {
        return new PolicyScopeMismatchError(
            withFallback("Policy does not belong to the target account scope."),
            options,
        );
    }
    if (detail?.service === "auth" && detail.code === "AUTH_MFA_LAST_FACTOR_REQUIRED") {
        return new MfaLastFactorRequiredError(
            withFallback("At least one active MFA factor must remain enrolled."),
            options,
        );
    }
    if (detail?.service === "auth" && detail.code === "AUTH_INTERNAL_ERROR") {
        return new InternalServerError(withFallback("Internal server error."), options);
    }

    const mfaVerificationReason = getMfaVerificationFailureReason(detail);
    if (mfaVerificationReason) {
        return new MfaVerificationError(
            withFallback("MFA verification failed."),
            mfaVerificationReason,
            options,
        );
    }

    const mfaKind = mfaErrorKind(detail);
    if (mfaKind) {
        return new MFA_ERROR_CLASSES[mfaKind](
            withFallback("Multi-factor authentication required."),
            options,
        );
    }

    // Checked before rate limits and the transport code: these arrive as
    // DeadlineExceeded, which would otherwise map to a retryable TimeoutError.
    if (detail?.service === "orders" && detail.code.endsWith("_OUTCOME_UNKNOWN")) {
        return new OutcomeUnknownError(
            withFallback("Outcome unknown; read the current state before retrying."),
            options,
        );
    }

    // The withdrawal exists and its funds may have moved; no request the caller sends settles it.
    if (detail?.service === "withdraw" && detail.code === "WITHDRAWAL_UNRESOLVED") {
        return new OutcomeUnknownError(
            withFallback(
                "The withdrawal under this idempotency key exists and its funds may have moved. Keep the key and send no other withdrawal for it; Polyester resolves it.",
            ),
            options,
        );
    }

    // Arrive as Aborted or FailedPrecondition, which would otherwise read as a definite refusal:
    // an attempt under this key may have moved funds, so a new key could move them twice.
    if (
        (detail?.service === "withdraw" &&
            (detail.code === "CONFLICT" || detail.code === "FUNDS_LOCK_CONFLICT")) ||
        (detail?.service === "internal_transfer" && detail.code === "FUNDS_LOCK_CONFLICT")
    ) {
        return new OutcomeUnknownError(
            withFallback(
                "Outcome unknown. Send the identical request again with the same idempotency key, never with a new one.",
            ),
            options,
        );
    }

    // Arrives as Unavailable, which would otherwise read as retryable: only the identical request
    // (same requestId, terms and notAfter) or a read of it is safe.
    if (detail?.service === "lending" && detail.code === "OUTCOME_UNKNOWN") {
        return new OutcomeUnknownError(
            withFallback(
                "Lending request outcome unknown; resend the identical request or read it with getRequest.",
            ),
            options,
        );
    }

    // Arrives as Unavailable; mapped on its own so callers get the claim ID.
    if (detail?.service === "claims" && detail.code === "CLAIM_OUTCOME_UNKNOWN") {
        return new ClaimOutcomeUnknownError(
            withFallback("Daily claim payout is not confirmed yet; check the claim status."),
            { ...options, claimId: detail.claimId },
        );
    }

    if (detail?.service === "orders" && detail.code === "REQUEST_DEADLINE_EXCEEDED") {
        return new RequestDeadlineExceededError(
            withFallback("Request receive window ended before admission; nothing changed."),
            options,
        );
    }

    // Arrives as DeadlineExceeded. This attempt did nothing, but an earlier one under the same
    // idempotency key may have, so unlike for an order the message must not say nothing changed.
    if (
        (detail?.service === "withdraw" ||
            detail?.service === "internal_transfer" ||
            detail?.service === "swap") &&
        detail.code === "REQUEST_DEADLINE_EXCEEDED"
    ) {
        return new RequestDeadlineExceededError(
            withFallback(
                "Request time limit passed before this attempt was committed; it moved no funds, but an earlier attempt with the same idempotency key may have. Send the same request again, with the same idempotency key if it has one.",
            ),
            options,
        );
    }

    // Arrives as FailedPrecondition, but nothing executed and the cause is a signing clock ahead
    // of the exchange, so it is retryable like TIMESTAMP_SKEW: a retry signs again.
    if (detail?.service === "orders" && detail.code === "REQUEST_TIMESTAMP_AHEAD") {
        return new TimestampSkewError(
            withFallback(
                "Request deadline is too far ahead of the exchange clock; nothing changed.",
            ),
            options,
        );
    }

    if (detail?.service === "orders" && detail.code === "STALE_QUOTE") {
        return new StaleQuoteError(withFallback("The submitted market quote is stale."), options);
    }

    const rateLimit =
        detail?.service === "orders" || detail?.service === "rate_limit"
            ? detail.rateLimit
            : undefined;
    // The rate limiter could not decide: an outage, not a refusal for quota. It is no proof that a
    // write was refused, so `withUnknownWriteOutcome` turns it into an unknown outcome on those.
    if (rateLimit?.reason === "authority_unavailable") {
        return new ServiceUnavailableError(withFallback("Service unavailable."), {
            ...options,
            retryAfterMs: safeRetryAfterMs(rateLimit) ?? parseRetryAfterMs(ce),
        });
    }
    if (
        rateLimit ||
        ((detail?.service === "orders" ||
            detail?.service === "withdraw" ||
            detail?.service === "internal_transfer" ||
            detail?.service === "claims") &&
            detail.code === "RATE_LIMIT_EXCEEDED") ||
        (detail?.service === "orders" && detail.code === "OVERLOADED") ||
        (detail?.service === "lending" &&
            (detail.code === "RATE_LIMIT_EXCEEDED" || detail.code === "SYSTEM_RATE_LIMITED"))
    ) {
        return new RateLimitError(withFallback("Rate limit exceeded."), {
            ...options,
            rateLimit,
            retryAfterMs: safeRetryAfterMs(rateLimit) ?? parseRetryAfterMs(ce),
        });
    }

    if (hasTransientServiceError(detail)) {
        return new ServiceUnavailableError(withFallback("Service unavailable."), {
            ...options,
            retryAfterMs: parseRetryAfterMs(ce),
        });
    }

    switch (ce.code) {
        case Code.InvalidArgument:
        case Code.OutOfRange:
            return new ValidationError(withFallback("Invalid request."), options);
        case Code.NotFound:
            return new ResourceNotFoundError(withFallback("Resource not found."), options);
        case Code.AlreadyExists:
            return new AlreadyExistsError(withFallback("Resource already exists."), options);
        case Code.PermissionDenied:
            return new PermissionError(withFallback("Permission denied."), options);
        case Code.Unauthenticated:
            return new AuthenticationError(withFallback("Authentication required."), options);
        case Code.FailedPrecondition:
            return new PreconditionFailedError(withFallback("Precondition failed."), options);
        case Code.ResourceExhausted:
            return new RateLimitError(withFallback("Rate limit exceeded."), {
                ...options,
                retryAfterMs: parseRetryAfterMs(ce),
            });
        case Code.DeadlineExceeded:
            return new TimeoutError(withFallback("Request timed out."), options);
        case Code.Unavailable:
            return new ServiceUnavailableError(withFallback("Service unavailable."), {
                ...options,
                retryAfterMs: parseRetryAfterMs(ce),
            });
        case Code.Unimplemented:
            return new NotImplementedError(withFallback("Operation not implemented."), options);
        case Code.Aborted:
            if (isRetryableAbortedDetail(detail)) {
                return new TransientError(
                    withFallback("Operation aborted by the backend."),
                    options,
                );
            }
            if (detail || hasConnectErrorDetail(ce)) {
                return new PreconditionFailedError(
                    withFallback("Operation was refused because of a conflict."),
                    options,
                );
            }
            return new TransientError(withFallback("Operation aborted by the backend."), options);
        default:
            // Connect reads 200 bodies outside the SDK fetch wrapper, so a connection
            // dropped mid-body arrives as Unknown with the raw fetch TypeError as cause.
            if (ce.code === Code.Unknown && isFetchNetworkError(ce.cause)) {
                return new NetworkError("Transport request failed", options);
            }
            // Gateways sometimes surface outages as Unknown with this stock phrase.
            if (/service temporarily unavailable/i.test(message)) {
                return new ServiceUnavailableError(withFallback("Service unavailable."), {
                    ...options,
                    retryAfterMs: parseRetryAfterMs(ce),
                });
            }
            return new InternalServerError(withFallback("Internal server error."), options);
    }
}

function getMfaVerificationFailureReason(
    detail: PolyesterErrorDetail | undefined,
): MfaVerificationFailureReason | null {
    if (detail?.service === "auth" && detail.code === "AUTH_MFA_CHALLENGE_INVALID") {
        return "challenge-invalid";
    }
    if (detail?.service === "auth" && detail.code === "AUTH_MFA_CHALLENGE_LOCKED") {
        return "challenge-locked";
    }
    if (detail?.service === "auth" && detail.code === "AUTH_MFA_OTP_INVALID") return "otp-invalid";
    if (detail?.service === "auth" && detail.code === "AUTH_MFA_RECOVERY_INVALID") {
        return "recovery-code-invalid";
    }
    if (
        (detail?.service === "auth" && detail.code === "AUTH_MFA_PASSKEY_CREDENTIAL_INVALID") ||
        (detail?.service === "auth" && detail.code === "AUTH_MFA_PASSKEY_VERIFY_FAILED")
    ) {
        return "passkey-invalid";
    }

    return null;
}

function findPolyesterErrorInCauseChain(err: unknown): PolyesterError | null {
    let current: unknown = err;
    for (let depth = 0; depth < 5 && current instanceof Error; depth++) {
        current = current.cause;
        if (current instanceof PolyesterError) return current;
    }
    return null;
}

/**
 * Converts any RPC-layer failure into its typed SDK error. Abort errors and
 * caller-canceled requests pass through unchanged, as do errors that are
 * already typed (e.g. a `NetworkError` from the SDK fetch wrapper).
 * `AbortSignal.timeout()` expiries become {@link TimeoutError}, whether the
 * timeout signal was passed by the caller or added by an interceptor. Prefer the
 * `timeoutMs` request option, which Connect reports as `DeadlineExceeded`.
 */
export function toPolyesterError(err: unknown): unknown {
    if (err instanceof PolyesterError) return err;
    if (isTimeoutAbortError(err)) return new TimeoutError("Request timed out.", { cause: err });
    if (isAbortError(err)) return err;
    if (err instanceof ConnectError) {
        if (err.code === Code.Canceled) {
            return !hasResponseMetadata(err) && TIMEOUT_ABORT_MESSAGE_RE.test(err.rawMessage)
                ? new TimeoutError("Request timed out.", { cause: err })
                : err;
        }
        const wrapped = findPolyesterErrorInCauseChain(err);
        if (wrapped) return wrapped;
        return connectErrorToPolyesterError(err);
    }
    return err;
}

export function callerAbortError(signal: AbortSignal): DOMException | TimeoutError {
    const reason: unknown = signal.reason;
    if (isTimeoutAbortError(reason))
        return new TimeoutError("Request timed out.", { cause: reason });
    return preAbortedError(signal);
}

// A signal that fired before the call started is a cancellation even when it was
// a timeout: a retryable TimeoutError would let retry loops spin on a dead signal.
export function preAbortedError(signal: AbortSignal): DOMException {
    const reason: unknown = signal.reason;
    return reason instanceof DOMException && reason.name === "AbortError"
        ? reason
        : new DOMException("Request canceled.", "AbortError");
}

async function toTransportError(err: unknown, signal?: AbortSignal): Promise<unknown> {
    if (signal?.aborted && err instanceof ConnectError && err.code === Code.Canceled) {
        return callerAbortError(signal);
    }
    await loadErrorDetailDecoders(err);
    return toPolyesterError(err);
}

async function* mapStreamErrors<T>(
    source: AsyncIterable<T>,
    signal?: AbortSignal,
): AsyncIterable<T> {
    try {
        yield* source;
    } catch (err) {
        throw await toTransportError(err, signal);
    }
}

/**
 * Interceptor that converts every RPC failure (unary and streaming) into the
 * typed {@link PolyesterError} hierarchy. Installed outermost by
 * `createTransports`, so callers of SDK services always see typed errors.
 */
export function createErrorMappingInterceptor(): Interceptor {
    return (next) => async (req) => {
        try {
            const res = await next(req);
            if (res.stream) {
                return { ...res, message: mapStreamErrors(res.message) };
            }
            return res;
        } catch (err) {
            await loadErrorDetailDecoders(err);
            throw toPolyesterError(err);
        }
    };
}

// non-idempotent writes whose outcome is unknown after a timeout, dropped transport connection or rate limiter outage, and for order and trigger writes any unexplained 503; a retry could apply them twice.
const UNKNOWN_OUTCOME_ON_TIMEOUT = new Set([
    "auth.v1.ApiKeyService.CreateApiKey",
    "auth.v1.PolicyService.CreateApiPolicy",
    "auth.v1.PolicyService.CreateSubaccountPolicy",
    "auth.v1.MFAService.RegenerateRecoveryCodes",
    // The `*_OUTCOME_UNKNOWN` detail tells these apart, but the public edge replaces a 502 or 504
    // body with its own page, so a bare 502 or 504 on these writes must read as unknown too.
    "orders.v1.OrdersService.CreateOrder",
    // CancelOrderList is idempotent; a create resent without its own clientListId is a new list.
    "orders.v1.OrdersService.CreateOrderList",
    "orders.v1.OrdersService.BatchCreateOrders",
    "orders.v1.OrdersService.ModifyOrder",
    "orders.v1.OrdersService.BatchReplaceOrders",
    "orders.v1.OrdersService.CancelOrder",
    "orders.v1.OrdersService.BatchCancelOrders",
    "orders.v1.OrdersService.CancelAllOrders",
    "orders.v1.OrdersService.CancelAllAfter",
    "triggers.v1.TriggersService.CreateTrigger",
    "triggers.v1.TriggersService.CreateOco",
    "triggers.v1.TriggersService.ModifyTrigger",
    "triggers.v1.TriggersService.CancelTrigger",
    "triggers.v1.TriggersService.BatchCancelTriggers",
    "triggers.v1.TriggersService.CancelAllTriggers",
    "triggers.v1.TriggersService.CancelOco",
    "triggers.v1.TriggersService.PauseTrigger",
    "triggers.v1.TriggersService.ResumeTrigger",
    // A caller resending without its own requestId would send a new request; see lending.supply.
    "lending.v1.LendingService.Supply",
    "lending.v1.LendingService.Withdraw",
    "lending.v1.LendingService.Repay",
    // CancelAlert is idempotent and ListAlerts changed nothing, so only these two.
    "alerts.v1.PriceAlertService.CreateAlert",
    "alerts.v1.PriceAlertService.UpdateAlert",
]);

// Refused as a whole, these may have applied some items already.
const BATCH_WRITES = new Set([
    "orders.v1.OrdersService.BatchCreateOrders",
    "orders.v1.OrdersService.BatchCancelOrders",
]);

/** Codes that can refuse a whole batch after some of its items were taken, whatever their status. */
const BATCH_REFUSED_MIDWAY_CODES: ReadonlySet<string> = new Set([
    "PAIR_BACKLOGGED",
    "CELL_BACKLOGGED",
    "SHARD_BACKLOGGED",
    "BORROW_CAPACITY_UNAVAILABLE",
    "INDEX_PRICE_STALE",
    "LENDING_POOL_UNAVAILABLE",
    "QUICKSWAP_BROKER_FEE_TERMS_UNAVAILABLE",
    "QUICKSWAP_BROKER_ACCOUNT_UNAVAILABLE",
    "QUICKSWAP_ACCOUNT_OWNER_UNKNOWN",
    // How a code newer than this build reads; it may be one of these.
    "UNSPECIFIED",
]);

function isBatchRefusedMidway(err: PolyesterError): boolean {
    return err.detail?.service === "orders" && BATCH_REFUSED_MIDWAY_CODES.has(err.detail.code);
}

/**
 * Whether a refused order or trigger write may have been taken anyway: always with `UNAVAILABLE` and
 * `UPSTREAM_ERROR`, and with any other 503 unless its code says that nothing changed.
 */
function mayHaveTakenOrderWrite(err: PolyesterError): boolean {
    const { detail } = err;
    // Refused before the request was read.
    if (detail?.service === "auth") return false;
    if (detail?.service === "orders" && detail.code !== "UNSPECIFIED") {
        if (detail.code === "UNAVAILABLE" || detail.code === "UPSTREAM_ERROR") return true;
        return err instanceof ServiceUnavailableError && !RETRYABLE_ORDER_CODES.has(detail.code);
    }
    return err instanceof ServiceUnavailableError || err.status === 503;
}

function withUnknownWriteOutcome(
    method: { name: string; parent: { typeName: string } },
    err: unknown,
): unknown {
    // A price alert create or update answered SERVICE_UNAVAILABLE may have been applied; a
    // ListAlerts call changed nothing, and CancelAlert is idempotent, so both stay retryable.
    if (
        err instanceof ServiceUnavailableError &&
        err.detail?.service === "alerts" &&
        err.detail.code === "SERVICE_UNAVAILABLE" &&
        method.parent.typeName === "alerts.v1.PriceAlertService" &&
        (method.name === "CreateAlert" || method.name === "UpdateAlert")
    ) {
        return new OutcomeUnknownError(
            "Outcome unknown; the alert change may have been applied. Resend it with the same idempotencyKey, or list the alerts before retrying.",
            { cause: err, detail: err.detail, status: err.status },
        );
    }
    const methodName = `${method.parent.typeName}.${method.name}`;
    if (!UNKNOWN_OUTCOME_ON_TIMEOUT.has(methodName)) return err;
    if (!(err instanceof PolyesterError) || err instanceof OutcomeUnknownError) return err;
    if (
        BATCH_WRITES.has(methodName) &&
        (isBatchRefusedMidway(err) || mayHaveTakenOrderWrite(err))
    ) {
        return new OutcomeUnknownError(
            "Outcome unknown; some items of the batch may have been applied. Resend the same items with the same requestId within 90 seconds of the first attempt; after that, read the orders back first.",
            { cause: err },
        );
    }
    if (/^(?:orders|triggers)\./u.test(methodName) && mayHaveTakenOrderWrite(err)) {
        return new OutcomeUnknownError(
            "Outcome unknown; the order or trigger change may have been applied. Read it back before retrying.",
            { cause: err },
        );
    }
    const isTimeout = err instanceof TimeoutError;
    const isAmbiguousGatewayError =
        err instanceof ServiceUnavailableError &&
        !err.detail &&
        (err.status === 502 || err.status === 504);
    const isNetworkFailure = err instanceof NetworkError;
    const isRateLimiterOutage =
        err instanceof ServiceUnavailableError &&
        (err.detail?.service === "orders" || err.detail?.service === "rate_limit") &&
        err.detail.rateLimit?.reason === "authority_unavailable";
    if (!isTimeout && !isAmbiguousGatewayError && !isNetworkFailure && !isRateLimiterOutage) {
        return err;
    }
    return new OutcomeUnknownError(
        "Outcome unknown; the write may have been applied. Read the current state before retrying.",
        { cause: err },
    );
}

/**
 * Wraps a Connect transport so errors are translated after Connect's call
 * runner has applied its own error normalization.
 */
export function createErrorMappingTransport(transport: Transport): Transport {
    return {
        async unary(method, signal, timeoutMs, header, input, contextValues) {
            if (signal?.aborted) throw preAbortedError(signal);
            try {
                return await transport.unary(
                    method,
                    signal,
                    timeoutMs,
                    header,
                    input,
                    contextValues,
                );
            } catch (error) {
                throw withUnknownWriteOutcome(method, await toTransportError(error, signal));
            }
        },
        async stream(method, signal, timeoutMs, header, input, contextValues) {
            if (signal?.aborted) throw preAbortedError(signal);
            try {
                const response = await transport.stream(
                    method,
                    signal,
                    timeoutMs,
                    header,
                    input,
                    contextValues,
                );
                return { ...response, message: mapStreamErrors(response.message, signal) };
            } catch (error) {
                throw await toTransportError(error, signal);
            }
        },
    };
}
