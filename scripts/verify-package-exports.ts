import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parsePackResult } from "./npm-pack-result.js";

type ExportConditions = Record<string, string>;
type PackageManifest = {
    name: string;
    version: string;
    exports: Record<string, ExportConditions>;
};

const root = path.resolve(import.meta.dir, "..");
const manifest = JSON.parse(
    fs.readFileSync(path.join(root, "package.json"), "utf8"),
) as PackageManifest;
const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "polyester-sdk-package-"));

function run(command: string, args: string[], cwd: string): string {
    const result = Bun.spawnSync([command, ...args], {
        cwd,
        env: {
            ...process.env,
            npm_config_cache: path.join(temporaryDirectory, "npm-cache"),
        },
        stderr: "pipe",
        stdout: "pipe",
    });
    const stdout = result.stdout.toString();
    const stderr = result.stderr.toString();
    if (result.exitCode !== 0) {
        throw new Error(
            `${command} ${args.join(" ")} failed with exit code ${result.exitCode}.\n${stdout}${stderr}`,
        );
    }
    return stdout;
}

function wildcardMatches(target: string, packedPath: string): boolean {
    const wildcardIndex = target.indexOf("*");
    const prefix = target.slice(0, wildcardIndex);
    const suffix = target.slice(wildcardIndex + 1);
    return packedPath.startsWith(prefix) && packedPath.endsWith(suffix);
}

try {
    const packOutput = run(
        "npm",
        ["pack", "--json", "--ignore-scripts", "--pack-destination", temporaryDirectory],
        root,
    );
    const packed = parsePackResult(packOutput);
    if (packed.name !== manifest.name || packed.version !== manifest.version) {
        throw new Error(
            `Packed ${packed.name}@${packed.version}, expected ${manifest.name}@${manifest.version}.`,
        );
    }

    const packedPaths = new Set(packed.files.map((file) => file.path));
    const missing = new Set<string>();
    for (const [subpath, conditions] of Object.entries(manifest.exports)) {
        for (const [condition, rawTarget] of Object.entries(conditions)) {
            const target = rawTarget.replace(/^\.\//, "");
            const exists = target.includes("*")
                ? [...packedPaths].some((packedPath) => wildcardMatches(target, packedPath))
                : packedPaths.has(target);
            if (!exists) missing.add(`${subpath} ${condition}: ${rawTarget}`);
        }
    }
    if (missing.size > 0) {
        throw new Error(`Missing packed export targets:\n${[...missing].join("\n")}`);
    }

    const requiredRootFiles = ["environments.json", "manifest.json"];
    const missingRootFiles = requiredRootFiles.filter((file) => !packedPaths.has(file));
    if (missingRootFiles.length > 0) {
        throw new Error(
            `Missing packed package-root metadata files:\n${missingRootFiles.join("\n")}`,
        );
    }

    const consumerDirectory = path.join(temporaryDirectory, "consumer");
    fs.mkdirSync(consumerDirectory);
    fs.writeFileSync(
        path.join(consumerDirectory, "package.json"),
        JSON.stringify({ name: "polyester-sdk-type-consumer", private: true, type: "module" }),
    );
    fs.writeFileSync(
        path.join(consumerDirectory, "tsconfig.json"),
        JSON.stringify({
            compilerOptions: {
                module: "NodeNext",
                moduleResolution: "NodeNext",
                noEmit: true,
                skipLibCheck: false,
                strict: true,
                target: "ES2022",
            },
            include: ["index.ts"],
        }),
    );
    fs.writeFileSync(
        path.join(consumerDirectory, "index.ts"),
        `import {
    AUTO_WITHDRAW_CONVERSION_TWAP_DEFAULT_DURATION_MS,
    AUTO_WITHDRAW_CONVERSION_TWAP_MAX_DURATION_MS,
    AUTO_WITHDRAW_CONVERSION_TWAP_MIN_DURATION_MS,
    OCO_LEG_MAX_CHILD_ORDERS,
    POV_MAX_DURATION_MS,
    POV_MAX_PARTICIPATION_RATE_BPS,
    POV_MIN_DURATION_MS,
    POV_MIN_PARTICIPATION_RATE_BPS,
    PriceAlertAlreadyExistsError,
    SWAP_TWAP_MAX_DURATION_MS,
    SWAP_TWAP_MIN_DURATION_MS,
    SWAP_TWAP_MIN_SLICE_INTERVAL_MS,
    ValidationError,
    computeInternalTransferBatchRequestHash,
    fillStrategyTemplateRule,
    formatBotUpdate,
    formatDecimalPublicId,
    formatPublicId,
    isPublicId,
    isStrategyBotNewer,
    isSwapNewer,
    parseAnyPublicId,
    parseChangelogArtworkDocument,
    parseChangelogArtworkSeed,
    parsePublicId,
    parseRoutePublicId,
    povParticipation,
    publicIdPrefixes,
    type ChangelogPostArtwork,
    type ParsedRoutePublicId,
    type PublicIdKind,
    type PublicIdParseError,
    type PublicIdPrefix,
    type StandardPublicIdKind,
    type WidePublicIdKind,
    type ConnectPrivateSwapsParams,
    type CurrencyConversionConfig,
    type CurrencyConversionRates,
    type AddressBookView,
    type ClaimGeneratedUsernameInput,
    type GeneratedUsernameOffer,
    type LadderDetailsOutput,
    type LedgerBalance,
    type LedgerBalanceSnapshot,
    type LedgerBalancesEvent,
    type LifecycleFlowSummary,
    type MarketOverview,
    type MarketOverviewRollingWindowStats,
    type ModifyOrderInput,
    type ModifyTriggerInput,
    type PauseTriggerInput,
    type PauseTriggerResult,
    type PolyesterClient,
    type PolyesterErrorDetail,
    type PortfolioEquityHistoryResponse,
    type PortfolioEquitySnapshotResponse,
    type PovDetailsOutput,
    type PrivateSwapsEvent,
    type ResumeTriggerInput,
    type ResumeTriggerResult,
    type SpotPairVolumeSeries,
    type SpotVolumeHistoryResponse,
    type SubscribeSwapsInput,
    type SwapPurpose,
} from "@polyester/sdk";
import {
    autoWithdrawPb,
    changelogPb,
    checkpointsPb,
    claimsPb,
    feesPb,
    integratorsPb,
    ledgerReadPb,
    lendingExplorerPb,
    lendingPb,
    lendingReadPb,
    lendingServicePb,
    lendingSettingsPb,
    ordersPb,
    ordersReadPb,
    partnerPb,
    quickswapBrokerPb,
    quickswapPb,
    resolvePb,
    rewardsPb,
    strategiesPb,
    subaccountsPb,
    swapPb,
    swapPurposePb,
    tradingRateLimitPb,
    vipPb,
} from "@polyester/sdk/unstable/gen";
import type { PolyesterErrorDetail as ErrorsPolyesterErrorDetail } from "@polyester/sdk/errors";
import { accountActivityService } from "@polyester/sdk/services/account-activity";
import { assistantService } from "@polyester/sdk/services/assistant";
import { autoWithdrawService } from "@polyester/sdk/services/auto-withdraw";
import { connectedAppsService } from "@polyester/sdk/services/connected-apps";
import { dustConversionService } from "@polyester/sdk/services/dust-conversion";
import { integratorsService } from "@polyester/sdk/services/integrators";
import { lendingService } from "@polyester/sdk/services/lending";
import { notificationsService } from "@polyester/sdk/services/notifications";
import { swapService } from "@polyester/sdk/services/swap";
import { ordersService } from "@polyester/sdk/services/orders";
import { partnersService } from "@polyester/sdk/services/partners";
import { priceAlertsService } from "@polyester/sdk/services/price-alerts";
import { profitAndLossService } from "@polyester/sdk/services/profit-and-loss";
import { tradingRateLimitsService } from "@polyester/sdk/services/rate-limits";
import { statementExportsService } from "@polyester/sdk/services/statement-exports";
import { strategiesService } from "@polyester/sdk/services/strategies";

declare const client: PolyesterClient;
declare const ladderDetails: LadderDetailsOutput;
declare const claimGeneratedUsernameInput: ClaimGeneratedUsernameInput;
declare const modifyOrderInput: ModifyOrderInput;
declare const modifyTriggerInput: ModifyTriggerInput;
const clearTriggerInput: ModifyTriggerInput = {
    triggerId: "P",
    symbolId: 1,
    activationPrice: { kind: "none" },
    maxSlippage: { kind: "none" },
};
declare const pauseTriggerInput: PauseTriggerInput;
declare const pauseTriggerResult: PauseTriggerResult;
declare const resumeTriggerInput: ResumeTriggerInput;
declare const resumeTriggerResult: ResumeTriggerResult;

function expectType<T>(_value: T): void {}
type IsAny<T> = 0 extends 1 & T ? true : false;
function expectNotAny<T>(_value: T, _proof: IsAny<T> extends true ? never : true): void {}

async function verifyServiceInference(): Promise<void> {
    expectType<"acc">(publicIdPrefixes.account);
    expectType<"liq">(publicIdPrefixes.liquidationReceipt);
    expectType<"lls">(publicIdPrefixes.lendingLoss);
    expectType<"lot">(publicIdPrefixes.fundLot);
    expectType<PublicIdPrefix>(publicIdPrefixes.order);
    expectType<PublicIdKind>("transfer");
    expectType<WidePublicIdKind>("dustConversion");
    expectType<StandardPublicIdKind>("account");
    expectType<PublicIdParseError>("wrong_kind");
    expectType<string>(formatPublicId("account", 1n));
    expectType<string>(formatPublicId("order", "2"));
    expectType<string>(formatPublicId("transfer", 77001n));
    expectType<string>(formatDecimalPublicId("transfer", "77001"));
    expectType<bigint | undefined>(parsePublicId("account", "acc_2"));
    expectType<{ kind: PublicIdKind; value: bigint } | undefined>(parseAnyPublicId("ord_2"));
    expectType<boolean>(isPublicId("trigger", "trg_2"));
    expectType<ParsedRoutePublicId | undefined>(parseRoutePublicId("order", "ord_2"));
    expectType<ParsedRoutePublicId | undefined>(
        parseRoutePublicId("order", "2", { allowBare: true }),
    );
    // @ts-expect-error Wide u128 kinds use formatDecimalPublicId for decimal strings, not formatPublicId.
    formatPublicId("transfer", "77001");

    const dailyClaim = await client.claims.getDailyClaimStatus();
    expectType<import("@polyester/sdk").DailyClaimStatus>(dailyClaim);
    expectNotAny(dailyClaim, true);
    expectType<import("@polyester/sdk").DailyClaimState>(dailyClaim.state);
    expectType<string | undefined>(dailyClaim.rewards[0]?.amount);
    expectType<number | undefined>(dailyClaim.resetAt);
    expectType<string | undefined>(dailyClaim.claimId);
    expectType<import("@polyester/sdk").ClaimCampaign | undefined>(dailyClaim.campaign);
    expectType<string | undefined>(dailyClaim.subaccountId);
    const claimed = await client.claims.claimDailyReward();
    expectType<import("@polyester/sdk").ClaimDailyRewardResult>(claimed);
    expectNotAny(claimed, true);
    expectType<string | undefined>(claimed.transfers[0]?.transferId);
    const claimedToSubaccount = await client.claims.claimDailyReward(
        { subaccountId: "2" } satisfies import("@polyester/sdk").ClaimDailyRewardInput,
        { signal: new AbortController().signal },
    );
    expectType<string | undefined>(claimedToSubaccount.subaccountId);
    expectNotAny(claimsPb.ClaimsService, true);
    const checkpoints = await client.checkpoints.list(
        { subaccountId: "2" } satisfies import("@polyester/sdk").ListCheckpointsInput,
        { signal: new AbortController().signal },
    );
    expectType<import("@polyester/sdk").Checkpoint[]>(checkpoints);
    expectNotAny(checkpoints, true);
    expectType<number | undefined>(checkpoints[0]?.trades);
    expectType<string | undefined>(checkpoints[0]?.seasonResultUsd);
    expectType<number[][] | undefined>(checkpoints[0]?.tradesByWeekdayHour);
    expectType<import("@polyester/sdk").CheckpointBadge | undefined>(checkpoints[0]?.badges[0]?.badge);
    expectType<import("@polyester/sdk").CheckpointField | undefined>(checkpoints[0]?.incomplete[0]);
    expectNotAny(checkpointsPb.CheckpointService, true);
    const changelogChanges = await client.changelog.listChanges(
        {
            categories: ["breaking_change"],
            startTime: 1_700_000_000_000,
            sort: "asc",
        } satisfies import("@polyester/sdk").ListChangelogChangesInput,
        { signal: new AbortController().signal },
    );
    expectType<import("@polyester/sdk").ListChangelogChangesResult>(changelogChanges);
    expectNotAny(changelogChanges, true);
    expectType<string | undefined>(changelogChanges.changes[0]?.id);
    expectType<number | undefined>(changelogChanges.changes[0]?.publishedAt);
    expectType<import("@polyester/sdk").ChangelogChangeCategory | "unspecified" | undefined>(
        changelogChanges.changes[0]?.category,
    );
    const changelogPost = await client.changelog.getPost({ slug: "2026-11-02" });
    expectType<import("@polyester/sdk").ChangelogPost>(changelogPost);
    expectType<ChangelogPostArtwork | undefined>(changelogPost.artwork);
    if (changelogPost.artwork) {
        expectType<Record<string, unknown> | null>(
            parseChangelogArtworkDocument(changelogPost.artwork),
        );
        expectType<number>(parseChangelogArtworkSeed(changelogPost.artwork));
    }
    expectType<import("@polyester/sdk").ChangelogSection[]>(changelogPost.sections);
    expectType<import("@polyester/sdk").ChangelogSurface | "unspecified" | undefined>(
        changelogPost.sections[0]?.surface,
    );
    expectType<string | undefined>(changelogPost.releaseVersion);
    const deploymentGroups = await client.changelog.listDeploymentGroups({
        limit: 1,
    } satisfies import("@polyester/sdk").ListChangelogDeploymentGroupsInput);
    expectType<import("@polyester/sdk").ListChangelogDeploymentGroupsResult>(deploymentGroups);
    expectType<import("@polyester/sdk").ChangelogDeploymentGroupSummary | undefined>(
        deploymentGroups.groups[0],
    );
    const deploymentGroup = await client.changelog.getDeploymentGroup({
        slug: "testnet-v0.92.9",
    } satisfies import("@polyester/sdk").GetChangelogDeploymentGroupInput);
    expectType<import("@polyester/sdk").ChangelogDeploymentGroup>(deploymentGroup);
    expectNotAny(deploymentGroup, true);
    expectType<import("@polyester/sdk").ChangelogEnvironment | "unspecified">(
        deploymentGroup.environment,
    );
    expectType<import("@polyester/sdk").ChangelogChangeAvailability | "unspecified" | undefined>(
        deploymentGroup.attention[0]?.environmentExceptions[0]?.availability,
    );
    expectNotAny(changelogPb.ChangelogService, true);
    const rewardAwards = await client.rewards.listAwards({ limit: 100, pageToken: "next" });
    expectType<import("@polyester/sdk").ListRewardAwardsResult>(rewardAwards);
    expectNotAny(rewardAwards, true);
    expectType<string | undefined>(rewardAwards.awards[0]?.amountBaseUnits);
    expectType<import("@polyester/sdk").RewardFulfillmentState | undefined>(rewardAwards.awards[0]?.fulfillmentState);
    expectType<import("@polyester/sdk").RewardFulfillmentMethod | undefined>(rewardAwards.awards[0]?.fulfillmentMethod);
    expectType<number | undefined>(rewardAwards.awards[0]?.publishedAt);
    expectType<string | undefined>(rewardAwards.awards[0]?.fulfillmentRevision);
    const rewardDestination = await client.rewards.setDestination(
        { awardId: "award-1", destinationAddress: "0xabc", expectedRevision: "1", requestId: "req-1" },
        { stepUpToken: "step-up" },
    );
    expectType<import("@polyester/sdk").SetRewardDestinationResult>(rewardDestination);
    expectNotAny(rewardDestination, true);
    expectType<string>(rewardDestination.award.destinationAddress);
    expectNotAny(rewardsPb.RewardCampaignService, true);
    expectNotAny(quickswapPb.QuickSwapService, true);
    expectNotAny(quickswapBrokerPb.QuickSwapBrokerService, true);
    expectNotAny(swapPb.SwapService, true);
    expectNotAny(autoWithdrawPb.AutoWithdrawService, true);
    const autoWithdrawRule = await client.autoWithdraw.setRule(
        {
            account: "main",
            expectedVersion: 0,
            name: "Weekly treasury sweep",
            schedule: { cadence: "weekly", weekday: "friday", minuteOfDay: 540 },
            payout: {
                type: "sweep",
                destinations: [
                    {
                        target: {
                            assetId: 1,
                            destinationChainId: 8453,
                            destinationAddress: "0xabc",
                        },
                        minAmount: "10",
                        maxAmount: "1000",
                        keepAtLeast: "50",
                    },
                ],
                minUsdValue: null,
            },
            conversion: {
                payoutAssetId: 1,
                sources: [{ assetId: 2, keepAtLeast: "0", maxPerRun: null }],
                twapDurationMs: 300_000,
            },
        } satisfies import("@polyester/sdk").SetAutoWithdrawRuleInput,
        { stepUpToken: "step-up" },
    );
    expectType<import("@polyester/sdk").AutoWithdrawRule>(autoWithdrawRule);
    expectNotAny(autoWithdrawRule, true);
    expectType<string>(autoWithdrawRule.ruleId);
    expectType<string>(autoWithdrawRule.name);
    expectType<import("@polyester/sdk").AutoWithdrawSchedule>(autoWithdrawRule.schedule);
    expectType<import("@polyester/sdk").AutoWithdrawPayout>(autoWithdrawRule.payout);
    expectType<import("@polyester/sdk").AutoWithdrawRuleConversion | null>(
        autoWithdrawRule.conversion,
    );
    expectType<import("@polyester/sdk").AutoWithdrawRule[]>(
        await client.autoWithdraw.listRules({ account: "main" }),
    );
    expectType<import("@polyester/sdk").AutoWithdrawRule>(
        await client.autoWithdraw.getRule({
            ruleId: autoWithdrawRule.ruleId,
        } satisfies import("@polyester/sdk").GetAutoWithdrawRuleInput),
    );
    expectType<void>(
        await client.autoWithdraw.deleteRule({
            ruleId: autoWithdrawRule.ruleId,
            expectedVersion: autoWithdrawRule.version,
        } satisfies import("@polyester/sdk").DeleteAutoWithdrawRuleInput),
    );
    const autoWithdrawPreviews = await client.autoWithdraw.previewRuns({ account: "main" });
    expectType<import("@polyester/sdk").PreviewAutoWithdrawRunsResult>(autoWithdrawPreviews);
    expectType<import("@polyester/sdk").AutoWithdrawRulePreview[]>(autoWithdrawPreviews.previews);
    const autoWithdrawRuns = await client.autoWithdraw.listRuns({
        ruleId: autoWithdrawRule.ruleId,
        limit: 20,
        pageToken: "",
    });
    expectType<import("@polyester/sdk").ListAutoWithdrawRunsResult>(autoWithdrawRuns);
    expectType<import("@polyester/sdk").AutoWithdrawRunState | "unspecified" | undefined>(
        autoWithdrawRuns.runs[0]?.state,
    );
    expectType<string | undefined>(autoWithdrawRuns.runs[0]?.runId);
    expectType<string | undefined>(autoWithdrawRuns.runs[0]?.ruleId);
    expectType<string | undefined>(autoWithdrawRuns.runs[0]?.steps[0]?.amount);
    expectType<import("@polyester/sdk").AutoWithdrawConversion[] | undefined>(
        autoWithdrawRuns.runs[0]?.conversions,
    );
    expectType<
        import("@polyester/sdk").AutoWithdrawConversionWaitReason | "unspecified" | null | undefined
    >(autoWithdrawRuns.runs[0]?.conversions[0]?.waitReason);
    const autoWithdrawRun = await client.autoWithdraw.getRun({
        runId: "awr_1",
    } satisfies import("@polyester/sdk").GetAutoWithdrawRunInput);
    expectType<import("@polyester/sdk").AutoWithdrawRun>(autoWithdrawRun);
    expectType<string>(autoWithdrawRun.ruleName);
    expectType<string | null | undefined>(autoWithdrawRun.steps[0]?.fixedAmount);
    const autoWithdrawChecks = await client.autoWithdraw.listChecks({
        ruleId: autoWithdrawRule.ruleId,
        outcomes: ["no_payout", "deferred"],
        startTime: 0,
    } satisfies import("@polyester/sdk").ListAutoWithdrawChecksInput);
    expectType<import("@polyester/sdk").ListAutoWithdrawChecksResult>(autoWithdrawChecks);
    expectType<import("@polyester/sdk").AutoWithdrawCheck | undefined>(autoWithdrawChecks.checks[0]);
    expectType<import("@polyester/sdk").AutoWithdrawCheckOutcome | "unspecified" | undefined>(
        autoWithdrawChecks.checks[0]?.outcome,
    );
    expectType<import("@polyester/sdk").AutoWithdrawCheckAsset[] | undefined>(
        autoWithdrawChecks.checks[0]?.destinations,
    );
    if (autoWithdrawRule.payout.type === "fixed") {
        expectType<import("@polyester/sdk").AutoWithdrawFixedPayout>(autoWithdrawRule.payout);
        expectType<string | null | undefined>(autoWithdrawRule.payout.destinations[0]?.networkFee);
    }
    const priceAlert = await client.priceAlerts.create({
        symbolId: 1,
        direction: "above",
        price: "90000",
        channels: ["in_app"],
    } satisfies import("@polyester/sdk").CreatePriceAlertInput);
    expectType<import("@polyester/sdk").PriceAlert>(priceAlert);
    expectNotAny(priceAlert, true);
    expectType<import("@polyester/sdk").PriceAlertStatus | "unspecified">(priceAlert.status);
    expectType<string | null>(priceAlert.triggeredPrice);
    expectType<import("@polyester/sdk").UpdatePriceAlertResult>(
        await client.priceAlerts.update({ alertId: priceAlert.alertId, expectedRevision: "1" }),
    );
    expectType<import("@polyester/sdk").ListPriceAlertsResult>(await client.priceAlerts.list());
    const appConnectionRequest = await client.connectedApps.getConnectionRequest({
        requestId: "request",
    } satisfies import("@polyester/sdk").AppConnectionRequestInput);
    expectType<import("@polyester/sdk").AppConnectionRequest>(appConnectionRequest);
    expectType<string>(appConnectionRequest.client.clientIdHost);
    expectType<boolean>(appConnectionRequest.redirectLoopback);
    expectType<string>(appConnectionRequest.lendingPositionsConsentVersion);
    expectNotAny(appConnectionRequest, true);
    expectType<import("@polyester/sdk").AppConnectionRequestRedirect>(
        await client.connectedApps.approveConnectionRequest(
            {
                requestId: "request",
                lendingPositionsConsentVersion: "lending-positions-v1",
            } satisfies import("@polyester/sdk").ApproveAppConnectionRequestInput,
            { stepUpToken: "step-up" },
        ),
    );
    const connectedApps = await client.connectedApps.list();
    expectType<import("@polyester/sdk").ConnectedApp[]>(connectedApps);
    expectNotAny(connectedApps[0], true);
    expectType<number | null | undefined>(connectedApps[0]?.lastUsedAt);
    expectType<string | undefined>(connectedApps[0]?.redirectHost);
    expectType<boolean | undefined>(connectedApps[0]?.redirectLoopback);
    expectType<boolean | undefined>(connectedApps[0]?.lendingPositionsGranted);
    await client.connectedApps.revoke({
        connectedAppId: "P",
    } satisfies import("@polyester/sdk").RevokeConnectedAppInput);
    const accountActivity = await client.accountActivity.list({
        includeMainAccount: true,
        entityKinds: ["session"],
        startTime: 0,
    } satisfies import("@polyester/sdk").ListAccountActivityInput);
    expectType<import("@polyester/sdk").ListAccountActivityResult>(accountActivity);
    expectNotAny(accountActivity.events[0], true);
    expectType<import("@polyester/sdk").AccountActivityEvent | undefined>(
        accountActivity.events[0],
    );
    expectType<import("@polyester/sdk").ActivityActor | undefined>(accountActivity.events[0]?.actor);
    expectType<import("@polyester/sdk").ActivityItem | undefined>(accountActivity.events[0]?.item);
    expectType<import("@polyester/sdk").ActivityDetails | undefined>(
        accountActivity.events[0]?.details,
    );
    const notificationPage = await client.notifications.list({
        categories: ["alerts"],
        readState: "unread",
        limit: 25,
    } satisfies import("@polyester/sdk").ListNotificationsInput);
    expectType<import("@polyester/sdk").ListNotificationsResult>(notificationPage);
    const notification = notificationPage.notifications[0];
    if (notification) {
        expectType<import("@polyester/sdk").AccountNotification>(notification);
        expectNotAny(notification, true);
        expectType<import("@polyester/sdk").NotificationType | "unspecified">(notification.type);
        if (notification.detail.type === "price_alert") {
            expectType<string>(notification.detail.alertId);
            expectType<string>(notification.detail.triggeredPrice);
        }
        if (notification.detail.type === "liquidation_ended") {
            expectType<string>(notification.detail.receiptId);
        }
        expectType<{ changed: number }>(
            await client.notifications.markRead({ notificationIds: [notification.notificationId] }),
        );
    }
    expectType<import("@polyester/sdk").NotificationCounts>(
        await client.notifications.getCounts(),
    );
    expectType<import("@polyester/sdk").SystemVersion>(await client.system.getVersion());
    expectType<import("@polyester/sdk").SystemTime>(await client.system.getTime());
    const statusEvents = await client.system.listStatusEvents({
        states: ["in_progress"],
        kinds: ["incident"],
    } satisfies import("@polyester/sdk").ListStatusEventsInput);
    expectType<import("@polyester/sdk").ListStatusEventsResult>(statusEvents);
    expectNotAny(statusEvents.events[0], true);
    expectType<import("@polyester/sdk").StatusEventState | "unspecified" | undefined>(
        statusEvents.events[0]?.state,
    );
    expectType<import("@polyester/sdk").StatusEventImpact | null | undefined>(
        statusEvents.events[0]?.impact,
    );
    const assetInfo = await client.marketData.listAssetInfo({
        assetIds: [1],
    } satisfies import("@polyester/sdk").ListAssetInfoInput);
    expectType<import("@polyester/sdk").AssetInfo[]>(assetInfo);
    expectNotAny(assetInfo[0], true);
    expectType<string | null | undefined>(assetInfo[0]?.editorial.issueDate);
    const priceBand = await client.marketData.getPriceBand({
        symbolId: 1,
    } satisfies import("@polyester/sdk").GetPriceBandInput);
    expectType<import("@polyester/sdk").LivePriceBand>(priceBand);
    expectNotAny(priceBand, true);
    expectType<import("@polyester/sdk").PriceBandStateValue | "unspecified">(priceBand.state);
    expectType<string | null>(priceBand.maxBuyPrice);
    const toFundingBatch = await client.tradingWithdraws.prepareToFundingBatch({
        legs: [{ assetId: 1, quantity: "1" }],
        idempotencyKey: "batch-1",
        walletSigner: {
            signerWallet: "0x0000000000000000000000000000000000000000",
            accountId: "1",
            signMessage: async () => "0x",
        },
    } satisfies import("@polyester/sdk").CreateTradingToFundingBatchServiceInput);
    expectType<import("@polyester/sdk").PreparedTradingToFundingBatch>(toFundingBatch);
    expectType<import("@polyester/sdk").CreateTradingToFundingBatchResult>(
        await toFundingBatch.submit({ stepUpToken: "step-up" }),
    );
    const strategyDraft = await client.strategies.saveDraftVersion({
        strategyId: "1",
        expectedRevision: "0",
        name: "Grid",
        manifest: {},
        code: "",
    } satisfies import("@polyester/sdk").SaveDraftVersionInput);
    expectType<import("@polyester/sdk").SaveDraftVersionResult>(strategyDraft);
    expectType<import("@polyester/sdk").StrategyFlow | null>(strategyDraft.version.flow);
    expectNotAny(strategyDraft, true);
    const strategyDetails = await client.strategies.get({ strategyId: "1" });
    expectType<import("@polyester/sdk").Strategy>(strategyDetails.strategy);
    expectType<import("@polyester/sdk").StrategyVersion | null>(strategyDetails.head);
    const stoppedBot = await client.strategies.stopBot({
        botId: "1",
        mode: "keep_orders",
        idempotencyKey: "stop-1",
    } satisfies import("@polyester/sdk").StopBotInput);
    expectType<import("@polyester/sdk").StrategyBotStopMode | "unspecified">(stoppedBot.mode);
    expectType<import("@polyester/sdk").StrategyBotPauseReason | "unspecified">(
        stoppedBot.bot.pauseReason,
    );
    const strategyNotes = await client.strategies.saveNotes({
        strategyId: "1",
        expectedNotesRevision: "0",
        summary: "Grid",
        body: "",
    } satisfies import("@polyester/sdk").SaveStrategyNotesInput);
    expectType<import("@polyester/sdk").StrategyNotes>(strategyNotes);
    const strategyBacktests = await client.strategies.listBacktests({ strategyId: "1" });
    expectType<import("@polyester/sdk").StrategyBacktestListItem[]>(strategyBacktests.backtests);
    const backtestTrades = await client.strategies.listBacktestTrades({ backtestId: "1" });
    expectType<import("@polyester/sdk").StrategyBacktestTrade[]>(backtestTrades.trades);
    const deployStatus = await client.strategies.getDeployStatus({ proposalId: "1" });
    expectType<import("@polyester/sdk").StrategyDeployState | "unspecified">(deployStatus.state);
    expectType<string | null>(deployStatus.botId);
    expectType<import("@polyester/sdk").StrategyDeployWait | null>(deployStatus.wait);
    expectType<import("@polyester/sdk").StrategyDeployWaitReason | "unspecified" | undefined>(
        deployStatus.wait?.reason,
    );
    expectType<import("@polyester/sdk").StrategyListing | null>(strategyDetails.strategy.listing);
    expectType<import("@polyester/sdk").StrategyListingState | "unspecified" | undefined>(
        strategyDetails.strategy.listing?.state,
    );
    const publishedListing = await client.strategies.publishVersion({
        strategyId: "1",
        versionId: "sha256:1",
        title: "Weekly DCA",
        tags: ["dca"],
        idempotencyKey: "pub-1",
    } satisfies import("@polyester/sdk").PublishStrategyVersionInput);
    expectType<import("@polyester/sdk").StrategyListing>(publishedListing);
    expectType<import("@polyester/sdk").StrategyListing>(
        await client.strategies.unpublish({
            listingId: "1",
        } satisfies import("@polyester/sdk").StrategyListingInput),
    );
    const communityStrategies = await client.strategies.listCommunity({
        tags: ["grid"],
        markets: ["BTC-USDT"],
    } satisfies import("@polyester/sdk").ListCommunityStrategiesInput);
    expectType<import("@polyester/sdk").ListCommunityStrategiesResult>(communityStrategies);
    expectType<import("@polyester/sdk").CommunityStrategySummary[]>(
        communityStrategies.strategies,
    );
    const communityStrategy = await client.strategies.getCommunity({ listingId: "1" });
    expectType<import("@polyester/sdk").CommunityStrategy>(communityStrategy);
    expectType<(import("@polyester/sdk").StrategyTag | "unspecified")[]>(communityStrategy.tags);
    expectType<import("@polyester/sdk").CommunityStrategyBacktest | null>(
        communityStrategy.backtest,
    );
    expectNotAny(communityStrategy, true);
    expectType<number>(communityStrategy.forks);
    expectType<string | null | undefined>(communityStrategy.forkedFrom?.listingId);
    const forked = await client.strategies.fork({
        listingId: "1",
        name: "My DCA",
        idempotencyKey: "fork-1",
    } satisfies import("@polyester/sdk").ForkStrategyInput);
    expectType<import("@polyester/sdk").ForkStrategyResult>(forked);
    expectType<{ reportedAt: number | null }>(
        await client.strategies.reportCommunity({
            listingId: "1",
            versionId: "sha256:1",
            reason: "spam",
        } satisfies import("@polyester/sdk").ReportCommunityStrategyInput),
    );
    const fundsReturn = await client.strategies.returnBotFunds({
        botId: "1",
        idempotencyKey: "ret-1",
    } satisfies import("@polyester/sdk").ReturnBotFundsInput);
    expectType<import("@polyester/sdk").StrategyBotFundsReturn>(fundsReturn);
    expectType<import("@polyester/sdk").StrategyBotFundsReturnStatus | "unspecified">(
        fundsReturn.status,
    );
    expectType<import("@polyester/sdk").StrategyBotFundsReturn>(
        await client.strategies.getBotFundsReturn({
            returnId: fundsReturn.returnId,
        } satisfies import("@polyester/sdk").StrategyBotFundsReturnInput),
    );
    expectType<import("@polyester/sdk").StrategyBotFundsReturn>(
        await client.strategies.getLatestBotFundsReturn({
            botId: "1",
        } satisfies import("@polyester/sdk").StrategyBotInput),
    );
    expectType<import("@polyester/sdk").StrategyEquityPoint[] | undefined>(
        communityStrategy.backtest?.sparkline,
    );
    const resumedBot = await client.strategies.resumeBot({
        botId: "1",
        idempotencyKey: "resume-1",
        expectedPauseId: "pause-1",
    } satisfies import("@polyester/sdk").ResumeBotInput);
    expectType<import("@polyester/sdk").StrategyBot>(resumedBot);
    expectType<import("@polyester/sdk").StrategyBotCallFailures | null>(resumedBot.callFailures);
    expectType<import("@polyester/sdk").StrategyBotError | null | undefined>(
        resumedBot.callFailures?.first,
    );
    expectType<string | undefined>(communityStrategy.backtest?.report?.failedCalls);
    expectType<import("@polyester/sdk").StrategyPriceHistory | null>(
        ({} as import("@polyester/sdk").StrategyTemplate).priceHistory,
    );
    const explainedWithSettings = await client.strategies.explain({
        versionId: "sha256:1",
        settings: [{ name: "order_size", value: "50" }],
    } satisfies import("@polyester/sdk").ExplainStrategyInput);
    expectType<import("@polyester/sdk").StrategyMoney | null>(
        explainedWithSettings.requiredFunding,
    );
    expectType<import("@polyester/sdk").StrategySettingSpend | "unspecified" | undefined>(
        explainedWithSettings.settings[0]?.spend,
    );
    expectType<string[] | undefined>(explainedWithSettings.settings[0]?.options);
    expectType<import("@polyester/sdk").StrategyPriceHistory | null>(
        explainedWithSettings.priceHistory,
    );
    const botDecisions = await client.strategies.listBotDecisions({
        botId: "1",
        errorsOnly: true,
    } satisfies import("@polyester/sdk").ListBotDecisionsInput);
    expectType<import("@polyester/sdk").ListStrategyBotDecisionsResult>(botDecisions);
    expectType<import("@polyester/sdk").StrategyBotDecision[]>(botDecisions.decisions);
    expectType<import("@polyester/sdk").StrategyBotHistoryArchive | null>(botDecisions.archived);
    const orderDecision = await client.strategies.getBotOrderDecision({
        botId: "1",
        clientOrderId: "sb.1",
    } satisfies import("@polyester/sdk").GetBotOrderDecisionInput);
    expectType<import("@polyester/sdk").StrategyBotOrderDecision>(orderDecision);
    expectType<import("@polyester/sdk").StrategyBotOrderDecisionState | "unspecified">(
        orderDecision.state,
    );
    const activityHours = await client.strategies.listBotActivityHours({
        botId: "1",
        startTime: 0,
        endTime: 3_600_000,
    } satisfies import("@polyester/sdk").ListBotActivityHoursInput);
    expectType<import("@polyester/sdk").StrategyBotActivityHour[]>(activityHours.hours);
    expectType<boolean>(
        isStrategyBotNewer(
            { bot: { botId: "1" }, version: "2" },
            { bot: { botId: "1" }, version: "1" },
        ),
    );
    expectType<
        (update: strategiesPb.BotUpdate) => import("@polyester/sdk").StrategyBotUpdate
    >(formatBotUpdate);
    expectType<string>(
        fillStrategyTemplateRule("Buys {amount} USDT.", [{ name: "amount", value: "50" }]),
    );
    expectType<import("@polyester/sdk").StrategyBacktestWarning[] | undefined>(
        ({} as import("@polyester/sdk").StrategyBacktest).report?.warnings,
    );
    expectType<import("@polyester/sdk").StrategyBotPauseReason>("unconfirmed_trigger");
    expectType<import("@polyester/sdk").StrategyBotPauseReason>("replaced_order_untracked");
    expectType<import("@polyester/sdk").StrategyBotPauseReason>("order_update_unreadable");
    expectType<import("@polyester/sdk").StrategyBotPauseReason>("start_failed");
    expectType<import("@polyester/sdk").StrategyNotBacktestableReason>("reads_volume");
    expectType<import("@polyester/sdk").StrategyBotStrategyRef | null>(stoppedBot.bot.strategy);
    expectType<import("@polyester/sdk").StrategyReportReason>("copied_without_credit");
    const strategiesDetail: Extract<PolyesterErrorDetail, { service: "strategies" }> = {
        service: "strategies",
        code: "FUNDING_BELOW_SPEND",
        shortfall: [{ asset: "USDT", amount: "1" }],
        requiredFunding: { asset: "USDT", amount: "200" },
        revisionConflict: { revision: "2", headVersionId: "sha256:1" },
        listingCap: { listingCap: 20, listings: 20 },
    };
    expectType<PolyesterErrorDetail>(strategiesDetail);
    const dustBalances = await client.dustConversion.listBalances();
    expectType<import("@polyester/sdk").ListDustBalancesResult>(dustBalances);
    expectType<import("@polyester/sdk").DustAssetEligibility | "unspecified" | undefined>(
        dustBalances.balances[0]?.eligibility,
    );
    expectType<string | null | undefined>(dustBalances.balances[0]?.usdValue);
    const dustQuote = await client.dustConversion.quote({
        targetAssetId: 1,
    } satisfies import("@polyester/sdk").QuoteDustConversionInput);
    expectType<import("@polyester/sdk").DustConversionQuote>(dustQuote);
    expectNotAny(dustQuote, true);
    const dustConversion = await client.dustConversion.create({
        quoteId: dustQuote.quoteId,
        idempotencyKey: "dust-1",
    } satisfies import("@polyester/sdk").CreateDustConversionInput);
    expectType<import("@polyester/sdk").DustConversion>(dustConversion);
    expectType<import("@polyester/sdk").DustConversionState | "unspecified">(dustConversion.state);
    expectType<import("@polyester/sdk").DustConversionRefusalCode | null>(
        dustConversion.refusalCode,
    );
    expectType<import("@polyester/sdk").ListDustConversionsResult>(
        await client.dustConversion.list({ limit: 20 }),
    );
    const swapQuote = await client.swap.quote({
        sourceAssetId: 1,
        destinationAssetId: 2,
        amount: "0.5",
        maxSlippageBps: 50,
    } satisfies import("@polyester/sdk").QuoteSwapInput);
    expectType<import("@polyester/sdk").SwapQuote>(swapQuote);
    expectNotAny(swapQuote, true);
    const swap = await client.swap.create({
        sourceAssetId: swapQuote.sourceAssetId,
        destinationAssetId: swapQuote.destinationAssetId,
        amount: swapQuote.amount,
        minAmountOut: swapQuote.minAmountOut,
        quoteExpiresAt: swapQuote.expiresAt ?? 0,
        idempotencyKey: "swap-1",
    } satisfies import("@polyester/sdk").CreateSwapInput);
    expectType<import("@polyester/sdk").Swap>(swap);
    expectType<import("@polyester/sdk").SwapStatus | "unspecified">(swap.status);
    expectType<import("@polyester/sdk").SwapReason | "unspecified" | null>(swap.reason);
    expectType<import("@polyester/sdk").SwapExecutionOutput>(swap.execution);
    expectType<import("@polyester/sdk").SwapLeg[]>(swap.legs);
    expectType<import("@polyester/sdk").SwapProgress | null>(swap.progress);
    expectType<number | null>(swap.cancelRequestedAt);
    expectType<boolean>(swap.ordersTruncated);
    expectType<string>(swap.version);
    expectType<SwapPurpose | "unspecified">(swap.purpose);
    expectType<boolean>(isSwapNewer(swap, swap));
    expectNotAny(swapPurposePb.SwapPurpose, true);
    const stopSwapSub = client.swap.subscribe({
        accountId: "1",
        onEvent: (nextSwap) => expectType<import("@polyester/sdk").Swap>(nextSwap),
    } satisfies SubscribeSwapsInput);
    expectType<() => void>(stopSwapSub);
    const privateSwapsParams: ConnectPrivateSwapsParams = {
        accountId: "1",
        onEvent: (event: PrivateSwapsEvent) => {
            expectNotAny(event, true);
        },
    };
    expectType<ConnectPrivateSwapsParams>(privateSwapsParams);
    expectType<number>(OCO_LEG_MAX_CHILD_ORDERS);
    expectType<number>(POV_MIN_PARTICIPATION_RATE_BPS);
    expectType<number>(POV_MAX_PARTICIPATION_RATE_BPS);
    expectType<number>(POV_MIN_DURATION_MS);
    expectType<number>(POV_MAX_DURATION_MS);
    const povDetails: PovDetailsOutput = {
        case: "pov",
        executedQty: "1",
        eligibleVolume: "3",
        slicesPlaced: 2,
        beyondLimit: false,
        expiresAt: 1_700_000_000_000,
    };
    expectType<number | null>(povParticipation(povDetails));
    await client.triggers.create({
        triggerType: "pov",
        symbolId: 1,
        side: "buy",
        qty: "1",
        limitPrice: "100",
        participationRateBps: 1000,
        durationMs: 60_000,
    });
    const swapOrdersPage = await client.swap.listOrders({
        swapId: swap.swapId,
        limit: 50,
    } satisfies import("@polyester/sdk").ListSwapOrdersInput);
    expectType<import("@polyester/sdk").ListSwapOrdersResult>(swapOrdersPage);
    expectNotAny(swapOrdersPage, true);
    const swapLimitDetail: Extract<PolyesterErrorDetail, { service: "swap" }> = {
        service: "swap",
        code: "OPEN_SWAP_LIMIT",
        maxOpenSwaps: 50,
    };
    expectType<PolyesterErrorDetail>(swapLimitDetail);
    expectType<import("@polyester/sdk").SwapStatus>("canceling");
    expectType<import("@polyester/sdk").SwapStatus>("canceled");
    expectType<import("@polyester/sdk").SwapReason>("user_canceled");
    expectType<import("@polyester/sdk").SwapSliceReason>("canceled");
    expectType<number>(AUTO_WITHDRAW_CONVERSION_TWAP_MIN_DURATION_MS);
    expectType<number>(AUTO_WITHDRAW_CONVERSION_TWAP_MAX_DURATION_MS);
    expectType<number>(AUTO_WITHDRAW_CONVERSION_TWAP_DEFAULT_DURATION_MS);
    expectType<number>(SWAP_TWAP_MIN_DURATION_MS);
    expectType<number>(SWAP_TWAP_MAX_DURATION_MS);
    expectType<number>(SWAP_TWAP_MIN_SLICE_INTERVAL_MS);
    expectType<import("@polyester/sdk").Swap>(await client.swap.get({ idempotencyKey: "swap-1" }));
    expectType<import("@polyester/sdk").Swap>(
        await client.swap.cancel({
            swapId: swap.swapId,
        } satisfies import("@polyester/sdk").CancelSwapInput),
    );
    const swapPage = await client.swap.list({
        openOnly: true,
        limit: 20,
    } satisfies import("@polyester/sdk").ListSwapsInput);
    expectType<import("@polyester/sdk").ListSwapsResult>(swapPage);
    expectNotAny(swapPage, true);
    expectType<import("@polyester/sdk").InternalTransferBatchStatus>("abandoned");
    const batchHash = computeInternalTransferBatchRequestHash([
        { destination: { type: "account", accountId: "1" }, assetId: 1, quantity: "1" },
    ]);
    expectType<string>(batchHash);
    expectType<string>(
        client.internalTransfers.hashBatchRequest({
            legs: [{ destination: { type: "account", accountId: "1" }, assetId: 1, quantity: "1" }],
        }),
    );
    const abandonedBatch = await client.internalTransfers.abandonBatch({
        idempotencyKey: "batch-1",
        expectedRequestHash: batchHash,
    } satisfies import("@polyester/sdk").AbandonInternalTransferBatchInput);
    expectType<import("@polyester/sdk").BatchCreateInternalTransfersResult>(abandonedBatch);
    expectType<string | undefined>(abandonedBatch.requestHash);
    expectType<import("@polyester/sdk").BatchCreateInternalTransfersResult>(
        await client.internalTransfers.getBatch({
            idempotencyKey: "batch-1",
            expectedRequestHash: batchHash,
        } satisfies import("@polyester/sdk").GetInternalTransferBatchInput),
    );
    const statementExport = await client.statementExports.create({
        type: "account_statement",
        format: "pdf",
        reportingCurrency: "USD",
        startTime: 1,
        endTime: 86_400_000,
        idempotencyKey: "q1-2026",
    } satisfies import("@polyester/sdk").CreateStatementExportInput);
    expectType<import("@polyester/sdk").StatementExport>(statementExport);
    expectNotAny(statementExport, true);
    expectType<import("@polyester/sdk").StatementExportStatus | "unspecified">(
        statementExport.status,
    );
    expectType<import("@polyester/sdk").StatementExportFailureReason | "unspecified">(
        statementExport.failureReason,
    );
    expectType<import("@polyester/sdk").StatementExportFormat | "unspecified">(
        statementExport.format,
    );
    expectType<string | null>(statementExport.reportingCurrency);
    expectType<string | null>(statementExport.subaccountId);
    expectType<import("@polyester/sdk").StatementExportType | "unspecified">(statementExport.type);
    expectType<number>(statementExport.symbolId);
    expectType<number | null>(statementExport.historyAvailableFrom);
    expectType<import("@polyester/sdk").StatementExport>(
        await client.statementExports.get({
            exportId: statementExport.exportId,
        } satisfies import("@polyester/sdk").GetStatementExportInput),
    );
    expectType<import("@polyester/sdk").ListStatementExportsResult>(
        await client.statementExports.list({
            limit: 20,
        } satisfies import("@polyester/sdk").ListStatementExportsInput),
    );
    expectType<import("@polyester/sdk").StatementExport>(
        await client.statementExports.cancel({
            exportId: statementExport.exportId,
        } satisfies import("@polyester/sdk").CancelStatementExportInput),
    );
    expectType<import("@polyester/sdk").StatementExportDownloadUrl>(
        await client.statementExports.getDownloadUrl({ exportId: statementExport.exportId }),
    );
    const statementHistory = await client.statementExports.getHistory();
    expectType<import("@polyester/sdk").StatementHistory>(statementHistory);
    expectType<number | null>(statementHistory.historyAvailableFrom);
    expectNotAny(statementHistory, true);
    const integratorProfile = await client.integrators.register({
        name: "Acme Desk",
        website: "https://acme.example",
        payoutAccountId: formatPublicId("account", 1n),
        maxFeeTenthBps: 50,
    } satisfies import("@polyester/sdk").RegisterIntegratorInput);
    expectType<import("@polyester/sdk").IntegratorProfile>(integratorProfile);
    expectNotAny(integratorProfile, true);
    expectType<import("@polyester/sdk").IntegratorStatus | "unspecified">(
        integratorProfile.integrator.status,
    );
    expectType<import("@polyester/sdk").Integrator>(
        await client.integrators.get({ integratorId: formatPublicId("account", 1n) }),
    );
    expectType<import("@polyester/sdk").IntegratorFeeApproval>(
        await client.integrators.approveFee(
            {
                accountId: formatPublicId("account", 2n),
                integratorId: formatPublicId("account", 1n),
                maxFeeTenthBps: 25,
            } satisfies import("@polyester/sdk").ApproveIntegratorFeeInput,
            { stepUpToken: "step-up" },
        ),
    );
    expectType<import("@polyester/sdk").IntegratorFeeApproval[]>(
        await client.integrators.listFeeApprovals({ accountId: formatPublicId("account", 2n) }),
    );
    expectNotAny(integratorsPb.IntegratorRegistrationService, true);
    expectType<void>(
        await client.partners.submitBrokerApplication({
            fullName: "Jane Doe",
            email: "jane@example.com",
            telegram: "@jane_handle",
            companyOrProject: "Example Wallet",
            about: "A digital wallet.",
            quickswapIntegration: "Offer swaps in the wallet.",
        } satisfies import("@polyester/sdk").SubmitBrokerApplicationInput),
    );
    expectType<void>(
        await client.partners.submitAmbassadorApplication({
            name: "Jane Doe",
            email: "jane@example.com",
            telegram: "@jane_handle",
            audienceChannels: ["youtube"] satisfies import("@polyester/sdk").AudienceChannel[],
            audienceSize: "from_1k_to_10k" satisfies import("@polyester/sdk").AudienceSize,
            pitch: "I teach new users how swaps work.",
            links: ["https://example.com"],
        } satisfies import("@polyester/sdk").SubmitAmbassadorApplicationInput),
    );
    expectNotAny(partnerPb.PartnerService, true);
    const lendingPools = await client.lending.listPools({ poolKind: "regular" });
    expectType<import("@polyester/sdk").LendingPool[]>(lendingPools);
    expectNotAny(lendingPools[0], true);
    expectType<string | undefined>(lendingPools[0]?.minSupply);
    expectType<number | undefined>(lendingPools[0]?.amountDecimals);
    const lendingSettings = await client.lending.getSettings();
    expectType<import("@polyester/sdk").LendingSettingsState>(lendingSettings);
    expectNotAny(lendingSettings, true);
    expectType<import("@polyester/sdk").StoredLendingSettings>(
        await client.lending.updateSettings(
            { expectedRevision: "0", marginEnabled: true },
            { stepUpToken: "step-up" },
        ),
    );
    expectType<import("@polyester/sdk").SetAutoLendResult>(
        await client.lending.setAutoLend({
            assetId: 1,
            poolKind: "regular",
            enabled: true,
            floor: "100",
            expectedRevision: "0",
        } satisfies import("@polyester/sdk").SetAutoLendInput),
    );
    expectType<import("@polyester/sdk").EmergencyFundSummary>(
        await client.lending.getEmergencyFund(),
    );
    const lendingRequestId = formatPublicId("lendingRequest", 1n);
    const lendingCommand: import("@polyester/sdk").LendingCommandResult =
        await client.lending.supply({
            assetId: 1,
            poolKind: "regular",
            amount: "10",
            requestId: "supply-1",
            notAfter: Date.now() + 600_000,
        } satisfies import("@polyester/sdk").SupplyLendingInput);
    expectNotAny(lendingCommand, true);
    expectType<import("@polyester/sdk").LendingCommandResult>(
        await client.lending.withdraw({
            assetId: 1,
            poolKind: "regular",
            all: true,
        } satisfies import("@polyester/sdk").WithdrawLendingInput),
    );
    expectType<void>(
        await client.lending.cancelWithdrawal({
            lendingRequestId,
        } satisfies import("@polyester/sdk").CancelLendingWithdrawalInput),
    );
    const lendingLookup = await client.lending.getRequest({ lendingRequestId });
    expectType<import("@polyester/sdk").LendingRequestLookup>(lendingLookup);
    expectType<import("@polyester/sdk").LendingRequestAnswerOutput>(lendingLookup.answer);
    expectType<import("@polyester/sdk").PoolRefusalOutput | null | undefined>(
        lendingLookup.request?.poolRefusal,
    );
    expectType<import("@polyester/sdk").LendingRequestsPage>(
        await client.lending.listRequests({ limit: 10 }),
    );
    const lendingAccount = await client.lending.getAccount({ account: "main" });
    expectType<import("@polyester/sdk").LendingAccount>(lendingAccount);
    expectType<import("@polyester/sdk").LendingPosition[]>(lendingAccount.positions);
    expectType<string>(lendingAccount.version);
    expectType<import("@polyester/sdk").LendingHealthStatusOutput>(lendingAccount.healthStatus);
    expectType<import("@polyester/sdk").LendingAccountHealth | null>(lendingAccount.health);
    expectType<string | undefined>(lendingAccount.health?.healthFactor);
    expectType<number | undefined>(lendingAccount.health?.valuedAt);
    expectType<import("@polyester/sdk").LiquidationStatusOutput>(lendingAccount.liquidationStatus);
    expectType<import("@polyester/sdk").LendingAccountLiquidation | null>(
        lendingAccount.liquidation,
    );
    expectType<import("@polyester/sdk").LendingAccountLiquidation | null>(
        lendingAccount.lastLiquidation,
    );
    expectType<string>(
        ({} as Extract<import("@polyester/sdk").LendingRequestUpdate, { kind: "liquidation" }>)
            .liquidationReceiptId,
    );
    expectType<"lrq">(publicIdPrefixes.lendingRequest);
    expectNotAny(lendingPb.PoolKind, true);
    expectNotAny(lendingReadPb.LendingReadService, true);
    expectNotAny(lendingSettingsPb.LendingSettingsService, true);
    expectNotAny(lendingServicePb.LendingService, true);
    expectNotAny(lendingExplorerPb.LendingExplorerService, true);
    const lifecycleDetail: Extract<PolyesterErrorDetail, { service: "lifecycle" }> = {
        service: "lifecycle",
        code: "TIME_RANGE_TOO_LONG",
    };
    const integratorsDetail: Extract<PolyesterErrorDetail, { service: "integrators" }> = {
        service: "integrators",
        code: "INTEGRATOR_NOT_FOUND",
        message: "Not found",
    };
    const lendingDetail: Extract<PolyesterErrorDetail, { service: "lending" }> = {
        service: "lending",
        code: "POSITION_CHANGED",
        currentPositionRevision: "4",
    };
    const swapSliceDetail: Extract<PolyesterErrorDetail, { service: "swap" }> = {
        service: "swap",
        code: "MIN_AMOUNT_OUT_BELOW_ROUTE_MINIMUM",
        minSliceAmount: "10",
        routeMinimumAmountOut: "9.5",
    };
    const marketDataDetail: Extract<PolyesterErrorDetail, { service: "market_data" }> = {
        service: "market_data",
        code: "PRICE_BAND_STALE",
        reason: "",
    };
    const orderbookDetail: Extract<PolyesterErrorDetail, { service: "orderbook" }> = {
        service: "orderbook",
        code: "UNKNOWN_SYMBOL",
    };
    expectType<PolyesterErrorDetail>(marketDataDetail);
    expectType<PolyesterErrorDetail>(orderbookDetail);
    expectType<PolyesterErrorDetail>(lifecycleDetail);
    expectType<PolyesterErrorDetail>(integratorsDetail);
    expectType<PolyesterErrorDetail>(lendingDetail);
    expectType<PolyesterErrorDetail>(swapSliceDetail);
    expectType<import("@polyester/sdk").TransferCodeValue>("integrator_fee");
    expectType<import("@polyester/sdk").PolicyAction>("read-integrator-fee-approvals");
    expectType<import("@polyester/sdk").PolicyAction>("manage-lending-settings");
    expectType<import("@polyester/sdk").SubaccountPermission>("enable_margin");
    expectType<import("@polyester/sdk").PolicyAction>("lending-withdraw");
    expectType<import("@polyester/sdk").SubaccountPermission>("lending_supply");
    const alertExistsDetail: Extract<PolyesterErrorDetail, { service: "alerts" }> = {
        service: "alerts",
        code: "ALERT_ALREADY_EXISTS",
        existingAlertId: "alr_1",
    };
    expectType<PolyesterErrorDetail>(alertExistsDetail);
    const alertExists = new PriceAlertAlreadyExistsError("exists", {
        existingAlertId: "alr_1",
    } satisfies import("@polyester/sdk").PriceAlertAlreadyExistsErrorOptions);
    expectType<import("@polyester/sdk").AlreadyExistsError>(alertExists);
    expectType<string | undefined>(alertExists.existingAlertId);
    const timestampAheadDetail: Extract<PolyesterErrorDetail, { service: "orders" }> = {
        service: "orders",
        code: "REQUEST_TIMESTAMP_AHEAD",
        violations: [],
        causeCode: undefined,
        deadlineHorizon: { serverTimeMs: 1, deadlineMs: 61_003, maxDeadlineAheadMs: 61_001 },
    };
    expectType<PolyesterErrorDetail>(timestampAheadDetail);
    const profitAndLoss = await client.profitAndLoss.get({
        window: "days_7",
    } satisfies import("@polyester/sdk").GetProfitAndLossInput);
    expectType<import("@polyester/sdk").ProfitAndLoss>(profitAndLoss);
    expectNotAny(profitAndLoss, true);
    expectType<string | null>(profitAndLoss.pnlUsd);
    expectType<import("@polyester/sdk").ListDailyProfitAndLossResult>(
        await client.profitAndLoss.listDaily({
            startTime: 0,
            endTime: 86_400_000,
        } satisfies import("@polyester/sdk").ListDailyProfitAndLossInput),
    );
    const tradingStats = await client.profitAndLoss.getTradingStatistics({
        window: "lifetime",
    } satisfies import("@polyester/sdk").GetTradingStatisticsInput);
    expectType<import("@polyester/sdk").TradingStatistics>(tradingStats);
    expectType<string | null>(tradingStats.closedTradeCount);
    expectType<number>(tradingStats.sharpeDays);
    expectType<import("@polyester/sdk").TradingStatistics>(
        await client.profitAndLoss.getTradingStatistics({
            range: {
                startTime: 0,
                endTime: 86_400_000,
            } satisfies import("@polyester/sdk").TradingStatisticsRangeInput,
        } satisfies import("@polyester/sdk").GetTradingStatisticsInput),
    );
    expectType<import("@polyester/sdk").ProfitAndLossNotice>("closed_trade_coverage_unavailable");
    expectType<import("@polyester/sdk").ProfitAndLossNotice>("closed_trades_pending_publication");
    expectType<import("@polyester/sdk").TransferCodeValue>("lending_borrow");
    expectType<import("@polyester/sdk").TransferCodeValue>("lending_takeover_collateral");
    expectType<import("@polyester/sdk").UnknownTransferCodeLabel>("code_65000");
    expectType<import("@polyester/sdk").LedgerTransfer["type"]>("code_65000");
    expectType<import("@polyester/sdk").TelegramApprovalAction>("cancel_swap");
    expectType<import("@polyester/sdk").PolicyAction>("resume-strategy-bots");
    const peggedOrderInput: import("@polyester/sdk").NewOrderInput = {
        symbolId: 1,
        side: "buy",
        qty: "0.5",
        execution: { type: "limit_gtc", price: "100" },
        peg: { reference: "best_bid", offsetIncrements: -1 },
    };
    expectType<import("@polyester/sdk").NewOrderInput>(peggedOrderInput);
    expectType<import("@polyester/sdk").ZipperRouteStatus | undefined>(
        ({} as import("@polyester/sdk").ZipperAssetChainVariant).depositStatus,
    );
    const assistantRun = await client.assistant.sendMessage({
        text: "What is my BTC balance?",
        idempotencyKey: "k",
    } satisfies import("@polyester/sdk").SendAssistantMessageInput);
    expectType<string>(assistantRun.runId);
    for await (const event of client.assistant.watchRun({ runId: assistantRun.runId })) {
        expectType<import("@polyester/sdk").AssistantRunEvent>(event);
        expectNotAny(event, true);
    }
    expectType<import("@polyester/sdk").AssistantConversationAccount | undefined>(
        (await client.assistant.listMessages({ conversationId: "1" })).lastAccount,
    );
    expectType<import("@polyester/sdk").AssistantSubject | undefined>(
        (await client.assistant.listMessages({ conversationId: "1" })).subject,
    );
    const indexCandles = await client.candles.listIndexPrice({
        symbolId: 1,
        timeframe: "1h",
    } satisfies import("@polyester/sdk").ListIndexPriceCandlesInput);
    expectType<import("@polyester/sdk").IndexPriceCandles>(indexCandles);
    const candlePage = await client.candles.list({ symbolId: 1, timeframe: "1h" });
    expectType<import("@polyester/sdk").CandlePage>(candlePage);
    expectType<import("@polyester/sdk").Candle[]>(candlePage.reference);
    expectType<(import("@polyester/sdk").IndexPriceCandleSource | "unspecified")[]>(
        indexCandles.source,
    );
    expectType<import("@polyester/sdk").AssistantKey[]>(await client.assistant.listKeys());
    expectType<string>((await client.assistant.listKeys({ view: "full" }))[0]!.label);
    const telegramApprovalLimits = await client.assistant.setTelegramApprovalLimits({
        expectedRevision: "0",
        dailyUsd: "1000",
        perApprovalUsd: null,
    } satisfies import("@polyester/sdk").SetTelegramApprovalLimitsInput);
    expectType<import("@polyester/sdk").TelegramApprovalLimits>(telegramApprovalLimits);
    expectType<string>(telegramApprovalLimits.revision);
    expectType<import("@polyester/sdk").ApiKey[]>(await client.apiKeys.listAssistantKeys());
    expectType<import("@polyester/sdk").StrategyBotAccess>(
        await client.apiKeys.setStrategyBotAccess({
            deployOperationId: "deploy-1",
            subaccountId: "1",
            publicKeyEd25519: new Uint8Array(32),
            strategyBotId: "1",
            limits: { spotMarketScope: "all" },
        } satisfies import("@polyester/sdk").SetStrategyBotAccessInput),
    );
    expectType<string | null>(
        await client.apiKeys.endStrategyBotAccess({
            deployOperationId: "deploy-1",
        } satisfies import("@polyester/sdk").EndStrategyBotAccessInput),
    );
    const gtdOrder: import("@polyester/sdk").NewOrderInput = {
        symbolId: 1,
        side: "buy",
        qty: "1",
        execution: { type: "limit_gtd", price: "100", expireAt: Date.now() + 60_000, postOnly: true },
    };
    await client.orders.create(gtdOrder);
    const replacement = await client.orders.batchReplace({ symbolId: 1, items: [{ orderId: "P", newQty: "1" }] });
    expectType<"amended" | "replaced" | "unspecified" | undefined>(replacement.results[0]?.actionTaken);
    expectNotAny(replacement.results[0]?.actionTaken, true);
    const replacementStatus = await client.orders.getBatchReplaceStatus({ batchRequestId: "P" });
    expectType<"amended" | "replaced" | "unspecified" | undefined>(replacementStatus.items[0]?.actionTaken);
    expectNotAny(replacementStatus.items[0]?.actionTaken, true);
    const modifyResult = await client.orders.getModifyOrderResult({
        requestId: "mod-1",
    } satisfies import("@polyester/sdk").GetModifyOrderResultInput);
    expectType<import("@polyester/sdk").GetModifyOrderResult>(modifyResult);
    expectType<import("@polyester/sdk").ModifyOrderResultPhaseValue | "unspecified">(
        modifyResult.phase,
    );
    expectType<import("@polyester/sdk").ModifyOrderRecordedOutcome | undefined>(modifyResult.result);
    const gtdOrders = await client.orders.listOpen({ symbolId: [1], lineageId: "P" });
    expectType<number | undefined>(gtdOrders.orders[0]?.expireAt);
    await client.orders.listHistory({ lineageId: "P" });

    const details = await client.orders.getDetails({ orderId: "P", limit: 100, pageToken: "next" });
    if (details) {
        expectType<string>(details.nextPageToken);
        expectType<import("@polyester/sdk").OrderLineage | undefined>(details.order.lineage);
        expectType<string | undefined>(details.trades[0]?.lineage?.id);
        expectType<number | undefined>(details.transfers[0]?.symbolId);
        expectType<string>(details.order.cumQuote);
        expectType<{ amount: string; isRebate: boolean; qty: string } | undefined>(
            details.order.feeTotal,
        );
    }
    await client.orders.getDetails({ orderId: "P", includeExecutionHistory: false });
    const orderList = await client.orders.createOrderList({
        symbolId: 1,
        working: { side: "buy", qty: "1", price: "100" },
        pendingOrder: { side: "sell", qty: "1", price: "110" },
    });
    expectType<string>(orderList.orderListId);
    const listCancel = await client.orders.cancelOrderList({ orderListId: orderList.orderListId });
    expectType<import("@polyester/sdk").OrderListPhaseValue | "unspecified">(listCancel.phase);
    const fetchedList = await client.orders.getOrderList({ clientListId: orderList.clientListId });
    expectType<import("@polyester/sdk").OrderList | null>(fetchedList);
    const listsPage = await client.orders.listOrderLists({ openOnly: true });
    expectType<import("@polyester/sdk").OrderListsPage>(listsPage);
    await client.orders.createOrderList({
        symbolId: 1,
        working: { side: "buy", qty: "1", price: "100" },
        pendingOco: {
            side: "sell",
            qty: "1",
            takeProfit: { triggerPrice: "120", execution: { type: "market_ioc" } },
            stopLoss: { triggerPrice: "90", execution: { type: "limit_gtc", price: "89" } },
        },
    });
    expectType<string | undefined>(fetchedList?.takeProfitTriggerId);
    expectType<string | undefined>(fetchedList?.pendingOco?.takeProfit?.triggerPrice);
    expectType<"working" | "pending" | "unspecified" | undefined>(gtdOrders.orders[0]?.orderList?.role);
    const executions = await client.trades.list({ lineageId: "P", throughGeneration: 2, includeTransfers: true });
    expectType<import("@polyester/sdk").OrderTransfer[]>(executions.transfers);
    expectType<number | undefined>(executions.trades[0]?.lineage?.generation);
    await client.trades.list({ orderId: "P" });
    // @ts-expect-error Execution scopes are mutually exclusive.
    client.trades.list({ orderId: "P", lineageId: "Q" });
    // @ts-expect-error Replay requires a symbol.
    client.trades.list({ afterMatchId: "1" });
    expectNotAny(ordersReadPb.OrderLineageSchema, true);

    const challengeInput: import("@polyester/sdk").CreateWalletChallengeInput = {
        smartAccountAddress: "0x1111111111111111111111111111111111111111",
        signerAddress: "0x1111111111111111111111111111111111111111",
        uri: "https://app.example",
    };
    const challenge = await client.auth.createWalletChallenge(challengeInput);
    expectType<import("@polyester/sdk").WalletChallenge>(challenge);
    expectType<string>(challenge.message);
    expectType<number | undefined>(challenge.expiresAt);
    const subaccountChallenge = await client.subaccounts.createChallenge({
        ownerAddress: challengeInput.signerAddress,
        uri: challengeInput.uri,
    });
    expectType<import("@polyester/sdk").SubaccountChallenge>(subaccountChallenge);
    expectType<number>(subaccountChallenge.smartAccountSaltNonce);
    const { subaccountLimit } = await client.subaccounts.list();
    expectType<import("@polyester/sdk").SubaccountLimit | undefined>(subaccountLimit);
    expectType<number | undefined>(subaccountLimit?.used);
    // @ts-expect-error Wallet challenges are login-only; the purpose field was removed.
    client.auth.createWalletChallenge({ ...challengeInput, purpose: "login" });
    // @ts-expect-error Nonce authentication was removed from the protocol.
    client.auth.requestLoginNonce(challengeInput.smartAccountAddress);

    expectType<CurrencyConversionConfig>(await client.marketOverview.getCurrencyConversionConfig());
    const conversion = await client.marketOverview.getCurrencyConversionRates();
    expectType<CurrencyConversionRates>(conversion);
    expectType<string | undefined>(conversion.fiat?.rates[0]?.unitsPerUsd);
    expectType<string | undefined>(conversion.stablecoins[0]?.usdPerUnit);
    expectType<void>(await client.auth.acceptTerms());
    const sessionsPage = await client.auth.listSessions({ limit: 20 });
    expectType<import("@polyester/sdk").SessionsPage>(sessionsPage);
    expectType<number | undefined>(sessionsPage.devices[0]?.sessions[0]?.lastActiveAt);
    const sessionsEnded = await client.auth.endSessions({ scope: "other_sessions" });
    expectType<import("@polyester/sdk").SessionEndAcknowledgement>(sessionsEnded);
    expectType<boolean>((await client.auth.signOut()).currentSessionEnded);
    // @ts-expect-error Sign-out is its own call, not an endSessions scope.
    client.auth.endSessions({ scope: "sign_out" });
    expectType<boolean>((await client.auth.profile.get()).currentTermsAccepted);
    const termsDetail: Extract<PolyesterErrorDetail, { service: "auth" }> = {
        service: "auth", code: "AUTH_TERMS_NOT_ACCEPTED", message: "Accept terms",
    };
    const botKeyRefusedDetail: Extract<PolyesterErrorDetail, { service: "auth" }> = {
        service: "auth",
        code: "AUTH_STRATEGY_BOT_SUBACCOUNT_KEY_REFUSED",
        message: "Trading bot sub-accounts take no API key",
    };
    expectType<ErrorsPolyesterErrorDetail>(termsDetail);
    expectType<ErrorsPolyesterErrorDetail>(botKeyRefusedDetail);
    const withdrawDetail: Extract<PolyesterErrorDetail, { service: "withdraw" }> = {
        service: "withdraw",
        code: "AMOUNT_BELOW_MINIMUM",
    };
    expectType<PolyesterErrorDetail>(withdrawDetail);
    expectType<ErrorsPolyesterErrorDetail>(withdrawDetail);
    const withdrawalError = new ValidationError("withdrawal rejected", { detail: withdrawDetail });
    if (withdrawalError.detail?.service === "withdraw") {
        expectType<Extract<PolyesterErrorDetail, { service: "withdraw" }>>(withdrawalError.detail);
    }
    // @ts-expect-error Each detail code belongs to its service.
    const invalidWithdrawDetail: PolyesterErrorDetail = { service: "withdraw", code: "STALE_QUOTE" };
    void invalidWithdrawDetail;
    expectNotAny(feesPb, true);
    expectType<resolvePb.ResolvedAccount_Kind>(resolvePb.ResolvedAccount_Kind.SUB);
    expectType<subaccountsPb.SubaccountInviteDirection>(
        subaccountsPb.SubaccountInviteDirection.OUTGOING,
    );
    expectType<ordersPb.CancelOrderResponse_Status>(ordersPb.CancelOrderResponse_Status.ACCEPTED);
    expectType<ordersPb.CancelAllOrdersResponse_Status>(
        ordersPb.CancelAllOrdersResponse_Status.SUBMITTED,
    );
    expectType<ordersPb.CancelAllAfterResponse_Status>(
        ordersPb.CancelAllAfterResponse_Status.ARMED,
    );
    expectType<ordersPb.BatchCancelResultItem_Status>(
        ordersPb.BatchCancelResultItem_Status.ACCEPTED,
    );
    expectType<subaccountsPb.SubaccountStatus>(subaccountsPb.SubaccountStatus.ACTIVE);
    expectNotAny(tradingRateLimitPb, true);
    expectNotAny(vipPb, true);
    expectNotAny(ledgerReadPb.GetPortfolioEquitySnapshotResponseSchema, true);

    const usernameOffer = await client.auth.profile.generateUsernameOptions();
    expectType<GeneratedUsernameOffer>(usernameOffer);
    expectNotAny(usernameOffer, true);
    await client.auth.profile.claimGeneratedUsername(claimGeneratedUsernameInput);

    const balances = await client.balances.list();
    expectType<LedgerBalance[]>(balances);
    expectNotAny(balances[0], true);
    const balanceSnapshot = await client.balances.getSnapshot();
    expectType<LedgerBalanceSnapshot>(balanceSnapshot);
    expectNotAny(balanceSnapshot, true);

    const portfolioHistory = await client.balances.getPortfolioEquityHistory({ range: "1d" });
    expectType<PortfolioEquityHistoryResponse>(portfolioHistory);
    expectNotAny(portfolioHistory.series[0], true);

    const portfolioSnapshot = await client.balances.getPortfolioEquitySnapshot();
    expectType<PortfolioEquitySnapshotResponse>(portfolioSnapshot);
    expectNotAny(portfolioSnapshot.accounts[0], true);

    const flows = (await client.lifecycle.listFlows({})).flows;
    expectType<LifecycleFlowSummary[]>(flows);
    expectNotAny(flows[0], true);

    const addressBook = await client.addressBook.getView();
    expectType<AddressBookView>(addressBook);
    expectNotAny(addressBook, true);

    const markets = (await client.marketOverview.list()).markets;
    expectType<MarketOverview[]>(markets);
    expectNotAny(markets[0], true);
    expectType<string | undefined>(markets[0]!.volume24hBase);
    expectType<string | undefined>(markets[0]!.volume24hQuote);
    expectType<string | undefined>(markets[0]!.volume24hUsd);
    expectType<MarketOverviewRollingWindowStats | undefined>(markets[0]!.stats1h);
    expectType<string | undefined>(markets[0]!.open24h);
    expectType<string>(markets[0]!.tradeCount24h);
    await client.marketOverview.list({
        lastPrice: { min: "0.5" },
        change24hBps: { min: -500, max: 1000 },
        volume24hUsd: { max: "50000000" },
    });
    await client.marketOverview.list({ orderBy: "volume_24h_usd" });
    // @ts-expect-error Quote-volume sorting was replaced by canonical USD volume.
    await client.marketOverview.list({ orderBy: "volume_24h_quote" });
    const volumeHistory = await client.marketOverview.getSpotVolumeHistory({ symbolIds: [1] });
    expectType<SpotVolumeHistoryResponse>(volumeHistory);
    expectType<SpotPairVolumeSeries[]>(volumeHistory.pairs);
    expectType<string[]>(volumeHistory.totalVolumeUsd);
    expectNotAny(volumeHistory, true);
    await client.socialVerification.start({ provider: "discord" });

    expectType<string>(ladderDetails.executedQty);
    expectType<number>(ladderDetails.executedLevels);
    expectType<boolean>(ladderDetails.customPrices);
    expectType<"even" | "linear_increasing" | "linear_decreasing" | "exponential" | "custom" | "unspecified">(
        ladderDetails.ladderDistribution,
    );
    const triggerEvents = await client.triggers.listEvents({ triggerId: "T", eventType: "activated" });
    expectType<"fired" | "canceled" | "updated" | "failed" | "activated" | "armed" | "fire_refused" | "exit_modified" | "unspecified" | undefined>(
        triggerEvents.events[0]?.eventType,
    );
    expectType<import("@polyester/sdk").TriggerEvent["failureReason"]>(
        triggerEvents.events[0]?.fireRefusalReason,
    );
    const trailingTrigger = await client.triggers.get({ triggerId: "T" });
    expectType<string | undefined>(trailingTrigger?.hold?.amount);
    expectType<import("@polyester/sdk").TriggerEvent["failureReason"]>(
        trailingTrigger?.fireRefusalReason,
    );
    if (trailingTrigger?.runtimeDetails.case === "trailing") {
        expectType<string | undefined>(trailingTrigger.runtimeDetails.triggerPrice);
    }
    await client.triggers.create({
        triggerType: "twap",
        symbolId: 1,
        side: "buy",
        qty: "1",
        durationMs: "60000",
        sliceIntervalMs: 5000,
        execution: { type: "market_ioc", maxSlippage: { kind: "bps", bps: 50 } },
    });
    const oco: import("@polyester/sdk").CreateOcoResult = await client.triggers.createOco({
        symbolId: 1,
        side: "sell",
        qty: "1",
        takeProfit: { triggerPrice: "110", execution: { type: "limit_gtc", price: "109" } },
        stopLoss: { triggerPrice: "90", execution: { type: "market_ioc" } },
    });
    expectType<string>(oco.stopLossTriggerId);
    const canceledTriggers: import("@polyester/sdk").BatchCancelTriggersResult =
        await client.triggers.batchCancel({ triggerIds: [oco.takeProfitTriggerId] });
    expectNotAny(canceledTriggers.results[0], true);
    await client.orders.cancelAll({ symbolIds: [1, 2] });
    // @ts-expect-error Cancel-all uses the repeated symbolIds contract.
    await client.orders.cancelAll({ symbolId: 1 });

    expectNotAny(modifyOrderInput, true);
    await client.orders.modify(modifyOrderInput);

    expectNotAny(modifyTriggerInput, true);
    await client.triggers.modify(modifyTriggerInput);
    await client.triggers.modify(clearTriggerInput);

    expectNotAny(pauseTriggerInput, true);
    expectNotAny(pauseTriggerResult, true);
    await client.triggers.pause(pauseTriggerInput);

    expectNotAny(resumeTriggerInput, true);
    expectNotAny(resumeTriggerResult, true);
    await client.triggers.resume(resumeTriggerInput);

    client.balances.subscribe({
        accountId: "account-id",
        onEvent: (update) => {
            expectType<LedgerBalancesEvent>(update);
            expectNotAny(update, true);
        },
    });
    client.lifecycle.subscribeOpenFlows({
        onEvent: (flow) => {
            expectType<LifecycleFlowSummary>(flow);
            expectNotAny(flow, true);
        },
    });
    client.marketOverview.subscribe({
        onEvent: (markets) => {
            expectType<MarketOverview[]>(markets);
            expectNotAny(markets[0], true);
        },
    });
}

declare const browserCore: import("@polyester/sdk").PolyesterBrowserCore;
declare const serverCore: import("@polyester/sdk").PolyesterServerCore;

async function verifyCoreServiceAccessors(): Promise<void> {
    expectType<typeof client.orders>(ordersService(browserCore));
    expectNotAny(ordersService(browserCore), true);
    await ordersService(serverCore).cancelAll({ symbolIds: [1] });
    expectType<typeof client.tradingRateLimits>(tradingRateLimitsService(client));
    expectType<typeof client.autoWithdraw>(autoWithdrawService(browserCore));
    expectType<typeof client.partners>(partnersService(browserCore));
    expectType<typeof client.priceAlerts>(priceAlertsService(browserCore));
    expectType<typeof client.profitAndLoss>(profitAndLossService(browserCore));
    expectType<typeof client.connectedApps>(connectedAppsService(browserCore));
    expectType<typeof client.accountActivity>(accountActivityService(browserCore));
    expectType<typeof client.notifications>(notificationsService(browserCore));
    expectType<typeof client.assistant>(assistantService(browserCore));
    expectType<typeof client.statementExports>(statementExportsService(browserCore));
    expectType<typeof client.dustConversion>(dustConversionService(browserCore));
    expectType<typeof client.integrators>(integratorsService(browserCore));
    expectType<typeof client.lending>(lendingService(browserCore));
    expectType<typeof client.swap>(swapService(browserCore));
    expectType<typeof client.strategies>(strategiesService(browserCore));
    expectType<import("@polyester/sdk").AuthState>(browserCore.auth.getState());
    expectType<boolean>(serverCore.hasDisplaySession);
    // @ts-expect-error Cores only expose services through their accessors.
    void browserCore.orders;
}

void verifyServiceInference;
void verifyCoreServiceAccessors;
`,
    );

    const tarball = path.join(temporaryDirectory, packed.filename);
    run(
        "npm",
        [
            "install",
            "--ignore-scripts",
            "--no-audit",
            "--no-fund",
            "--no-package-lock",
            tarball,
            "typescript@6.0.3",
        ],
        consumerDirectory,
    );
    run(
        path.join(consumerDirectory, "node_modules", ".bin", "tsc"),
        ["--noEmit"],
        consumerDirectory,
    );

    console.log(
        `Verified ${packed.files.length} packed files, ${Object.keys(manifest.exports).length} exports, and strict external TypeScript inference.`,
    );
} finally {
    fs.rmSync(temporaryDirectory, { force: true, recursive: true });
}
