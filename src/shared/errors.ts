import type { PolyesterErrorDetail } from "./error-detail.js";
export type { PolyesterErrorDetail } from "./error-detail.js";
import type { RateLimitDetail } from "./rate-limit.schemas.js";

/**
 * Typed error hierarchy for the Polyester SDK.
 *
 * Every error raised by the SDK extends {@link PolyesterError}, which carries a
 * stable machine-readable `code` and a `retryable` flag. The tree splits on
 * retryability so callers can triage with a single `instanceof` check:
 *
 * ```
 * PolyesterError                     code                        retryable
 * ├── TransientError                 TRANSIENT_FAILURE           true
 * │   ├── NetworkError               NETWORK_ERROR               true
 * │   ├── TimeoutError               TIMEOUT                     true
 * │   ├── RateLimitError             RATE_LIMITED                true
 * │   ├── TimestampSkewError         TIMESTAMP_SKEW              true
 * │   │   └── RequestDeadlineExceededError REQUEST_DEADLINE_EXCEEDED
 * │   ├── ServiceUnavailableError    SERVICE_UNAVAILABLE         true
 * │   └── ClaimOutcomeUnknownError   CLAIM_OUTCOME_UNKNOWN       true
 * ├── RequestError                   REQUEST_FAILED              false
 * │   ├── ValidationError            VALIDATION_FAILED           false
 * │   │   ├── StaleQuoteError            STALE_QUOTE
 * │   │   ├── WithdrawDeadlineExpiredError WITHDRAW_DEADLINE_EXPIRED
 * │   │   └── PolicyScopeMismatchError   POLICY_SCOPE_MISMATCH
 * │   ├── ResourceNotFoundError      RESOURCE_NOT_FOUND          false
 * │   ├── RequestTooLargeError       REQUEST_TOO_LARGE           false
 * │   ├── NotImplementedError        NOT_IMPLEMENTED             false
 * │   ├── AlreadyExistsError         ALREADY_EXISTS              false
 * │   │   ├── UserOperationAlreadyKnownError USER_OPERATION_ALREADY_KNOWN
 * │   │   └── PriceAlertAlreadyExistsError   ALERT_ALREADY_EXISTS
 * │   ├── PermissionError            PERMISSION_DENIED           false
 * │   ├── AuthenticationError        UNAUTHENTICATED             false
 * │   ├── PreconditionFailedError    PRECONDITION_FAILED         false
 * │   │   ├── RevisionConflictError          REVISION_CONFLICT
 * │   │   ├── PolicyInUseError               POLICY_IN_USE
 * │   │   ├── PolicyLockedError              POLICY_LOCKED
 * │   │   ├── SubaccountChallengeInvalidError SUBACCOUNT_CHALLENGE_INVALID
 * │   │   └── MfaLastFactorRequiredError     MFA_LAST_FACTOR_REQUIRED
 * │   ├── ConfigurationError         INVALID_CONFIGURATION       false
 * │   ├── MfaRequiredError           MFA_REQUIRED                false
 * │   │   ├── MfaEnrollmentRequiredError     MFA_ENROLLMENT_REQUIRED
 * │   │   ├── StepUpRequiredError            STEP_UP_REQUIRED
 * │   │   └── SessionElevationRequiredError  SESSION_ELEVATION_REQUIRED
 * │   ├── MfaVerificationError       MFA_VERIFICATION_FAILED     false
 * │   ├── OutcomeUnknownError        OUTCOME_UNKNOWN             false
 * │   │   └── UserOperationSendTimeoutError USER_OPERATION_SEND_TIMEOUT false
 * │   └── UserOperationNotExecutedError USER_OPERATION_NOT_EXECUTED false
 * ├── InternalServerError            INTERNAL_SERVER_ERROR       false
 * └── RealtimeError                  REALTIME_ERROR              varies
 * ```
 *
 * Catalog errors (`CatalogLookupError`, `CatalogConversionError`, …) plug into
 * the same tree under `RequestError`/`ValidationError`.
 *
 * Errors mapped from RPC failures keep the original `ConnectError` as `cause`
 * and carry the response's `status` when available.
 *
 * @example
 * ```ts
 * try {
 *   await client.orders.createSpotOrder(input);
 * } catch (err) {
 *   if (err instanceof RateLimitError) await sleep(err.retryAfterMs ?? 1000);
 *   else if (err instanceof TransientError) retry();
 *   else if (err instanceof StepUpRequiredError) promptForMfa();
 *   else throw err;
 * }
 * ```
 */

/** Stable machine-readable codes carried by built-in SDK errors. */
export type PolyesterErrorCode =
    | "TRANSIENT_FAILURE"
    | "NETWORK_ERROR"
    | "TIMEOUT"
    | "RATE_LIMITED"
    | "TIMESTAMP_SKEW"
    | "REQUEST_DEADLINE_EXCEEDED"
    | "SERVICE_UNAVAILABLE"
    | "CLAIM_OUTCOME_UNKNOWN"
    | "REQUEST_FAILED"
    | "VALIDATION_FAILED"
    | "STALE_QUOTE"
    | "WITHDRAW_DEADLINE_EXPIRED"
    | "RESOURCE_NOT_FOUND"
    | "REQUEST_TOO_LARGE"
    | "NOT_IMPLEMENTED"
    | "ALREADY_EXISTS"
    | "USER_OPERATION_ALREADY_KNOWN"
    | "ALERT_ALREADY_EXISTS"
    | "USER_OPERATION_SEND_TIMEOUT"
    | "OUTCOME_UNKNOWN"
    | "USER_OPERATION_NOT_EXECUTED"
    | "PERMISSION_DENIED"
    | "UNAUTHENTICATED"
    | "PRECONDITION_FAILED"
    | "REVISION_CONFLICT"
    | "SUBACCOUNT_CHALLENGE_INVALID"
    | "POLICY_IN_USE"
    | "POLICY_LOCKED"
    | "POLICY_SCOPE_MISMATCH"
    | "INVALID_CONFIGURATION"
    | "MFA_REQUIRED"
    | "MFA_ENROLLMENT_REQUIRED"
    | "STEP_UP_REQUIRED"
    | "SESSION_ELEVATION_REQUIRED"
    | "MFA_LAST_FACTOR_REQUIRED"
    | "MFA_VERIFICATION_FAILED"
    | "INTERNAL_SERVER_ERROR"
    | "REALTIME_ERROR"
    | "CATALOG_LOOKUP_MISS"
    | "CATALOG_NOT_READY"
    | "CATALOG_CONVERSION_INVALID"
    | "CATALOG_VALIDATION_FAILED";

export interface PolyesterErrorOptions {
    /** Underlying error, typically the original `ConnectError` for RPC failures. */
    cause?: unknown;
    /** Recognized structured backend rejection, decoded at the RPC boundary. */
    detail?: PolyesterErrorDetail;
    /** HTTP status of the failed response. */
    status?: number;
}

const CONNECT_ERROR_PREFIX_RE = /^(?:\[[a-z][a-z0-9_-]*]\s*)+/i;

export function normalizeErrorMessage(message: string): string {
    return message.replace(CONNECT_ERROR_PREFIX_RE, "").trim();
}

/**
 * Base class for every error raised by the Polyester SDK.
 *
 * Check `retryable` (or `instanceof TransientError`) to decide whether the
 * same call can be safely retried, and switch on `code` for exhaustive,
 * minification-safe handling.
 */
export abstract class PolyesterError extends Error {
    /** Stable machine-readable error code, e.g. `"RATE_LIMITED"`. */
    abstract readonly code: string;
    /** Whether retrying the same operation may succeed. */
    abstract readonly retryable: boolean;
    readonly detail: PolyesterErrorDetail | undefined;
    /**
     * HTTP status of the failed response. For Connect errors that carry no raw
     * HTTP status, the Connect protocol's status for the error code.
     */
    readonly status: number | undefined;

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(normalizeErrorMessage(message), options);
        this.name = "PolyesterError";
        const inherited = options?.cause instanceof PolyesterError ? options.cause : undefined;
        this.detail = options?.detail ?? inherited?.detail;
        this.status = options?.status ?? inherited?.status;
    }
}

/**
 * A transient failure — the request may never have reached the backend or the
 * backend was temporarily unable to serve it. Follow the operation's retry
 * contract: reuse requestId for idempotent mutations. For single-order creation,
 * reconcile by clientOrderId; reusing it returns a conflict rather than replay.
 */
export class TransientError extends PolyesterError {
    readonly code: string = "TRANSIENT_FAILURE";
    readonly retryable = true;

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "TransientError";
    }
}

/** The request could not be sent or the connection failed mid-flight. */
export class NetworkError extends TransientError {
    override readonly code: string = "NETWORK_ERROR";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "NetworkError";
    }
}

/** The request timed out before the backend produced a response. */
export class TimeoutError extends TransientError {
    override readonly code: string = "TIMEOUT";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "TimeoutError";
    }
}

export interface RateLimitErrorOptions extends PolyesterErrorOptions {
    /** Suggested wait before retrying, when the backend provided one. */
    retryAfterMs?: number;
    /** Structured quota state attached to the rejection, when provided. */
    rateLimit?: RateLimitDetail;
}

/** The backend rejected the request due to rate limiting. */
export class RateLimitError extends TransientError {
    override readonly code: string = "RATE_LIMITED";
    /** Suggested wait before retrying, in milliseconds, when known. */
    readonly retryAfterMs?: number;
    /** Structured quota state attached to the rejection, when provided. */
    readonly rateLimit?: RateLimitDetail;

    constructor(message: string, options?: RateLimitErrorOptions) {
        super(message, options);
        this.name = "RateLimitError";
        this.retryAfterMs = options?.retryAfterMs;
        this.rateLimit = options?.rateLimit;
    }
}

/**
 * The API-key signature timestamp fell outside the backend's skew window, e.g.
 * because the request waited too long in the runtime's fetch queue during a
 * large concurrent burst, or the local clock drifted. Retrying the call signs
 * it again with a fresh timestamp; bound concurrency if it recurs. An order or trigger write
 * whose deadline lies too far ahead of the exchange clock (detail code `REQUEST_TIMESTAMP_AHEAD`,
 * with `detail.deadlineHorizon`) maps here too: nothing executed.
 */
export class TimestampSkewError extends TransientError {
    override readonly code: string = "TIMESTAMP_SKEW";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "TimestampSkewError";
    }
}

/**
 * A write passed authentication, but its time limit (`X-API-TIMESTAMP` plus
 * `recvWindow`, or its own timeout) ended before it was committed. This attempt
 * changed nothing, and retrying the call signs it again with a fresh timestamp.
 *
 * For an order or trigger write (`detail.service` is `orders`) nothing changed, so
 * a retry is safe. For a withdrawal, internal transfer, dust conversion or swap, an
 * earlier attempt with the same `idempotencyKey` may have moved funds: retry the
 * identical request with that key, never with a new one.
 */
export class RequestDeadlineExceededError extends TimestampSkewError {
    override readonly code: string = "REQUEST_DEADLINE_EXCEEDED";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "RequestDeadlineExceededError";
    }
}

/**
 * The backend is temporarily unavailable (e.g. overloaded or restarting).
 *
 * An order or trigger write throws it only when nothing changed and a retry may pass;
 * `detail.code` says what to wait for. With `ORDER_MODIFY_IN_PROGRESS` or
 * `ORDER_PLACEMENT_PENDING`, wait 10 ms, double up to 1 s with up to 50 % random time on top, and
 * stop after 8 attempts. With `ATTACHED_EXIT_WORKING` or `OCO_EXIT_WORKING`, retry once the exit
 * order has ended.
 */
export class ServiceUnavailableError extends TransientError {
    override readonly code: string = "SERVICE_UNAVAILABLE";
    /** The server's `Retry-After`, in milliseconds, when it sent one. */
    readonly retryAfterMs?: number;

    constructor(message: string, options?: PolyesterErrorOptions & { retryAfterMs?: number }) {
        super(message, options);
        this.name = "ServiceUnavailableError";
        this.retryAfterMs = options?.retryAfterMs;
    }
}

export interface ClaimOutcomeUnknownErrorOptions extends PolyesterErrorOptions {
    /** Claim the error concerns, when the backend named it. */
    claimId?: string;
}

/**
 * Today's daily claim is recorded and its payout was submitted, but its result could not be
 * confirmed. Treat it as a pending claim, not a failure: the claim is never paid twice, so poll
 * `claims.getDailyClaimStatus` until `claimId` matches and the claim is `claimed`, or retry
 * `claims.claimDailyReward` to get its current state.
 */
export class ClaimOutcomeUnknownError extends TransientError {
    override readonly code: string = "CLAIM_OUTCOME_UNKNOWN";
    /** Claim the error concerns, when the backend named it. */
    readonly claimId: string | undefined;

    constructor(message: string, options?: ClaimOutcomeUnknownErrorOptions) {
        super(message, options);
        this.name = "ClaimOutcomeUnknownError";
        this.claimId = options?.claimId;
    }
}

/**
 * The request itself was rejected — retrying the identical call will fail the
 * same way. Fix the input, authentication, or permissions first.
 */
export class RequestError extends PolyesterError {
    readonly code: string = "REQUEST_FAILED";
    readonly retryable = false;

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "RequestError";
    }
}

/** The request input failed validation (client- or server-side). */
export class ValidationError extends RequestError {
    override readonly code: string = "VALIDATION_FAILED";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "ValidationError";
    }
}

/** The submitted client reference quote exceeded the market's configured drift limit. */
export class StaleQuoteError extends ValidationError {
    override readonly code = "STALE_QUOTE" as const;

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "StaleQuoteError";
    }
}

/**
 * The withdraw's signed deadline passed at least a minute ago by the server's
 * clock and its idempotency key holds no withdrawal, so nothing moved. Prepare
 * (and sign) the withdraw again; a prepared withdraw signs again on its next
 * `submit`. When it recurs, the device clock runs behind the server's.
 */
export class WithdrawDeadlineExpiredError extends ValidationError {
    override readonly code: string = "WITHDRAW_DEADLINE_EXPIRED";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "WithdrawDeadlineExpiredError";
    }
}

/**
 * The request body was over the endpoint's size limit (HTTP 413). The limit is
 * fixed per endpoint, so the same request fails again; send a smaller one.
 */
export class RequestTooLargeError extends RequestError {
    override readonly code: string = "REQUEST_TOO_LARGE";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "RequestTooLargeError";
    }
}

/** The requested resource does not exist (or is not visible to the caller). */
export class ResourceNotFoundError extends RequestError {
    override readonly code: string = "RESOURCE_NOT_FOUND";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "ResourceNotFoundError";
    }
}

/** The backend does not implement the requested operation (HTTP 501 / Connect `unimplemented`). */
export class NotImplementedError extends RequestError {
    override readonly code: string = "NOT_IMPLEMENTED";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "NotImplementedError";
    }
}

/** The resource already exists (e.g. a duplicate `clientOrderId`). */
export class AlreadyExistsError extends RequestError {
    override readonly code: string = "ALREADY_EXISTS";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "AlreadyExistsError";
    }
}

export interface PriceAlertAlreadyExistsErrorOptions extends PolyesterErrorOptions {
    /** The caller's other active alert the request matches. */
    existingAlertId?: string;
}

/**
 * The caller already has an active price alert with the same market, direction, price source
 * and price, so `priceAlerts.create` created nothing, or `priceAlerts.update` changed nothing.
 * `existingAlertId` (`alr_…`) is that other alert: keep it, change it, or cancel one of the two.
 * Distinct from a reused idempotency key, which stays a plain {@link AlreadyExistsError}.
 */
export class PriceAlertAlreadyExistsError extends AlreadyExistsError {
    override readonly code: string = "ALERT_ALREADY_EXISTS";
    /** The caller's other active alert the request matches, when the backend named it. */
    readonly existingAlertId: string | undefined;

    constructor(message: string, options?: PriceAlertAlreadyExistsErrorOptions) {
        super(message, options);
        this.name = "PriceAlertAlreadyExistsError";
        this.existingAlertId = options?.existingAlertId;
    }
}

/**
 * The bundler already holds this exact UserOperation (it answered "Already
 * known"), so the earlier submission is still pending. Wait on `userOpHash`
 * instead of signing again; a new operation would execute a second time.
 */
export class UserOperationAlreadyKnownError extends AlreadyExistsError {
    override readonly code: string = "USER_OPERATION_ALREADY_KNOWN";
    readonly userOpHash: `0x${string}`;

    constructor(message: string, userOpHash: `0x${string}`, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "UserOperationAlreadyKnownError";
        this.userOpHash = userOpHash;
    }
}

/**
 * An order, trigger, or UserOperation change was sent but not confirmed in time
 * (or the transport failed before a reply arrived), so it may still apply. Not
 * retryable: read the current state or wait on the operation hash before sending
 * it again. `detail.code` names the operation when provided by the server, e.g.
 * `ORDER_CREATE_OUTCOME_UNKNOWN`. An order or trigger write also throws it for `UNAVAILABLE`,
 * `UPSTREAM_ERROR`, and any other HTTP 503 whose code doesn't say that nothing changed.
 *
 * `orders.batchCreate` and `orders.batchCancel` also throw it when the exchange refuses the whole
 * batch with a code that can follow some of its items, e.g. `PAIR_BACKLOGGED`: some items may have
 * been applied. Resend the same items with the same `requestId` within 90 seconds of the first
 * attempt; after that, read the orders back first.
 *
 * A withdrawal or internal transfer throws it when its funds may have moved. After
 * `CONFLICT` or `FUNDS_LOCK_CONFLICT`, send the identical request again later with the
 * same `idempotencyKey`, never with a new one. After `WITHDRAWAL_UNRESOLVED`, keep the
 * key and send no other withdrawal for it: Polyester resolves it.
 */
export class OutcomeUnknownError extends RequestError {
    override readonly code: string = "OUTCOME_UNKNOWN";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "OutcomeUnknownError";
    }
}

/**
 * `eth_sendUserOperation` timed out or lost its response after the
 * UserOperation was signed. The bundler may still have accepted it, so the
 * outcome is unknown rather than rejected. Wait on `userOpHash` instead of
 * signing again; a new operation could execute a second time. Not retryable for
 * the same reason.
 */
export class UserOperationSendTimeoutError extends OutcomeUnknownError {
    override readonly code: string = "USER_OPERATION_SEND_TIMEOUT";
    readonly userOpHash: `0x${string}`;

    constructor(message: string, userOpHash: `0x${string}`, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "UserOperationSendTimeoutError";
        this.userOpHash = userOpHash;
    }
}

/** The caller is authenticated but not allowed to perform this operation. */
export class PermissionError extends RequestError {
    override readonly code: string = "PERMISSION_DENIED";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "PermissionError";
    }
}

/** The caller is not authenticated (missing, expired, or invalid credentials). */
export class AuthenticationError extends RequestError {
    override readonly code: string = "UNAUTHENTICATED";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "AuthenticationError";
    }
}

/** The system is not in a state that allows this operation (e.g. insufficient balance). */
export class PreconditionFailedError extends RequestError {
    override readonly code: string = "PRECONDITION_FAILED";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "PreconditionFailedError";
    }
}

/**
 * The resource changed after it was read, so the submitted expected revision
 * is stale. Refetch and let the caller reconcile; do not blindly retry.
 */
export class RevisionConflictError extends PreconditionFailedError {
    override readonly code: string = "REVISION_CONFLICT";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "RevisionConflictError";
    }
}

/**
 * The subaccount authorization is expired, replaced by a newer challenge, already
 * consumed, or has an invalid signature. Request a fresh challenge via
 * `subaccounts.createChallenge`. Temporary verification failures surface as
 * `ServiceUnavailableError` instead; retry those with the same signed challenge.
 */
export class SubaccountChallengeInvalidError extends PreconditionFailedError {
    override readonly code: string = "SUBACCOUNT_CHALLENGE_INVALID";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "SubaccountChallengeInvalidError";
    }
}

/** The policy cannot be removed while accounts or API keys still use it. */
export class PolicyInUseError extends PreconditionFailedError {
    override readonly code: string = "POLICY_IN_USE";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "PolicyInUseError";
    }
}

/** The policy is locked against the requested mutation. */
export class PolicyLockedError extends PreconditionFailedError {
    override readonly code: string = "POLICY_LOCKED";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "PolicyLockedError";
    }
}

/** The policy does not belong to the account scope targeted by the request. */
export class PolicyScopeMismatchError extends ValidationError {
    override readonly code: string = "POLICY_SCOPE_MISMATCH";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "PolicyScopeMismatchError";
    }
}

/** The SDK was configured incorrectly (bad environment, missing credentials, …). */
export class ConfigurationError extends RequestError {
    override readonly code: string = "INVALID_CONFIGURATION";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "ConfigurationError";
    }
}

/**
 * The operation requires additional multi-factor authentication. Catch this
 * class to handle all MFA flows, or the subclasses to branch per flow.
 */
export class MfaRequiredError extends RequestError {
    override readonly code: string = "MFA_REQUIRED";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "MfaRequiredError";
    }
}

/** The user must enroll in MFA before this operation can proceed. */
export class MfaEnrollmentRequiredError extends MfaRequiredError {
    override readonly code: string = "MFA_ENROLLMENT_REQUIRED";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "MfaEnrollmentRequiredError";
    }
}

/** The operation requires a fresh MFA step-up proof (retry with `X-Auth-Step-Up`). */
export class StepUpRequiredError extends MfaRequiredError {
    override readonly code: string = "STEP_UP_REQUIRED";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "StepUpRequiredError";
    }
}

/**
 * The operation requires an MFA-elevated session (an MFA challenge completed in the last
 * 30 minutes), not a one-use step-up proof. The server refuses with `AUTH_MFA_ELEVATION_REQUIRED`
 * or `MFA_ELEVATION_REQUIRED`.
 */
export class SessionElevationRequiredError extends MfaRequiredError {
    override readonly code: string = "SESSION_ELEVATION_REQUIRED";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "SessionElevationRequiredError";
    }
}

/** The requested deletion would leave the account without an active MFA factor. */
export class MfaLastFactorRequiredError extends PreconditionFailedError {
    override readonly code: string = "MFA_LAST_FACTOR_REQUIRED";

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "MfaLastFactorRequiredError";
    }
}

/** The reason an MFA challenge could not be completed. */
export type MfaVerificationFailureReason =
    | "challenge-invalid"
    | "challenge-locked"
    | "otp-invalid"
    | "recovery-code-invalid"
    | "passkey-invalid";

/**
 * An expected MFA verification rejection. Callers should select their own
 * user-facing copy from `reason` instead of displaying the backend message.
 */
export class MfaVerificationError extends RequestError {
    override readonly code: string = "MFA_VERIFICATION_FAILED";

    constructor(
        message: string,
        readonly reason: MfaVerificationFailureReason,
        options?: PolyesterErrorOptions,
    ) {
        super(message, options);
        this.name = "MfaVerificationError";
    }
}

/**
 * The backend failed unexpectedly or returned a malformed response. Not
 * automatically retryable — the failure may recur and mutations may have
 * partially applied.
 */
export class InternalServerError extends PolyesterError {
    readonly code: string = "INTERNAL_SERVER_ERROR";
    readonly retryable = false;

    constructor(message: string, options?: PolyesterErrorOptions) {
        super(message, options);
        this.name = "InternalServerError";
    }
}

export interface RealtimeErrorOptions extends PolyesterErrorOptions {
    /** Centrifugo protocol, disconnect, or unsubscribe code; 0 when none applies. */
    realtimeCode?: number;
    /** True when the realtime client is already retrying on its own. */
    retryable?: boolean;
}

/**
 * A realtime subscription failure reported by the server or the websocket
 * client. `retryable` errors (e.g. code 109, token expired) are being retried
 * automatically; only non-retryable ones end the subscription.
 */
export class RealtimeError extends PolyesterError {
    readonly code = "REALTIME_ERROR" as const;
    readonly retryable: boolean;
    readonly realtimeCode: number;

    constructor(message: string, options?: RealtimeErrorOptions) {
        super(message, options);
        this.name = "RealtimeError";
        this.realtimeCode = options?.realtimeCode ?? 0;
        this.retryable = options?.retryable ?? false;
    }
}

/**
 * Checks whether an error represents an aborted request (caller-initiated via
 * `AbortSignal`). Aborts are intentionally NOT part of the {@link PolyesterError}
 * tree and are never retryable.
 */
export function isAbortError(err: unknown): boolean {
    return err instanceof DOMException && err.name === "AbortError";
}

/** Checks whether an error is the `TimeoutError` raised by `AbortSignal.timeout()`. */
export function isTimeoutAbortError(err: unknown): boolean {
    return err instanceof DOMException && err.name === "TimeoutError";
}

const FETCH_NETWORK_ERROR_MESSAGE_RE =
    /^(failed to fetch|networkerror when attempting to fetch resource\.?|load failed|network error)$/i;

const BUN_SOCKET_CLOSED_MESSAGE_RE = /^the socket connection was closed unexpectedly\b/i;

const FETCH_NETWORK_ERROR_CODES = new Set([
    "UND_ERR_SOCKET",
    // A body cut short on a `Connection: close` response (keep-alive reports UND_ERR_SOCKET).
    "UND_ERR_RES_CONTENT_LENGTH_MISMATCH",
    "UND_ERR_BODY_TIMEOUT",
    "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_HEADERS_TIMEOUT",
    "UND_ERR_CLOSED",
    "UND_ERR_DESTROYED",
    "ERR_SOCKET_CLOSED",
    "ERR_HTTP2_STREAM_ERROR",
    "ERR_HTTP2_SESSION_ERROR",
    "ConnectionClosed",
    "ConnectionRefused",
    "FailedToOpenSocket",
    "ECONNRESET",
    "ECONNREFUSED",
    "ECONNABORTED",
    "EPIPE",
    "ETIMEDOUT",
    "ENOTFOUND",
    "EHOSTUNREACH",
    "ENETUNREACH",
    "EAI_AGAIN",
]);

function hasFetchNetworkErrorCode(err: unknown): boolean {
    let current: unknown = err;
    for (let depth = 0; depth < 3 && current && typeof current === "object"; depth++) {
        const code = "code" in current ? current.code : undefined;
        if (typeof code === "string" && FETCH_NETWORK_ERROR_CODES.has(code)) return true;
        current = "cause" in current ? current.cause : undefined;
    }
    return false;
}

/**
 * Checks whether an error is a connection failure a runtime `fetch` (browser,
 * Node undici, or Bun) raises when the connection drops, either on the request
 * or while reading the response body.
 */
export function isFetchNetworkError(err: unknown): boolean {
    if (!(err instanceof Error)) return false;
    if (err instanceof TypeError && FETCH_NETWORK_ERROR_MESSAGE_RE.test(err.message)) return true;
    // Bun surfaces mid-body socket drops as Error/TypeError with a socket code or message;
    // Node (undici) wraps them in `TypeError("terminated" | "fetch failed", { cause })`.
    if (hasFetchNetworkErrorCode(err)) return true;
    return BUN_SOCKET_CLOSED_MESSAGE_RE.test(err.message);
}

/** Maps a plain HTTP status code onto the SDK error tree. */
export function errorFromHttpStatus(
    status: number,
    message: string,
    options?: RateLimitErrorOptions,
): PolyesterError {
    if (status === 400 || status === 422) return new ValidationError(message, options);
    if (status === 401) return new AuthenticationError(message, options);
    if (status === 403) return new PermissionError(message, options);
    if (status === 404) return new ResourceNotFoundError(message, options);
    if (status === 408) return new TimeoutError(message, options);
    if (status === 409) return new AlreadyExistsError(message, options);
    if (status === 412) return new PreconditionFailedError(message, options);
    if (status === 413) return new RequestTooLargeError(message, options);
    if (status === 429) return new RateLimitError(message, options);
    if (status === 501) return new NotImplementedError(message, options);
    if (status === 502 || status === 503 || status === 504) {
        return new ServiceUnavailableError(message, options);
    }
    if (status >= 500) return new InternalServerError(message, options);
    if (status >= 400) return new RequestError(message, options);
    return new NetworkError(message, options);
}

/**
 * The bundler reported a UserOperation as definitively not executed, so nothing
 * moved on chain: `rejected` (dropped by the bundler, often for a fee below the
 * current price) or `failed` (its bundle transaction reverted). Submitting a
 * fresh operation is safe.
 */
export class UserOperationNotExecutedError extends RequestError {
    override readonly code: string = "USER_OPERATION_NOT_EXECUTED";
    readonly userOpHash: `0x${string}`;
    /** The bundler's `pimlico_getUserOperationStatus` result. */
    readonly bundlerStatus: "rejected" | "failed";

    constructor(
        message: string,
        userOpHash: `0x${string}`,
        bundlerStatus: "rejected" | "failed",
        options?: PolyesterErrorOptions,
    ) {
        super(message, options);
        this.name = "UserOperationNotExecutedError";
        this.userOpHash = userOpHash;
        this.bundlerStatus = bundlerStatus;
    }
}
