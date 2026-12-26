import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { beforeAll, describe, expect, it } from "vitest";
import {
    CatalogConversionError,
    CatalogLookupError,
    CatalogNotReadyError,
    CatalogValidationFailedError,
} from "../catalogs/types.js";
import { AuthErrorCode, AuthErrorDetailSchema } from "../gen/auth/v1/auth_pb.js";
import { formatPublicId } from "../utils/public-id.js";
import { loadErrorDetailDecoders } from "./error-detail.js";
import {
    RequestErrorCode,
    RequestErrorDetailSchema,
} from "../gen/polyester/api/v1/request_error_pb.js";
import {
    ErrorCode as WithdrawErrorCode,
    ErrorDetailSchema as WithdrawErrorDetailSchema,
} from "../gen/chain/withdraw/v1/withdraw_pb.js";
import {
    ErrorCode as MarketDataErrorCode,
    ErrorDetailSchema as MarketDataErrorDetailSchema,
} from "../gen/marketdata/v1/marketdata_pb.js";
import {
    ErrorCode as OrderbookErrorCode,
    ErrorDetailSchema as OrderbookErrorDetailSchema,
} from "../gen/orderbook/v1/orderbook_pb.js";
import {
    ErrorCode as SwapErrorCode,
    ErrorDetailSchema as SwapErrorDetailSchema,
} from "../gen/swap/v1/swap_pb.js";
import {
    ErrorCode as ClaimsErrorCode,
    ErrorDetailSchema as ClaimsErrorDetailSchema,
} from "../gen/claims/v1/claims_pb.js";
import {
    ErrorCode as OrderErrorCode,
    ErrorDetailSchema as OrderErrorDetailSchema,
} from "../gen/orders/v1/orders_pb.js";
import {
    ErrorCode as StrategiesErrorCode,
    ErrorDetailSchema as StrategiesErrorDetailSchema,
} from "../gen/strategies/v1/strategies_pb.js";
import {
    ErrorCode as InternalTransferErrorCode,
    ErrorDetailSchema as InternalTransferErrorDetailSchema,
} from "../gen/transfer/v1/internal_transfer_pb.js";
import {
    FailureReason,
    LimiterScope,
    PolicyClass,
    RateLimitDetailSchema,
    RefillModel,
} from "../gen/polyester/ratelimit/v1/types_pb.js";
import {
    isFreshStepUpRequiredError,
    isMfaEnrollmentRequiredError,
    isMfaLastFactorRequiredError,
    isSessionElevationRequiredError,
} from "../utils/connect-mfa-errors.js";
import {
    formatConnectError,
    formatUserFacingError,
    isPolicyInUseError,
    isPolicyLockedError,
    isPolicyScopeMismatchError,
    isResourceNotFoundError,
    isRevisionConflictError,
    isRetryableError,
} from "../utils/errors.js";
import {
    connectErrorToPolyesterError,
    detectMfaErrorKind,
    parseRetryAfterHeader,
    toPolyesterError,
} from "./connect-error-mapping.js";
import {
    AlreadyExistsError,
    AuthenticationError,
    ClaimOutcomeUnknownError,
    ConfigurationError,
    errorFromHttpStatus,
    InternalServerError,
    NotImplementedError,
    MfaEnrollmentRequiredError,
    MfaLastFactorRequiredError,
    MfaRequiredError,
    MfaVerificationError,
    NetworkError,
    OutcomeUnknownError,
    PermissionError,
    PolicyInUseError,
    PolicyLockedError,
    PolicyScopeMismatchError,
    PolyesterError,
    PreconditionFailedError,
    RateLimitError,
    RequestTooLargeError,
    RequestDeadlineExceededError,
    RequestError,
    ResourceNotFoundError,
    RevisionConflictError,
    SubaccountChallengeInvalidError,
    ServiceUnavailableError,
    SessionElevationRequiredError,
    StepUpRequiredError,
    TimeoutError,
    TimestampSkewError,
    TransientError,
    ValidationError,
    type PolyesterErrorCode,
} from "./errors.js";
import * as errorsModule from "./errors.js";
import * as catalogTypesModule from "../catalogs/types.js";

function authDetailError(message: string, code: Code, authCode: AuthErrorCode): ConnectError {
    return new ConnectError(message, code, undefined, [
        { desc: AuthErrorDetailSchema, value: create(AuthErrorDetailSchema, { code: authCode }) },
    ]);
}

// These tests cover mapping, not loading: SDK transports load detail decoders
// on demand (see error-detail.test.ts and transports.test.ts).
beforeAll(() => loadErrorDetailDecoders());

describe("error hierarchy", () => {
    it("splits on retryability", () => {
        const transient = [
            new NetworkError("n"),
            new TimeoutError("t"),
            new RateLimitError("r"),
            new ServiceUnavailableError("s"),
        ];
        for (const err of transient) {
            expect(err).toBeInstanceOf(TransientError);
            expect(err).toBeInstanceOf(PolyesterError);
            expect(err.retryable).toBe(true);
        }

        const request = [
            new ValidationError("v"),
            new ResourceNotFoundError("n"),
            new AlreadyExistsError("a"),
            new PermissionError("p"),
            new AuthenticationError("a"),
            new PreconditionFailedError("p"),
            new RevisionConflictError("r"),
            new PolicyInUseError("p"),
            new PolicyLockedError("p"),
            new PolicyScopeMismatchError("p"),
            new ConfigurationError("c"),
            new MfaEnrollmentRequiredError("m"),
            new StepUpRequiredError("s"),
            new SessionElevationRequiredError("s"),
            new MfaLastFactorRequiredError("m"),
            new MfaVerificationError("v", "otp-invalid"),
        ];
        for (const err of request) {
            expect(err).toBeInstanceOf(RequestError);
            expect(err).toBeInstanceOf(PolyesterError);
            expect(err).not.toBeInstanceOf(TransientError);
            expect(err.retryable).toBe(false);
        }

        expect(new InternalServerError("i").retryable).toBe(false);
    });

    it("exposes stable codes and names", () => {
        expect(new RateLimitError("r").code).toBe("RATE_LIMITED");
        expect(new RateLimitError("r").name).toBe("RateLimitError");
        expect(new ValidationError("v").code).toBe("VALIDATION_FAILED");
        expect(new RevisionConflictError("r").code).toBe("REVISION_CONFLICT");
        expect(new RevisionConflictError("r").name).toBe("RevisionConflictError");
        expect(new PolicyInUseError("p").code).toBe("POLICY_IN_USE");
        expect(new PolicyLockedError("p").code).toBe("POLICY_LOCKED");
        expect(new PolicyScopeMismatchError("p").code).toBe("POLICY_SCOPE_MISMATCH");
        expect(new ConfigurationError("c").code).toBe("INVALID_CONFIGURATION");
        expect(new MfaVerificationError("m", "otp-invalid").code).toBe("MFA_VERIFICATION_FAILED");
    });

    it("lists every built-in error code in PolyesterErrorCode", () => {
        const unionCodes: Record<PolyesterErrorCode, true> = {
            TRANSIENT_FAILURE: true,
            NETWORK_ERROR: true,
            TIMEOUT: true,
            RATE_LIMITED: true,
            TIMESTAMP_SKEW: true,
            REQUEST_DEADLINE_EXCEEDED: true,
            SERVICE_UNAVAILABLE: true,
            CLAIM_OUTCOME_UNKNOWN: true,
            REQUEST_FAILED: true,
            VALIDATION_FAILED: true,
            STALE_QUOTE: true,
            WITHDRAW_DEADLINE_EXPIRED: true,
            RESOURCE_NOT_FOUND: true,
            NOT_IMPLEMENTED: true,
            ALREADY_EXISTS: true,
            USER_OPERATION_ALREADY_KNOWN: true,
            ALERT_ALREADY_EXISTS: true,
            USER_OPERATION_SEND_TIMEOUT: true,
            OUTCOME_UNKNOWN: true,
            USER_OPERATION_NOT_EXECUTED: true,
            PERMISSION_DENIED: true,
            UNAUTHENTICATED: true,
            PRECONDITION_FAILED: true,
            REVISION_CONFLICT: true,
            SUBACCOUNT_CHALLENGE_INVALID: true,
            POLICY_IN_USE: true,
            POLICY_LOCKED: true,
            POLICY_SCOPE_MISMATCH: true,
            INVALID_CONFIGURATION: true,
            MFA_REQUIRED: true,
            MFA_ENROLLMENT_REQUIRED: true,
            STEP_UP_REQUIRED: true,
            SESSION_ELEVATION_REQUIRED: true,
            MFA_LAST_FACTOR_REQUIRED: true,
            MFA_VERIFICATION_FAILED: true,
            INTERNAL_SERVER_ERROR: true,
            REALTIME_ERROR: true,
            REQUEST_TOO_LARGE: true,
            CATALOG_LOOKUP_MISS: true,
            CATALOG_NOT_READY: true,
            CATALOG_CONVERSION_INVALID: true,
            CATALOG_VALIDATION_FAILED: true,
        };
        // constructors that need more than a message
        const ctorArgs: Record<string, unknown[]> = {
            CatalogConversionError: ["price", "bad"],
            CatalogLookupError: ["market", "pair", "BTC-USD"],
            CatalogValidationFailedError: [[]],
            MfaVerificationError: ["m", "otp-invalid"],
            UserOperationNotExecutedError: ["m", "0x00", "rejected"],
        };

        const classCodes = new Set<string>();
        for (const [name, value] of Object.entries({ ...errorsModule, ...catalogTypesModule })) {
            if (typeof value !== "function" || value === PolyesterError) continue;
            if (!(value.prototype instanceof PolyesterError)) continue;
            const err = Reflect.construct(value, ctorArgs[name] ?? ["m"]) as PolyesterError;
            classCodes.add(err.code);
        }

        expect([...classCodes].sort()).toEqual(Object.keys(unionCodes).sort());
    });

    it("groups MFA flows under MfaRequiredError", () => {
        expect(new MfaEnrollmentRequiredError("m")).toBeInstanceOf(MfaRequiredError);
        expect(new StepUpRequiredError("s")).toBeInstanceOf(MfaRequiredError);
        expect(new SessionElevationRequiredError("s")).toBeInstanceOf(MfaRequiredError);
    });

    it("keeps catalog errors in the tree", () => {
        expect(new CatalogLookupError("market", "pair", "BTC-USD")).toBeInstanceOf(RequestError);
        expect(new CatalogNotReadyError()).toBeInstanceOf(RequestError);
        expect(new CatalogConversionError("price", "bad")).toBeInstanceOf(ValidationError);
        expect(
            new CatalogValidationFailedError([{ field: "qty", rule: "min", message: "too small" }]),
        ).toBeInstanceOf(ValidationError);
        expect(new CatalogLookupError("market", "pair", "BTC-USD").retryable).toBe(false);
        expect(new CatalogLookupError("market", "pair", "BTC-USD").code).toBe(
            "CATALOG_LOOKUP_MISS",
        );
    });

    it("preserves the cause chain", () => {
        const cause = new TypeError("Failed to fetch");
        const err = new NetworkError("Transport request failed", { cause });
        expect(err.cause).toBe(cause);
    });

    it("normalizes Connect-style prefixes in typed SDK error messages", () => {
        expect(new ValidationError("[unknown] bad order").message).toBe("bad order");
        expect(new ValidationError("[UNKNOWN] [invalid-argument] bad order").message).toBe(
            "bad order",
        );
        expect(errorFromHttpStatus(400, "[invalid_argument] Insufficient funds.").message).toBe(
            "Insufficient funds.",
        );
    });
});

describe("connectErrorToPolyesterError", () => {
    const cases: Array<[Code, new (...args: never[]) => PolyesterError]> = [
        [Code.InvalidArgument, ValidationError],
        [Code.OutOfRange, ValidationError],
        [Code.NotFound, ResourceNotFoundError],
        [Code.AlreadyExists, AlreadyExistsError],
        [Code.PermissionDenied, PermissionError],
        [Code.Unauthenticated, AuthenticationError],
        [Code.FailedPrecondition, PreconditionFailedError],
        [Code.ResourceExhausted, RateLimitError],
        [Code.DeadlineExceeded, TimeoutError],
        [Code.Unavailable, ServiceUnavailableError],
        [Code.Aborted, TransientError],
        [Code.Internal, InternalServerError],
        [Code.Unknown, InternalServerError],
        [Code.Unimplemented, NotImplementedError],
    ];

    it.each(cases)("maps gRPC code %s", (code, expected) => {
        const ce = new ConnectError("boom", code);
        const mapped = connectErrorToPolyesterError(ce);
        expect(mapped).toBeInstanceOf(expected);
        expect(mapped.cause).toBe(ce);
    });

    it("normalizes the [code] message prefix", () => {
        const ce = new ConnectError("Insufficient funds.", Code.InvalidArgument);
        expect(ce.message).toBe("[invalid_argument] Insufficient funds.");
        expect(connectErrorToPolyesterError(ce).message).toBe("Insufficient funds.");
    });

    it("falls back to a friendly message when the backend sends none", () => {
        const mapped = connectErrorToPolyesterError(new ConnectError("", Code.NotFound));
        expect(mapped.message).toBe("Resource not found.");
    });

    it("maps the auth resource-not-found detail regardless of gRPC code", () => {
        const ce = authDetailError(
            "gone",
            Code.PermissionDenied,
            AuthErrorCode.AUTH_RESOURCE_NOT_FOUND,
        );
        expect(connectErrorToPolyesterError(ce)).toBeInstanceOf(ResourceNotFoundError);
    });

    it("preserves terms acceptance details as a non-retryable precondition failure", () => {
        const raw = authDetailError(
            "Accept the current terms.",
            Code.FailedPrecondition,
            AuthErrorCode.AUTH_TERMS_NOT_ACCEPTED,
        );
        const mapped = connectErrorToPolyesterError(raw);
        expect(mapped).toBeInstanceOf(PreconditionFailedError);
        expect(mapped.retryable).toBe(false);
        expect(mapped.detail).toMatchObject({ service: "auth", code: "AUTH_TERMS_NOT_ACCEPTED" });
        expect(mapped.cause).toBe(raw);
    });

    it("preserves claim social verification details as a non-retryable precondition failure", () => {
        const raw = new ConnectError(
            "Verify an X or Discord account.",
            Code.FailedPrecondition,
            undefined,
            [
                {
                    desc: ClaimsErrorDetailSchema,
                    value: create(ClaimsErrorDetailSchema, {
                        code: ClaimsErrorCode.SOCIAL_VERIFICATION_REQUIRED,
                    }),
                },
            ],
        );
        const mapped = connectErrorToPolyesterError(raw);
        expect(mapped).toBeInstanceOf(PreconditionFailedError);
        expect(mapped.retryable).toBe(false);
        expect(mapped.detail).toEqual({
            service: "claims",
            code: "SOCIAL_VERIFICATION_REQUIRED",
        });
    });

    it("maps social-account-already-linked details to a non-retryable error regardless of gRPC code", () => {
        const raw = authDetailError(
            "",
            Code.Aborted,
            AuthErrorCode.AUTH_SOCIAL_ACCOUNT_ALREADY_LINKED,
        );
        const mapped = connectErrorToPolyesterError(raw);

        expect(mapped).toBeInstanceOf(AlreadyExistsError);
        expect(mapped.retryable).toBe(false);
        expect(mapped.detail).toMatchObject({
            service: "auth",
            code: "AUTH_SOCIAL_ACCOUNT_ALREADY_LINKED",
        });
        expect(mapped.message).toBe(
            "Social account is already linked to another Polyester account.",
        );
    });

    it("maps wallet-already-linked logins to a terminal AlreadyExistsError", () => {
        const mapped = connectErrorToPolyesterError(
            authDetailError("", Code.AlreadyExists, AuthErrorCode.AUTH_WALLET_ALREADY_LINKED),
        );

        expect(mapped).toBeInstanceOf(AlreadyExistsError);
        expect(mapped.retryable).toBe(false);
        expect(mapped.detail).toMatchObject({
            service: "auth",
            code: "AUTH_WALLET_ALREADY_LINKED",
        });
        expect(mapped.message).toBe("Wallet is already linked to another Polyester account.");
    });

    it.each([Code.AlreadyExists, Code.Aborted])(
        "maps a sub-account idempotency conflict to a terminal AlreadyExistsError (%s)",
        (code) => {
            const mapped = connectErrorToPolyesterError(
                authDetailError("", code, AuthErrorCode.AUTH_SUBACCOUNT_IDEMPOTENCY_CONFLICT),
            );

            expect(mapped).toBeInstanceOf(AlreadyExistsError);
            expect(mapped.retryable).toBe(false);
            expect(mapped.detail).toMatchObject({
                service: "auth",
                code: "AUTH_SUBACCOUNT_IDEMPOTENCY_CONFLICT",
            });
        },
    );

    it("maps stale subaccount challenge details regardless of gRPC code", () => {
        const raw = authDetailError(
            "",
            Code.FailedPrecondition,
            AuthErrorCode.AUTH_SUBACCOUNT_CHALLENGE_INVALID,
        );
        const mapped = connectErrorToPolyesterError(raw);

        expect(mapped).toBeInstanceOf(SubaccountChallengeInvalidError);
        expect(mapped).toBeInstanceOf(PreconditionFailedError);
        expect(mapped.code).toBe("SUBACCOUNT_CHALLENGE_INVALID");
        expect(mapped.retryable).toBe(false);
        expect(mapped.message).toBe("Subaccount challenge is expired, replaced, or invalid.");
    });

    it("maps revision-conflict details before generic aborted handling", () => {
        const raw = authDetailError("", Code.Aborted, AuthErrorCode.AUTH_REVISION_CONFLICT);
        const mapped = connectErrorToPolyesterError(raw);

        expect(mapped).toBeInstanceOf(RevisionConflictError);
        expect(mapped).toBeInstanceOf(PreconditionFailedError);
        expect(mapped).not.toBeInstanceOf(TransientError);
        expect(mapped.code).toBe("REVISION_CONFLICT");
        expect(mapped.retryable).toBe(false);
        expect(isRetryableError(raw)).toBe(false);
        expect(isRetryableError(mapped)).toBe(false);
        expect(mapped.message).toBe("Resource changed since it was last read.");
        expect(mapped.cause).toBe(raw);
    });

    it("maps structured auth internal failures before transport-code handling", () => {
        const raw = authDetailError("", Code.PermissionDenied, AuthErrorCode.AUTH_INTERNAL_ERROR);
        const mapped = connectErrorToPolyesterError(raw);

        expect(mapped).toBeInstanceOf(InternalServerError);
        expect(mapped.message).toBe("Internal server error.");
        expect(mapped.cause).toBe(raw);
    });

    it("maps temporarily unavailable auth details to a retryable error regardless of gRPC code", () => {
        const raw = authDetailError(
            "",
            Code.FailedPrecondition,
            AuthErrorCode.AUTH_TEMPORARILY_UNAVAILABLE,
        );
        const mapped = connectErrorToPolyesterError(raw);

        expect(mapped).toBeInstanceOf(ServiceUnavailableError);
        expect(mapped.retryable).toBe(true);
    });

    it("keeps an ended session a non-retryable authentication error", () => {
        const raw = authDetailError("", Code.Unauthenticated, AuthErrorCode.AUTH_SESSION_ENDED);
        const mapped = connectErrorToPolyesterError(raw);

        expect(mapped).toBeInstanceOf(AuthenticationError);
        expect(mapped.retryable).toBe(false);
        expect(isRetryableError(raw)).toBe(false);
        expect(mapped.detail).toMatchObject({ code: "AUTH_SESSION_ENDED" });
    });

    it("keeps unstructured aborted errors transient", () => {
        const mapped = connectErrorToPolyesterError(new ConnectError("aborted", Code.Aborted));

        expect(mapped).toBeInstanceOf(TransientError);
        expect(mapped.retryable).toBe(true);
    });

    it("maps ABORTED with a recognised or unrecognised backend ErrorDetail to a definite non-retryable PreconditionFailedError, except retryable claims CONFLICT", () => {
        // Recognised typed error detail on ABORTED is definite and non-retryable.
        const orderConflict = new ConnectError("version mismatch", Code.Aborted, undefined, [
            {
                desc: OrderErrorDetailSchema,
                value: create(OrderErrorDetailSchema, {
                    code: OrderErrorCode.CONFLICT_DUPLICATE_CLIENT_ORDER_ID,
                }),
            },
        ]);
        const mappedOrder = connectErrorToPolyesterError(orderConflict);
        expect(mappedOrder).toBeInstanceOf(PreconditionFailedError);
        expect(mappedOrder).not.toBeInstanceOf(TransientError);
        expect(mappedOrder.retryable).toBe(false);
        expect(isRetryableError(orderConflict)).toBe(false);
        expect(isRetryableError(mappedOrder)).toBe(false);
        expect(mappedOrder.detail).toMatchObject({
            service: "orders",
            code: "CONFLICT_DUPLICATE_CLIENT_ORDER_ID",
        });

        // Unrecognised enum code in a known backend ErrorDetail (e.g. BOT_PAUSE_ID_MISMATCH
        // or TRIGGER_WRITE_VERSION_MISMATCH before proto sync) is also definite and non-retryable.
        const unknownEnumAborted = new ConnectError("pause id mismatch", Code.Aborted, undefined, [
            {
                desc: OrderErrorDetailSchema,
                value: create(OrderErrorDetailSchema, { code: 9999 as OrderErrorCode }),
            },
        ]);
        const mappedUnknownEnum = connectErrorToPolyesterError(unknownEnumAborted);
        expect(mappedUnknownEnum).toBeInstanceOf(PreconditionFailedError);
        expect(mappedUnknownEnum).not.toBeInstanceOf(TransientError);
        expect(mappedUnknownEnum.retryable).toBe(false);
        expect(isRetryableError(unknownEnumAborted)).toBe(false);

        // Unrecognised service ErrorDetail on ABORTED is also definite and non-retryable.
        const unknownServiceAborted = Object.assign(new ConnectError("aborted", Code.Aborted), {
            details: [{ type: "future.v1.ErrorDetail", value: new Uint8Array() }],
        });
        const mappedUnknownService = connectErrorToPolyesterError(unknownServiceAborted);
        expect(mappedUnknownService).toBeInstanceOf(PreconditionFailedError);
        expect(mappedUnknownService.retryable).toBe(false);
        expect(isRetryableError(unknownServiceAborted)).toBe(false);

        // Unrecognised enum code on 4xx codes other than 401/403 stays definite and non-retryable.
        for (const code of [
            Code.InvalidArgument,
            Code.FailedPrecondition,
            Code.AlreadyExists,
            Code.NotFound,
        ]) {
            const err4xx = new ConnectError("refused", code, undefined, [
                {
                    desc: OrderErrorDetailSchema,
                    value: create(OrderErrorDetailSchema, { code: 9999 as OrderErrorCode }),
                },
            ]);
            const mapped4xx = connectErrorToPolyesterError(err4xx);
            expect(mapped4xx.retryable).toBe(false);
            expect(isRetryableError(err4xx)).toBe(false);
        }

        // Claims CONFLICT is the one contract-marked retryable ABORTED code ("Retry the request.").
        const claimsConflict = new ConnectError("concurrent claim", Code.Aborted, undefined, [
            {
                desc: ClaimsErrorDetailSchema,
                value: create(ClaimsErrorDetailSchema, { code: ClaimsErrorCode.CONFLICT }),
            },
        ]);
        const mappedClaims = connectErrorToPolyesterError(claimsConflict);
        expect(mappedClaims).toBeInstanceOf(TransientError);
        expect(mappedClaims.retryable).toBe(true);
        expect(isRetryableError(claimsConflict)).toBe(true);
        expect(mappedClaims.detail).toEqual({ service: "claims", code: "CONFLICT" });
    });

    it.each([
        [AuthErrorCode.AUTH_POLICY_IN_USE, PolicyInUseError, "Policy is still in use."],
        [AuthErrorCode.AUTH_POLICY_LOCKED, PolicyLockedError, "Policy is locked."],
        [
            AuthErrorCode.AUTH_POLICY_SCOPE_MISMATCH,
            PolicyScopeMismatchError,
            "Policy does not belong to the target account scope.",
        ],
    ] as const)(
        "maps policy auth detail %s regardless of gRPC code",
        (authCode, expected, fallback) => {
            const raw = authDetailError("", Code.Unknown, authCode);
            const mapped = connectErrorToPolyesterError(raw);

            expect(mapped).toBeInstanceOf(expected);
            expect(mapped.message).toBe(fallback);
            expect(mapped.cause).toBe(raw);
        },
    );

    it("maps MFA auth details to MFA classes", () => {
        expect(
            connectErrorToPolyesterError(
                authDetailError("mfa", Code.PermissionDenied, AuthErrorCode.AUTH_STEP_UP_REQUIRED),
            ),
        ).toBeInstanceOf(StepUpRequiredError);
        expect(
            connectErrorToPolyesterError(
                authDetailError(
                    "mfa",
                    Code.FailedPrecondition,
                    AuthErrorCode.AUTH_MFA_NOT_ENROLLED,
                ),
            ),
        ).toBeInstanceOf(MfaEnrollmentRequiredError);
        const elevation = authDetailError(
            "",
            Code.PermissionDenied,
            AuthErrorCode.AUTH_MFA_ELEVATION_REQUIRED,
        );
        expect(connectErrorToPolyesterError(elevation)).toMatchObject({
            name: "SessionElevationRequiredError",
            code: "SESSION_ELEVATION_REQUIRED",
            message: "Multi-factor authentication required.",
            cause: elevation,
        });
        const strategiesElevation = new ConnectError(
            "mfa required",
            Code.PermissionDenied,
            undefined,
            [
                {
                    desc: StrategiesErrorDetailSchema,
                    value: create(StrategiesErrorDetailSchema, {
                        code: StrategiesErrorCode.MFA_ELEVATION_REQUIRED,
                    }),
                },
            ],
        );
        expect(connectErrorToPolyesterError(strategiesElevation)).toMatchObject({
            name: "SessionElevationRequiredError",
            code: "SESSION_ELEVATION_REQUIRED",
            message: "mfa required",
            detail: { service: "strategies", code: "MFA_ELEVATION_REQUIRED" },
            cause: strategiesElevation,
        });
        expect(detectMfaErrorKind(strategiesElevation)).toBe("session-elevation");
        const lastFactor = authDetailError(
            "",
            Code.FailedPrecondition,
            AuthErrorCode.AUTH_MFA_LAST_FACTOR_REQUIRED,
        );
        expect(connectErrorToPolyesterError(lastFactor)).toMatchObject({
            name: "MfaLastFactorRequiredError",
            code: "MFA_LAST_FACTOR_REQUIRED",
            message: "At least one active MFA factor must remain enrolled.",
            cause: lastFactor,
        });
    });

    it.each([
        [AuthErrorCode.AUTH_MFA_CHALLENGE_INVALID, "challenge-invalid"],
        [AuthErrorCode.AUTH_MFA_CHALLENGE_LOCKED, "challenge-locked"],
        [AuthErrorCode.AUTH_MFA_OTP_INVALID, "otp-invalid"],
        [AuthErrorCode.AUTH_MFA_RECOVERY_INVALID, "recovery-code-invalid"],
        [AuthErrorCode.AUTH_MFA_PASSKEY_CREDENTIAL_INVALID, "passkey-invalid"],
        [AuthErrorCode.AUTH_MFA_PASSKEY_VERIFY_FAILED, "passkey-invalid"],
    ] as const)("maps MFA verification detail %s", (authCode, reason) => {
        const raw = authDetailError("Invalid MFA response", Code.Unknown, authCode);
        const mapped = connectErrorToPolyesterError(raw);

        expect(mapped).toBeInstanceOf(MfaVerificationError);
        expect((mapped as MfaVerificationError).reason).toBe(reason);
        expect(mapped.message).toBe("Invalid MFA response");
        expect(mapped.cause).toBe(raw);
    });

    it("does not infer MFA requirements from mutable backend messages", () => {
        expect(
            connectErrorToPolyesterError(
                new ConnectError("fresh step-up required", Code.PermissionDenied),
            ),
        ).toBeInstanceOf(PermissionError);
        expect(
            connectErrorToPolyesterError(
                new ConnectError("you must enroll in MFA first", Code.FailedPrecondition),
            ),
        ).toBeInstanceOf(PreconditionFailedError);
        expect(
            connectErrorToPolyesterError(
                new ConnectError("subaccount mfa required", Code.PermissionDenied),
            ),
        ).toBeInstanceOf(PermissionError);
        expect(
            connectErrorToPolyesterError(
                new ConnectError("cannot remove the last MFA factor", Code.FailedPrecondition),
            ),
        ).toBeInstanceOf(PreconditionFailedError);
    });

    it("maps a too-large request to a non-retryable RequestTooLargeError, not a rate limit", () => {
        const mapped = connectErrorToPolyesterError(
            new ConnectError("request too large", Code.ResourceExhausted, new Headers({ a: "1" })),
        );

        expect(mapped).toBeInstanceOf(RequestTooLargeError);
        expect(mapped.retryable).toBe(false);
        expect(mapped.status).toBe(429);
    });

    it("maps a RequestErrorDetail to RequestTooLargeError with its limit, whatever the message", () => {
        const mapped = connectErrorToPolyesterError(
            new ConnectError("payload rejected", Code.ResourceExhausted, undefined, [
                {
                    desc: RequestErrorDetailSchema,
                    value: create(RequestErrorDetailSchema, {
                        code: RequestErrorCode.REQUEST_TOO_LARGE,
                        limitBytes: 4096n,
                    }),
                },
            ]),
        );

        expect(mapped).toBeInstanceOf(RequestTooLargeError);
        expect(mapped.retryable).toBe(false);
        expect(mapped.detail).toEqual({
            service: "request",
            code: "REQUEST_TOO_LARGE",
            limitBytes: 4096,
        });
    });

    it("maps SDK_VERSION_UNSUPPORTED to PreconditionFailedError with the server's message", () => {
        const mapped = connectErrorToPolyesterError(
            new ConnectError(
                "Update @polyester/sdk to 0.40.0 or later.",
                Code.FailedPrecondition,
                undefined,
                [
                    {
                        desc: RequestErrorDetailSchema,
                        value: create(RequestErrorDetailSchema, {
                            code: RequestErrorCode.SDK_VERSION_UNSUPPORTED,
                        }),
                    },
                ],
            ),
        );

        expect(mapped).toBeInstanceOf(PreconditionFailedError);
        expect(mapped).not.toBeInstanceOf(RequestTooLargeError);
        expect(mapped.message).toBe("Update @polyester/sdk to 0.40.0 or later.");
        expect(mapped.detail).toEqual({ service: "request", code: "SDK_VERSION_UNSUPPORTED" });
    });

    it("keeps a resource_exhausted with an unknown RequestErrorDetail code a rate limit", () => {
        const mapped = connectErrorToPolyesterError(
            new ConnectError("slow down", Code.ResourceExhausted, undefined, [
                {
                    desc: RequestErrorDetailSchema,
                    value: create(RequestErrorDetailSchema, { code: 9 as RequestErrorCode }),
                },
            ]),
        );
        expect(mapped).toBeInstanceOf(RateLimitError);
    });

    it("parses retry-after metadata into retryAfterMs", () => {
        const metadata = new Headers({ "retry-after": "2" });
        const ce = new ConnectError("slow down", Code.ResourceExhausted, metadata);
        const mapped = connectErrorToPolyesterError(ce);
        expect(mapped).toBeInstanceOf(RateLimitError);
        expect((mapped as RateLimitError).retryAfterMs).toBe(2000);
    });

    it("parses IMF-fixdate, RFC 850, and asctime Retry-After dates in UTC", () => {
        const targetMs = Date.UTC(2026, 11, 6, 17, 42, 20);
        const nowMs = targetMs - 45_000;
        const originalNow = Date.now;
        Date.now = () => nowMs;
        try {
            expect(parseRetryAfterHeader("Sun, 06 Dec 2026 17:42:20 GMT")).toBe(45_000);
            expect(parseRetryAfterHeader("Sunday, 06-Dec-26 17:42:20 GMT")).toBe(45_000);
            expect(parseRetryAfterHeader("Sun Dec  6 17:42:20 2026")).toBe(45_000);
            expect(parseRetryAfterHeader("Sun Dec 6 17:42:20 2026")).toBe(45_000);
            expect(parseRetryAfterHeader("Sun Dec  6 17:40:00 2026")).toBe(0);
        } finally {
            Date.now = originalNow;
        }
    });

    it.each(["1e308", "0x10", "1.5", "Mon, 1.5"])(
        'rejects invalid Retry-After value "%s"',
        (value) => {
            const ce = new ConnectError(
                "slow down",
                Code.ResourceExhausted,
                new Headers({ "retry-after": value }),
            );
            const mapped = connectErrorToPolyesterError(ce);

            expect(mapped).toBeInstanceOf(RateLimitError);
            expect((mapped as RateLimitError).retryAfterMs).toBeUndefined();
        },
    );

    it("maps OVERLOADED order admission to a retryable rate limit without a wait hint", () => {
        // Nothing was admitted, so a retry cannot duplicate the request.
        const raw = new ConnectError("overloaded", Code.ResourceExhausted, undefined, [
            {
                desc: OrderErrorDetailSchema,
                value: create(OrderErrorDetailSchema, { code: OrderErrorCode.OVERLOADED }),
            },
        ]);
        const mapped = connectErrorToPolyesterError(raw);

        expect(mapped).toBeInstanceOf(RateLimitError);
        expect(mapped.retryable).toBe(true);
        expect((mapped as RateLimitError).retryAfterMs).toBeUndefined();
        expect(mapped.detail).toMatchObject({ service: "orders", code: "OVERLOADED" });
    });

    it("maps an unconfirmed daily claim to a retryable pending error with its claim ID", () => {
        const claimDetail = (claimId: string) =>
            new ConnectError(
                "claim payout result is not confirmed yet",
                Code.Unavailable,
                undefined,
                [
                    {
                        desc: ClaimsErrorDetailSchema,
                        value: create(ClaimsErrorDetailSchema, {
                            code: ClaimsErrorCode.CLAIM_OUTCOME_UNKNOWN,
                            claimId,
                        }),
                    },
                ],
            );

        const mapped = connectErrorToPolyesterError(claimDetail("dcl_1"));
        expect(mapped).toBeInstanceOf(ClaimOutcomeUnknownError);
        expect(mapped).toBeInstanceOf(TransientError);
        expect(mapped).not.toBeInstanceOf(ServiceUnavailableError);
        expect(mapped.code).toBe("CLAIM_OUTCOME_UNKNOWN");
        expect(mapped.retryable).toBe(true);
        expect((mapped as ClaimOutcomeUnknownError).claimId).toBe("dcl_1");
        expect(mapped.detail).toEqual({
            service: "claims",
            code: "CLAIM_OUTCOME_UNKNOWN",
            claimId: "dcl_1",
        });

        const unnamed = connectErrorToPolyesterError(claimDetail(""));
        expect(unnamed).toBeInstanceOf(ClaimOutcomeUnknownError);
        expect((unnamed as ClaimOutcomeUnknownError).claimId).toBeUndefined();
        expect(unnamed.detail).toEqual({ service: "claims", code: "CLAIM_OUTCOME_UNKNOWN" });
    });

    it("maps a receive window that ended before admission to a retryable re-sign error", () => {
        // Nothing was admitted, so a re-signed retry cannot duplicate the write.
        const raw = new ConnectError("deadline", Code.FailedPrecondition, undefined, [
            {
                desc: OrderErrorDetailSchema,
                value: create(OrderErrorDetailSchema, {
                    code: OrderErrorCode.REQUEST_DEADLINE_EXCEEDED,
                }),
            },
        ]);
        const mapped = connectErrorToPolyesterError(raw);

        expect(mapped).toBeInstanceOf(RequestDeadlineExceededError);
        expect(mapped).toBeInstanceOf(TimestampSkewError);
        expect(mapped).not.toBeInstanceOf(OutcomeUnknownError);
        expect(mapped.code).toBe("REQUEST_DEADLINE_EXCEEDED");
        expect(mapped.retryable).toBe(true);
        expect(mapped.detail).toMatchObject({
            service: "orders",
            code: "REQUEST_DEADLINE_EXCEEDED",
        });
    });

    it("maps a deadline too far ahead of the exchange clock to a retryable re-sign error", () => {
        // Arrives as FailedPrecondition, but nothing executed: a re-signed retry is safe.
        const raw = new ConnectError("ahead", Code.FailedPrecondition, undefined, [
            {
                desc: OrderErrorDetailSchema,
                value: create(OrderErrorDetailSchema, {
                    code: OrderErrorCode.REQUEST_TIMESTAMP_AHEAD,
                    deadlineHorizon: {
                        serverTimeMs: 1_700_000_000_000n,
                        deadlineMs: 1_700_000_061_005n,
                        maxDeadlineAheadMs: 61_001,
                    },
                }),
            },
        ]);
        const mapped = connectErrorToPolyesterError(raw);

        expect(mapped).toBeInstanceOf(TimestampSkewError);
        expect(mapped).not.toBeInstanceOf(PreconditionFailedError);
        expect(mapped.retryable).toBe(true);
        expect(mapped.detail).toMatchObject({
            service: "orders",
            code: "REQUEST_TIMESTAMP_AHEAD",
            deadlineHorizon: {
                serverTimeMs: 1_700_000_000_000,
                deadlineMs: 1_700_000_061_005,
                maxDeadlineAheadMs: 61_001,
            },
        });
    });

    it("maps exhausted per-key replay capacity to a retryable rate limit without a wait hint", () => {
        const mapped = connectErrorToPolyesterError(
            authDetailError(
                "",
                Code.ResourceExhausted,
                AuthErrorCode.AUTH_REPLAY_CAPACITY_EXHAUSTED,
            ),
        );

        expect(mapped).toBeInstanceOf(RateLimitError);
        expect(mapped).not.toBeInstanceOf(AuthenticationError);
        expect(mapped.retryable).toBe(true);
        expect((mapped as RateLimitError).retryAfterMs).toBeUndefined();
        expect(mapped.detail).toMatchObject({
            service: "auth",
            code: "AUTH_REPLAY_CAPACITY_EXHAUSTED",
        });
    });

    it("maps an invalid receive window header to a validation error, not an auth failure", () => {
        const mapped = connectErrorToPolyesterError(
            authDetailError("", Code.Unauthenticated, AuthErrorCode.AUTH_RECV_WINDOW_INVALID),
        );

        expect(mapped).toBeInstanceOf(ValidationError);
        expect(mapped).not.toBeInstanceOf(AuthenticationError);
        expect(mapped.retryable).toBe(false);
        expect(mapped.detail).toMatchObject({ service: "auth", code: "AUTH_RECV_WINDOW_INVALID" });
    });

    it.each([
        OrderErrorCode.ORDER_CREATE_OUTCOME_UNKNOWN,
        OrderErrorCode.TRIGGER_CREATE_OUTCOME_UNKNOWN,
        OrderErrorCode.ORDER_CANCEL_OUTCOME_UNKNOWN,
        OrderErrorCode.ORDER_MODIFY_OUTCOME_UNKNOWN,
        OrderErrorCode.TRIGGER_CONTROL_OUTCOME_UNKNOWN,
    ])("maps order outcome-unknown code %s to a non-retryable error", (code) => {
        const raw = new ConnectError("not confirmed", Code.DeadlineExceeded, undefined, [
            { desc: OrderErrorDetailSchema, value: create(OrderErrorDetailSchema, { code }) },
        ]);
        const mapped = connectErrorToPolyesterError(raw);

        expect(mapped).toBeInstanceOf(OutcomeUnknownError);
        expect(mapped).not.toBeInstanceOf(TimeoutError);
        expect(mapped.retryable).toBe(false);
        expect(isRetryableError(raw)).toBe(false);
        expect(mapped.detail).toMatchObject({ service: "orders", code: OrderErrorCode[code] });
    });

    it("exposes the existing order on a duplicate client order ID conflict", () => {
        const detail = (existingOrderId?: bigint) =>
            connectErrorToPolyesterError(
                new ConnectError("duplicate", Code.AlreadyExists, undefined, [
                    {
                        desc: OrderErrorDetailSchema,
                        value: create(OrderErrorDetailSchema, {
                            code: OrderErrorCode.CONFLICT_DUPLICATE_CLIENT_ORDER_ID,
                            existingOrderId,
                        }),
                    },
                ]),
            ).detail;

        expect(detail(42n)).toMatchObject({
            service: "orders",
            code: "CONFLICT_DUPLICATE_CLIENT_ORDER_ID",
            existingOrderId: formatPublicId("order", 42n),
        });
        expect(detail()).not.toHaveProperty("existingOrderId");
    });

    it("names the refused ladder order and its cause on LADDER_LEVEL_REJECTED", () => {
        const detail = (init: {
            code: OrderErrorCode;
            causeCode?: OrderErrorCode;
            levelIndex?: number;
        }) =>
            connectErrorToPolyesterError(
                new ConnectError("ladder", Code.FailedPrecondition, undefined, [
                    { desc: OrderErrorDetailSchema, value: create(OrderErrorDetailSchema, init) },
                ]),
            ).detail;

        expect(
            detail({
                code: OrderErrorCode.LADDER_LEVEL_REJECTED,
                causeCode: OrderErrorCode.MAX_OPEN_ORDERS_PER_PAIR,
                levelIndex: 0,
            }),
        ).toMatchObject({
            service: "orders",
            code: "LADDER_LEVEL_REJECTED",
            causeCode: "MAX_OPEN_ORDERS_PER_PAIR",
            levelIndex: 0,
        });
        const other = detail({ code: OrderErrorCode.OVERLOADED });
        expect(other?.service === "orders" && other.causeCode).toBeUndefined();
        expect(other).not.toHaveProperty("levelIndex");
    });

    it("exposes when a social account change may be retried", () => {
        const mapped = connectErrorToPolyesterError(
            new ConnectError("cooldown", Code.FailedPrecondition, undefined, [
                {
                    desc: AuthErrorDetailSchema,
                    value: create(AuthErrorDetailSchema, {
                        code: AuthErrorCode.AUTH_SOCIAL_ACCOUNT_COOLDOWN,
                        retryAfter: { seconds: 1_700_000_000n, nanos: 500_000_000 },
                    }),
                },
            ]),
        );

        expect(mapped.detail).toEqual({
            service: "auth",
            code: "AUTH_SOCIAL_ACCOUNT_COOLDOWN",
            message: "",
            retryAfter: 1_700_000_000_500,
        });
    });

    it.each([
        OrderErrorCode.API_KEY_SPOT_TRADE_DENY,
        OrderErrorCode.API_KEY_POLICY_REQUIRED,
        OrderErrorCode.POLICY_SPOT_TRADE_DENY,
    ])("maps spot-trade permission refusal %s to a PermissionError naming it", (code) => {
        const mapped = connectErrorToPolyesterError(
            new ConnectError("denied", Code.PermissionDenied, undefined, [
                { desc: OrderErrorDetailSchema, value: create(OrderErrorDetailSchema, { code }) },
            ]),
        );

        expect(mapped).toBeInstanceOf(PermissionError);
        expect(mapped.retryable).toBe(false);
        expect(mapped.detail).toMatchObject({ service: "orders", code: OrderErrorCode[code] });
    });

    it("keeps a deadline without an outcome-unknown detail a retryable timeout", () => {
        const mapped = connectErrorToPolyesterError(
            new ConnectError("slow", Code.DeadlineExceeded),
        );

        expect(mapped).toBeInstanceOf(TimeoutError);
        expect(mapped.retryable).toBe(true);
    });

    it("maps structured rate-limit details and prefers their retry guidance", () => {
        const rateLimit = create(RateLimitDetailSchema, {
            reason: FailureReason.QUOTA_EXCEEDED,
            limit: 100n,
            remaining: 0n,
            retryAfterMs: 1_500n,
            policyVersion: 7n,
            operationId: "orders.create",
            policyClass: PolicyClass.TRADING_PLACE,
            scope: LimiterScope.SUBACCOUNT,
            refillModel: RefillModel.ROLLING_WINDOW,
        });
        const orderDetail = create(OrderErrorDetailSchema, {
            code: OrderErrorCode.RATE_LIMIT_EXCEEDED,
            rateLimit,
        });
        const raw = new ConnectError(
            "quota exhausted",
            Code.InvalidArgument,
            new Headers({ "retry-after": "9" }),
            [{ desc: OrderErrorDetailSchema, value: orderDetail }],
        );

        const mapped = connectErrorToPolyesterError(raw);

        expect(mapped).toBeInstanceOf(RateLimitError);
        expect(mapped.detail).toEqual({
            service: "orders",
            code: "RATE_LIMIT_EXCEEDED",
            violations: [],
            rateLimit: (mapped as RateLimitError).rateLimit,
        });
        expect(mapped.cause).toBe(raw);
        expect(mapped).toMatchObject({
            retryAfterMs: 1_500,
            rateLimit: {
                reason: "quota_exceeded",
                limit: "100",
                remaining: "0",
                retryAfterMs: "1500",
                policyVersion: "7",
                operationId: "orders.create",
                policyClass: "trading_place",
                scope: "subaccount",
                refillModel: "rolling_window",
            },
        });
    });

    it("maps withdraw error details before generic gRPC handling", () => {
        const rateLimited = new ConnectError("", Code.InvalidArgument, undefined, [
            {
                desc: WithdrawErrorDetailSchema,
                value: create(WithdrawErrorDetailSchema, {
                    code: WithdrawErrorCode.RATE_LIMIT_EXCEEDED,
                }),
            },
        ]);
        const unavailable = new ConnectError("", Code.InvalidArgument, undefined, [
            {
                desc: WithdrawErrorDetailSchema,
                value: create(WithdrawErrorDetailSchema, {
                    code: WithdrawErrorCode.DESTINATION_VALIDATION_UNAVAILABLE,
                }),
            },
        ]);

        expect(connectErrorToPolyesterError(rateLimited)).toBeInstanceOf(RateLimitError);
        expect(connectErrorToPolyesterError(unavailable)).toBeInstanceOf(ServiceUnavailableError);
        expect(isRetryableError(unavailable)).toBe(true);
    });

    it("maps a withdraw ACCOUNT_LIQUIDATING to a non-retryable PreconditionFailedError", () => {
        const mapped = connectErrorToPolyesterError(
            new ConnectError("", Code.Unavailable, undefined, [
                {
                    desc: WithdrawErrorDetailSchema,
                    value: create(WithdrawErrorDetailSchema, {
                        code: WithdrawErrorCode.ACCOUNT_LIQUIDATING,
                    }),
                },
            ]),
        );
        expect(mapped).toBeInstanceOf(PreconditionFailedError);
        expect(mapped.retryable).toBe(false);
    });

    it("maps a QuickSwap deposit address destination to a non-retryable ValidationError", () => {
        const mapped = connectErrorToPolyesterError(
            new ConnectError("DESTINATION_SWAP_DEPOSIT_ADDRESS", Code.InvalidArgument, undefined, [
                {
                    desc: WithdrawErrorDetailSchema,
                    value: create(WithdrawErrorDetailSchema, {
                        code: WithdrawErrorCode.DESTINATION_SWAP_DEPOSIT_ADDRESS,
                        fieldPath: "destinations[0].destination_address",
                    }),
                },
            ]),
        );
        expect(mapped).toBeInstanceOf(ValidationError);
        expect(mapped.retryable).toBe(false);
        expect(mapped.detail).toEqual({
            service: "withdraw",
            code: "DESTINATION_SWAP_DEPOSIT_ADDRESS",
            fieldPath: "destinations[0].destination_address",
        });
    });

    const withdrawFailure = (wireCode: Code, code: WithdrawErrorCode, message = "") =>
        connectErrorToPolyesterError(
            new ConnectError(message, wireCode, undefined, [
                {
                    desc: WithdrawErrorDetailSchema,
                    value: create(WithdrawErrorDetailSchema, { code }),
                },
            ]),
        );
    const transferFailure = (wireCode: Code, code: InternalTransferErrorCode, message = "") =>
        connectErrorToPolyesterError(
            new ConnectError(message, wireCode, undefined, [
                {
                    desc: InternalTransferErrorDetailSchema,
                    value: create(InternalTransferErrorDetailSchema, { code }),
                },
            ]),
        );
    const swapFailure = (wireCode: Code, code: SwapErrorCode) =>
        connectErrorToPolyesterError(
            new ConnectError("", wireCode, undefined, [
                { desc: SwapErrorDetailSchema, value: create(SwapErrorDetailSchema, { code }) },
            ]),
        );

    it("maps withdrawals and transfers whose funds may have moved to OutcomeUnknownError", () => {
        for (const mapped of [
            withdrawFailure(Code.Aborted, WithdrawErrorCode.CONFLICT),
            withdrawFailure(Code.Aborted, WithdrawErrorCode.FUNDS_LOCK_CONFLICT),
            transferFailure(Code.Aborted, InternalTransferErrorCode.FUNDS_LOCK_CONFLICT),
        ]) {
            expect(mapped).toBeInstanceOf(OutcomeUnknownError);
            expect(mapped.retryable).toBe(false);
            expect(mapped.message).toMatch(/identical request.*same idempotency key/);
        }

        const unresolved = withdrawFailure(
            Code.FailedPrecondition,
            WithdrawErrorCode.WITHDRAWAL_UNRESOLVED,
        );
        expect(unresolved).toBeInstanceOf(OutcomeUnknownError);
        expect(unresolved.retryable).toBe(false);
        expect(unresolved.message).toMatch(/send no other withdrawal/);
        expect(unresolved.detail).toEqual({ service: "withdraw", code: "WITHDRAWAL_UNRESOLVED" });
    });

    it.each([
        WithdrawErrorCode.WITHDRAWAL_NOT_ACCEPTED,
        WithdrawErrorCode.WITHDRAWAL_CAPACITY_EXCEEDED,
    ])("maps withdraw code %s to a non-retryable PreconditionFailedError", (code) => {
        const mapped = withdrawFailure(Code.FailedPrecondition, code);
        expect(mapped).toBeInstanceOf(PreconditionFailedError);
        expect(mapped).not.toBeInstanceOf(OutcomeUnknownError);
        expect(mapped.retryable).toBe(false);
    });

    it("maps a passed time limit on a withdrawal, transfer or swap to a same-key retry", () => {
        for (const mapped of [
            withdrawFailure(Code.DeadlineExceeded, WithdrawErrorCode.REQUEST_DEADLINE_EXCEEDED),
            transferFailure(
                Code.DeadlineExceeded,
                InternalTransferErrorCode.REQUEST_DEADLINE_EXCEEDED,
            ),
            swapFailure(Code.DeadlineExceeded, SwapErrorCode.REQUEST_DEADLINE_EXCEEDED),
        ]) {
            expect(mapped).toBeInstanceOf(RequestDeadlineExceededError);
            expect(mapped).not.toBeInstanceOf(TimeoutError);
            expect(mapped.retryable).toBe(true);
            // Only an order's deadline proves that nothing changed.
            expect(mapped.message).not.toMatch(/nothing (changed|moved)/i);
            expect(mapped.message).toMatch(/same idempotency key/);
        }
    });

    it("keeps unavailable transfers retryable without claiming that nothing moved", () => {
        for (const mapped of [
            withdrawFailure(Code.Unavailable, WithdrawErrorCode.SERVICE_UNAVAILABLE),
            withdrawFailure(Code.Unavailable, WithdrawErrorCode.SUPPLY_UNAVAILABLE),
            transferFailure(Code.Unavailable, InternalTransferErrorCode.SERVICE_UNAVAILABLE),
        ]) {
            expect(mapped).toBeInstanceOf(ServiceUnavailableError);
            expect(mapped.retryable).toBe(true);
            expect(mapped.message).not.toMatch(/nothing/i);
        }
        for (const mapped of [
            withdrawFailure(Code.Internal, WithdrawErrorCode.INTERNAL_ERROR),
            transferFailure(Code.Internal, InternalTransferErrorCode.INTERNAL_ERROR),
        ]) {
            expect(mapped).toBeInstanceOf(InternalServerError);
            expect(mapped.retryable).toBe(false);
        }
    });

    it("maps market data errors by the detail's code, with a reason as the message", () => {
        const marketData = (
            wireCode: Code,
            code: MarketDataErrorCode,
            message: string,
            reason?: string,
        ) =>
            connectErrorToPolyesterError(
                new ConnectError(message, wireCode, undefined, [
                    {
                        desc: MarketDataErrorDetailSchema,
                        value: create(MarketDataErrorDetailSchema, { code, reason }),
                    },
                ]),
            );

        const pageToken = marketData(
            Code.InvalidArgument,
            MarketDataErrorCode.PAGE_TOKEN_INVALID,
            "PAGE_TOKEN_INVALID",
            "page_token does not match request",
        );
        expect(pageToken).toBeInstanceOf(ValidationError);
        expect(pageToken.message).toBe("page_token does not match request");
        expect(pageToken.detail).toEqual({
            service: "market_data",
            code: "PAGE_TOKEN_INVALID",
            reason: "page_token does not match request",
        });

        const unknownSymbol = marketData(
            Code.NotFound,
            MarketDataErrorCode.UNKNOWN_SYMBOL,
            "UNKNOWN_SYMBOL",
            "unknown symbol_id 9",
        );
        expect(unknownSymbol).toBeInstanceOf(ResourceNotFoundError);
        expect(unknownSymbol.detail).toMatchObject({ code: "UNKNOWN_SYMBOL" });

        // A heatmap error's message is text, so the code comes from the detail alone.
        const depth = marketData(
            Code.InvalidArgument,
            MarketDataErrorCode.INVALID_DEPTH,
            "validation error: depth",
        );
        expect(depth).toBeInstanceOf(ValidationError);
        expect(depth.message).toBe("validation error: depth");
        expect(depth.detail).toEqual({ service: "market_data", code: "INVALID_DEPTH", reason: "" });

        for (const code of [
            MarketDataErrorCode.UNAVAILABLE,
            MarketDataErrorCode.PRICE_BAND_STALE,
            MarketDataErrorCode.PRICE_BAND_UNKNOWN,
            MarketDataErrorCode.AUCTION_STALE,
            MarketDataErrorCode.AUCTION_UNKNOWN,
        ]) {
            const refused = marketData(Code.Unavailable, code, MarketDataErrorCode[code]);
            expect(refused).toBeInstanceOf(ServiceUnavailableError);
            expect(refused.retryable).toBe(true);
            expect(refused.detail).toMatchObject({ code: MarketDataErrorCode[code] });
        }
        const internal = marketData(
            Code.Internal,
            MarketDataErrorCode.INTERNAL_ERROR,
            "internal error",
        );
        expect(internal).toBeInstanceOf(InternalServerError);
        expect(internal.retryable).toBe(false);
    });

    it.each([
        [Code.Unavailable, OrderbookErrorCode.UNAVAILABLE, ServiceUnavailableError, true],
        [Code.Internal, OrderbookErrorCode.INTERNAL_ERROR, InternalServerError, false],
        [Code.NotFound, OrderbookErrorCode.UNKNOWN_SYMBOL, ResourceNotFoundError, false],
        [Code.InvalidArgument, OrderbookErrorCode.INVALID_DEPTH, ValidationError, false],
    ] as const)("maps order book %s/%s", (wireCode, code, expected, retryable) => {
        const mapped = connectErrorToPolyesterError(
            new ConnectError("", wireCode, undefined, [
                {
                    desc: OrderbookErrorDetailSchema,
                    value: create(OrderbookErrorDetailSchema, { code }),
                },
            ]),
        );
        expect(mapped).toBeInstanceOf(expected);
        expect(mapped.retryable).toBe(retryable);
        expect(mapped.detail).toEqual({ service: "orderbook", code: OrderbookErrorCode[code] });
    });

    it("maps internal transfer error details before generic gRPC handling", () => {
        const rateLimited = new ConnectError("", Code.InvalidArgument, undefined, [
            {
                desc: InternalTransferErrorDetailSchema,
                value: create(InternalTransferErrorDetailSchema, {
                    code: InternalTransferErrorCode.RATE_LIMIT_EXCEEDED,
                }),
            },
        ]);
        const unavailable = new ConnectError("", Code.InvalidArgument, undefined, [
            {
                desc: InternalTransferErrorDetailSchema,
                value: create(InternalTransferErrorDetailSchema, {
                    code: InternalTransferErrorCode.CAPITAL_VIEW_UNAVAILABLE,
                }),
            },
        ]);

        expect(connectErrorToPolyesterError(rateLimited)).toBeInstanceOf(RateLimitError);
        expect(connectErrorToPolyesterError(unavailable)).toBeInstanceOf(ServiceUnavailableError);
        expect(isRetryableError(unavailable)).toBe(true);
    });
});

describe("toPolyesterError", () => {
    it("passes through typed errors, aborts, and cancellations", () => {
        const typed = new ValidationError("bad");
        expect(toPolyesterError(typed)).toBe(typed);

        const abort = new DOMException("aborted", "AbortError");
        expect(toPolyesterError(abort)).toBe(abort);

        const canceled = new ConnectError("canceled", Code.Canceled);
        expect(toPolyesterError(canceled)).toBe(canceled);
    });

    it("unwraps a typed error from the ConnectError cause chain", () => {
        const network = new NetworkError("Transport request failed", {
            cause: new TypeError("Failed to fetch"),
        });
        const ce = ConnectError.from(network);
        expect(toPolyesterError(ce)).toBe(network);
    });

    it("preserves structured details across SDK wrapping and Connect normalization", () => {
        const raw = authDetailError(
            "step up",
            Code.PermissionDenied,
            AuthErrorCode.AUTH_STEP_UP_REQUIRED,
        );
        const mapped = connectErrorToPolyesterError(raw);
        expect(mapped.detail).toEqual({
            service: "auth",
            code: "AUTH_STEP_UP_REQUIRED",
            message: "",
        });
        expect(mapped.retryable).toBe(false);
        expect(mapped.cause).toBe(raw);
        expect(toPolyesterError(ConnectError.from(mapped))).toBe(mapped);
        const wrapped = new ValidationError("wrapped", { cause: mapped });
        expect(wrapped.detail).toBe(mapped.detail);
        expect(wrapped.cause).toBe(mapped);
        expect(new NetworkError("offline").detail).toBeUndefined();
        expect(
            connectErrorToPolyesterError(new ConnectError("bad", Code.InvalidArgument)).detail,
        ).toBeUndefined();
    });

    it("leaves unrelated errors untouched", () => {
        const plain = new Error("not ours");
        expect(toPolyesterError(plain)).toBe(plain);
    });
});

describe("detectMfaErrorKind", () => {
    it("uses the structured detail regardless of backend copy", () => {
        const ce = authDetailError(
            "subaccount mfa required",
            Code.PermissionDenied,
            AuthErrorCode.AUTH_STEP_UP_REQUIRED,
        );
        expect(detectMfaErrorKind(ce)).toBe("step-up");
    });

    it("returns null for non-MFA errors", () => {
        expect(detectMfaErrorKind(new ConnectError("nope", Code.InvalidArgument))).toBeNull();
    });
});

describe("predicates over typed and raw errors", () => {
    it("isResourceNotFoundError accepts typed, mapped, and raw errors", () => {
        expect(isResourceNotFoundError(new ResourceNotFoundError("gone"))).toBe(true);

        const raw = new ConnectError("missing", Code.NotFound);
        expect(isResourceNotFoundError(raw)).toBe(true);
        expect(isResourceNotFoundError(connectErrorToPolyesterError(raw))).toBe(true);

        expect(isResourceNotFoundError(new ValidationError("bad"))).toBe(false);
        expect(isResourceNotFoundError(new Error("nope"))).toBe(false);
    });

    it.each([
        [isPolicyInUseError, PolicyInUseError, AuthErrorCode.AUTH_POLICY_IN_USE],
        [isPolicyLockedError, PolicyLockedError, AuthErrorCode.AUTH_POLICY_LOCKED],
        [
            isPolicyScopeMismatchError,
            PolicyScopeMismatchError,
            AuthErrorCode.AUTH_POLICY_SCOPE_MISMATCH,
        ],
    ] as const)(
        "%s accepts typed, raw, and mapped policy errors",
        (predicate, ErrorClass, code) => {
            const typed = new ErrorClass("policy failure");
            const raw = authDetailError("policy failure", Code.Unknown, code);

            expect(predicate(typed)).toBe(true);
            expect(predicate(raw)).toBe(true);
            expect(predicate(connectErrorToPolyesterError(raw))).toBe(true);
            expect(predicate(new PreconditionFailedError("other failure"))).toBe(false);
        },
    );

    it("isResourceNotFoundError recovers a typed not-found error re-wrapped by Connect", () => {
        const raw = new ConnectError("verification not found", Code.NotFound);
        const typed = connectErrorToPolyesterError(raw);
        const wrapped = ConnectError.from(typed);

        expect(wrapped.code).toBe(Code.Unknown);
        expect(isResourceNotFoundError(wrapped)).toBe(true);
    });

    it("isRevisionConflictError accepts typed, raw, and mapped conflicts", () => {
        const typed = new RevisionConflictError("stale");
        const raw = authDetailError("stale", Code.Aborted, AuthErrorCode.AUTH_REVISION_CONFLICT);

        expect(isRevisionConflictError(typed)).toBe(true);
        expect(isRevisionConflictError(raw)).toBe(true);
        expect(isRevisionConflictError(connectErrorToPolyesterError(raw))).toBe(true);
        expect(
            isRevisionConflictError(new Error("protected operation failed", { cause: typed })),
        ).toBe(true);
        expect(
            isRevisionConflictError(
                new ConnectError("revision conflict: expected 9, current 10", Code.Unknown),
            ),
        ).toBe(true);
        expect(isRevisionConflictError(new ConnectError("aborted", Code.Aborted))).toBe(false);
        expect(
            isRevisionConflictError(new ConnectError("revision conflict", Code.PermissionDenied)),
        ).toBe(false);
        expect(isRevisionConflictError(new PreconditionFailedError("other"))).toBe(false);
    });

    it("isRetryableError keys on the hierarchy for typed errors", () => {
        expect(isRetryableError(new ServiceUnavailableError("down"))).toBe(true);
        expect(isRetryableError(new RateLimitError("slow down"))).toBe(true);
        expect(isRetryableError(new ValidationError("bad"))).toBe(false);
        expect(isRetryableError(new RevisionConflictError("stale"))).toBe(false);
        expect(isRetryableError(new CatalogNotReadyError())).toBe(false);
        expect(isRetryableError(new DOMException("aborted", "AbortError"))).toBe(false);
        // legacy raw ConnectError behavior preserved
        expect(isRetryableError(new ConnectError("down", Code.Unavailable))).toBe(true);
        expect(isRetryableError(new ConnectError("limited", Code.ResourceExhausted))).toBe(true);
        expect(isRetryableError(new ConnectError("aborted", Code.Aborted))).toBe(true);
        expect(isRetryableError(new ConnectError("bad", Code.InvalidArgument))).toBe(false);
    });

    it("MFA predicates accept typed, mapped, and raw errors", () => {
        expect(isFreshStepUpRequiredError(new StepUpRequiredError("mfa"))).toBe(true);
        expect(isMfaEnrollmentRequiredError(new MfaEnrollmentRequiredError("mfa"))).toBe(true);
        expect(isSessionElevationRequiredError(new SessionElevationRequiredError("mfa"))).toBe(
            true,
        );
        expect(isMfaLastFactorRequiredError(new MfaLastFactorRequiredError("mfa"))).toBe(true);

        const raw = authDetailError(
            "backend copy may change",
            Code.PermissionDenied,
            AuthErrorCode.AUTH_STEP_UP_REQUIRED,
        );
        expect(isFreshStepUpRequiredError(raw)).toBe(true);
        expect(isFreshStepUpRequiredError(connectErrorToPolyesterError(raw))).toBe(true);
        expect(isFreshStepUpRequiredError(new PermissionError("denied"))).toBe(false);
        expect(
            isFreshStepUpRequiredError(
                new ConnectError("fresh step-up required", Code.PermissionDenied),
            ),
        ).toBe(false);
        expect(
            isMfaLastFactorRequiredError(
                new ConnectError("cannot remove the last MFA factor", Code.FailedPrecondition),
            ),
        ).toBe(false);

        const enrolled = authDetailError(
            "mfa",
            Code.FailedPrecondition,
            AuthErrorCode.AUTH_MFA_NOT_ENROLLED,
        );
        expect(isMfaEnrollmentRequiredError(enrolled)).toBe(true);
        expect(isMfaEnrollmentRequiredError(connectErrorToPolyesterError(enrolled))).toBe(true);

        const elevation = authDetailError(
            "mfa",
            Code.PermissionDenied,
            AuthErrorCode.AUTH_MFA_ELEVATION_REQUIRED,
        );
        expect(isSessionElevationRequiredError(elevation)).toBe(true);
        expect(isSessionElevationRequiredError(connectErrorToPolyesterError(elevation))).toBe(true);

        const strategiesElevation = new ConnectError(
            "mfa required",
            Code.PermissionDenied,
            undefined,
            [
                {
                    desc: StrategiesErrorDetailSchema,
                    value: create(StrategiesErrorDetailSchema, {
                        code: StrategiesErrorCode.MFA_ELEVATION_REQUIRED,
                    }),
                },
            ],
        );
        expect(isSessionElevationRequiredError(strategiesElevation)).toBe(true);
        expect(
            isSessionElevationRequiredError(connectErrorToPolyesterError(strategiesElevation)),
        ).toBe(true);

        const lastFactor = authDetailError(
            "mfa",
            Code.FailedPrecondition,
            AuthErrorCode.AUTH_MFA_LAST_FACTOR_REQUIRED,
        );
        expect(isMfaLastFactorRequiredError(lastFactor)).toBe(true);
        expect(isMfaLastFactorRequiredError(connectErrorToPolyesterError(lastFactor))).toBe(true);

        expect(
            isSessionElevationRequiredError(
                ConnectError.from(new SessionElevationRequiredError("backend copy may change")),
            ),
        ).toBe(true);
        expect(
            isMfaLastFactorRequiredError(
                ConnectError.from(new MfaLastFactorRequiredError("backend copy may change")),
            ),
        ).toBe(true);
    });

    it("formatConnectError handles typed and raw errors", () => {
        const raw = new ConnectError("Insufficient funds.", Code.InvalidArgument);
        expect(formatConnectError(raw)).toBe("Insufficient funds.");
        expect(formatConnectError(connectErrorToPolyesterError(raw))).toBe("Insufficient funds.");
        expect(formatConnectError(new Error("[unknown] bad order"))).toBe("bad order");
        expect(formatConnectError(undefined, "fallback")).toBe("fallback");
    });

    it("formatUserFacingError never exposes backend or exception messages", () => {
        const fallback = "Request failed.";

        expect(formatUserFacingError(new Error("postgres: relation users missing"), fallback)).toBe(
            fallback,
        );
        expect(
            formatUserFacingError(
                new ConnectError("postgres: relation users missing", Code.Unknown),
                fallback,
            ),
        ).toBe(fallback);
        expect(
            formatUserFacingError(new InternalServerError("redis connection refused"), fallback),
        ).toBe(fallback);
        expect(
            formatUserFacingError(
                new ConnectError("validator implementation detail", Code.InvalidArgument),
                fallback,
            ),
        ).toBe(fallback);
    });

    it("formatUserFacingError keeps an unknown write outcome over its transport cause", () => {
        const copy =
            "We couldn't confirm whether this went through. Check its status before trying again.";
        for (const cause of [new TimeoutError("timed out"), new NetworkError("dropped")]) {
            expect(
                formatUserFacingError(
                    new OutcomeUnknownError("backend prose", { cause }),
                    "fallback",
                ),
            ).toBe(copy);
            expect(
                formatUserFacingError(
                    new Error("wrapped", { cause: new OutcomeUnknownError("prose", { cause }) }),
                    "fallback",
                ),
            ).toBe(copy);
        }
    });

    it("formatUserFacingError uses SDK-owned copy for safe transport conditions", () => {
        expect(formatUserFacingError(new RateLimitError("backend prose"), "fallback")).toBe(
            "You've made too many requests. Wait a moment and try again.",
        );
        expect(formatUserFacingError(new TimeoutError("backend prose"), "fallback")).toBe(
            "This is taking longer than expected. Try again.",
        );
        expect(
            formatUserFacingError(new ServiceUnavailableError("backend prose"), "fallback"),
        ).toBe("This service is temporarily unavailable. Try again in a few minutes.");
        expect(formatUserFacingError(new NetworkError("backend prose"), "fallback")).toBe(
            "We couldn't connect. Check your internet connection and try again.",
        );
        expect(
            formatUserFacingError(new ConnectError("backend prose", Code.Unavailable), "fallback"),
        ).toBe("This service is temporarily unavailable. Try again in a few minutes.");
        expect(
            formatUserFacingError(
                new ConnectError("backend prose", Code.ResourceExhausted),
                "fallback",
            ),
        ).toBe("You've made too many requests. Wait a moment and try again.");
        expect(
            formatUserFacingError(
                new ConnectError("backend prose", Code.DeadlineExceeded),
                "fallback",
            ),
        ).toBe("This is taking longer than expected. Try again.");
        expect(
            formatUserFacingError(
                new ConnectError("Service temporarily unavailable.", Code.Unknown),
                "fallback",
            ),
        ).toBe("This service is temporarily unavailable. Try again in a few minutes.");
        expect(
            formatUserFacingError(
                new Error("Couldn't place this order. Try again.", {
                    cause: new ConnectError("Service temporarily unavailable.", Code.Unknown),
                }),
                "fallback",
            ),
        ).toBe("This service is temporarily unavailable. Try again in a few minutes.");
    });
});

describe("errorFromHttpStatus", () => {
    it("maps common statuses", () => {
        expect(errorFromHttpStatus(400, "m")).toBeInstanceOf(ValidationError);
        expect(errorFromHttpStatus(412, "m")).toBeInstanceOf(PreconditionFailedError);
        expect(errorFromHttpStatus(413, "m")).toBeInstanceOf(errorsModule.RequestTooLargeError);
        expect(errorFromHttpStatus(422, "m")).toBeInstanceOf(ValidationError);
        expect(errorFromHttpStatus(401, "m")).toBeInstanceOf(AuthenticationError);
        expect(errorFromHttpStatus(403, "m")).toBeInstanceOf(PermissionError);
        expect(errorFromHttpStatus(404, "m")).toBeInstanceOf(ResourceNotFoundError);
        expect(errorFromHttpStatus(408, "m")).toBeInstanceOf(TimeoutError);
        expect(errorFromHttpStatus(409, "m")).toBeInstanceOf(AlreadyExistsError);
        expect(errorFromHttpStatus(429, "m")).toBeInstanceOf(RateLimitError);
        expect(errorFromHttpStatus(418, "m")).toBeInstanceOf(RequestError);
        expect(errorFromHttpStatus(500, "m")).toBeInstanceOf(InternalServerError);
        expect(errorFromHttpStatus(501, "m")).toBeInstanceOf(NotImplementedError);
        expect(errorFromHttpStatus(503, "m")).toBeInstanceOf(ServiceUnavailableError);
    });
});

describe("error mapping through transports", () => {
    it("rejects service calls with typed errors", async () => {
        // createRouterTransport exercises the same interceptor chain as production
        // transports; we simulate by throwing from a handler.
        const { createErrorMappingInterceptor } = await import("./connect-error-mapping.js");
        const interceptor = createErrorMappingInterceptor();
        const raw = new ConnectError("slow down", Code.ResourceExhausted, undefined, [
            {
                desc: WithdrawErrorDetailSchema,
                value: create(WithdrawErrorDetailSchema, {
                    code: WithdrawErrorCode.RATE_LIMIT_EXCEEDED,
                }),
            },
        ]);
        const next = () => {
            throw raw;
        };
        // @ts-expect-error minimal request stub; the interceptor only touches errors
        await expect(interceptor(next)({})).rejects.toMatchObject({
            code: "RATE_LIMITED",
            retryable: true,
            detail: { service: "withdraw", code: "RATE_LIMIT_EXCEEDED" },
            cause: raw,
        });
    });

    it("maps errors thrown mid-stream", async () => {
        const { createErrorMappingInterceptor } = await import("./connect-error-mapping.js");
        const interceptor = createErrorMappingInterceptor();
        const raw = new ConnectError("down", Code.Unavailable, undefined, [
            {
                desc: InternalTransferErrorDetailSchema,
                value: create(InternalTransferErrorDetailSchema, {
                    code: InternalTransferErrorCode.CAPITAL_VIEW_UNAVAILABLE,
                }),
            },
        ]);
        async function* failing() {
            yield 1;
            throw raw;
        }
        const next = () => Promise.resolve({ stream: true, message: failing() });
        // @ts-expect-error minimal request/response stubs
        const res = (await interceptor(next)({})) as { message: AsyncIterable<number> };

        const received: number[] = [];
        await expect(
            (async () => {
                for await (const value of res.message) received.push(value);
            })(),
        ).rejects.toMatchObject({
            code: "SERVICE_UNAVAILABLE",
            retryable: true,
            detail: { service: "internal_transfer", code: "CAPITAL_VIEW_UNAVAILABLE" },
            cause: raw,
        });
        expect(received).toEqual([1]);
    });

    it("maps AUTH_STRATEGY_BOT_SUBACCOUNT_KEY_REFUSED to a non-retryable PreconditionFailedError", async () => {
        const { createErrorMappingInterceptor } = await import("./connect-error-mapping.js");
        const interceptor = createErrorMappingInterceptor();
        const raw = new ConnectError("refused", Code.FailedPrecondition, undefined, [
            {
                desc: AuthErrorDetailSchema,
                value: create(AuthErrorDetailSchema, {
                    code: AuthErrorCode.AUTH_STRATEGY_BOT_SUBACCOUNT_KEY_REFUSED,
                    message: "Trading bot sub-accounts take no API key",
                }),
            },
        ]);
        const next = () => {
            throw raw;
        };
        // @ts-expect-error minimal request stub; the interceptor only touches errors
        await expect(interceptor(next)({})).rejects.toMatchObject({
            name: "PreconditionFailedError",
            retryable: false,
            detail: {
                service: "auth",
                code: "AUTH_STRATEGY_BOT_SUBACCOUNT_KEY_REFUSED",
                message: "Trading bot sub-accounts take no API key",
            },
        });
    });

    it("maps a settled bot decision lookup and an auth refusal of a strategies call", async () => {
        const { ErrorCode: StrategiesErrorCode, ErrorDetailSchema: StrategiesErrorDetailSchema } =
            await import("../gen/strategies/v1/strategies_pb.js");

        const notFound = connectErrorToPolyesterError(
            new ConnectError("no decision", Code.NotFound, undefined, [
                {
                    desc: StrategiesErrorDetailSchema,
                    value: create(StrategiesErrorDetailSchema, {
                        code: StrategiesErrorCode.DECISION_NOT_FOUND,
                        fieldPath: "client_order_id",
                    }),
                },
            ]),
        );
        expect(notFound).toBeInstanceOf(ResourceNotFoundError);
        expect(notFound).toMatchObject({
            retryable: false,
            detail: {
                service: "strategies",
                code: "DECISION_NOT_FOUND",
                fieldPath: "client_order_id",
            },
        });

        const refused = connectErrorToPolyesterError(
            new ConnectError("policy", Code.PermissionDenied, undefined, [
                {
                    desc: AuthErrorDetailSchema,
                    value: create(AuthErrorDetailSchema, {
                        code: AuthErrorCode.AUTH_API_KEY_ACCESS_DENIED,
                    }),
                },
            ]),
        );
        expect(refused).toBeInstanceOf(PermissionError);
        expect(refused.detail).toMatchObject({
            service: "auth",
            code: "AUTH_API_KEY_ACCESS_DENIED",
        });
    });

    it("maps new step-up, revision-conflict, maintenance-pause, and transient batch codes accurately", async () => {
        const { ErrorCode: LendingErrorCode, ErrorDetailSchema: LendingErrorDetailSchema } =
            await import("../gen/lending/v1/lending_pb.js");
        const { ErrorCode: StrategiesErrorCode, ErrorDetailSchema: StrategiesErrorDetailSchema } =
            await import("../gen/strategies/v1/strategies_pb.js");

        const consumedStepUp = connectErrorToPolyesterError(
            new ConnectError("consumed", Code.PermissionDenied, undefined, [
                {
                    desc: AuthErrorDetailSchema,
                    value: create(AuthErrorDetailSchema, {
                        code: AuthErrorCode.AUTH_STEP_UP_PROOF_CONSUMED,
                        message: "Step-up proof already consumed",
                    }),
                },
            ]),
        );
        expect(consumedStepUp).toBeInstanceOf(StepUpRequiredError);
        expect(consumedStepUp.retryable).toBe(false);

        const lendingStepUp = connectErrorToPolyesterError(
            new ConnectError("step-up", Code.PermissionDenied, undefined, [
                {
                    desc: LendingErrorDetailSchema,
                    value: create(LendingErrorDetailSchema, {
                        code: LendingErrorCode.STEP_UP_REQUIRED,
                    }),
                },
            ]),
        );
        expect(lendingStepUp).toBeInstanceOf(StepUpRequiredError);

        const pauseMismatch = connectErrorToPolyesterError(
            new ConnectError("stale pause", Code.Aborted, undefined, [
                {
                    desc: StrategiesErrorDetailSchema,
                    value: create(StrategiesErrorDetailSchema, {
                        code: StrategiesErrorCode.BOT_PAUSE_ID_MISMATCH,
                    }),
                },
            ]),
        );
        expect(pauseMismatch).toBeInstanceOf(RevisionConflictError);
        expect(pauseMismatch.retryable).toBe(false);

        const triggerWriteMismatch = connectErrorToPolyesterError(
            new ConnectError("stale trigger", Code.Aborted, undefined, [
                {
                    desc: OrderErrorDetailSchema,
                    value: create(OrderErrorDetailSchema, {
                        code: OrderErrorCode.TRIGGER_WRITE_VERSION_MISMATCH,
                    }),
                },
            ]),
        );
        expect(triggerWriteMismatch).toBeInstanceOf(RevisionConflictError);
        expect(triggerWriteMismatch.retryable).toBe(false);

        const orderError = (code: Code, orderCode: OrderErrorCode) =>
            connectErrorToPolyesterError(
                new ConnectError("orders", code, undefined, [
                    {
                        desc: OrderErrorDetailSchema,
                        value: create(OrderErrorDetailSchema, { code: orderCode }),
                    },
                ]),
            );
        const keyLimit = orderError(
            Code.ResourceExhausted,
            OrderErrorCode.CANCEL_ALL_AFTER_KEY_LIMIT_REACHED,
        );
        expect(keyLimit).toBeInstanceOf(PreconditionFailedError);
        expect(keyLimit.retryable).toBe(false);
        for (const code of [
            AuthErrorCode.AUTH_SUBACCOUNT_LIMIT_REACHED,
            AuthErrorCode.AUTH_ACCOUNT_CAPACITY_REACHED,
        ]) {
            const limit = connectErrorToPolyesterError(
                authDetailError("", Code.ResourceExhausted, code),
            );
            expect(limit).toBeInstanceOf(PreconditionFailedError);
            expect(limit.retryable).toBe(false);
        }
        const invitation = connectErrorToPolyesterError(
            authDetailError("", Code.PermissionDenied, AuthErrorCode.AUTH_INVITATION_CODE_REQUIRED),
        );
        expect(invitation).toBeInstanceOf(PermissionError);
        expect(invitation.detail).toMatchObject({ code: "AUTH_INVITATION_CODE_REQUIRED" });
        const creditOrder = orderError(
            Code.FailedPrecondition,
            OrderErrorCode.CREDIT_ORDER_NOT_MODIFIABLE,
        );
        expect(creditOrder).toBeInstanceOf(PreconditionFailedError);
        expect(creditOrder.retryable).toBe(false);
        const liquidating = orderError(Code.FailedPrecondition, OrderErrorCode.ACCOUNT_LIQUIDATING);
        expect(liquidating).toBeInstanceOf(PreconditionFailedError);
        expect(liquidating.retryable).toBe(false);
        const capitalView = orderError(Code.Unavailable, OrderErrorCode.CAPITAL_VIEW_UNAVAILABLE);
        expect(capitalView).toBeInstanceOf(ServiceUnavailableError);
        expect(capitalView.retryable).toBe(true);

        const batchUnavailable = connectErrorToPolyesterError(
            new ConnectError("unavailable", Code.Unavailable, undefined, [
                {
                    desc: InternalTransferErrorDetailSchema,
                    value: create(InternalTransferErrorDetailSchema, {
                        code: InternalTransferErrorCode.BATCH_OUTCOME_UNAVAILABLE,
                    }),
                },
            ]),
        );
        expect(batchUnavailable).toBeInstanceOf(ServiceUnavailableError);
        expect(batchUnavailable.retryable).toBe(true);
    });
});
