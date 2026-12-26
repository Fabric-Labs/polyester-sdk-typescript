import type { DescService } from "@bufbuild/protobuf";
import { AssistantService } from "./gen/ai/v1/assistant_pb.js";
import { PriceAlertService } from "./gen/alerts/v1/price_alerts_pb.js";
import { AccountActivityService } from "./gen/auth/v1/activity_pb.js";
import { AddressBookService } from "./gen/auth/v1/address_book_pb.js";
import { ApiKeyService } from "./gen/auth/v1/api_keys_pb.js";
import { AuthService } from "./gen/auth/v1/auth_pb.js";
import { ConnectedAppService } from "./gen/auth/v1/connected_apps_pb.js";
import { MFAService } from "./gen/auth/v1/mfa_pb.js";
import { PolicyService } from "./gen/auth/v1/policies_pb.js";
import { ProfileService } from "./gen/auth/v1/profile_pb.js";
import { ResolveService } from "./gen/auth/v1/resolve_pb.js";
import { SocialVerificationService } from "./gen/auth/v1/social_verification_pb.js";
import {
    SubaccountRoleService,
    SubaccountService,
    SubaccountViewService,
} from "./gen/auth/v1/subaccounts_pb.js";
import { ChainAnalyticsService } from "./gen/chain/analytics/v1/analytics_read_pb.js";
import { DepositAddressService } from "./gen/chain/deposit/v1/deposit_pb.js";
import { GuardSignerService } from "./gen/chain/guard/v1/guard_signer_pb.js";
import { LifecycleReadService } from "./gen/chain/lifecycle/v1/lifecycle_read_pb.js";
import { AutoWithdrawService } from "./gen/chain/withdraw/v1/auto_withdraw_pb.js";
import { WithdrawService } from "./gen/chain/withdraw/v1/withdraw_pb.js";
import { ZipperService } from "./gen/chain/zipper/v1/zipper_pb.js";
import { ChangelogService } from "./gen/changelog/v1/changelog_pb.js";
import { CheckpointService } from "./gen/checkpoints/v1/checkpoints_pb.js";
import { ClaimsService } from "./gen/claims/v1/claims_pb.js";
import { FeeService } from "./gen/fees/v1/fees_pb.js";
import {
    IntegratorApprovalService,
    IntegratorRegistrationService,
} from "./gen/integrators/v1/integrators_pb.js";
import { LedgerReadService } from "./gen/ledger/read/v1/ledger_read_pb.js";
import { DustConversionService } from "./gen/transfer/v1/dust_conversion_pb.js";
import { StatementExportService } from "./gen/ledger/read/v1/statement_export_pb.js";
import { LendingExplorerService } from "./gen/lending/v1/lending_explorer_pb.js";
import { LendingReadService } from "./gen/lending/v1/lending_read_pb.js";
import { LendingService } from "./gen/lending/v1/lending_service_pb.js";
import { LendingSettingsService } from "./gen/lending/v1/lending_settings_pb.js";
import { HeatmapService } from "./gen/marketdata/v1/heatmap_pb.js";
import { MarketDataService } from "./gen/marketdata/v1/marketdata_pb.js";
import { MarketOverviewService } from "./gen/marketoverview/v1/marketoverview_pb.js";
import { NotificationService } from "./gen/notifications/v1/notifications_pb.js";
import { OrderbookService } from "./gen/orderbook/v1/orderbook_pb.js";
import { OrdersService } from "./gen/orders/v1/orders_pb.js";
import { OrdersReadService } from "./gen/orders/v1/orders_read_pb.js";
import { PartnerService } from "./gen/partner/v1/partner_pb.js";
import { ProfitAndLossService } from "./gen/pnl/v1/pnl_pb.js";
import { RateLimitService } from "./gen/ratelimit/v1/ratelimit_pb.js";
import { RewardCampaignService } from "./gen/rewards/v1/rewards_pb.js";
import { InternalTransferService } from "./gen/transfer/v1/internal_transfer_pb.js";
import { StrategiesService } from "./gen/strategies/v1/strategies_pb.js";
import { SwapService } from "./gen/swap/v1/swap_pb.js";
import { SystemService } from "./gen/system/v1/system_pb.js";
import { TriggersService } from "./gen/triggers/v1/triggers_pb.js";
import { VIPService } from "./gen/vip/v1/vip_pb.js";

/**
 * Every proto service descriptor the SDK's service layer wires a client for.
 * This is the authoritative surface for transport-level mocks: an in-memory
 * transport that routes all of these can serve the whole SDK.
 *
 * Kept in sync mechanically — `wired-services.test.ts` scans every
 * `createClient(...)` call site under `src/services` and `src/realtime` and
 * fails when this list drifts from the code.
 */
export const WIRED_SERVICE_DESCRIPTORS: readonly DescService[] = [
    AccountActivityService,
    AddressBookService,
    ApiKeyService,
    AssistantService,
    AuthService,
    AutoWithdrawService,
    ChainAnalyticsService,
    ChangelogService,
    CheckpointService,
    ClaimsService,
    ConnectedAppService,
    DepositAddressService,
    DustConversionService,
    FeeService,
    GuardSignerService,
    HeatmapService,
    IntegratorApprovalService,
    IntegratorRegistrationService,
    InternalTransferService,
    LedgerReadService,
    LendingExplorerService,
    LendingReadService,
    LendingService,
    LendingSettingsService,
    LifecycleReadService,
    MarketDataService,
    MarketOverviewService,
    MFAService,
    NotificationService,
    OrderbookService,
    OrdersReadService,
    OrdersService,
    PartnerService,
    PolicyService,
    PriceAlertService,
    ProfileService,
    ProfitAndLossService,
    RateLimitService,
    ResolveService,
    RewardCampaignService,
    SocialVerificationService,
    StatementExportService,
    StrategiesService,
    SubaccountRoleService,
    SubaccountService,
    SubaccountViewService,
    SwapService,
    SystemService,
    TriggersService,
    VIPService,
    WithdrawService,
    ZipperService,
];
