import { create, isFieldSet } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Timeframe } from "../../gen/marketdata/v1/marketdata_pb.js";
import * as OrdersProto from "../../gen/orders/v1/orders_pb.js";
import * as Proto from "../../gen/strategies/v1/strategies_pb.js";
import { createErrorMappingTransport } from "../../shared/connect-error-mapping.js";
import {
    AlreadyExistsError,
    PreconditionFailedError,
    RateLimitError,
    ResourceNotFoundError,
    RevisionConflictError,
    SessionElevationRequiredError,
    ValidationError,
} from "../../shared/errors.js";
import {
    realtimeClientStub,
    rejectingUnaryTransport,
    unaryTransport,
    unaryTransportByMethod,
    unaryTransportSequence,
} from "../../testing/service-harness.js";
import { formatPublicId } from "../../utils/public-id.js";
import { isSessionElevationRequiredError } from "../../utils/connect-mfa-errors.js";
import { isStrategyBotNewer } from "./bot-version.js";
import { fillStrategyTemplateRule } from "./template-rule.js";
import { StrategiesService } from "./strategies.js";
import { formatBotAction, formatBotUpdate, formatScenarioAction } from "./strategies.schemas.js";
import { formatStrategyEvent } from "./strategy-events.schemas.js";

const ts = (seconds: number) => ({ seconds: BigInt(seconds), nanos: 0 });

function serviceWith(responses: Record<string, Record<string, unknown>>) {
    const transport = unaryTransportByMethod(responses);
    return {
        transport,
        service: new StrategiesService({
            authApi: transport.transport,
            publicApi: transport.transport,
        }),
    };
}

function rejectingService(
    code: Code,
    detail: Parameters<typeof create<typeof Proto.ErrorDetailSchema>>[1],
) {
    const error = new ConnectError("rejected", code, undefined, [
        { desc: Proto.ErrorDetailSchema, value: create(Proto.ErrorDetailSchema, detail) },
    ]);
    const transport = createErrorMappingTransport(rejectingUnaryTransport(error));
    return new StrategiesService({ authApi: transport, publicApi: transport });
}

describe("StrategiesService", () => {
    it("sends the public reads without credentials and everything else authenticated", async () => {
        const authApi = unaryTransportByMethod({ listStrategies: { strategies: [] } });
        const publicApi = unaryTransportByMethod({
            getStrategyReference: create(Proto.GetStrategyReferenceResponseSchema),
            listStrategyTemplates: { templates: [] },
            listCommunityStrategies: { strategies: [] },
            getCommunityStrategy: {
                strategy: create(Proto.CommunityStrategySchema, { listingId: 1n }),
            },
        });
        const service = new StrategiesService({
            authApi: authApi.transport,
            publicApi: publicApi.transport,
        });

        await service.getReference();
        await service.listTemplates();
        await service.listCommunity();
        await service.getCommunity({ listingId: formatPublicId("listing", 1n) });
        await service.list();

        expect(publicApi.calls.map((c) => c.method.localName)).toEqual([
            "getStrategyReference",
            "listStrategyTemplates",
            "listCommunityStrategies",
            "getCommunityStrategy",
        ]);
        expect(authApi.calls.map((c) => c.method.localName)).toEqual(["listStrategies"]);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("creates a strategy from one source and rejects two", async () => {
        const { transport, service } = serviceWith({
            createStrategy: create(Proto.CreateStrategyResponseSchema, {
                strategy: {
                    strategyId: 5n,
                    name: "Grid",
                    revision: 1n,
                    headVersionId: "v1",
                    origin: { source: { case: "templateId", value: "grid" } },
                },
                version: { versionId: "v1", valid: true },
            }),
        });

        const result = await service.create({
            name: " Grid ",
            templateId: "grid",
            idempotencyKey: "c-1",
        });
        expect(transport.lastCall()?.method.name).toBe("CreateStrategy");
        expect(transport.lastCall()?.message).toEqual({
            name: "Grid",
            source: { case: "templateId", value: "grid" },
            idempotencyKey: "c-1",
        });
        expect(result).toMatchObject({
            strategy: {
                strategyId: formatPublicId("strategy", 5n),
                revision: "1",
                origin: { kind: "template", templateId: "grid" },
                bot: null,
            },
            version: { versionId: "v1", valid: true, flow: null },
        });

        await service.create({ name: "Blank", idempotencyKey: "c-2" });
        expect(transport.lastCall()?.message).toMatchObject({ source: { case: undefined } });
        await expect(
            service.create({
                name: "Grid",
                templateId: "grid",
                versionId: "v1",
                idempotencyKey: "c",
            }),
        ).rejects.toBeInstanceOf(ValidationError);
    });

    it("saves a draft and returns its issues and flow as data, not an error", async () => {
        const manifest = { settings: [], events: ["candle"] };
        const { transport, service } = serviceWith({
            saveDraftVersion: create(Proto.SaveDraftVersionResponseSchema, {
                revision: 2n,
                version: {
                    versionId: "v1",
                    runtimeVersion: "2026-12",
                    valid: false,
                    errors: [{ line: 3, column: 7, rule: "syntax", message: "unexpected token" }],
                    moneyCard: { budget: { asset: "USDT", amount: "50" }, markets: ["BTC-USDT"] },
                    flow: {
                        nodes: [
                            { nodeId: "t0", kind: Proto.FlowNode_Kind.TRIGGER, label: "Every day" },
                        ],
                        edges: [{ fromNodeId: "t0", toNodeId: "a0" }],
                        complete: true,
                    },
                },
            }),
        });

        const result = await service.saveDraftVersion({
            strategyId: formatPublicId("strategy", 5n),
            expectedRevision: "1",
            name: " Grid ",
            manifest,
            code: "bot()",
        });

        expect(transport.lastCall()?.message).toEqual({
            strategyId: 5n,
            expectedRevision: 1n,
            name: "Grid",
            manifest,
            code: "bot()",
            runtimeVersion: "",
            idempotencyKey: "",
        });
        expect(result).toMatchObject({
            revision: "2",
            version: {
                versionId: "v1",
                valid: false,
                errors: [{ manifestPath: "", line: 3, column: 7, rule: "syntax" }],
                moneyCard: { budget: { asset: "USDT", amount: "50" }, maxOrder: null },
                flow: {
                    nodes: [{ nodeId: "t0", kind: "trigger", label: "Every day", span: null }],
                    edges: [{ fromNodeId: "t0", toNodeId: "a0", branch: "" }],
                    complete: true,
                },
            },
        });
    });

    it("reads a strategy with its head version, and a blank one with none", async () => {
        const { transport, service } = serviceWith({
            getStrategy: create(Proto.GetStrategyResponseSchema, {
                strategy: {
                    strategyId: 5n,
                    revision: 3n,
                    origin: {
                        source: { case: "duplicate", value: { sourceVersionId: "v0" } },
                    },
                    bot: { botId: 3n, status: Proto.Bot_Status.RUNNING },
                    markets: ["BTC/USDT"],
                    summary: "Buys dips",
                },
                head: { versionId: "v3", code: "bot()", manifest: { name: "Grid" } },
                notes: { strategyId: 5n },
            }),
        });

        await expect(
            service.get({ strategyId: formatPublicId("strategy", 5n) }),
        ).resolves.toMatchObject({
            strategy: {
                revision: "3",
                origin: { kind: "duplicate", sourceVersionId: "v0" },
                bot: { botId: formatPublicId("bot", 3n), status: "running" },
                markets: ["BTC/USDT"],
                summary: "Buys dips",
            },
            head: { versionId: "v3", code: "bot()", manifest: { name: "Grid" }, createdAt: null },
            notes: {
                strategyId: formatPublicId("strategy", 5n),
                notesRevision: "0",
                savedAt: null,
            },
        });
        expect(transport.lastCall()?.message).toEqual({ strategyId: 5n });
    });

    it("lists strategies and their revisions with page tokens", async () => {
        const { transport, service } = serviceWith({
            listStrategies: create(Proto.ListStrategiesResponseSchema, {
                strategies: [{ strategyId: 5n, name: "Grid" }],
                nextPageToken: "next",
            }),
            listStrategyRevisions: create(Proto.ListStrategyRevisionsResponseSchema, {
                revisions: [
                    {
                        revision: 2n,
                        versionId: "v2",
                        savedBy: Proto.StrategyRevision_SavedBy.API_KEY,
                    },
                ],
            }),
        });

        await expect(service.list({ limit: 20 })).resolves.toMatchObject({
            strategies: [
                {
                    strategyId: formatPublicId("strategy", 5n),
                    name: "Grid",
                    revision: "0",
                    origin: null,
                },
            ],
            nextPageToken: "next",
        });
        expect(transport.lastCall()?.message).toEqual({ limit: 20, pageToken: "" });

        await expect(
            service.listRevisions({
                strategyId: formatPublicId("strategy", 5n),
                pageToken: "next",
            }),
        ).resolves.toEqual({
            revisions: [
                {
                    revision: "2",
                    versionId: "v2",
                    valid: false,
                    savedAt: null,
                    savedBy: "api_key",
                    scenarios: null,
                },
            ],
            nextPageToken: "",
        });
        expect(transport.lastCall()?.message).toEqual({ strategyId: 5n, pageToken: "next" });
    });

    it("renames and deletes a strategy", async () => {
        const { transport, service } = serviceWith({
            renameStrategy: create(Proto.RenameStrategyResponseSchema, {
                strategy: { strategyId: 5n, name: "Renamed" },
            }),
            deleteStrategy: {},
        });

        await expect(
            service.rename({ strategyId: formatPublicId("strategy", 5n), name: " Renamed " }),
        ).resolves.toMatchObject({ strategyId: formatPublicId("strategy", 5n), name: "Renamed" });
        expect(transport.lastCall()?.message).toEqual({ strategyId: 5n, name: "Renamed" });

        await expect(
            service.delete({ strategyId: formatPublicId("strategy", 5n) }),
        ).resolves.toBeUndefined();
        expect(transport.lastCall()?.method.name).toBe("DeleteStrategy");
        expect(transport.lastCall()?.message).toEqual({ strategyId: 5n });
    });

    it("reads a strategy version's manifest, code and flow", async () => {
        const { transport, service } = serviceWith({
            getStrategyVersion: create(Proto.GetStrategyVersionResponseSchema, {
                versionId: "v1",
                name: "Grid",
                code: "bot()",
                valid: true,
                createdAt: ts(1_700_000_000),
                validation: { versionId: "v1", valid: true },
            }),
        });

        await expect(service.getVersion({ versionId: "v1" })).resolves.toEqual({
            versionId: "v1",
            name: "Grid",
            runtimeVersion: "",
            manifest: {},
            code: "bot()",
            settingsForm: [],
            valid: true,
            createdAt: 1_700_000_000_000,
            flow: null,
            validation: expect.objectContaining({
                versionId: "v1",
                valid: true,
                errors: [],
                moneyCard: null,
            }),
        });
        expect(transport.lastCall()?.message).toEqual({ versionId: "v1" });
    });

    it("starts a backtest with epoch-ms window bounds and reads it back with base58 IDs", async () => {
        const { transport, service } = serviceWith({
            startBacktest: {
                backtestId: 42n,
                status: Proto.Backtest_Status.QUEUED,
                estimatedSeconds: 30,
            },
            getBacktest: {
                backtest: create(Proto.BacktestSchema, {
                    backtestId: 42n,
                    versionId: "v1",
                    status: Proto.Backtest_Status.DONE,
                    createdAt: ts(1_700_000_000),
                    report: {
                        metrics: {
                            returnPercent: "-3.25",
                            trades: 4,
                            fees: { asset: "USDT", amount: "0.1" },
                        },
                        trades: [{ market: "BTC-USDT", side: Proto.OrderSide.SELL, price: "100" }],
                    },
                }),
            },
        });

        await expect(
            service.startBacktest({
                versionId: "v1",
                startTime: 1_700_000_000_000,
                settings: [{ name: "grid", value: "5" }],
                idempotencyKey: "bt-1",
            }),
        ).resolves.toEqual({
            backtestId: formatPublicId("backtest", 42n),
            status: "queued",
            estimatedSeconds: 30,
        });
        expect(transport.lastCall()?.message).toMatchObject({
            versionId: "v1",
            startTime: { seconds: 1_700_000_000n, nanos: 0 },
            settings: [{ name: "grid", value: "5" }],
            initialBalances: [],
            idempotencyKey: "bt-1",
        });
        expect(transport.lastCall()?.message).not.toHaveProperty("endTime");

        const backtest = await service.getBacktest({ backtestId: formatPublicId("backtest", 42n) });
        expect(transport.lastCall()?.message).toEqual({ backtestId: 42n });
        expect(backtest).toMatchObject({
            backtestId: formatPublicId("backtest", 42n),
            status: "done",
            createdAt: 1_700_000_000_000,
            finishedAt: null,
            report: {
                metrics: {
                    returnPercent: "-3.25",
                    trades: 4,
                    fees: { asset: "USDT", amount: "0.1" },
                },
                trades: [{ market: "BTC-USDT", side: "sell", price: "100", fee: null }],
            },
        });
    });

    it("proposes a deploy funded from the main account unless a subaccount is given", async () => {
        const { transport, service } = serviceWith({
            proposeDeploy: create(Proto.ProposeDeployResponseSchema, {
                proposalId: 7n,
                deployUrl: "https://polyester.test/deploy/7",
                summary: {
                    versionId: "v1",
                    strategyId: 5n,
                    revision: 3n,
                    botName: "Grid",
                    funding: [{ asset: "USDT", amount: "50" }],
                },
            }),
        });
        const input = {
            strategyId: formatPublicId("strategy", 5n),
            revision: "3",
            botName: "Grid",
            funding: [{ asset: "USDT", amount: "50" }],
            idempotencyKey: "p-1",
        };

        const result = await service.proposeDeploy(input);
        expect(transport.lastCall()?.message).toMatchObject({
            strategyId: 5n,
            revision: 3n,
            fundingSubaccountId: 0n,
            settings: [],
        });
        expect(result).toMatchObject({
            proposalId: formatPublicId("proposal", 7n),
            deployUrl: "https://polyester.test/deploy/7",
            summary: {
                strategyId: formatPublicId("strategy", 5n),
                revision: "3",
                fundingSubaccountId: null,
                funding: [{ asset: "USDT", amount: "50" }],
            },
            expiresAt: null,
        });

        await service.proposeDeploy({
            ...input,
            fundingSubaccountId: formatPublicId("account", 9n),
        });
        expect(transport.lastCall()?.message).toMatchObject({ fundingSubaccountId: 9n });
        await expect(service.proposeDeploy({ ...input, funding: [] })).rejects.toBeInstanceOf(
            ValidationError,
        );
        await expect(service.proposeDeploy({ ...input, revision: "0" })).rejects.toBeInstanceOf(
            ValidationError,
        );
    });

    it("deploys a proposal with or without subaccount authorization", async () => {
        const { transport, service } = serviceWith({
            deployBot: {
                status: create(Proto.DeployStatusSchema, {
                    proposalId: 7n,
                    state: Proto.DeployStatus_State.DEPLOYING,
                    step: "Starting the bot…",
                    botId: 42n,
                    subaccountId: 99n,
                }),
            },
        });

        await expect(
            service.deployBot({ proposalId: formatPublicId("proposal", 7n) }),
        ).resolves.toMatchObject({
            proposalId: formatPublicId("proposal", 7n),
            state: "deploying",
            step: "Starting the bot…",
            botId: formatPublicId("bot", 42n),
            subaccountId: formatPublicId("account", 99n),
        });
        expect(transport.lastCall()?.message).toEqual({ proposalId: 7n });

        const auth = {
            smartAccountAddress: "0x1111111111111111111111111111111111111111",
            message: "Authorize bot subaccount",
            signature: "0xsig",
        };
        await service.deployBot({
            proposalId: formatPublicId("proposal", 7n),
            subaccountAuthorization: auth,
        });
        expect(transport.lastCall()?.message).toEqual({
            proposalId: 7n,
            subaccountAuthorization: auth,
        });
    });

    it("rejects invalid deployBot subaccount authorization before calling the transport", async () => {
        const { transport, service } = serviceWith({});
        const proposalId = formatPublicId("proposal", 7n);

        await expect(
            service.deployBot({
                proposalId,
                subaccountAuthorization: {
                    smartAccountAddress: "not-an-address",
                    message: "Authorize bot subaccount",
                    signature: "0xsig",
                },
            }),
        ).rejects.toBeInstanceOf(ValidationError);

        await expect(
            service.deployBot({
                proposalId,
                subaccountAuthorization: {
                    smartAccountAddress: "0x1111111111111111111111111111111111111111",
                    message: "Authorize bot subaccount",
                    signature: "",
                },
            }),
        ).rejects.toBeInstanceOf(ValidationError);

        expect(transport.lastCall()).toBeUndefined();
    });

    it("maps deployBot MFA_ELEVATION_REQUIRED to SessionElevationRequiredError", async () => {
        const service = rejectingService(Code.PermissionDenied, {
            code: Proto.ErrorCode.MFA_ELEVATION_REQUIRED,
        });
        const error = await service
            .deployBot({ proposalId: formatPublicId("proposal", 7n) })
            .catch((e) => e);
        expect(error).toBeInstanceOf(SessionElevationRequiredError);
        expect(error).toMatchObject({
            detail: { service: "strategies", code: "MFA_ELEVATION_REQUIRED" },
        });
        expect(isSessionElevationRequiredError(error)).toBe(true);
    });

    it("reads deploy status with null IDs until the bot exists", async () => {
        const { service } = serviceWith({
            getDeployStatus: {
                status: create(Proto.DeployStatusSchema, {
                    proposalId: 7n,
                    state: Proto.DeployStatus_State.SETTING_ACCESS,
                    step: "Setting the bot's limits…",
                }),
            },
        });

        await expect(
            service.getDeployStatus({ proposalId: formatPublicId("proposal", 7n) }),
        ).resolves.toMatchObject({
            proposalId: formatPublicId("proposal", 7n),
            state: "setting_access",
            botId: null,
            subaccountId: null,
            failedAt: "unspecified",
        });
    });

    it("reads a deploy proposal with its summary and status", async () => {
        const { transport, service } = serviceWith({
            getDeployProposal: create(Proto.GetDeployProposalResponseSchema, {
                proposalId: 7n,
                summary: {
                    versionId: "v1",
                    botName: "Grid",
                    notBacktestableReason: Proto.NotBacktestableReason.READS_VOLUME,
                    requiredFunding: { asset: "USDT", amount: "100.5" },
                },
                status: {
                    proposalId: 7n,
                    state: Proto.DeployStatus_State.FAILED,
                    failedAt: Proto.DeployStatus_State.FUNDING,
                },
                fundingSubaccountLabel: "Savings",
            }),
        });

        await expect(
            service.getDeployProposal({ proposalId: formatPublicId("proposal", 7n) }),
        ).resolves.toMatchObject({
            proposalId: formatPublicId("proposal", 7n),
            summary: {
                versionId: "v1",
                strategyId: null,
                revision: null,
                backtest: null,
                notBacktestableReason: "reads_volume",
                requiredFunding: { asset: "USDT", amount: "100.5" },
            },
            status: { state: "failed", failedAt: "funding" },
            createdAt: null,
            fundingSubaccountLabel: "Savings",
        });
        expect(transport.lastCall()?.message).toEqual({ proposalId: 7n });
    });

    it("lists bots and bot logs with their page tokens", async () => {
        const { transport, service } = serviceWith({
            listBots: {
                bots: [
                    create(Proto.BotSchema, {
                        botId: 3n,
                        subaccountId: 4n,
                        status: Proto.Bot_Status.PAUSED,
                        pauseReason: Proto.Bot_PauseReason.UNRECORDED_ORDER,
                        activity: [
                            {
                                start: ts(1_700_000_000),
                                decisions: 3,
                                acted: 1,
                                failed: 1,
                                idle: 1,
                                fills: 1,
                                expired: 2,
                            },
                        ],
                        markets: ["BTC/USDT"],
                        funding: {
                            subaccountId: 6n,
                            subaccountLabel: "Savings",
                            initialFunding: [{ asset: "USDT", amount: "200" }],
                            added: [],
                        },
                        uptimeRatio: "0.9875",
                    }),
                    create(Proto.BotSchema, {
                        botId: 5n,
                        funding: { subaccountId: 0n, subaccountLabel: "Main" },
                    }),
                ],
                nextPageToken: "next",
                statusCounts: [
                    create(Proto.BotStatusCountSchema, {
                        status: Proto.Bot_Status.PAUSED,
                        count: 1,
                    }),
                ],
            },
            listBotLogs: {
                entries: [
                    create(Proto.BotLogEntrySchema, {
                        sequence: 9n,
                        kind: Proto.BotLogEntry_Kind.ERROR,
                        message: "boom",
                    }),
                ],
                nextPageToken: "",
                followToken: "follow",
            },
        });

        await expect(service.listBots({ limit: 10 })).resolves.toEqual({
            bots: [
                expect.objectContaining({
                    botId: formatPublicId("bot", 3n),
                    subaccountId: formatPublicId("account", 4n),
                    status: "paused",
                    pauseReason: "unrecorded_order",
                    activity: [
                        {
                            start: 1_700_000_000_000,
                            decisions: 3,
                            acted: 1,
                            failed: 1,
                            idle: 1,
                            fills: 1,
                            expired: 2,
                        },
                    ],
                    markets: ["BTC/USDT"],
                    funding: {
                        subaccountId: formatPublicId("account", 6n),
                        subaccountLabel: "Savings",
                        initialFunding: [{ asset: "USDT", amount: "200" }],
                        added: [],
                    },
                    uptimeRatio: "0.9875",
                    runningSince: null,
                }),
                expect.objectContaining({
                    botId: formatPublicId("bot", 5n),
                    funding: expect.objectContaining({ subaccountId: null }),
                }),
            ],
            nextPageToken: "next",
            statusCounts: [{ status: "paused", count: 1 }],
        });
        await expect(
            service.listBotLogs({
                botId: formatPublicId("bot", 3n),
                startTime: 1_000,
                pageToken: " p ",
            }),
        ).resolves.toEqual({
            entries: [{ sequence: "9", time: null, kind: "error", message: "boom" }],
            nextPageToken: "",
            followToken: "follow",
        });
        expect(transport.lastCall()?.message).toEqual({
            botId: 3n,
            startTime: { seconds: 1n, nanos: 0 },
            pageToken: "p",
        });
        await expect(service.listBots({ limit: 201 })).rejects.toBeInstanceOf(ValidationError);
    });

    it("lists the versions a bot ran", async () => {
        const { transport, service } = serviceWith({
            listBotVersions: create(Proto.ListBotVersionsResponseSchema, {
                versions: [{ versionId: "v1", name: "Grid", startedAt: ts(1_700_000_000) }],
                nextPageToken: "next",
            }),
        });

        await expect(
            service.listBotVersions({ botId: formatPublicId("bot", 3n), limit: 5 }),
        ).resolves.toEqual({
            versions: [
                {
                    versionId: "v1",
                    name: "Grid",
                    runtimeVersion: "",
                    startedAt: 1_700_000_000_000,
                    stoppedAt: null,
                    strategy: null,
                },
            ],
            nextPageToken: "next",
        });
        expect(transport.lastCall()?.message).toEqual({ botId: 3n, limit: 5, pageToken: "" });
    });

    it("stops a bot in the requested mode", async () => {
        const { transport, service } = serviceWith({
            stopBot: create(Proto.StopBotResponseSchema, {
                bot: { botId: 3n, status: Proto.Bot_Status.STOPPING },
                mode: Proto.StopMode.CANCEL_ORDERS,
            }),
        });

        await expect(
            service.stopBot({
                botId: formatPublicId("bot", 3n),
                mode: "cancel_orders",
                idempotencyKey: "s-1",
            }),
        ).resolves.toMatchObject({
            bot: { botId: formatPublicId("bot", 3n), status: "stopping" },
            mode: "cancel_orders",
        });
        expect(transport.lastCall()?.message).toEqual({
            botId: 3n,
            mode: Proto.StopMode.CANCEL_ORDERS,
            idempotencyKey: "s-1",
        });
        await expect(
            service.stopBot({
                botId: formatPublicId("bot", 3n),
                // @ts-expect-error: an unknown mode is rejected before the call
                mode: "pause",
                idempotencyKey: "s-1",
            }),
        ).rejects.toBeInstanceOf(ValidationError);
    });

    it("lists templates with the money card a version saved from them shows", async () => {
        const { service } = serviceWith({
            listStrategyTemplates: create(Proto.ListStrategyTemplatesResponseSchema, {
                templates: [
                    {
                        templateId: "grid",
                        moneyCard: { markets: ["BTC/USDT"] },
                        rules: [{ text: "Buys {amount_per_buy} USDT of {market} every {day}." }],
                    },
                ],
            }),
        });

        const templates = await service.listTemplates();
        expect(templates).toMatchObject([
            { templateId: "grid", moneyCard: { budget: null, markets: ["BTC/USDT"] } },
        ]);
        expect(
            templates[0]!.rules.map((rule) =>
                fillStrategyTemplateRule(rule.text, [
                    { name: "amount_per_buy", value: "50" },
                    { name: "market", value: "BTC/USDT" },
                ]),
            ),
        ).toEqual(["Buys 50 USDT of BTC/USDT every {day}."]);
    });

    it("reads a bot's decisions and errors; balances, open orders and P&L are read elsewhere", async () => {
        const { service } = serviceWith({
            getBot: create(Proto.GetBotResponseSchema, {
                bot: { botId: 3n, subaccountId: 4n, status: Proto.Bot_Status.RUNNING },
                decisions: [
                    {
                        decidedAt: ts(1_700_000_000),
                        event: "on_timer",
                        actions: [
                            {
                                action: {
                                    case: "order",
                                    value: {
                                        intent: {
                                            symbolId: 1,
                                            side: OrdersProto.Side.BUY,
                                            clientOrderId: "c-1",
                                            sizing: { case: "baseQtyScaled", value: 10_000_000n },
                                        },
                                        market: {
                                            symbolId: 1,
                                            name: "BTC/USDT",
                                            baseScale: 8,
                                            quoteScale: 6,
                                            priceScale: 9,
                                        },
                                        reason: "dip",
                                    },
                                },
                            },
                            {
                                action: {
                                    case: "cancel",
                                    value: { target: { case: "orderId", value: 77n } },
                                },
                            },
                        ],
                        logs: ["bought"],
                    },
                ],
                errors: [{ time: ts(1_700_000_060), event: "on_fill", message: "boom" }],
                settingsRevision: 0n,
            }),
        });

        const details = await service.getBot({ botId: formatPublicId("bot", 3n) });
        expect(Object.keys(details).sort()).toEqual([
            "bot",
            "decisions",
            "errors",
            "moneyCard",
            "settings",
            "settingsRevision",
            "version",
        ]);
        expect(details.settingsRevision).toBe("0");
        expect(details.bot).not.toHaveProperty("profitAndLoss");
        expect(details.bot.activity).toEqual([]);
        expect(details.decisions).toEqual([
            {
                decidedAt: 1_700_000_000_000,
                event: "on_timer",
                actions: [
                    {
                        type: "order",
                        market: {
                            symbolId: 1,
                            name: "BTC/USDT",
                            unscaled: false,
                            baseScale: 8,
                            quoteScale: 6,
                            priceScale: 9,
                        },
                        intent: {
                            symbolId: 1,
                            side: "BUY",
                            baseQtyScaled: "10000000",
                            clientOrderId: "c-1",
                        },
                        reason: "dip",
                    },
                    {
                        type: "cancel",
                        target: { type: "order", orderId: formatPublicId("order", 77n) },
                    },
                ],
                logs: ["bought"],
                callSeq: "0",
                error: "",
                pauseMessage: "",
            },
        ]);
        expect(details.errors).toEqual([
            { time: 1_700_000_060_000, event: "on_fill", message: "boom", callSeq: "0" },
        ]);
    });

    it("reads a running bot's call failures, a report's failed calls and a template's price history", async () => {
        const failure = {
            time: ts(1_700_000_060),
            event: "on_candle",
            message: "boom",
            callSeq: 7n,
        };
        const { service } = serviceWith({
            getBot: create(Proto.GetBotResponseSchema, {
                bot: {
                    botId: 3n,
                    status: Proto.Bot_Status.RUNNING,
                    callFailures: {
                        failedCalls: 2,
                        since: ts(1_700_000_060),
                        first: failure,
                        failingHandlers: ["on_candle"],
                    },
                },
            }),
            getBacktest: create(Proto.GetBacktestResponseSchema, {
                backtest: {
                    backtestId: 42n,
                    status: Proto.Backtest_Status.DONE,
                    report: { failedCalls: 18_446_744_073_709_551_615n, firstFailedCall: failure },
                },
            }),
            listStrategyTemplates: create(Proto.ListStrategyTemplatesResponseSchema, {
                templates: [
                    {
                        templateId: "grid",
                        priceHistory: {
                            series: [
                                {
                                    market: "BTC/USDT",
                                    timeframe: Timeframe.DAY_1,
                                    barsNeeded: 200,
                                    barsAvailable: 150,
                                    readyAt: ts(1_704_320_000),
                                },
                            ],
                            readyAt: ts(1_704_320_000),
                        },
                    },
                    { templateId: "dca" },
                ],
            }),
        });

        const expectedFailure = {
            time: 1_700_000_060_000,
            event: "on_candle",
            message: "boom",
            callSeq: "7",
        };
        const { bot } = await service.getBot({ botId: formatPublicId("bot", 3n) });
        expect(bot.status).toBe("running");
        expect(bot.callFailures).toEqual({
            failedCalls: 2,
            since: 1_700_000_060_000,
            first: expectedFailure,
            latest: null,
            failingHandlers: ["on_candle"],
        });

        const backtest = await service.getBacktest({ backtestId: formatPublicId("backtest", 42n) });
        expect(backtest.report).toMatchObject({
            failedCalls: "18446744073709551615",
            firstFailedCall: expectedFailure,
        });

        const [grid, dca] = await service.listTemplates();
        expect(grid?.priceHistory).toEqual({
            series: [
                {
                    market: "BTC/USDT",
                    timeframe: "1d",
                    barsNeeded: 200,
                    barsAvailable: 150,
                    readyAt: 1_704_320_000_000,
                },
            ],
            readyAt: 1_704_320_000_000,
        });
        expect(dca?.priceHistory).toBeNull();
    });

    it("reads a finished backtest's grade, scenarios, equity curve and new metrics", async () => {
        const { service } = serviceWith({
            getBacktest: create(Proto.GetBacktestResponseSchema, {
                backtest: {
                    backtestId: 42n,
                    status: Proto.Backtest_Status.DONE,
                    attempts: 3,
                    report: {
                        evidenceGrade: Proto.EvidenceGrade.MEDIUM,
                        metrics: {
                            sharpeRatio: "1.4",
                            realizedPnl: "12.5",
                            maxDrawdownStart: ts(1_700_000_000),
                            startEquity: "1000",
                            endEquity: "1012.5",
                        },
                        heldBackMetrics: { returnPercent: "1" },
                        heldBackBaselines: [{ name: "cash" }],
                        scenarios: [{ name: "high", slippageBps: 25, metrics: {} }],
                        equity: [
                            { time: ts(1_700_000_000), equity: "1000", buyAndHoldEquity: "1000" },
                        ],
                        heldBackStart: ts(1_700_086_400),
                        windowMetrics: { maxDrawdownPercent: "4.2" },
                        windowBaselines: [{ name: "buy_and_hold" }],
                        heldBackSeen: true,
                        trades: [{ tradeIndex: 0n, realizedPnl: "", afterGap: true }],
                        dataGaps: [{ market: "BTC/USDT", affected: true }],
                        warnings: [
                            { text: "Few trades." },
                            {
                                text: "The quote balance ran out.",
                                detail: {
                                    case: "buyFundsRanOut",
                                    value: {
                                        asset: "USDT",
                                        firstUnfundedAt: ts(1_700_003_600),
                                        buysAttempted: 5,
                                        buysMade: 3,
                                        buysUnfunded: 2,
                                        buysMadeBefore: 3,
                                        spentBefore: { asset: "USDT", amount: "150" },
                                        startingBalance: { asset: "USDT", amount: "150" },
                                    },
                                },
                            },
                        ],
                    },
                },
            }),
        });

        const backtest = await service.getBacktest({ backtestId: formatPublicId("backtest", 42n) });
        expect(backtest).toMatchObject({
            status: "done",
            attempts: 3,
            notBacktestableReason: "unspecified",
            report: {
                evidenceGrade: "medium",
                metrics: {
                    sharpeRatio: "1.4",
                    realizedPnl: "12.5",
                    maxDrawdownStart: 1_700_000_000_000,
                    maxDrawdownEnd: null,
                    startEquity: "1000",
                    endEquity: "1012.5",
                },
                heldBackMetrics: { returnPercent: "1", sharpeRatio: null },
                heldBackBaselines: [{ name: "cash", metrics: null }],
                scenarios: [
                    {
                        name: "high",
                        slippageBps: 25,
                        metrics: { sharpeRatio: null },
                        heldBackMetrics: null,
                    },
                ],
                equity: [{ time: 1_700_000_000_000, equity: "1000", buyAndHoldEquity: "1000" }],
                heldBackStart: 1_700_086_400_000,
                windowMetrics: { maxDrawdownPercent: "4.2", maxDrawdownStart: null },
                windowBaselines: [{ name: "buy_and_hold", metrics: null }],
                heldBackSeen: true,
                trades: [{ tradeIndex: "0", realizedPnl: "", afterGap: true }],
                dataGaps: [{ market: "BTC/USDT", window: null, affected: true }],
                warnings: [
                    { text: "Few trades.", detail: null },
                    {
                        text: "The quote balance ran out.",
                        detail: {
                            type: "buy_funds_ran_out",
                            asset: "USDT",
                            firstUnfundedAt: 1_700_003_600_000,
                            buysUnfunded: 2,
                            spentBefore: { asset: "USDT", amount: "150" },
                            // Absent means nothing was sold by then, not zero.
                            saleProceedsBefore: null,
                        },
                    },
                ],
            },
        });
        expect(backtest.report).not.toHaveProperty("attempts");
        expect(backtest.report).not.toHaveProperty("reportUrl");
    });

    it("reads a backtest that ended as not backtestable, with its reason", async () => {
        const { service } = serviceWith({
            getBacktest: create(Proto.GetBacktestResponseSchema, {
                backtest: {
                    backtestId: 42n,
                    status: Proto.Backtest_Status.NOT_BACKTESTABLE,
                    notBacktestableReason: Proto.NotBacktestableReason.READS_VOLUME,
                },
            }),
        });

        await expect(
            service.getBacktest({ backtestId: formatPublicId("backtest", 42n) }),
        ).resolves.toMatchObject({
            status: "not_backtestable",
            notBacktestableReason: "reads_volume",
            report: null,
        });
    });

    it("lists a strategy's backtests as headlines", async () => {
        const { transport, service } = serviceWith({
            listBacktests: create(Proto.ListBacktestsResponseSchema, {
                backtests: [
                    {
                        summary: {
                            backtestId: 42n,
                            status: Proto.Backtest_Status.DONE,
                            metrics: { returnPercent: "2.5" },
                            attempts: 2,
                        },
                        versionId: "v1",
                        revision: 3n,
                        window: { startTime: ts(1_700_000_000), endTime: ts(1_700_086_400) },
                        createdAt: ts(1_700_100_000),
                    },
                ],
                nextPageToken: "next",
            }),
        });

        await expect(
            service.listBacktests({ strategyId: formatPublicId("strategy", 5n), limit: 50 }),
        ).resolves.toEqual({
            backtests: [
                {
                    summary: {
                        backtestId: formatPublicId("backtest", 42n),
                        status: "done",
                        metrics: expect.objectContaining({ returnPercent: "2.5" }),
                        heldBackMetrics: null,
                        attempts: 2,
                        failedCalls: "0",
                        firstFailedCall: null,
                    },
                    versionId: "v1",
                    revision: "3",
                    window: { startTime: 1_700_000_000_000, endTime: 1_700_086_400_000 },
                    createdAt: 1_700_100_000_000,
                    finishedAt: null,
                    settings: [],
                    initialBalances: [],
                },
            ],
            nextPageToken: "next",
        });
        expect(transport.lastCall()?.method.name).toBe("ListBacktests");
        expect(transport.lastCall()?.message).toEqual({ strategyId: 5n, limit: 50, pageToken: "" });
        await expect(
            service.listBacktests({ strategyId: formatPublicId("strategy", 5n), limit: 51 }),
        ).rejects.toBeInstanceOf(ValidationError);
    });

    it("lists a backtest's trades a page at a time", async () => {
        const { transport, service } = serviceWith({
            listBacktestTrades: create(Proto.ListBacktestTradesResponseSchema, {
                trades: [
                    {
                        tradeIndex: 20n,
                        time: ts(1_700_000_000),
                        market: "BTC/USDT",
                        side: Proto.OrderSide.SELL,
                        price: "100",
                        quantity: "0.1",
                        fee: { asset: "USDT", amount: "0.01" },
                        reason: "take profit",
                        realizedPnl: "-0.75",
                    },
                ],
                nextPageToken: "next",
            }),
        });

        await expect(
            service.listBacktestTrades({
                backtestId: formatPublicId("backtest", 42n),
                limit: 1000,
                pageToken: "p",
            }),
        ).resolves.toEqual({
            trades: [
                {
                    tradeIndex: "20",
                    time: 1_700_000_000_000,
                    market: "BTC/USDT",
                    side: "sell",
                    price: "100",
                    quantity: "0.1",
                    fee: { asset: "USDT", amount: "0.01" },
                    reason: "take profit",
                    realizedPnl: "-0.75",
                    afterGap: false,
                },
            ],
            nextPageToken: "next",
        });
        expect(transport.lastCall()?.method.name).toBe("ListBacktestTrades");
        expect(transport.lastCall()?.message).toEqual({
            backtestId: 42n,
            limit: 1000,
            pageToken: "p",
        });
    });

    it("reads, saves and lists a strategy's notes", async () => {
        const notes = {
            strategyId: 5n,
            notesRevision: 2n,
            summary: "Buys dips",
            body: "# Plan\n",
            savedAt: ts(1_700_000_000),
            savedBy: Proto.StrategyRevision_SavedBy.API_KEY,
        };
        const formatted = {
            strategyId: formatPublicId("strategy", 5n),
            notesRevision: "2",
            summary: "Buys dips",
            body: "# Plan\n",
            savedAt: 1_700_000_000_000,
            savedBy: "api_key",
        };
        const { transport, service } = serviceWith({
            getStrategyNotes: create(Proto.GetStrategyNotesResponseSchema, { notes }),
            saveStrategyNotes: create(Proto.SaveStrategyNotesResponseSchema, { notes }),
            listStrategyNotesRevisions: create(Proto.ListStrategyNotesRevisionsResponseSchema, {
                revisions: [notes, { strategyId: 5n }],
                nextPageToken: "next",
            }),
        });

        await expect(
            service.getNotes({ strategyId: formatPublicId("strategy", 5n) }),
        ).resolves.toEqual(formatted);
        expect(transport.lastCall()?.method.name).toBe("GetStrategyNotes");
        expect(transport.lastCall()?.message).toEqual({ strategyId: 5n });

        await expect(
            service.saveNotes({
                strategyId: formatPublicId("strategy", 5n),
                expectedNotesRevision: "1",
                summary: "Buys dips",
                body: "# Plan\n",
            }),
        ).resolves.toEqual(formatted);
        expect(transport.lastCall()?.method.name).toBe("SaveStrategyNotes");
        expect(transport.lastCall()?.message).toEqual({
            strategyId: 5n,
            expectedNotesRevision: 1n,
            summary: "Buys dips",
            body: "# Plan\n",
        });
        expect(transport.lastCall()?.message).not.toHaveProperty("expectedRevision");

        await service.saveNotes({
            strategyId: formatPublicId("strategy", 5n),
            expectedNotesRevision: "0",
            summary: "",
            body: "",
            idempotencyKey: "n-1",
            expectedRevision: "0",
        });
        expect(transport.lastCall()?.message).toMatchObject({
            expectedNotesRevision: 0n,
            idempotencyKey: "n-1",
            expectedRevision: 0n,
        });

        await expect(
            service.listNotesRevisions({ strategyId: formatPublicId("strategy", 5n), limit: 20 }),
        ).resolves.toEqual({
            revisions: [
                formatted,
                {
                    strategyId: formatPublicId("strategy", 5n),
                    notesRevision: "0",
                    summary: "",
                    body: "",
                    savedAt: null,
                    savedBy: "unspecified",
                },
            ],
            nextPageToken: "next",
        });
        expect(transport.lastCall()?.method.name).toBe("ListStrategyNotesRevisions");
        expect(transport.lastCall()?.message).toEqual({ strategyId: 5n, limit: 20, pageToken: "" });
        await expect(
            service.listNotesRevisions({ strategyId: formatPublicId("strategy", 5n), limit: 21 }),
        ).rejects.toBeInstanceOf(ValidationError);
    });

    it("sends saveDraftVersion's expectedNotesRevision only when given, including zero", async () => {
        const { transport, service } = serviceWith({
            saveDraftVersion: create(Proto.SaveDraftVersionResponseSchema, {
                revision: 1n,
                version: { versionId: "v1" },
            }),
        });
        const input = {
            strategyId: formatPublicId("strategy", 6n),
            expectedRevision: "0",
            name: "Grid",
            manifest: {},
            code: "",
        };

        await service.saveDraftVersion(input);
        expect(transport.lastCall()?.message).not.toHaveProperty("expectedNotesRevision");

        await service.saveDraftVersion({ ...input, expectedNotesRevision: "0" });
        const message = transport.lastCall()?.message;
        expect(message).toMatchObject({ expectedNotesRevision: 0n });
        expect(
            isFieldSet(
                create(Proto.SaveDraftVersionRequestSchema, message),
                Proto.SaveDraftVersionRequestSchema.field.expectedNotesRevision,
            ),
        ).toBe(true);
    });

    it("maps a notes revision conflict to a RevisionConflictError with the notes' revision", async () => {
        const service = rejectingService(Code.FailedPrecondition, {
            code: Proto.ErrorCode.NOTES_REVISION_CONFLICT,
            notesConflict: { notesRevision: 4n },
        });
        const rejected = service.saveNotes({
            strategyId: formatPublicId("strategy", 5n),
            expectedNotesRevision: "3",
            summary: "",
            body: "",
        });
        await expect(rejected).rejects.toBeInstanceOf(RevisionConflictError);
        await expect(rejected).rejects.toMatchObject({
            detail: {
                service: "strategies",
                code: "NOTES_REVISION_CONFLICT",
                notesConflict: { notesRevision: "4" },
            },
        });
    });

    it("surfaces why a bot cannot be backtested, and only when the detail says", async () => {
        const rejected = rejectingService(Code.FailedPrecondition, {
            code: Proto.ErrorCode.NOT_BACKTESTABLE,
            notBacktestableReason: Proto.NotBacktestableReason.READS_VOLUME,
        }).startBacktest({ versionId: "v1", idempotencyKey: "bt-1" });
        await expect(rejected).rejects.toBeInstanceOf(PreconditionFailedError);
        await expect(rejected).rejects.toMatchObject({
            detail: { code: "NOT_BACKTESTABLE", notBacktestableReason: "reads_volume" },
        });

        const bare = rejectingService(Code.FailedPrecondition, {
            code: Proto.ErrorCode.NOT_BACKTESTABLE,
        }).startBacktest({ versionId: "v1", idempotencyKey: "bt-1" });
        await expect(bare).rejects.toSatisfy(
            (error: PreconditionFailedError) => !("notBacktestableReason" in (error.detail ?? {})),
        );
    });

    it("maps the limit on backtests at once to a RateLimitError with its use and no retryAfter", async () => {
        const service = rejectingService(Code.ResourceExhausted, {
            code: Proto.ErrorCode.BACKTEST_LIMIT_REACHED,
            backtestLimit: { dailyLimit: 200, dailyUsed: 12, activeLimit: 3, active: 3 },
        });
        const rejected = service.startBacktest({ versionId: "v1", idempotencyKey: "bt-1" });
        await expect(rejected).rejects.toBeInstanceOf(RateLimitError);
        await expect(rejected).rejects.toSatisfy(
            (error: RateLimitError) => !("retryAfter" in (error.detail ?? {})),
        );
        await expect(rejected).rejects.toMatchObject({
            detail: {
                code: "BACKTEST_LIMIT_REACHED",
                backtestLimit: { dailyLimit: 200, dailyUsed: 12, activeLimit: 3, active: 3 },
            },
        });
    });

    it("maps a draft revision conflict to a RevisionConflictError with the current revision", async () => {
        const service = rejectingService(Code.FailedPrecondition, {
            code: Proto.ErrorCode.DRAFT_REVISION_CONFLICT,
            revisionConflict: { revision: 4n, headVersionId: "v4" },
        });
        const rejected = service.saveDraftVersion({
            strategyId: formatPublicId("strategy", 5n),
            expectedRevision: "3",
            name: "Grid",
            manifest: {},
            code: "",
        });
        await expect(rejected).rejects.toBeInstanceOf(RevisionConflictError);
        await expect(rejected).rejects.toMatchObject({
            detail: {
                service: "strategies",
                code: "DRAFT_REVISION_CONFLICT",
                revisionConflict: { revision: "4", headVersionId: "v4" },
            },
        });
    });

    it("surfaces the strategy cap in the strategies detail", async () => {
        const service = rejectingService(Code.FailedPrecondition, {
            code: Proto.ErrorCode.STRATEGY_CAP_REACHED,
            strategyCap: { strategyCap: 100, strategies: 100 },
        });
        await expect(service.create({ name: "Grid", idempotencyKey: "c-1" })).rejects.toMatchObject(
            {
                detail: {
                    code: "STRATEGY_CAP_REACHED",
                    strategyCap: { strategyCap: 100, strategies: 100 },
                },
            },
        );
    });

    it("surfaces a refused deploy's shortfall in the strategies detail", async () => {
        const service = rejectingService(Code.FailedPrecondition, {
            code: Proto.ErrorCode.INSUFFICIENT_FUNDS,
            shortfall: [{ asset: "USDT", amount: "12.5" }],
        });
        const rejected = service.proposeDeploy({
            strategyId: formatPublicId("strategy", 5n),
            revision: "1",
            botName: "Grid",
            funding: [{ asset: "USDT", amount: "50" }],
            idempotencyKey: "p-1",
        });
        await expect(rejected).rejects.toBeInstanceOf(PreconditionFailedError);
        await expect(rejected).rejects.toMatchObject({
            detail: {
                service: "strategies",
                code: "INSUFFICIENT_FUNDS",
                shortfall: [{ asset: "USDT", amount: "12.5" }],
            },
        });
    });

    it("maps the backtest limit to a RateLimitError that waits for the detail's retryAfter", async () => {
        vi.useFakeTimers({ now: 1_700_000_000_000 });
        const service = rejectingService(Code.ResourceExhausted, {
            code: Proto.ErrorCode.BACKTEST_LIMIT_REACHED,
            retryAfter: ts(1_700_003_600),
        });
        const rejected = service.startBacktest({ versionId: "v1", idempotencyKey: "bt-1" });
        await expect(rejected).rejects.toBeInstanceOf(RateLimitError);
        await expect(rejected).rejects.toMatchObject({
            retryAfterMs: 3_600_000,
            detail: { code: "BACKTEST_LIMIT_REACHED", retryAfter: 1_700_003_600_000 },
        });
    });

    it.each([[Code.AlreadyExists, Proto.ErrorCode.IDEMPOTENCY_CONFLICT, AlreadyExistsError]])(
        "maps %s %s to its typed error",
        async (code, strategiesCode, type) => {
            const service = rejectingService(code, { code: strategiesCode });
            await expect(
                service.startBacktest({ versionId: "v1", idempotencyKey: "bt-1" }),
            ).rejects.toBeInstanceOf(type);
        },
    );

    it("rejects whitespace-padded or invalid idempotency keys on strategy writes without trimming", async () => {
        const { transport, service } = serviceWith({});

        for (const badKey of ["", "   ", " key-1 ", "bad key", "k".repeat(129)]) {
            await expect(
                service.create({ name: "Grid", idempotencyKey: badKey }),
            ).rejects.toBeInstanceOf(ValidationError);
            await expect(
                service.saveDraftVersion({
                    strategyId: formatPublicId("strategy", 6n),
                    expectedRevision: "0",
                    name: "Grid",
                    manifest: {},
                    code: "",
                    idempotencyKey: badKey,
                }),
            ).rejects.toBeInstanceOf(ValidationError);
            await expect(
                service.startBacktest({ versionId: "v1", idempotencyKey: badKey }),
            ).rejects.toBeInstanceOf(ValidationError);
            await expect(
                service.proposeDeploy({
                    strategyId: formatPublicId("strategy", 6n),
                    revision: "1",
                    botName: "Grid",
                    funding: [{ asset: "USDT", amount: "50" }],
                    idempotencyKey: badKey,
                }),
            ).rejects.toBeInstanceOf(ValidationError);
            await expect(
                service.stopBot({
                    botId: formatPublicId("bot", 3n),
                    mode: "keep_orders",
                    idempotencyKey: badKey,
                }),
            ).rejects.toBeInstanceOf(ValidationError);
        }

        expect(transport.lastCall()).toBeUndefined();
    });

    it("sends valid saveDraftVersion idempotency keys unchanged and defaults omitted keys to empty", async () => {
        const { transport, service } = serviceWith({
            saveDraftVersion: create(Proto.SaveDraftVersionResponseSchema, {
                revision: 1n,
                version: {
                    versionId: "v1",
                    runtimeVersion: "2026-12",
                    valid: true,
                    errors: [],
                    flow: { nodes: [], edges: [], complete: true },
                },
            }),
        });

        await service.saveDraftVersion({
            strategyId: formatPublicId("strategy", 6n),
            expectedRevision: "0",
            name: "Grid",
            manifest: {},
            code: "",
        });
        expect(transport.lastCall()?.message).toMatchObject({ idempotencyKey: "" });

        await service.saveDraftVersion({
            strategyId: formatPublicId("strategy", 6n),
            expectedRevision: "1",
            name: "Grid",
            manifest: {},
            code: "",
            idempotencyKey: "draft_1:v2.0-rc",
        });
        expect(transport.lastCall()?.message).toMatchObject({ idempotencyKey: "draft_1:v2.0-rc" });
    });

    it("publishes a version with its tags and unpublishes the listing", async () => {
        const { transport, service } = serviceWith({
            publishStrategyVersion: create(Proto.PublishStrategyVersionResponseSchema, {
                listing: {
                    listingId: 9n,
                    state: Proto.StrategyListing_State.PUBLIC,
                    versionId: "v3",
                    publishedAt: ts(1_700_000_000),
                },
            }),
            unpublishStrategy: create(Proto.UnpublishStrategyResponseSchema, {
                listing: { listingId: 9n, state: Proto.StrategyListing_State.HIDDEN },
            }),
        });

        await expect(
            service.publishVersion({
                strategyId: formatPublicId("strategy", 5n),
                versionId: "v3",
                title: " Weekly DCA ",
                tags: ["dca", "trend"],
                idempotencyKey: "pub-1",
            }),
        ).resolves.toEqual({
            listingId: formatPublicId("listing", 9n),
            state: "public",
            versionId: "v3",
            publishedAt: 1_700_000_000_000,
            holdReason: "",
        });
        expect(transport.lastCall()?.method.name).toBe("PublishStrategyVersion");
        expect(transport.lastCall()?.message).toEqual({
            strategyId: 5n,
            versionId: "v3",
            title: "Weekly DCA",
            description: "",
            tags: [Proto.StrategyTag.DCA, Proto.StrategyTag.TREND],
            idempotencyKey: "pub-1",
        });
        await expect(
            service.publishVersion({
                strategyId: formatPublicId("strategy", 5n),
                versionId: "v3",
                title: "Weekly DCA",
                // @ts-expect-error not a strategy tag
                tags: ["unspecified"],
                idempotencyKey: "pub-1",
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(transport.calls).toHaveLength(1);

        await expect(
            service.unpublish({ listingId: formatPublicId("listing", 9n) }),
        ).resolves.toMatchObject({
            state: "hidden",
            publishedAt: null,
            holdReason: "",
        });
        expect(transport.lastCall()?.message).toEqual({ listingId: 9n });
    });

    it("lists community strategies with their backtest results and reads one with its report", async () => {
        const { transport, service } = serviceWith({
            listCommunityStrategies: create(Proto.ListCommunityStrategiesResponseSchema, {
                strategies: [
                    {
                        listingId: 9n,
                        title: "Weekly DCA",
                        tags: [Proto.StrategyTag.DCA],
                        markets: ["BTC-USDT"],
                        authorUsername: "ada",
                        backtest: {
                            status: Proto.Backtest_Status.DONE,
                            metrics: { returnPercent: "12.5" },
                            sparkline: [
                                {
                                    time: ts(1_700_000_000),
                                    equity: "1000",
                                    buyAndHoldEquity: "1000",
                                },
                                {
                                    time: ts(1_700_086_400),
                                    equity: "1125",
                                    buyAndHoldEquity: "1050",
                                },
                            ],
                        },
                    },
                ],
                nextPageToken: "next",
            }),
            getCommunityStrategy: create(Proto.GetCommunityStrategyResponseSchema, {
                strategy: {
                    listingId: 9n,
                    description: "Buys BTC every Monday.",
                    manifest: { name: "Weekly DCA" },
                    code: "bot()",
                    backtest: {
                        status: Proto.Backtest_Status.NOT_BACKTESTABLE,
                        notBacktestableReason: Proto.NotBacktestableReason.READS_VOLUME,
                    },
                },
            }),
        });

        await expect(
            service.listCommunity({ tags: ["dca", "grid"], markets: ["BTC-USDT"], limit: 20 }),
        ).resolves.toMatchObject({
            strategies: [
                {
                    listingId: formatPublicId("listing", 9n),
                    tags: ["dca"],
                    authorUsername: "ada",
                    backtest: {
                        status: "done",
                        notBacktestableReason: "unspecified",
                        window: null,
                        metrics: { returnPercent: "12.5" },
                        report: null,
                        sparkline: [
                            {
                                time: 1_700_000_000_000,
                                equity: "1000",
                                buyAndHoldEquity: "1000",
                            },
                            {
                                time: 1_700_086_400_000,
                                equity: "1125",
                                buyAndHoldEquity: "1050",
                            },
                        ],
                    },
                    publishedAt: null,
                },
            ],
            nextPageToken: "next",
        });
        expect(transport.lastCall()?.message).toEqual({
            tags: [Proto.StrategyTag.DCA, Proto.StrategyTag.GRID],
            markets: ["BTC-USDT"],
            limit: 20,
            pageToken: "",
        });

        await service.listCommunity();
        expect(transport.lastCall()?.message).toEqual({ tags: [], markets: [], pageToken: "" });

        await expect(
            service.getCommunity({ listingId: formatPublicId("listing", 9n) }),
        ).resolves.toMatchObject({
            listingId: formatPublicId("listing", 9n),
            description: "Buys BTC every Monday.",
            tags: [],
            manifest: { name: "Weekly DCA" },
            moneyCard: null,
            flow: null,
            backtest: {
                status: "not_backtestable",
                notBacktestableReason: "reads_volume",
                metrics: null,
            },
        });
        expect(transport.lastCall()?.message).toEqual({ listingId: 9n });
    });

    it("reads a strategy's community listing and what a deploy waits for", async () => {
        const { service } = serviceWith({
            getStrategy: create(Proto.GetStrategyResponseSchema, {
                strategy: {
                    strategyId: 5n,
                    listing: {
                        listingId: 9n,
                        state: Proto.StrategyListing_State.HIDDEN,
                        versionId: "v3",
                    },
                },
            }),
            getDeployStatus: create(Proto.GetDeployStatusResponseSchema, {
                status: {
                    proposalId: 7n,
                    state: Proto.DeployStatus_State.FUNDING,
                    wait: {
                        reason: Proto.DeployWait_Reason.WHITELIST_REQUIRED,
                        address: "0x21a759df040a9b843de73092e59ac10ac17eb555",
                    },
                },
            }),
        });

        await expect(
            service.get({ strategyId: formatPublicId("strategy", 5n) }),
        ).resolves.toMatchObject({
            strategy: {
                listing: {
                    listingId: formatPublicId("listing", 9n),
                    state: "hidden",
                    versionId: "v3",
                },
            },
        });
        await expect(
            service.getDeployStatus({ proposalId: formatPublicId("proposal", 7n) }),
        ).resolves.toMatchObject({
            state: "funding",
            wait: {
                reason: "whitelist_required",
                address: "0x21a759df040a9b843de73092e59ac10ac17eb555",
            },
        });
    });

    it("surfaces community listing refusals with their typed errors and details", async () => {
        const publish = (service: StrategiesService) =>
            service.publishVersion({
                strategyId: formatPublicId("strategy", 5n),
                versionId: "v3",
                title: "Weekly DCA",
                idempotencyKey: "pub-1",
            });

        const capped = publish(
            rejectingService(Code.FailedPrecondition, {
                code: Proto.ErrorCode.LISTING_CAP_REACHED,
                listingCap: { listingCap: 20, listings: 20 },
            }),
        );
        await expect(capped).rejects.toBeInstanceOf(PreconditionFailedError);
        await expect(capped).rejects.toMatchObject({
            detail: {
                service: "strategies",
                code: "LISTING_CAP_REACHED",
                listingCap: { listingCap: 20, listings: 20 },
            },
        });

        // A daily limit that clears only when the UTC day resets: not a retryable rate limit.
        const limited = publish(
            rejectingService(Code.FailedPrecondition, {
                code: Proto.ErrorCode.PUBLISH_LIMIT_REACHED,
                retryAfter: ts(1_700_003_600),
            }),
        );
        await expect(limited).rejects.toBeInstanceOf(PreconditionFailedError);
        await expect(limited).rejects.toMatchObject({
            retryable: false,
            detail: { code: "PUBLISH_LIMIT_REACHED", retryAfter: 1_700_003_600_000 },
        });

        await expect(
            rejectingService(Code.NotFound, {
                code: Proto.ErrorCode.LISTING_NOT_FOUND,
            }).getCommunity({ listingId: formatPublicId("listing", 9n) }),
        ).rejects.toBeInstanceOf(ResourceNotFoundError);
    });

    it("reads the strategy a bot and its runs were deployed from, null once unlinked", async () => {
        const { service } = serviceWith({
            getBot: create(Proto.GetBotResponseSchema, {
                bot: { botId: 3n, strategyId: 5n, revision: 18_446_744_073_709_551_615n },
            }),
            listBotVersions: create(Proto.ListBotVersionsResponseSchema, {
                versions: [{ versionId: "v2", strategyId: 5n, revision: 2n }, { versionId: "v1" }],
            }),
        });

        await expect(service.getBot({ botId: formatPublicId("bot", 3n) })).resolves.toMatchObject({
            bot: {
                strategy: {
                    strategyId: formatPublicId("strategy", 5n),
                    revision: "18446744073709551615",
                },
            },
        });
        const { versions } = await service.listBotVersions({ botId: formatPublicId("bot", 3n) });
        expect(versions.map((v) => v.strategy)).toEqual([
            { strategyId: formatPublicId("strategy", 5n), revision: "2" },
            null,
        ]);
    });

    it("returns a stopped bot's funds and polls the return", async () => {
        const fundsReturn = {
            returnId: 11n,
            botId: 3n,
            status: Proto.BotFundsReturnStatus.RETURN_PROCESSING,
            assets: [{ asset: "USDT", amount: "120.5" }],
            requestedAt: ts(1_700_000_000),
            held: [{ asset: "BTC", amount: "0.01" }],
        };
        const { transport, service } = serviceWith({
            returnBotFunds: create(Proto.ReturnBotFundsResponseSchema, { fundsReturn }),
            getBotFundsReturn: create(Proto.GetBotFundsReturnResponseSchema, {
                fundsReturn: {
                    ...fundsReturn,
                    status: Proto.BotFundsReturnStatus.RETURN_COMPLETED,
                    held: [],
                    finishedAt: ts(1_700_000_060),
                },
            }),
        });

        await expect(
            service.returnBotFunds({ botId: formatPublicId("bot", 3n), idempotencyKey: "ret-1" }),
        ).resolves.toEqual({
            returnId: formatPublicId("fundsReturn", 11n),
            botId: formatPublicId("bot", 3n),
            status: "processing",
            assets: [{ asset: "USDT", amount: "120.5" }],
            requestedAt: 1_700_000_000_000,
            finishedAt: null,
            held: [{ asset: "BTC", amount: "0.01" }],
        });
        expect(transport.lastCall()?.message).toEqual({ botId: 3n, idempotencyKey: "ret-1" });

        await expect(
            service.getBotFundsReturn({ returnId: formatPublicId("fundsReturn", 11n) }),
        ).resolves.toMatchObject({ status: "completed", held: [], finishedAt: 1_700_000_060_000 });
        expect(transport.lastCall()?.message).toEqual({ returnId: 11n });

        await expect(
            service.getLatestBotFundsReturn({ botId: formatPublicId("bot", 3n) }),
        ).resolves.toMatchObject({
            returnId: formatPublicId("fundsReturn", 11n),
            botId: formatPublicId("bot", 3n),
            status: "completed",
        });
        expect(transport.lastCall()?.message).toEqual({ botId: 3n });

        const pauseAndBacktest = serviceWith({
            listBots: {
                bots: [
                    create(Proto.BotSchema, {
                        botId: 6n,
                        subaccountId: 4n,
                        status: Proto.Bot_Status.STOPPING,
                        pauseReason: Proto.Bot_PauseReason.UNCONFIRMED_TRIGGER,
                    }),
                    create(Proto.BotSchema, {
                        botId: 7n,
                        subaccountId: 4n,
                        status: Proto.Bot_Status.PAUSED,
                        pauseReason: Proto.Bot_PauseReason.REPLACED_ORDER_UNTRACKED,
                    }),
                    create(Proto.BotSchema, {
                        botId: 8n,
                        subaccountId: 4n,
                        status: Proto.Bot_Status.PAUSED,
                        pauseReason: Proto.Bot_PauseReason.ORDER_UPDATE_UNREADABLE,
                    }),
                    create(Proto.BotSchema, {
                        botId: 9n,
                        subaccountId: 4n,
                        status: Proto.Bot_Status.PAUSED,
                        pauseReason: Proto.Bot_PauseReason.START_FAILED,
                    }),
                    create(Proto.BotSchema, {
                        botId: 10n,
                        subaccountId: 4n,
                        status: Proto.Bot_Status.PAUSED,
                        pauseReason: Proto.Bot_PauseReason.MISSING_EXIT_ORDER,
                    }),
                    create(Proto.BotSchema, {
                        botId: 11n,
                        subaccountId: 4n,
                        status: Proto.Bot_Status.PAUSED,
                        pauseReason: Proto.Bot_PauseReason.MARKET_CLOSED,
                    }),
                ],
                nextPageToken: "",
                statusCounts: [],
            },
            getCommunityStrategy: create(Proto.GetCommunityStrategyResponseSchema, {
                strategy: {
                    listingId: 10n,
                    backtest: {
                        status: Proto.Backtest_Status.NOT_BACKTESTABLE,
                        notBacktestableReason: Proto.NotBacktestableReason.READS_VOLUME,
                    },
                },
            }),
        });
        const listedBots = await pauseAndBacktest.service.listBots();
        expect(
            listedBots.bots.map((b) => ({ status: b.status, pauseReason: b.pauseReason })),
        ).toEqual([
            { status: "stopping", pauseReason: "unconfirmed_trigger" },
            { status: "paused", pauseReason: "replaced_order_untracked" },
            { status: "paused", pauseReason: "order_update_unreadable" },
            { status: "paused", pauseReason: "start_failed" },
            { status: "paused", pauseReason: "missing_exit_order" },
            { status: "paused", pauseReason: "market_closed" },
        ]);
        await expect(
            pauseAndBacktest.service.getCommunity({ listingId: formatPublicId("listing", 10n) }),
        ).resolves.toMatchObject({
            backtest: {
                status: "not_backtestable",
                notBacktestableReason: "reads_volume",
            },
        });

        const notStopped = rejectingService(Code.FailedPrecondition, {
            code: Proto.ErrorCode.BOT_NOT_STOPPED,
        }).returnBotFunds({ botId: formatPublicId("bot", 3n), idempotencyKey: "ret-1" });
        await expect(notStopped).rejects.toBeInstanceOf(PreconditionFailedError);
        await expect(notStopped).rejects.toMatchObject({
            retryable: false,
            detail: { service: "strategies", code: "BOT_NOT_STOPPED" },
        });
    });

    it("forks a community listing into a new strategy whose origin names it", async () => {
        const { transport, service } = serviceWith({
            forkStrategy: create(Proto.ForkStrategyResponseSchema, {
                strategy: {
                    strategyId: 8n,
                    revision: 1n,
                    origin: {
                        source: {
                            case: "fork",
                            value: {
                                listingId: 9n,
                                title: "Weekly DCA",
                                authorUsername: "ada",
                                sourceVersionId: "v3",
                            },
                        },
                    },
                },
                version: { versionId: "v3", valid: true },
            }),
            getStrategy: create(Proto.GetStrategyResponseSchema, {
                strategy: {
                    strategyId: 8n,
                    origin: { source: { case: "fork", value: { sourceVersionId: "v3" } } },
                },
            }),
        });

        await expect(
            service.fork({
                listingId: formatPublicId("listing", 9n),
                name: "My DCA",
                idempotencyKey: "fork-1",
            }),
        ).resolves.toMatchObject({
            strategy: {
                strategyId: formatPublicId("strategy", 8n),
                revision: "1",
                origin: {
                    kind: "fork",
                    listingId: formatPublicId("listing", 9n),
                    title: "Weekly DCA",
                    authorUsername: "ada",
                    sourceVersionId: "v3",
                },
            },
            version: { versionId: "v3", valid: true },
        });
        expect(transport.lastCall()?.message).toEqual({
            listingId: 9n,
            name: "My DCA",
            idempotencyKey: "fork-1",
        });

        // Once the source listing is no longer public, the fork still shows it was forked.
        await expect(
            service.get({ strategyId: formatPublicId("strategy", 8n) }),
        ).resolves.toMatchObject({
            strategy: {
                origin: {
                    kind: "fork",
                    listingId: null,
                    title: "",
                    authorUsername: "",
                    sourceVersionId: "v3",
                },
            },
        });
    });

    it("reports a community listing's version and rejects an unknown reason", async () => {
        const { transport, service } = serviceWith({
            reportCommunityStrategy: create(Proto.ReportCommunityStrategyResponseSchema, {
                reportedAt: ts(1_700_000_000),
            }),
        });

        await expect(
            service.reportCommunity({
                listingId: formatPublicId("listing", 9n),
                versionId: "v3",
                reason: "copied_without_credit",
                note: "Copy of another listing",
            }),
        ).resolves.toEqual({ reportedAt: 1_700_000_000_000 });
        expect(transport.lastCall()?.message).toEqual({
            listingId: 9n,
            versionId: "v3",
            reason: Proto.ReportReason.COPIED_WITHOUT_CREDIT,
            note: "Copy of another listing",
        });

        await expect(
            service.reportCommunity({
                listingId: formatPublicId("listing", 9n),
                versionId: "v3",
                // @ts-expect-error: an unknown reason is rejected before the call
                reason: "rude",
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(transport.calls).toHaveLength(1);

        const limited = rejectingService(Code.FailedPrecondition, {
            code: Proto.ErrorCode.REPORT_LIMIT_REACHED,
            retryAfter: ts(1_700_003_600),
        }).reportCommunity({
            listingId: formatPublicId("listing", 9n),
            versionId: "v3",
            reason: "spam",
        });
        await expect(limited).rejects.toBeInstanceOf(PreconditionFailedError);
        await expect(limited).rejects.toMatchObject({
            retryable: false,
            detail: { code: "REPORT_LIMIT_REACHED", retryAfter: 1_700_003_600_000 },
        });
    });

    it("reads a held listing's reason and community fork counts and source", async () => {
        const { service } = serviceWith({
            getStrategy: create(Proto.GetStrategyResponseSchema, {
                strategy: {
                    strategyId: 5n,
                    listing: {
                        listingId: 9n,
                        state: Proto.StrategyListing_State.HELD,
                        holdReason: "Under review",
                    },
                },
            }),
            listCommunityStrategies: create(Proto.ListCommunityStrategiesResponseSchema, {
                strategies: [{ listingId: 9n, forks: 4 }],
            }),
            getCommunityStrategy: create(Proto.GetCommunityStrategyResponseSchema, {
                strategy: { listingId: 9n, forks: 4, forkedFrom: { listingId: 0n } },
            }),
        });

        await expect(
            service.get({ strategyId: formatPublicId("strategy", 5n) }),
        ).resolves.toMatchObject({
            strategy: { listing: { state: "held", holdReason: "Under review" } },
        });
        await expect(service.listCommunity()).resolves.toMatchObject({
            strategies: [{ forks: 4 }],
        });
        await expect(
            service.getCommunity({ listingId: formatPublicId("listing", 9n) }),
        ).resolves.toMatchObject({
            forks: 4,
            forkedFrom: { listingId: null, title: "", authorUsername: "" },
        });
    });

    it("resumes a paused bot with an explicit or generated idempotency key and maps BOT_NOT_PAUSED", async () => {
        const { transport, service } = serviceWith({
            resumeBot: create(Proto.ResumeBotResponseSchema, {
                bot: {
                    botId: 12n,
                    name: "Grid Bot",
                    subaccountId: 5n,
                    status: Proto.Bot_Status.PAUSED,
                    pauseReason: Proto.Bot_PauseReason.START_FAILED,
                    versionId: "v2",
                    createdAt: ts(1_700_000_000),
                },
            }),
        });

        await expect(
            service.resumeBot({
                botId: formatPublicId("bot", 12n),
                idempotencyKey: "resume-1",
                expectedPauseId: "pause-1",
            }),
        ).resolves.toMatchObject({
            botId: formatPublicId("bot", 12n),
            name: "Grid Bot",
            subaccountId: formatPublicId("account", 5n),
            status: "paused",
            pauseReason: "start_failed",
        });
        expect(transport.calls[0]?.message).toEqual({
            botId: 12n,
            idempotencyKey: "resume-1",
            expectedPauseId: "pause-1",
        });

        await service.resumeBot({
            botId: formatPublicId("bot", 12n),
            expectedPauseId: "pause-2",
        });
        const generated = transport.calls[1]?.message as Proto.ResumeBotRequest | undefined;
        expect(generated?.botId).toBe(12n);
        expect(generated?.expectedPauseId).toBe("pause-2");
        expect(generated?.idempotencyKey).toMatch(/^[A-Za-z0-9._:-]{1,128}$/u);

        const notPaused = rejectingService(Code.FailedPrecondition, {
            code: Proto.ErrorCode.BOT_NOT_PAUSED,
        }).resumeBot({
            botId: formatPublicId("bot", 12n),
            idempotencyKey: "resume-2",
            expectedPauseId: "pause-2",
        });
        await expect(notPaused).rejects.toBeInstanceOf(PreconditionFailedError);
        await expect(notPaused).rejects.toMatchObject({
            retryable: false,
            detail: { service: "strategies", code: "BOT_NOT_PAUSED" },
        });
    });

    it("explains a version with settings, spend metadata, effective settings and required funding", async () => {
        const { transport, service } = serviceWith({
            explainStrategy: create(Proto.ExplainStrategyResponseSchema, {
                versionId: "v5",
                settings: [
                    {
                        name: "order_size",
                        kind: "quote",
                        asset: "USDT",
                        defaultValue: "50",
                        minimum: "10",
                        maximum: "500",
                        spend: Proto.SettingField_Spend.PER_ORDER,
                    },
                    {
                        name: "budget",
                        kind: "quote",
                        asset: "USDT",
                        defaultValue: "200",
                        minimum: "50",
                        spend: Proto.SettingField_Spend.TOTAL,
                    },
                    {
                        name: "period",
                        kind: "integer",
                        defaultValue: "14",
                        spend: Proto.SettingField_Spend.SPEND_UNSPECIFIED,
                    },
                    {
                        name: "timeframe",
                        kind: "timeframe",
                        defaultValue: "1h",
                        options: ["1h", "4h", "1d"],
                    },
                ],
                priceHistory: { series: [], readyAt: ts(1_700_000_000) },
                effectiveSettings: [
                    { name: "order_size", value: "75" },
                    { name: "budget", value: "200" },
                    { name: "period", value: "14" },
                ],
                requiredFunding: { asset: "USDT", amount: "201.5" },
            }),
        });

        await expect(
            service.explain({
                versionId: "v5",
                settings: [{ name: "order_size", value: "75" }],
            }),
        ).resolves.toMatchObject({
            versionId: "v5",
            settings: [
                { name: "order_size", spend: "per_order" },
                { name: "budget", spend: "total" },
                { name: "period", spend: "unspecified", options: [] },
                { name: "timeframe", kind: "timeframe", options: ["1h", "4h", "1d"] },
            ],
            priceHistory: { series: [], readyAt: 1_700_000_000_000 },
            effectiveSettings: [
                { name: "order_size", value: "75", description: "", kind: "", asset: "" },
                { name: "budget", value: "200", description: "", kind: "", asset: "" },
                { name: "period", value: "14", description: "", kind: "", asset: "" },
            ],
            requiredFunding: { asset: "USDT", amount: "201.5" },
        });
        expect(transport.calls[0]?.message).toEqual({
            versionId: "v5",
            settings: [{ name: "order_size", value: "75" }],
        });

        await expect(
            service.explain({
                versionId: "v5",
                settings: [
                    { name: "order_size", value: "50" },
                    { name: "order_size", value: "60" },
                ],
            }),
        ).rejects.toThrow("settings names must be distinct.");

        await expect(
            service.explain({
                versionId: "v5",
                settings: Array.from({ length: 65 }, (_, i) => ({
                    name: `s_${i}`,
                    value: "1",
                })),
            }),
        ).rejects.toThrow("At most 64 settings are allowed.");
    });

    it("surfaces resolved backtest settings, initial balances, bot version, BotUpdate and FUNDING_BELOW_SPEND", async () => {
        const { service } = serviceWith({
            getBacktest: create(Proto.GetBacktestResponseSchema, {
                backtest: {
                    backtestId: 44n,
                    versionId: "v5",
                    status: Proto.Backtest_Status.DONE,
                    settings: [{ name: "order_size", value: "50" }],
                    initialBalances: [{ asset: "USDT", amount: "1000" }],
                },
            }),
            listBacktests: create(Proto.ListBacktestsResponseSchema, {
                backtests: [
                    {
                        summary: { backtestId: 44n, status: Proto.Backtest_Status.DONE },
                        versionId: "v5",
                        revision: 2n,
                        settings: [{ name: "order_size", value: "50" }],
                        initialBalances: [{ asset: "USDT", amount: "1000" }],
                    },
                ],
            }),
            getBot: create(Proto.GetBotResponseSchema, {
                bot: { botId: 12n, subaccountId: 5n, status: Proto.Bot_Status.RUNNING },
                version: 9n,
            }),
        });

        await expect(
            service.getBacktest({ backtestId: formatPublicId("backtest", 44n) }),
        ).resolves.toMatchObject({
            settings: [{ name: "order_size", value: "50" }],
            initialBalances: [{ asset: "USDT", amount: "1000" }],
        });
        await expect(
            service.listBacktests({ strategyId: formatPublicId("strategy", 3n) }),
        ).resolves.toMatchObject({
            backtests: [
                {
                    settings: [{ name: "order_size", value: "50" }],
                    initialBalances: [{ asset: "USDT", amount: "1000" }],
                },
            ],
        });

        const details = await service.getBot({ botId: formatPublicId("bot", 12n) });
        expect(details.version).toBe("9");

        const update = formatBotUpdate(
            create(Proto.BotUpdateSchema, {
                bot: { botId: 12n, subaccountId: 5n, status: Proto.Bot_Status.PAUSED },
                decisions: [{ decidedAt: ts(1_700_000_010), event: "on_timer" }],
                errors: [{ time: ts(1_700_000_020), event: "on_timer", message: "boom" }],
                version: 10n,
            }),
        );
        expect(update).toMatchObject({
            bot: { botId: formatPublicId("bot", 12n), status: "paused" },
            decisions: [{ decidedAt: 1_700_000_010_000, event: "on_timer", actions: [], logs: [] }],
            errors: [{ time: 1_700_000_020_000, event: "on_timer", message: "boom" }],
            version: "10",
        });
        expect(isStrategyBotNewer(update, details)).toBe(true);
        expect(isStrategyBotNewer(details, update)).toBe(false);
        expect(isStrategyBotNewer(update, update)).toBe(false);
        expect(
            isStrategyBotNewer(
                { ...update, bot: { ...update.bot, botId: formatPublicId("bot", 99n) } },
                details,
            ),
        ).toBe(false);

        const belowSpend = rejectingService(Code.InvalidArgument, {
            code: Proto.ErrorCode.FUNDING_BELOW_SPEND,
            fieldPath: "funding[0].amount",
            requiredFunding: { asset: "USDT", amount: "201.5" },
        }).proposeDeploy({
            strategyId: formatPublicId("strategy", 3n),
            revision: "1",
            botName: "Grid",
            funding: [{ asset: "USDT", amount: "100" }],
            idempotencyKey: "prop-1",
        });
        await expect(belowSpend).rejects.toBeInstanceOf(ValidationError);
        await expect(belowSpend).rejects.toMatchObject({
            detail: {
                service: "strategies",
                code: "FUNDING_BELOW_SPEND",
                fieldPath: "funding[0].amount",
                requiredFunding: { asset: "USDT", amount: "201.5" },
            },
        });
    });

    it("subscribeBot delivers the snapshot first, then only newer views per bot, passes a takeover bot's lower versions, and reloads on reconnect", async () => {
        const getBot = (version: bigint) =>
            create(Proto.GetBotResponseSchema, { bot: { botId: 12n, subaccountId: 5n }, version });
        const transport = unaryTransportSequence([getBot(9n), getBot(10n), getBot(41n)]);
        const realtime = realtimeClientStub();
        const service = new StrategiesService(
            { authApi: transport.transport, publicApi: transport.transport },
            realtime.realtime,
        );
        const events: string[] = [];
        service.subscribeBot({
            botId: formatPublicId("bot", 12n),
            subaccountId: formatPublicId("account", 5n),
            onEvent: (e) => events.push(`${e.kind} ${e.bot.botId} ${e.version}`),
        });
        const params = realtime.params!;
        const publish = (botId: bigint, version: bigint) =>
            params.onPublication(
                create(Proto.BotUpdateSchema, { bot: { botId, subaccountId: 5n }, version }),
            );
        const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
        const bot = formatPublicId("bot", 12n);
        const other = formatPublicId("bot", 13n);

        expect(params.channel).toBe(
            `private:strategies:bot:${formatPublicId("account", 5n)}:proto`,
        );
        params.onConnected?.();
        publish(12n, 8n); // buffered, older than the snapshot
        publish(12n, 40n); // buffered, newer
        await flush();
        publish(12n, 40n); // repeat
        publish(12n, 10n); // older
        // A later bot took the subaccount over: its versions restart, so its first update passes
        // even though it is lower than the version bot 12 reached.
        publish(13n, 3n);
        publish(13n, 2n); // older for bot 13
        expect(events).toEqual([`snapshot ${bot} 9`, `update ${bot} 40`, `update ${other} 3`]);

        // Reconnect: a snapshot older than the delivered update is skipped, a newer one delivered.
        params.onDisconnected?.();
        params.onConnected?.();
        await flush();
        params.onDisconnected?.();
        params.onConnected?.();
        await flush();
        expect(events.slice(3)).toEqual([`snapshot ${bot} 41`]);
        expect(transport.calls.map((c) => c.method.localName)).toEqual([
            "getBot",
            "getBot",
            "getBot",
        ]);
    });

    it("subscribeBot keeps the highest version of updates that arrive out of order before the snapshot", async () => {
        const transport = unaryTransportSequence([
            create(Proto.GetBotResponseSchema, {
                bot: { botId: 12n, subaccountId: 5n },
                version: 10n,
            }),
        ]);
        const realtime = realtimeClientStub();
        const service = new StrategiesService(
            { authApi: transport.transport, publicApi: transport.transport },
            realtime.realtime,
        );
        const events: string[] = [];
        service.subscribeBot({
            botId: formatPublicId("bot", 12n),
            subaccountId: formatPublicId("account", 5n),
            onEvent: (e) => events.push(`${e.kind} ${e.bot.botId} ${e.version}`),
        });
        const params = realtime.params!;
        const publish = (botId: bigint, version: bigint) =>
            params.onPublication(
                create(Proto.BotUpdateSchema, { bot: { botId, subaccountId: 5n }, version }),
            );
        const bot = formatPublicId("bot", 12n);
        const other = formatPublicId("bot", 13n);

        params.onConnected?.();
        // Both arrive while GetBot (version 10) is in flight.
        publish(12n, 12n);
        publish(12n, 11n);
        publish(13n, 3n);
        publish(13n, 2n);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));

        expect(events).toEqual([`snapshot ${bot} 10`, `update ${bot} 12`, `update ${other} 3`]);
    });

    it("subscribeBot delivers no buffered update after the consumer unsubscribes from the snapshot", async () => {
        const transport = unaryTransportSequence([
            create(Proto.GetBotResponseSchema, {
                bot: { botId: 12n, subaccountId: 5n },
                version: 1n,
            }),
        ]);
        const realtime = realtimeClientStub();
        const service = new StrategiesService(
            { authApi: transport.transport, publicApi: transport.transport },
            realtime.realtime,
        );
        const events: string[] = [];
        const stop = service.subscribeBot({
            botId: formatPublicId("bot", 12n),
            subaccountId: formatPublicId("account", 5n),
            onEvent: (e) => {
                events.push(`${e.kind} ${e.version}`);
                stop();
            },
        });
        const params = realtime.params!;
        params.onConnected?.();
        params.onPublication(
            create(Proto.BotUpdateSchema, { bot: { botId: 12n, subaccountId: 5n }, version: 2n }),
        );
        await new Promise<void>((resolve) => setTimeout(resolve, 0));

        expect(events).toEqual(["snapshot 1"]);
    });

    it("adds bot funds, validates idempotency rules, and reads bot funding changes", async () => {
        const changeProto = create(Proto.BotFundingChangeSchema, {
            changeId: 91n,
            botId: 12n,
            status: Proto.BotFundingChange_Status.FUNDING_CHANGE_COMPLETED,
            refusal: Proto.BotFundingChange_Refusal.REFUSAL_UNSPECIFIED,
            delivery: Proto.BotFundingChange_Delivery.DELIVERED,
            funding: [{ asset: "USDT", amount: "250" }],
            requestedAt: ts(1_700_000_000),
            completedAt: ts(1_700_000_005),
            totalBudgetBefore: { asset: "USDT", amount: "200" },
            totalBudgetRequested: { asset: "USDT", amount: "450" },
            totalBudgetApplied: { asset: "USDT", amount: "450" },
            settingsRevision: 3n,
        });
        const { transport, service } = serviceWith({
            addBotFunds: create(Proto.AddBotFundsResponseSchema, {
                change: changeProto,
                requiredFunding: { asset: "USDT", amount: "252.5" },
            }),
            getBotFundingChange: create(Proto.GetBotFundingChangeResponseSchema, {
                change: changeProto,
            }),
            listBotFundingChanges: create(Proto.ListBotFundingChangesResponseSchema, {
                changes: [
                    changeProto,
                    create(Proto.BotFundingChangeSchema, {
                        changeId: 92n,
                        botId: 12n,
                        status: Proto.BotFundingChange_Status.FUNDING_CHANGE_REFUSED,
                        refusal: Proto.BotFundingChange_Refusal.SOURCE_INSUFFICIENT_FUNDS,
                        delivery: Proto.BotFundingChange_Delivery.DELIVERY_UNSPECIFIED,
                        funding: [{ asset: "USDT", amount: "500" }],
                    }),
                    create(Proto.BotFundingChangeSchema, {
                        changeId: 93n,
                        botId: 12n,
                        status: Proto.BotFundingChange_Status.FUNDING_CHANGE_COMPLETED,
                        delivery: Proto.BotFundingChange_Delivery.DELIVERED,
                        totalBudgetBefore: { asset: "USDT", amount: "200" },
                        totalBudgetRequested: { asset: "USDT", amount: "900" },
                        totalBudgetApplied: { asset: "USDT", amount: "200" },
                        settingsRevision: 0n,
                        budgetDeclineReason: Proto.ErrorCode.SETTINGS_INVALID,
                    }),
                    create(Proto.BotFundingChangeSchema, {
                        changeId: 94n,
                        botId: 12n,
                        budgetDeclineReason: 999 as Proto.ErrorCode,
                    }),
                ],
                nextPageToken: "next-ch",
            }),
        });

        // validateOnly allows omitting idempotencyKey
        const dryRun = await service.addBotFunds({
            botId: formatPublicId("bot", 12n),
            funding: [{ asset: "USDT", amount: "250" }],
            totalBudget: { asset: "USDT", amount: "450" },
            validateOnly: true,
        });
        expect(transport.lastCall()?.method.localName).toBe("addBotFunds");
        expect(transport.lastCall()?.message).toEqual({
            botId: 12n,
            funding: [{ asset: "USDT", amount: "250" }],
            totalBudget: { asset: "USDT", amount: "450" },
            idempotencyKey: "",
            validateOnly: true,
        });
        expect(dryRun).toEqual({
            change: {
                changeId: formatPublicId("fundingChange", 91n),
                botId: formatPublicId("bot", 12n),
                status: "completed",
                funding: [{ asset: "USDT", amount: "250" }],
                refusal: "unspecified",
                requestedAt: 1_700_000_000_000,
                completedAt: 1_700_000_005_000,
                delivery: "delivered",
                totalBudgetBefore: { asset: "USDT", amount: "200" },
                totalBudgetRequested: { asset: "USDT", amount: "450" },
                totalBudgetApplied: { asset: "USDT", amount: "450" },
                settingsRevision: "3",
                budgetDeclineReason: null,
            },
            requiredFunding: { asset: "USDT", amount: "252.5" },
        });

        // Non-dry-run requires idempotencyKey and distinct non-empty assets
        await expect(
            service.addBotFunds({
                botId: formatPublicId("bot", 12n),
                funding: [{ asset: "USDT", amount: "100" }],
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
            service.addBotFunds({
                botId: formatPublicId("bot", 12n),
                funding: [
                    { asset: "USDT", amount: "100" },
                    { asset: "usdt", amount: "50" },
                ],
                idempotencyKey: "k-1",
            }),
        ).rejects.toBeInstanceOf(ValidationError);

        await expect(
            service.getBotFundingChange({
                changeId: formatPublicId("fundingChange", 91n),
            }),
        ).resolves.toMatchObject({ changeId: formatPublicId("fundingChange", 91n) });
        expect(transport.lastCall()?.message).toEqual({ changeId: 91n });

        await expect(
            service.getLatestBotFundingChange({
                botId: formatPublicId("bot", 12n),
            }),
        ).resolves.toMatchObject({ botId: formatPublicId("bot", 12n) });
        expect(transport.lastCall()?.message).toEqual({ botId: 12n });

        const list = await service.listBotFundingChanges({
            botId: formatPublicId("bot", 12n),
            limit: 10,
            pageToken: " p ",
        });
        expect(transport.lastCall()?.message).toEqual({
            botId: 12n,
            limit: 10,
            pageToken: "p",
        });
        expect(list.nextPageToken).toBe("next-ch");
        expect(list.changes[1]).toMatchObject({
            changeId: formatPublicId("fundingChange", 92n),
            status: "refused",
            refusal: "source_insufficient_funds",
            delivery: "unspecified",
            totalBudgetBefore: null,
            totalBudgetRequested: null,
            totalBudgetApplied: null,
            settingsRevision: null,
            budgetDeclineReason: null,
        });
        expect(list.changes[2]).toMatchObject({
            totalBudgetApplied: { asset: "USDT", amount: "200" },
            settingsRevision: "0",
            budgetDeclineReason: "SETTINGS_INVALID",
        });
        expect(list.changes[3]?.budgetDeclineReason).toBe("UNSPECIFIED");
    });

    it("formats strategy templates with versionId, scenario tallies, and strategy explanation films across auth and public transports", async () => {
        const readyFilm = create(Proto.StrategyFilmSchema, {
            status: Proto.StrategyFilm_Status.READY,
            versionId: "v9",
            filmId: "film-1",
            format: 1,
            defaultSettingsFilm: true,
            effectiveSettings: [
                {
                    name: "budget",
                    value: "1000",
                    description: "Total quote budget",
                    kind: "money",
                    asset: "USDT",
                },
            ],
            data: {
                startTime: ts(1_700_000_000),
                endTime: ts(1_700_086_400),
                slots: 24,
                markets: ["BTC-USDT"],
                charts: [{ id: "main", lineIds: ["price"] }],
                lines: [
                    {
                        id: "price",
                        kind: Proto.FilmLine_Kind.PRICE,
                        chartId: "main",
                        market: "BTC-USDT",
                        drawn: { mins: ["100"], maxs: ["105"], maxFirst: [true], fromSlot: 0 },
                    },
                ],
                levels: [
                    {
                        id: "lvl-1",
                        kind: Proto.FilmLevel_Kind.LIMIT,
                        market: "BTC-USDT",
                        side: Proto.OrderSide.BUY,
                        chartId: "main",
                        placedAt: ts(1_700_000_000),
                        end: Proto.FilmLevel_End.FILLED,
                        endedAt: ts(1_700_003_600),
                    },
                ],
                steps: [
                    {
                        id: "s-1",
                        kind: Proto.FilmStep_Kind.PLACE,
                        time: ts(1_700_000_000),
                        lastTime: ts(1_700_000_000),
                        actions: [
                            {
                                side: Proto.OrderSide.BUY,
                                market: "BTC-USDT",
                                what: "limit",
                                reason: "dip",
                                levelId: "lvl-1",
                            },
                        ],
                    },
                ],
                stopState: Proto.FilmData_StopState.NONE,
                risks: [
                    {
                        risk: Proto.FilmData_Risk.NO_STOP,
                        title: "No stop loss",
                        sentence: "Positions stay open on drops.",
                    },
                ],
                tape: {
                    tickSize: "0.01",
                    stepSize: "0.0001",
                    baseTicks: 100_00n,
                    feedLatencyMs: 5,
                    orderLatencyMs: 10,
                    settlementDelayMs: 20,
                    intervalMs: 1000,
                    startTime: { seconds: 1_700_000_000n, nanos: 250_000_000 },
                    endTime: ts(1_700_000_060),
                    buckets: [
                        {
                            slot: 0,
                            bidLow: 100n,
                            bidHigh: 105n,
                            askLow: 101n,
                            askHigh: 106n,
                            spreadMin: 1n,
                            spreadMax: 2n,
                            boughtLots: 10n,
                            soldLots: 0n,
                        },
                    ],
                    plotKeys: ["spread_bps"],
                },
            },
            scenes: [
                {
                    caption: "Buys dips on BTC-USDT.",
                    cue: "Intro",
                    icon: Proto.FilmScene_Icon.DIP,
                    title: "The idea",
                    durationMs: 3000,
                    voice: {
                        url: "https://cdn.test/v.mp3",
                        urlExpiresAt: ts(1_700_003_600),
                        startMs: 0,
                        durationMs: 2800,
                        wordStartMs: [0, 300],
                        wordEndMs: [280, 600],
                    },
                    kind: {
                        case: "hook",
                        value: {
                            pictures: [
                                { picture: { case: "coin", value: "BTC" }, label: "Bitcoin" },
                                {
                                    picture: { case: "icon", value: Proto.FilmScene_Icon.BUY },
                                    label: "Buy",
                                },
                            ],
                        },
                    },
                },
                {
                    caption: "Recap",
                    cue: "Summary",
                    icon: Proto.FilmScene_Icon.FLAG,
                    title: "Summary",
                    durationMs: 2000,
                    kind: { case: "recap", value: {} },
                },
            ],
        });

        const authApi = unaryTransportByMethod({
            getStrategy: create(Proto.GetStrategyResponseSchema, {
                strategy: {
                    strategyId: 5n,
                    name: "Grid",
                    scenarios: {
                        state: Proto.ScenarioTally_State.DONE,
                        total: 12,
                        passed: 9,
                        failed: 3,
                    },
                },
            }),
            getStrategyFilm: create(Proto.GetStrategyFilmResponseSchema, { film: readyFilm }),
        });
        const publicApi = unaryTransportByMethod({
            listStrategyTemplates: create(Proto.ListStrategyTemplatesResponseSchema, {
                templates: [{ templateId: "grid", name: "Grid", versionId: "v-tpl-1" }],
            }),
            getStrategyTemplateFilm: create(Proto.GetStrategyFilmResponseSchema, {
                film: {
                    status: Proto.StrategyFilm_Status.PREPARING,
                    versionId: "v-tpl-1",
                },
            }),
            getCommunityStrategyFilm: create(Proto.GetStrategyFilmResponseSchema, {
                film: {
                    status: Proto.StrategyFilm_Status.ABSENT,
                    absentReason: Proto.StrategyFilm_AbsentReason.NO_ACTION_ON_ANY_PATH,
                },
            }),
        });
        const service = new StrategiesService({
            authApi: authApi.transport,
            publicApi: publicApi.transport,
        });

        const templates = await service.listTemplates();
        expect(templates[0]).toMatchObject({ templateId: "grid", versionId: "v-tpl-1" });

        const got = await service.get({ strategyId: formatPublicId("strategy", 5n) });
        expect(got.strategy.scenarios).toEqual({
            state: "done",
            total: 12,
            passed: 9,
            failed: 3,
        });

        const film = await service.getFilm({
            versionId: "v9",
            settings: [{ name: "budget", value: "1000" }],
        });
        expect(authApi.calls.map((c) => c.method.localName)).toEqual([
            "getStrategy",
            "getStrategyFilm",
        ]);
        expect(authApi.lastCall()?.message).toEqual({
            versionId: "v9",
            settings: [{ name: "budget", value: "1000" }],
        });
        expect(film).toMatchObject({
            status: "ready",
            absentReason: "unspecified",
            versionId: "v9",
            filmId: "film-1",
            format: 1,
            defaultSettingsFilm: true,
            data: {
                startTime: 1_700_000_000_000,
                endTime: 1_700_086_400_000,
                markets: ["BTC-USDT"],
                lines: [{ id: "price", kind: "price", timeframe: "unspecified" }],
                levels: [
                    {
                        id: "lvl-1",
                        kind: "limit",
                        side: "buy",
                        end: "filled",
                        placedAt: 1_700_000_000_000,
                        endedAt: 1_700_003_600_000,
                    },
                ],
                steps: [
                    {
                        id: "s-1",
                        kind: "place",
                        time: 1_700_000_000_000,
                        lastTime: 1_700_000_000_000,
                    },
                ],
                stopState: "none",
                risks: [{ risk: "no_stop", title: "No stop loss" }],
                tape: {
                    baseTicks: 100_00n,
                    startTime: 1_700_000_000_250,
                    endTime: 1_700_000_060_000,
                    buckets: [
                        {
                            slot: 0,
                            bidLow: 100n,
                            bidHigh: 105n,
                            askLow: 101n,
                            askHigh: 106n,
                            spreadMin: 1n,
                            spreadMax: 2n,
                            boughtLots: 10n,
                            soldLots: 0n,
                        },
                    ],
                    plotKeys: ["spread_bps"],
                },
            },
            scenes: [
                {
                    icon: "dip",
                    voice: { url: "https://cdn.test/v.mp3", urlExpiresAt: 1_700_003_600_000 },
                    kind: {
                        type: "hook",
                        pictures: [
                            { type: "coin", coin: "BTC", label: "Bitcoin" },
                            { type: "icon", icon: "buy", label: "Buy" },
                        ],
                    },
                },
                {
                    icon: "flag",
                    voice: null,
                    kind: { type: "recap" },
                },
            ],
        });

        const tplFilm = await service.getTemplateFilm({ templateId: " grid " });
        expect(tplFilm).toMatchObject({ status: "preparing", versionId: "v-tpl-1", data: null });

        const commFilm = await service.getCommunityFilm({
            listingId: formatPublicId("listing", 3n),
        });
        expect(commFilm).toMatchObject({
            status: "absent",
            absentReason: "no_action_on_any_path",
            data: null,
        });
        expect(publicApi.calls.map((c) => c.method.localName)).toEqual([
            "listStrategyTemplates",
            "getStrategyTemplateFilm",
            "getCommunityStrategyFilm",
        ]);
        expect(publicApi.calls[1]?.message).toEqual({ templateId: "grid", settings: [] });
        expect(publicApi.calls[2]?.message).toEqual({ listingId: 3n });
        await service.getTemplateFilm({
            templateId: "grid",
            settings: [{ name: "market", value: "ETH-USDT" }],
        });
        expect(publicApi.calls.at(-1)?.message).toEqual({
            templateId: "grid",
            settings: [{ name: "market", value: "ETH-USDT" }],
        });
    });

    it("decodes bot pauseId, attention, callSeq, botMarkets, dataGapsLeftOut, film bars/sizing, and BOT_PAUSE_ID_MISMATCH", async () => {
        const { service } = serviceWith({
            getBot: create(Proto.GetBotResponseSchema, {
                bot: {
                    botId: 21n,
                    subaccountId: 4n,
                    status: Proto.Bot_Status.PAUSED,
                    pauseReason: Proto.Bot_PauseReason.START_FAILED,
                    pauseId: " pause-token-with-spaces ",
                    attention: {
                        latest: {
                            code: Proto.BotRefusalCode.EXCHANGE_REFUSED,
                            exchangeCode: 4,
                            message: "not enough USDT",
                        },
                        refusedOrders: 3,
                        since: ts(1_700_000_123),
                    },
                },
                decisions: [{ decidedAt: ts(1_700_000_100), event: "on_timer", callSeq: 41n }],
                errors: [
                    { time: ts(1_700_000_120), event: "on_fill", message: "err", callSeq: 42n },
                ],
            }),
            getBacktest: create(Proto.GetBacktestResponseSchema, {
                backtest: {
                    backtestId: 99n,
                    status: Proto.Backtest_Status.DONE,
                    report: { dataGapsLeftOut: 4 },
                },
            }),
            getStrategyReference: create(Proto.GetStrategyReferenceResponseSchema, {
                botMarkets: ["BTC-USDT"],
            }),
            getStrategyFilm: create(Proto.GetStrategyFilmResponseSchema, {
                film: {
                    status: Proto.StrategyFilm_Status.ABSENT,
                    absentReason: Proto.StrategyFilm_AbsentReason.SETTINGS_UNSUPPORTED,
                    data: {
                        bars: [
                            {
                                market: 0,
                                firstOpenTime: ts(1_700_000_000),
                                barSec: 3600,
                                opens: ["100"],
                                highs: ["105"],
                                lows: ["99"],
                                closes: ["104"],
                                timeframe: Timeframe.HOUR_1,
                            },
                        ],
                        steps: [
                            {
                                id: "s-1",
                                kind: Proto.FilmStep_Kind.PLACE,
                                sizing: {
                                    price: "100",
                                    atr: "2.5",
                                    stopDistance: "5",
                                    riskQuote: "25",
                                    equity: "1000",
                                    qty: "5",
                                    stopLevelId: "lvl-stop",
                                },
                            },
                        ],
                    },
                    scenes: [
                        {
                            kind: {
                                case: "watch",
                                value: { sizingStepId: "s-1" },
                            },
                        },
                    ],
                },
            }),
        });

        const botRes = await service.getBot({ botId: formatPublicId("bot", 21n) });
        expect(botRes.bot.pauseId).toBe(" pause-token-with-spaces ");
        expect(botRes.bot.attention).toEqual({
            latest: {
                code: "exchange_refused",
                exchangeCode: "UNKNOWN_SYMBOL",
                message: "not enough USDT",
            },
            refusedOrders: 3,
            since: 1_700_000_123_000,
        });
        expect(botRes.decisions[0]?.callSeq).toBe("41");
        expect(botRes.errors[0]?.callSeq).toBe("42");

        await expect(
            service.getBacktest({ backtestId: formatPublicId("backtest", 99n) }),
        ).resolves.toMatchObject({ report: { dataGapsLeftOut: 4 } });

        await expect(service.getReference()).resolves.toMatchObject({
            botMarkets: ["BTC-USDT"],
        });

        const film = await service.getFilm({ versionId: "v1" });
        expect(film).toMatchObject({
            status: "absent",
            absentReason: "settings_unsupported",
            data: {
                bars: [
                    {
                        market: 0,
                        firstOpenTime: 1_700_000_000_000,
                        barSec: 3600,
                        opens: ["100"],
                        highs: ["105"],
                        lows: ["99"],
                        closes: ["104"],
                        timeframe: "1h",
                    },
                ],
                steps: [
                    {
                        id: "s-1",
                        sizing: {
                            price: "100",
                            atr: "2.5",
                            stopDistance: "5",
                            riskQuote: "25",
                            equity: "1000",
                            qty: "5",
                            stopLevelId: "lvl-stop",
                        },
                    },
                ],
            },
            scenes: [{ kind: { type: "watch", sizingStepId: "s-1" } }],
        });

        // Empty expectedPauseId rejected before call
        await expect(
            service.resumeBot({ botId: formatPublicId("bot", 21n), expectedPauseId: "" }),
        ).rejects.toBeInstanceOf(ValidationError);

        // BOT_PAUSE_ID_MISMATCH maps to non-retryable RevisionConflictError
        const stalePause = rejectingService(Code.Aborted, {
            code: Proto.ErrorCode.BOT_PAUSE_ID_MISMATCH,
        }).resumeBot({ botId: formatPublicId("bot", 21n), expectedPauseId: "stale" });
        await expect(stalePause).rejects.toBeInstanceOf(RevisionConflictError);
        await expect(stalePause).rejects.toMatchObject({
            retryable: false,
            detail: { service: "strategies", code: "BOT_PAUSE_ID_MISMATCH" },
        });
    });

    it("pages a bot's decisions, finds an order's decision and reads its activity hours", async () => {
        const decision = {
            decidedAt: ts(1_700_000_000),
            event: "on_timer",
            actions: [
                {
                    action: {
                        case: "cancel" as const,
                        value: { target: { case: "clientOrderId" as const, value: "c-1" } },
                    },
                },
            ],
            logs: ["paused"],
            callSeq: 9n,
            error: "",
            pauseMessage: "waiting for volume",
        };
        const archive = {
            throughCallSeq: 4n,
            newestTime: ts(1_690_000_000),
            archivedAt: ts(1_695_000_000),
        };
        const { transport, service } = serviceWith({
            listBotDecisions: create(Proto.ListBotDecisionsResponseSchema, {
                decisions: [decision],
                nextPageToken: "next",
                archived: archive,
            }),
            getBotOrderDecision: create(Proto.GetBotOrderDecisionResponseSchema, {
                state: Proto.BotOrderDecisionState.DECISION_FOUND,
                createdBy: decision,
                cancelledBy: [{ ...decision, callSeq: 10n, error: "boom", pauseMessage: "" }],
            }),
            listBotActivityHours: create(Proto.ListBotActivityHoursResponseSchema, {
                hours: [
                    {
                        start: ts(1_700_000_000),
                        decisions: 5,
                        acted: 2,
                        failed: 1,
                        idle: 2,
                        fills: 1,
                    },
                ],
                keptSince: ts(1_690_000_000),
            }),
        });
        const botId = formatPublicId("bot", 3n);

        const page = await service.listBotDecisions({
            botId,
            startTime: 1_690_000_000_000,
            errorsOnly: true,
            limit: 100,
            pageToken: "tok",
        });
        expect(transport.lastCall()?.message).toEqual({
            botId: 3n,
            startTime: { seconds: 1_690_000_000n, nanos: 0 },
            errorsOnly: true,
            limit: 100,
            pageToken: "tok",
        });
        expect(page).toEqual({
            decisions: [
                {
                    decidedAt: 1_700_000_000_000,
                    event: "on_timer",
                    actions: [
                        {
                            type: "cancel",
                            target: { type: "client_order_id", clientOrderId: "c-1" },
                        },
                    ],
                    logs: ["paused"],
                    callSeq: "9",
                    error: "",
                    pauseMessage: "waiting for volume",
                },
            ],
            nextPageToken: "next",
            archived: {
                throughCallSeq: "4",
                newestTime: 1_690_000_000_000,
                archivedAt: 1_695_000_000_000,
            },
        });
        await expect(service.listBotDecisions({ botId, limit: 101 })).rejects.toBeInstanceOf(
            ValidationError,
        );

        const found = await service.getBotOrderDecision({ botId, clientOrderId: "sb.1.2" });
        expect(transport.lastCall()?.message).toEqual({ botId: 3n, clientOrderId: "sb.1.2" });
        expect(found).toMatchObject({
            state: "found",
            createdBy: { callSeq: "9", pauseMessage: "waiting for volume" },
            cancelledBy: [{ callSeq: "10", error: "boom" }],
            archive: null,
        });

        await expect(
            service.listBotActivityHours({
                botId,
                startTime: 1_700_000_000_000,
                endTime: 1_700_003_600_000,
            }),
        ).resolves.toEqual({
            hours: [
                {
                    start: 1_700_000_000_000,
                    decisions: 5,
                    acted: 2,
                    failed: 1,
                    idle: 2,
                    fills: 1,
                    expired: 0,
                },
            ],
            keptSince: 1_690_000_000_000,
        });
        expect(transport.lastCall()?.message).toEqual({
            botId: 3n,
            startTime: { seconds: 1_700_000_000n, nanos: 0 },
            endTime: { seconds: 1_700_003_600n, nanos: 0 },
        });
    });

    it("decodes share-sized bot refusal codes", async () => {
        for (const [wireCode, expectedCode] of [
            [Proto.BotRefusalCode.SHARE_BASIS_UNKNOWN, "share_basis_unknown"],
            [Proto.BotRefusalCode.SHARE_TOO_SMALL, "share_too_small"],
            [Proto.BotRefusalCode.QUANTITY_BELOW_STEP, "quantity_below_step"],
            [Proto.BotRefusalCode.DRY_RUN_UNAVAILABLE, "dry_run_unavailable"],
        ] as const) {
            const { service } = serviceWith({
                getBot: create(Proto.GetBotResponseSchema, {
                    bot: {
                        botId: 21n,
                        subaccountId: 4n,
                        status: Proto.Bot_Status.RUNNING,
                        attention: {
                            latest: {
                                code: wireCode,
                                exchangeCode: 0,
                                message: "share sizing",
                            },
                            refusedOrders: 2,
                            since: ts(1_700_000_200),
                        },
                    },
                }),
            });
            const res = await service.getBot({ botId: formatPublicId("bot", 21n) });
            expect(res.bot.attention?.latest?.code).toBe(expectedCode);
            expect(res.bot.attention?.latest?.exchangeCode).toBeNull();
        }
    });
});

it("keeps a successor while reconnecting before the original bot snapshot returns", async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
        release = resolve;
    });
    const transport = unaryTransport(async (_, index) => {
        if (!index) await pending;
        return create(Proto.GetBotResponseSchema, {
            bot: { botId: 12n, subaccountId: 5n },
            version: index ? 9n : 8n,
        });
    });
    const realtime = realtimeClientStub();
    const service = new StrategiesService(
        { authApi: transport.transport, publicApi: transport.transport },
        realtime.realtime,
    );
    const seen: unknown[] = [];
    service.subscribeBot({
        botId: formatPublicId("bot", 12n),
        subaccountId: formatPublicId("account", 5n),
        onEvent: (e) => seen.push([e.kind, e.bot.botId, e.version]),
    });
    const params = realtime.params!;
    params.onConnected?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    params.onPublication(
        create(Proto.BotUpdateSchema, { bot: { botId: 13n, subaccountId: 5n }, version: 1n }),
    );
    params.onDisconnected?.();
    params.onConnected?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seen).toEqual([
        ["snapshot", formatPublicId("bot", 12n), "9"],
        ["update", formatPublicId("bot", 13n), "1"],
    ]);
});

it("keeps delivering bot updates while a getBot retry is in flight", async () => {
    vi.useFakeTimers();
    try {
        let release!: () => void;
        const pending = new Promise<void>((resolve) => {
            release = resolve;
        });
        const transport = unaryTransport(async (_, index) => {
            if (index === 0) throw new ConnectError("UNAVAILABLE fixture", Code.Unavailable);
            await pending;
            return create(Proto.GetBotResponseSchema, {
                bot: { botId: 12n, subaccountId: 5n },
                version: 1n,
            });
        });
        const realtime = realtimeClientStub();
        const service = new StrategiesService(
            {
                authApi: createErrorMappingTransport(transport.transport),
                publicApi: transport.transport,
            },
            realtime.realtime,
        );
        const seen: string[] = [];
        const onError = vi.fn();
        service.subscribeBot({
            botId: formatPublicId("bot", 12n),
            subaccountId: formatPublicId("account", 5n),
            onEvent: (e) => seen.push(`${e.kind} ${e.version}`),
            onError,
        });
        const params = realtime.params!;
        const publish = (version: bigint) =>
            params.onPublication(
                create(Proto.BotUpdateSchema, { bot: { botId: 12n, subaccountId: 5n }, version }),
            );

        params.onConnected?.();
        await vi.advanceTimersByTimeAsync(0);
        expect(onError).toHaveBeenCalledOnce();
        publish(2n);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(transport.calls).toHaveLength(2);
        publish(3n);
        expect(seen).toEqual(["update 2", "update 3"]);

        release();
        await vi.advanceTimersByTimeAsync(0);
        // The retried snapshot is older than the delivered updates, so it is dropped.
        expect(seen).toEqual(["update 2", "update 3"]);
    } finally {
        vi.useRealTimers();
    }
});

it("formats typed events, behaviour-example actions and refusals without defaults", () => {
    expect(
        formatStrategyEvent(
            create(Proto.StrategyEventSchema, {
                event: {
                    case: "schedule",
                    value: {
                        when: {
                            case: "weekly",
                            value: { weekday: Proto.Weekday.MONDAY, minuteOfDay: 540 },
                        },
                    },
                },
            }),
        ),
    ).toEqual({
        type: "schedule",
        schedule: { type: "weekly", weekday: "monday", minuteOfDay: 540 },
    });
    expect(
        formatStrategyEvent(
            create(Proto.StrategyEventSchema, {
                event: {
                    case: "candles",
                    value: { market: "BTC-USDT", timeframe: Timeframe.MONTH_1 },
                },
            }),
        ),
    ).toEqual({ type: "candles", market: "BTC-USDT", timeframe: "1mo" });

    const order = formatScenarioAction(
        create(Proto.ScenarioActionSchema, {
            action: {
                case: "order",
                value: {
                    market: "BTC-USDT",
                    side: Proto.OrderSide.BUY,
                    size: { case: "quote", value: "100" },
                    postOnly: false,
                },
            },
        }),
    );
    expect(order).toMatchObject({
        type: "order",
        qty: null,
        quote: "100",
        limit: null,
        timeInForce: null,
        postOnly: false,
    });

    const refused = formatScenarioAction(
        create(Proto.ScenarioActionSchema, {
            action: {
                case: "refused",
                value: {
                    attempted: { case: "modify", value: { market: "BTC-USDT" } },
                    code: Proto.BotRefusalCode.EXCHANGE_REFUSED,
                    exchangeCode: OrdersProto.ErrorCode.MIN_QTY,
                },
            },
        }),
    );
    expect(refused).toEqual({
        type: "refused",
        attempted: { type: "modify", market: "BTC-USDT" },
        code: "exchange_refused",
        exchangeCode: "MIN_QTY",
    });

    expect(
        formatBotAction(
            create(Proto.BotActionSchema, {
                action: {
                    case: "refused",
                    value: {
                        market: { symbolId: 99, name: "market #99", unscaled: true },
                        clientOrderId: "c-9",
                    },
                },
            }),
        ),
    ).toEqual({
        type: "refused",
        market: {
            symbolId: 99,
            name: "market #99",
            unscaled: true,
            baseScale: null,
            quoteScale: null,
            priceScale: null,
        },
        clientOrderId: "c-9",
        reason: "",
        code: "unspecified",
        exchangeCode: null,
    });
});
