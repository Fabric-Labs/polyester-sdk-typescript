// Full clients expose a getter per service. The cores are tree-shakable: pair
// them with `@polyester/sdk/services/*` accessors, e.g. `ordersService(core)`.
export { PolyesterClient } from "./client.js";
export type { PolyesterServices } from "./client.js";
export { PolyesterCore } from "./core-client.js";
export type {
    PolyesterClientBaseConfig,
    PolyesterClientConfig,
    PolyesterRealtimeAuthConfig,
} from "./core-client.js";

export { PolyesterBrowserClient } from "./browser-client.js";
export { PolyesterBrowserCore } from "./browser-core.js";
export type { PolyesterBrowserClientConfig } from "./browser-core.js";
export {
    createCookieAuthTokenStorage,
    createMemoryAuthTokenStorage,
} from "./services/auth/token-storage.js";
export type {
    AuthTokenStorage,
    AuthTokenStorageSetOptions,
    CookieAuthTokenStorageOptions,
} from "./services/auth/token-storage.js";
export type { ServerSessionCookieOptions } from "./services/auth/session.js";

export {
    PolyesterServerClient,
    createPolyesterServerClientFromCookies,
    createPolyesterServerClientFromRequest,
} from "./server-client.js";
export {
    PolyesterServerCore,
    createPolyesterServerCoreFromCookies,
    createPolyesterServerCoreFromRequest,
} from "./server-core.js";
// Re-exported from their leaf module (not server-client.js) so barrel
// consumers that only need cookie names never retain the client graph.
export {
    POLYESTER_AUTH_TOKEN_COOKIE_NAME,
    POLYESTER_SESSION_COOKIE_NAME,
    resolveAuthCookieName,
} from "./services/auth/cookie-constants.js";
export {
    parseChangelogArtworkDocument,
    parseChangelogArtworkSeed,
} from "./services/changelog/artwork.js";
export { OCO_LEG_MAX_CHILD_ORDERS } from "./services/triggers/oco.js";
export {
    POV_MAX_DURATION_MS,
    POV_MAX_PARTICIPATION_RATE_BPS,
    POV_MIN_DURATION_MS,
    POV_MIN_PARTICIPATION_RATE_BPS,
    povParticipation,
} from "./services/triggers/pov.js";
export {
    SWAP_TWAP_MAX_DURATION_MS,
    SWAP_TWAP_MIN_DURATION_MS,
    SWAP_TWAP_MIN_SLICE_INTERVAL_MS,
} from "./services/swap/swap.constants.js";
export { isSwapNewer } from "./services/swap/swap-version.js";
export { isStrategyBotNewer } from "./services/strategies/bot-version.js";
export { fillStrategyTemplateRule } from "./services/strategies/template-rule.js";
export { computeInternalTransferBatchRequestHash } from "./services/internal-transfers/batch-request-hash.js";
export {
    AUTO_WITHDRAW_CONVERSION_TWAP_DEFAULT_DURATION_MS,
    AUTO_WITHDRAW_CONVERSION_TWAP_MAX_DURATION_MS,
    AUTO_WITHDRAW_CONVERSION_TWAP_MIN_DURATION_MS,
} from "./services/auto-withdraw/auto-withdraw.constants.js";
export type { AuthCookieLocation } from "./services/auth/cookie-constants.js";
export type {
    CreateServerClientFromCookiesParams,
    CreateServerClientFromRequestParams,
    PolyesterServerClientConfig,
    ServerSessionSnapshot,
} from "./server-core.js";

export {
    POLYESTER_DEVNET_ENVIRONMENT,
    createPolyesterBetaEnvironment,
    POLYESTER_TESTNET_ENVIRONMENT,
    createPolyesterEnvironment,
} from "./environment.js";
export type {
    CreatePolyesterEnvironmentParams,
    PolyesterAccountAbstractionEnvironment,
    PolyesterContractsEnvironment,
    PolyesterEntryPointConfig,
    PolyesterEnvironment,
    PolyesterSafeDeploymentConfig,
} from "./environment.js";

// createPolyesterAccountSigner moved to the "./account-signer" subpath export.
// A value re-export here would anchor its viem abi/typed-data graph (~170 KB
// emitted) into every bundle that statically imports this barrel — i.e. the
// app shell — even for consumers that load it lazily. Type exports are free.
export type {
    AccountSigner,
    AccountSignerConfig,
    AccountSignerFactory,
    CreatePolyesterAccountSignerParams,
    HexAddress,
} from "./account-signer/index.js";

export type {
    ApiKeyEd25519AuthProvider,
    JwtAuthProvider,
    Transports,
} from "./shared/transports.js";
export type {
    ConnectChannelParams,
    ConnectPrivateOrdersParams,
    ConnectPrivateSwapsParams,
    PolyesterRealtime,
    PrivateOrdersEvent,
    PrivateSwapsEvent,
    RealtimeConnection,
    RealtimeConnectionState,
    RealtimeConnectionStatus,
    SubscribeHandlers,
} from "./realtime/index.js";
export type { SdkSubscriptionErrorContext } from "./shared/subscription-errors.js";
export type { AccountScope, AccountScopedInput } from "./shared/account-scope.js";
export type {
    AccountCodeValue,
    TransferCodeValue,
    UnknownTransferCodeLabel,
} from "./shared/ledger-codes.js";
export type {
    PolyesterMutationOptions,
    PolyesterRequestOptions,
} from "./shared/request-options.js";
export {
    AlreadyExistsError,
    AuthenticationError,
    ClaimOutcomeUnknownError,
    ConfigurationError,
    errorFromHttpStatus,
    InternalServerError,
    isAbortError,
    isTimeoutAbortError,
    MfaEnrollmentRequiredError,
    MfaLastFactorRequiredError,
    MfaRequiredError,
    MfaVerificationError,
    NetworkError,
    normalizeErrorMessage,
    NotImplementedError,
    PermissionError,
    PolicyInUseError,
    PolicyLockedError,
    PolicyScopeMismatchError,
    PolyesterError,
    PreconditionFailedError,
    PriceAlertAlreadyExistsError,
    RateLimitError,
    RealtimeError,
    RequestDeadlineExceededError,
    RequestError,
    RequestTooLargeError,
    OutcomeUnknownError,
    ResourceNotFoundError,
    RevisionConflictError,
    ServiceUnavailableError,
    SessionElevationRequiredError,
    StaleQuoteError,
    StepUpRequiredError,
    SubaccountChallengeInvalidError,
    TimeoutError,
    TimestampSkewError,
    TransientError,
    UserOperationAlreadyKnownError,
    UserOperationNotExecutedError,
    UserOperationSendTimeoutError,
    ValidationError,
    WithdrawDeadlineExpiredError,
} from "./shared/errors.js";
export type {
    PolyesterErrorCode,
    PolyesterErrorDetail,
    PolyesterErrorOptions,
    RateLimitErrorOptions,
    ClaimOutcomeUnknownErrorOptions,
    PriceAlertAlreadyExistsErrorOptions,
    RealtimeErrorOptions,
    MfaVerificationFailureReason,
} from "./shared/errors.js";
export type {
    RateLimitDetail,
    RateLimitFailureReason,
    RateLimitPolicyClass,
    RateLimitRefillModel,
    RateLimitScope,
} from "./shared/rate-limit.schemas.js";
export {
    connectErrorToPolyesterError,
    createErrorMappingInterceptor,
    toPolyesterError,
} from "./shared/connect-error-mapping.js";
export { loadErrorDetailDecoders } from "./shared/error-detail.js";
export {
    isFreshStepUpRequiredError,
    isMfaLastFactorRequiredError,
    isMfaEnrollmentRequiredError,
    isSessionElevationRequiredError,
} from "./utils/connect-mfa-errors.js";
export {
    formatConnectError,
    formatUserFacingError,
    isPolicyInUseError,
    isPolicyLockedError,
    isPolicyScopeMismatchError,
    isResourceNotFoundError,
    isRevisionConflictError,
    isRetryableError,
} from "./utils/errors.js";
export {
    columnarTimestampSecAt,
    expandColumnarTimestampsSec,
    type ColumnarTimeWindow,
} from "./utils/columnar-time.js";
// For callers holding `ledger.read.v1.AssetBalance` messages from other APIs. Its
// module already sits in the root graph through PolyesterClient's balances service.
export { formatLedgerBalance } from "./services/balances/balances.schemas.js";
// For callers subscribing directly to `private:strategies:bot:<subaccountId>:proto`.
export { formatBotUpdate } from "./services/strategies/strategies.schemas.js";
export {
    compareUnsignedIntegerStrings,
    shouldApplyReconciliationUpdate,
} from "./shared/reconciliation.js";
export { validateCreateAddressBookEntryInput } from "./services/address-book/address-book.schemas.js";
export { tsObjToNsString as timestampToNanoseconds } from "./utils/time.js";
// Re-exported from its leaf module so consumers that only need public ID helpers
// never pull in client or protobuf code.
export {
    formatDecimalPublicId,
    formatPublicId,
    isPublicId,
    parseAnyPublicId,
    parsePublicId,
    parseRoutePublicId,
    publicIdPrefixes,
} from "./utils/public-id.js";
export type {
    ParsedRoutePublicId,
    PublicIdKind,
    PublicIdParseError,
    PublicIdPrefix,
    StandardPublicIdKind,
    WidePublicIdKind,
} from "./utils/public-id.js";
export {
    checksumEvmAddress,
    evmHexToBytes,
    evmUtf8ToBytes,
    evmUtf8ToHex,
    isEvmAddress,
    isEvmAddressStrict,
    keccak256Hex,
} from "./utils/evm.js";
export type { EvmHex } from "./utils/evm.js";
export type {
    ActiveAccountInfo,
    AuthHydrationData,
    AuthLoginMethod,
    AuthState,
    SessionData,
} from "./services/auth/session.types.js";

export type * from "./services/account-activity/account-activity.types.js";
export type * from "./services/accounts/accounts.types.js";
export type * from "./services/address-book/address-book.types.js";
export type * from "./services/api-keys/api-keys.types.js";
export type * from "./services/assistant/assistant.types.js";
export type * from "./services/auth/auth.types.js";
export type * from "./services/auth/profile/profile.types.js";
export type * from "./services/auto-withdraw/auto-withdraw.types.js";
export type * from "./services/balances/balances.types.js";
export type * from "./services/candles/candles.types.js";
export type * from "./services/chain-analytics/chain-analytics.types.js";
export type * from "./services/changelog/changelog.types.js";
export type * from "./services/checkpoints/checkpoints.types.js";
export type * from "./services/claims/claims.types.js";
export type * from "./services/connected-apps/connected-apps.types.js";
export type * from "./services/deposit/deposit.types.js";
export type * from "./services/dust-conversion/dust-conversion.types.js";
export type * from "./services/fees/fees.types.js";
export type * from "./services/swap/swap.types.js";
export type * from "./services/guard-signer/guard-signer.types.js";
export type * from "./services/heatmap/heatmap.types.js";
export type * from "./services/integrators/integrators.types.js";
export type * from "./services/internal-transfers/internal-transfers.types.js";
export type * from "./services/lending/lending.types.js";
export type * from "./services/lifecycle/lifecycle.types.js";
export type * from "./services/market-data/market-data.types.js";
export type * from "./services/market-overview/market-overview.types.js";
export type * from "./services/mfa/mfa.types.js";
export type * from "./services/notifications/notifications.types.js";
export type * from "./services/orderbook/orderbook.types.js";
export type * from "./services/orders/orders.types.js";
export type * from "./services/partners/partners.types.js";
export type * from "./services/policies/api-key-policies/api-key-policies.types.js";
export type * from "./services/policies/policies.types.js";
export type * from "./services/policies/subaccount-policies/subaccount-policies.types.js";
export type * from "./services/price-alerts/price-alerts.types.js";
export type * from "./services/profit-and-loss/profit-and-loss.types.js";
export type * from "./services/rate-limits/rate-limits.types.js";
export type * from "./services/rewards/rewards.types.js";
export type * from "./services/social-verification/social-verification.types.js";
export type * from "./services/statement-exports/statement-exports.types.js";
export type * from "./services/strategies/strategies.types.js";
export type * from "./services/subaccounts/subaccounts.types.js";
export type * from "./services/system/system.types.js";
export type * from "./services/trades/trades.types.js";
export type * from "./services/trading-withdraws/trading-withdraws.types.js";
export type * from "./services/transfers/transfers.types.js";
export type * from "./services/triggers/triggers.types.js";
export type * from "./services/vip/vip.types.js";
export type * from "./services/zipper/zipper.types.js";
