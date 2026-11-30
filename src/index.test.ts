import { describe, expect, it } from "vitest";

import * as generatedSdk from "./gen/index.js";
import * as sdk from "./index.js";
import * as smartAccountSdk from "./smart-account/index.js";

describe("public package entrypoint", () => {
    it("keeps root runtime exports focused on stable SDK entrypoints", () => {
        expect(sdk).toEqual(
            expect.objectContaining({
                PolyesterClient: expect.any(Function),
                PolyesterBrowserClient: expect.any(Function),
                PolyesterServerClient: expect.any(Function),
                PolyesterCore: expect.any(Function),
                PolyesterBrowserCore: expect.any(Function),
                PolyesterServerCore: expect.any(Function),
                createPolyesterServerCoreFromCookies: expect.any(Function),
                createPolyesterServerCoreFromRequest: expect.any(Function),
                loadErrorDetailDecoders: expect.any(Function),
                POLYESTER_DEVNET_ENVIRONMENT: expect.any(Object),
                POLYESTER_TESTNET_ENVIRONMENT: expect.any(Object),
                createCookieAuthTokenStorage: expect.any(Function),
                resolveAuthCookieName: expect.any(Function),
                createMemoryAuthTokenStorage: expect.any(Function),
                createPolyesterEnvironment: expect.any(Function),
                createPolyesterServerClientFromCookies: expect.any(Function),
                createPolyesterServerClientFromRequest: expect.any(Function),
                formatLedgerBalance: expect.any(Function),
                compareUnsignedIntegerStrings: expect.any(Function),
                shouldApplyReconciliationUpdate: expect.any(Function),
                timestampToNanoseconds: expect.any(Function),
                RevisionConflictError: expect.any(Function),
                isRevisionConflictError: expect.any(Function),
                PolicyInUseError: expect.any(Function),
                PolicyLockedError: expect.any(Function),
                PolicyScopeMismatchError: expect.any(Function),
                isPolicyInUseError: expect.any(Function),
                isPolicyLockedError: expect.any(Function),
                isPolicyScopeMismatchError: expect.any(Function),
                SWAP_TWAP_MIN_DURATION_MS: 60_000,
                SWAP_TWAP_MAX_DURATION_MS: 86_400_000,
                SWAP_TWAP_MIN_SLICE_INTERVAL_MS: 10_000,
                isSwapNewer: expect.any(Function),
                computeInternalTransferBatchRequestHash: expect.any(Function),
                AUTO_WITHDRAW_CONVERSION_TWAP_MIN_DURATION_MS: 60_000,
                AUTO_WITHDRAW_CONVERSION_TWAP_MAX_DURATION_MS: 3_600_000,
                AUTO_WITHDRAW_CONVERSION_TWAP_DEFAULT_DURATION_MS: 300_000,
            }),
        );
    });

    it("does not expose internal or specialized runtime modules from the root", () => {
        expect(sdk).not.toEqual(
            expect.objectContaining({
                AuthService: expect.any(Function),
                OrdersService: expect.any(Function),
                // service accessors live on the ./services/* subpaths
                ordersService: expect.any(Function),
                defineService: expect.any(Function),
                // moved to the ./account-signer subpath so its viem graph stays
                // out of bundles that import the root barrel
                createPolyesterAccountSigner: expect.any(Function),
                createPolyesterSmartAccount: expect.any(Function),
                createPolyesterSmartAccountClient: expect.any(Function),
                createTransports: expect.any(Function),
                polyesterSession: expect.anything(),
                polyesterToken: expect.anything(),
                LoginWithWalletInputSchema: expect.anything(),
                OrderErrorDetailSchema: expect.anything(),
                OrderSchema: expect.anything(),
                TimeframeCodec: expect.anything(),
            }),
        );
    });
});

describe("generated protobuf package entrypoint", () => {
    it("retains generated namespaces added by earlier protobuf syncs", () => {
        expect(generatedSdk).toEqual(
            expect.objectContaining({
                feesPb: expect.any(Object),
                tradingRateLimitPb: expect.any(Object),
                vipPb: expect.any(Object),
                claimsPb: expect.any(Object),
                checkpointsPb: expect.any(Object),
                changelogPb: expect.any(Object),
                rewardsPb: expect.any(Object),
            }),
        );
    });
});

describe("smart-account package entrypoint", () => {
    it("exposes account-abstraction helpers from the dedicated entrypoint", () => {
        expect(smartAccountSdk).toEqual(
            expect.objectContaining({
                createPolyesterSmartAccount: expect.any(Function),
                createPolyesterSmartAccountClient: expect.any(Function),
            }),
        );
    });
});
