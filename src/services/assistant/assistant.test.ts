import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { ListValueSchema } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { describe, expect, it, vi } from "vitest";
import * as Alerts from "../../gen/alerts/v1/price_alerts_pb.js";
import * as Proto from "../../gen/ai/v1/assistant_pb.js";
import {
    ModifyBehavior,
    PegReference,
    Side,
    TimeInForce,
    TriggerPriceSource,
} from "../../gen/orders/v1/orders_pb.js";
import { createErrorMappingTransport } from "../../shared/connect-error-mapping.js";
import type { SdkScales } from "../../shared/decimal-surface.js";
import {
    PreconditionFailedError,
    RevisionConflictError,
    ServiceUnavailableError,
    ValidationError,
} from "../../shared/errors.js";
import { rejectingUnaryTransport, unaryTransport } from "../../testing/service-harness.js";
import { formatPublicId } from "../../utils/public-id.js";
import { FailureCategoryCodec } from "./assistant.codecs.js";
import { AssistantService } from "./assistant.js";
import type { AssistantRunEvent } from "./assistant.types.js";

const scales = {
    ready: vi.fn(async () => {}),
    price: () => 9,
    baseQty: () => {
        throw new Error("symbol not in catalog");
    },
    quoteAmount: () => 6,
    ledgerAmount: () => 18,
    zippedAssetAmount: () => 18,
    marketDataVolume: () => 6,
    referencePrice: () => 9,
} satisfies SdkScales;

const ts = (seconds: number) => ({ seconds: BigInt(seconds), nanos: 0 });

function serviceWith(response: Record<string, unknown>) {
    const transport = unaryTransport(response);
    return { transport, service: new AssistantService({ authApi: transport.transport }, scales) };
}

async function collect(stream: AsyncIterable<AssistantRunEvent>) {
    const events: AssistantRunEvent[] = [];
    for await (const event of stream) events.push(event);
    return events;
}

describe("FailureCategoryCodec", () => {
    it("spells the canceled category with one L", () => {
        expect(FailureCategoryCodec.protoToOutput[Proto.FailureCategory.CANCELLED]).toBe(
            "canceled",
        );
    });
});

describe("AssistantService unary calls", () => {
    it("sends a message with public IDs and destinations", async () => {
        const { transport, service } = serviceWith({ runId: 7n, conversationId: 8n });

        const result = await service.sendMessage({
            conversationId: formatPublicId("conversation", 8n),
            text: "buy 1 SOL",
            idempotencyKey: " key-1 ",
            subaccountId: formatPublicId("account", 42n),
            destinations: [{ id: "page-subaccounts", title: "Subaccounts" }],
        });

        expect(result).toEqual({
            runId: formatPublicId("assistantRun", 7n),
            conversationId: formatPublicId("conversation", 8n),
        });
        expect(transport.lastCall()?.method.localName).toBe("sendMessage");
        expect(transport.lastCall()?.message).toEqual({
            conversationId: 8n,
            text: "buy 1 SOL",
            idempotencyKey: " key-1 ",
            subaccountId: 42n,
            destinations: [{ id: "page-subaccounts", title: "Subaccounts", description: "" }],
        });
    });

    it("sends the current page and the display settings the client offers", async () => {
        const { transport, service } = serviceWith({ runId: 7n, conversationId: 8n });

        await service.sendMessage({
            text: "switch to dark mode",
            idempotencyKey: "key-2",
            page: { route: "/account/settings/[section]", title: "Settings" },
            displaySettings: ["appearance", "week_start"],
        });

        expect(transport.lastCall()?.message).toEqual({
            text: "switch to dark mode",
            idempotencyKey: "key-2",
            page: { route: "/account/settings/[section]", title: "Settings" },
            displaySettings: [Proto.DisplaySetting.APPEARANCE, Proto.DisplaySetting.WEEK_START],
        });
    });

    it("sends a run that reads no account", async () => {
        const { transport, service } = serviceWith({ runId: 7n, conversationId: 8n });

        await service.sendMessage({
            text: "BTC price?",
            idempotencyKey: "k",
            accountSelection: "none",
        });

        expect(transport.lastCall()?.message).toEqual({
            text: "BTC price?",
            idempotencyKey: "k",
            accountSelection: Proto.AccountSelection.NONE,
        });
    });

    it("sends images without text, only while the expected run is the latest", async () => {
        const { transport, service } = serviceWith({ runId: 7n, conversationId: 8n });
        const data = new Uint8Array([0x89, 0x50]);

        await service.sendMessage({
            conversationId: formatPublicId("conversation", 8n),
            idempotencyKey: "k",
            images: [{ data, mimeType: "image/png" }],
            expectedLatestRunId: formatPublicId("assistantRun", 5n),
        });

        expect(transport.lastCall()?.message).toEqual({
            conversationId: 8n,
            idempotencyKey: "k",
            images: [{ data, mimeType: "image/png" }],
            expectedLatestRunId: 5n,
        });
    });

    it.each([
        [{ idempotencyKey: "k" }],
        [{ idempotencyKey: "k", images: [] }],
        [{ text: "hi", idempotencyKey: "k", accountSelection: "none" as const, subaccountId: "x" }],
        [{ text: "", idempotencyKey: "k" }],
        [{ text: "hi", idempotencyKey: "" }],
        [
            {
                text: "hi",
                idempotencyKey: "k",
                destinations: [
                    { id: "a", title: "A" },
                    { id: "a", title: "B" },
                ],
            },
        ],
        [{ text: "hi", idempotencyKey: "k", destinations: [{ id: "Bad Id", title: "A" }] }],
        [{ text: "hi", idempotencyKey: "k", page: { route: "/trade?symbol=SOL", title: "Trade" } }],
        [{ text: "hi", idempotencyKey: "k", page: { route: "trade", title: "Trade" } }],
        [{ text: "hi", idempotencyKey: "k", page: { route: "/trade", title: "" } }],
        [
            {
                text: "hi",
                idempotencyKey: "k",
                displaySettings: ["sounds", "sounds"] as ("sounds" | "appearance")[],
            },
        ],
    ])("rejects invalid message input %#", async (input) => {
        const { transport, service } = serviceWith({});
        await expect(service.sendMessage(input)).rejects.toBeInstanceOf(ValidationError);
        expect(transport.lastCall()).toBeUndefined();
    });

    it("decides approvals and returns the recorded status", async () => {
        const { transport, service } = serviceWith({ status: Proto.ApprovalStatus.REJECTED });

        await expect(
            service.decideApproval({
                approvalId: formatPublicId("approval", 5n),
                decision: "reject",
            }),
        ).resolves.toBe("rejected");
        expect(transport.lastCall()?.message).toEqual({
            approvalId: 5n,
            decision: Proto.ApprovalDecision.REJECT,
        });
    });

    it("returns cancelled for an approval whose run ended before a decision", async () => {
        const { service } = serviceWith({ status: Proto.ApprovalStatus.APPROVAL_CANCELLED });
        await expect(
            service.decideApproval({
                approvalId: formatPublicId("approval", 5n),
                decision: "approve",
            }),
        ).resolves.toBe("cancelled");
    });

    it("names the pending approval a busy conversation waits for, and only then", async () => {
        const send = (pendingApprovalId: bigint) => {
            const detail = create(Proto.ErrorDetailSchema, {
                code: Proto.ErrorCode.RUN_ACTIVE,
                pendingApprovalId,
            });
            const error = new ConnectError("busy", Code.FailedPrecondition, undefined, [
                { desc: Proto.ErrorDetailSchema, value: detail },
            ]);
            const service = new AssistantService(
                { authApi: createErrorMappingTransport(rejectingUnaryTransport(error)) },
                scales,
            );
            return service.sendMessage({ text: "hi", idempotencyKey: "k" });
        };

        const waiting = send(9n);
        await expect(waiting).rejects.toBeInstanceOf(PreconditionFailedError);
        await expect(waiting).rejects.toMatchObject({
            detail: {
                service: "assistant",
                code: "RUN_ACTIVE",
                pendingApprovalId: formatPublicId("approval", 9n),
            },
        });
        await expect(send(0n)).rejects.toHaveProperty("detail", {
            service: "assistant",
            code: "RUN_ACTIVE",
        });
    });

    it("lists and sends messages by strategy subject", async () => {
        const { transport, service } = serviceWith({
            conversations: [
                {
                    conversationId: 1n,
                    title: "",
                    subject: { kind: { case: "strategy", value: { strategyId: 7n } } },
                    createdAt: ts(1),
                    updatedAt: ts(2),
                },
            ],
            nextPageToken: "",
            runId: 3n,
            conversationId: 1n,
            messages: [],
            subject: { kind: { case: "strategy", value: { strategyId: 7n } } },
        });
        const subject = { strategyId: formatPublicId("strategy", 7n) };
        const protoSubject = { kind: { case: "strategy", value: { strategyId: 7n } } };

        await expect(service.listConversations({ subject })).resolves.toMatchObject({
            conversations: [{ conversationId: formatPublicId("conversation", 1n), subject }],
        });
        expect(transport.lastCall()?.message).toEqual({ subject: protoSubject });

        await expect(
            service.listMessages({ conversationId: formatPublicId("conversation", 1n) }),
        ).resolves.toMatchObject({ subject });

        await service.sendMessage({ text: "hi", idempotencyKey: "k-1", subject });
        expect(transport.lastCall()?.message).toMatchObject({ subject: protoSubject });
    });

    it("pages conversations, messages and memories", async () => {
        const { transport, service } = serviceWith({
            conversations: [
                { conversationId: 1n, title: "SOL", createdAt: ts(1), updatedAt: ts(2) },
            ],
            messages: [
                {
                    messageId: 2n,
                    role: Proto.MessageRole.USER,
                    text: "What is this?",
                    createdAt: ts(3),
                    runId: 4n,
                    images: [
                        {
                            imageId: 6n,
                            mimeType: "image/png",
                            width: 800,
                            height: 600,
                            sizeBytes: 1234,
                        },
                    ],
                },
            ],
            memories: [
                {
                    memoryId: 9n,
                    text: "likes SOL",
                    kind: Proto.MemoryKind.PROFILE,
                    createdAt: ts(4),
                },
            ],
            nextPageToken: "next",
        });

        await expect(service.listConversations({ limit: 10 })).resolves.toEqual({
            conversations: [
                {
                    conversationId: formatPublicId("conversation", 1n),
                    title: "SOL",
                    createdAt: 1000,
                    updatedAt: 2000,
                },
            ],
            nextPageToken: "next",
        });
        expect(transport.lastCall()?.message).toEqual({ limit: 10 });

        await expect(
            service.listMessages({
                conversationId: formatPublicId("conversation", 1n),
                pageToken: "p",
            }),
        ).resolves.toEqual({
            messages: [
                {
                    messageId: formatPublicId("message", 2n),
                    role: "user",
                    text: "What is this?",
                    createdAt: 3000,
                    runId: formatPublicId("assistantRun", 4n),
                    images: [
                        {
                            imageId: formatPublicId("image", 6n),
                            mimeType: "image/png",
                            width: 800,
                            height: 600,
                            sizeBytes: 1234,
                        },
                    ],
                },
            ],
            nextPageToken: "next",
        });
        expect(transport.lastCall()?.message).toEqual({ conversationId: 1n, pageToken: "p" });

        await expect(service.listMemories()).resolves.toEqual({
            memories: [
                {
                    memoryId: formatPublicId("memory", 9n),
                    text: "likes SOL",
                    createdAt: 4000,
                    conversationId: undefined,
                    kind: "profile",
                },
            ],
            nextPageToken: "next",
        });
    });

    it("reads the account a conversation's latest message selected", async () => {
        const { service } = serviceWith({
            conversations: [
                { conversationId: 1n, lastAccount: { subaccountId: 7n } },
                {
                    conversationId: 2n,
                    lastAccount: { accountSelection: Proto.AccountSelection.NONE },
                },
                { conversationId: 3n, lastAccount: {} },
                { conversationId: 4n },
            ],
            messages: [],
            lastAccount: { subaccountId: 7n },
        });

        const { conversations } = await service.listConversations();
        expect(conversations.map((c) => c.lastAccount)).toEqual([
            { accountSelection: undefined, subaccountId: formatPublicId("account", 7n) },
            { accountSelection: "none", subaccountId: undefined },
            { accountSelection: undefined, subaccountId: undefined },
            undefined,
        ]);
        await expect(
            service.listMessages({ conversationId: formatPublicId("conversation", 1n) }),
        ).resolves.toMatchObject({
            lastAccount: { subaccountId: formatPublicId("account", 7n) },
        });
    });

    it("prepares keys with hex public keys and refuses duplicate accounts", async () => {
        const publicKey = new Uint8Array(32).fill(1);
        const proof = new Uint8Array(64).fill(2);
        const { transport, service } = serviceWith({
            setupId: 3n,
            keys: [
                {
                    subaccountId: 42n,
                    publicKeyEd25519: publicKey,
                    registrationProof: proof,
                    registrationDeadline: ts(10),
                },
            ],
            expiresAt: ts(10),
        });

        const result = await service.prepareKeys({
            accounts: [{}, { subaccountId: formatPublicId("account", 42n) }],
        });
        expect(transport.lastCall()?.message).toEqual({ accounts: [{}, { subaccountId: 42n }] });
        expect(result).toEqual({
            setupId: formatPublicId("setup", 3n),
            keys: [
                {
                    subaccountId: formatPublicId("account", 42n),
                    publicKeyEd25519: publicKey,
                    publicKeyHex: "01".repeat(32),
                    registrationProof: proof,
                    registrationDeadline: 10_000,
                },
            ],
            expiresAt: 10_000,
        });

        await expect(service.prepareKeys({ accounts: [{}, {}] })).rejects.toBeInstanceOf(
            ValidationError,
        );
    });

    it("lists the keys the assistant holds", async () => {
        const { service } = serviceWith({
            keys: [
                {
                    keyId: "ak_1",
                    publicKeyEd25519: new Uint8Array([0xab]),
                    state: Proto.AssistantKeyState.ACTIVE,
                    label: "",
                },
            ],
        });

        await expect(service.listKeys()).resolves.toEqual([
            {
                subaccountId: undefined,
                keyId: "ak_1",
                publicKeyEd25519: new Uint8Array([0xab]),
                publicKeyHex: "ab",
                state: "active",
                label: "",
            },
        ]);
    });

    it("asks for account names with the full key view", async () => {
        const { transport, service } = serviceWith({
            keys: [
                {
                    keyId: "ak_2",
                    subaccountId: 42n,
                    label: "Bot",
                    publicKeyEd25519: new Uint8Array([0xcd]),
                    state: Proto.AssistantKeyState.ACTIVE,
                },
            ],
        });

        await expect(service.listKeys({ view: "full" })).resolves.toMatchObject([
            { keyId: "ak_2", subaccountId: formatPublicId("account", 42n), label: "Bot" },
        ]);
        expect(transport.lastCall()?.message).toEqual({ view: Proto.AssistantKeyView.FULL });
        await service.listKeys();
        expect(transport.lastCall()?.message).toEqual({});
    });

    it("reads a message image", async () => {
        const data = new Uint8Array([1, 2, 3]);
        const { transport, service } = serviceWith({ data, mimeType: "image/webp" });

        await expect(
            service.getMessageImage({ imageId: formatPublicId("image", 6n) }),
        ).resolves.toEqual({
            data,
            mimeType: "image/webp",
        });
        expect(transport.lastCall()?.method.localName).toBe("getMessageImage");
        expect(transport.lastCall()?.message).toEqual({ imageId: 6n });
    });

    it("sets, reads and deletes the caller's own model key", async () => {
        const key = {
            suffix: "x7Qa",
            addedAt: ts(1),
            lastCheck: Proto.ModelKeyCheck.KEY_NO_QUOTA,
            checkedAt: ts(2),
        };
        const formatted = { suffix: "x7Qa", addedAt: 1000, lastCheck: "no_quota", checkedAt: 2000 };
        const { transport, service } = serviceWith({ key });

        await expect(service.setModelKey({ apiKey: "sk-abc" })).resolves.toEqual(formatted);
        expect(transport.lastCall()?.message).toEqual({ apiKey: "sk-abc" });
        await expect(service.getModelKey()).resolves.toEqual(formatted);
        await service.deleteModelKey();
        expect(transport.lastCall()?.method.localName).toBe("deleteModelKey");

        await expect(serviceWith({}).service.getModelKey()).resolves.toBeNull();
        await expect(service.setModelKey({ apiKey: "" })).rejects.toBeInstanceOf(ValidationError);
    });

    it("reads credit usage, an unknown funding mode as credits", async () => {
        const { service } = serviceWith({
            fundingMode: Proto.FundingMode.OWN_KEY,
            vipTier: 0,
            freeCredits: 100n,
            freeCreditsUsed: 120n,
            freeCreditsLeft: 0n,
            resetsAt: ts(86_400),
            nextTier: { vipTier: 1, dailyFreeCredits: 200n },
        });

        await expect(service.getUsage()).resolves.toEqual({
            fundingMode: "own_key",
            vipTier: 0,
            freeCredits: 100,
            freeCreditsUsed: 120,
            freeCreditsLeft: 0,
            resetsAt: 86_400_000,
            nextTier: { vipTier: 1, dailyFreeCredits: 200 },
        });
        await expect(serviceWith({ fundingMode: 99 }).service.getUsage()).resolves.toMatchObject({
            fundingMode: "credits",
            vipTier: undefined,
            nextTier: undefined,
        });
    });

    it("reads Telegram approval limits, absent limits as null", async () => {
        const { service } = serviceWith({
            limits: { dailyUsd: "1000" },
            approvedLast24hUsd: "250.50",
            revision: 0n,
        });

        await expect(service.getTelegramApprovalLimits()).resolves.toEqual({
            perApprovalUsd: null,
            dailyUsd: "1000",
            revision: "0",
            approvedLast24hUsd: "250.50",
        });
    });

    it("changes only the Telegram approval limits given, against the expected revision", async () => {
        const { transport, service } = serviceWith({
            limits: { perApprovalUsd: "0", dailyUsd: "500" },
            revision: 4n,
        });

        await expect(
            service.setTelegramApprovalLimits({ expectedRevision: "0", perApprovalUsd: " 0 " }),
        ).resolves.toEqual({ perApprovalUsd: "0", dailyUsd: "500", revision: "4" });
        expect(transport.lastCall()?.method.localName).toBe("setTelegramApprovalLimits");
        expect(transport.lastCall()?.message).toEqual({
            expectedRevision: 0n,
            limits: { perApprovalUsd: "0" },
            updateMask: { paths: ["per_approval_usd"] },
        });

        await service.setTelegramApprovalLimits({
            expectedRevision: "3",
            perApprovalUsd: null,
            dailyUsd: null,
        });
        expect(transport.lastCall()?.message).toEqual({
            expectedRevision: 3n,
            limits: {},
            updateMask: { paths: ["per_approval_usd", "daily_usd"] },
        });
    });

    it("rejects Telegram approval limits that are not dollars with at most 2 decimals", async () => {
        const { service } = serviceWith({});
        for (const value of ["-1", "1.234", "1e3", "", "$5"]) {
            await expect(
                service.setTelegramApprovalLimits({ expectedRevision: "0", dailyUsd: value }),
            ).rejects.toBeInstanceOf(ValidationError);
        }
        await expect(
            service.setTelegramApprovalLimits({ expectedRevision: "0" }),
        ).rejects.toBeInstanceOf(ValidationError);
    });

    it("maps a Telegram approval limits revision conflict to RevisionConflictError", async () => {
        const detail = create(Proto.ErrorDetailSchema, {
            code: Proto.ErrorCode.TELEGRAM_APPROVAL_LIMITS_REVISION_CONFLICT,
        });
        const error = new ConnectError("changed", Code.Aborted, undefined, [
            { desc: Proto.ErrorDetailSchema, value: detail },
        ]);
        const service = new AssistantService(
            { authApi: createErrorMappingTransport(rejectingUnaryTransport(error)) },
            scales,
        );

        await expect(
            service.setTelegramApprovalLimits({ expectedRevision: "1", dailyUsd: "500" }),
        ).rejects.toBeInstanceOf(RevisionConflictError);
    });
});

describe("AssistantService.watchRun", () => {
    function streamingService(
        events: MessageInitShape<typeof Proto.RunEventSchema>[],
        failAfter?: ConnectError,
    ) {
        const requests: Proto.WatchRunRequest[] = [];
        const transport = createRouterTransport((router) =>
            router.service(Proto.AssistantService, {
                async *watchRun(request) {
                    requests.push(request);
                    for (const event of events) yield { event };
                    if (failAfter) throw failAfter;
                },
            }),
        );
        return {
            requests,
            service: new AssistantService(
                { authApi: createErrorMappingTransport(transport) },
                scales,
            ),
        };
    }

    it("keeps whether a display setting action carries a value", async () => {
        const { service } = streamingService([
            {
                seq: 1n,
                event: {
                    case: "displaySettingAction",
                    value: {
                        toolCallId: "t1",
                        setting: Proto.DisplaySetting.APPEARANCE,
                        value: "dark",
                    },
                },
            },
            {
                seq: 2n,
                event: {
                    case: "displaySettingAction",
                    value: { toolCallId: "t2", setting: Proto.DisplaySetting.CURRENCY, value: "" },
                },
            },
            {
                seq: 3n,
                event: {
                    case: "displaySettingAction",
                    value: { toolCallId: "t3", setting: Proto.DisplaySetting.LANGUAGE },
                },
            },
        ]);

        const events = await collect(
            service.watchRun({ runId: formatPublicId("assistantRun", 1n) }),
        );

        expect(
            events.map((e) => e.type === "display_setting_action" && [e.setting, e.value]),
        ).toEqual([
            ["appearance", "dark"],
            ["currency", ""],
            ["language", undefined],
        ]);
    });

    it("reads subagent funding, credit cap, deploy page and tool ownership", async () => {
        const { service } = streamingService([
            {
                seq: 1n,
                event: {
                    case: "subagentStarted",
                    value: {
                        subagentId: "s1",
                        name: "strategy-coder",
                        funding: Proto.FundingMode.SPONSORED,
                        creditCap: 500n,
                    },
                },
            },
            {
                seq: 2n,
                event: {
                    case: "toolStarted",
                    value: { toolCallId: "t1", name: "validate", subagentId: "s1" },
                },
            },
            {
                seq: 3n,
                event: {
                    case: "subagentFinished",
                    value: {
                        subagentId: "s1",
                        ok: true,
                        deployUrl: "https://polyester.test/d",
                        draftVersion: { strategyId: 8n, revision: 3n, versionId: "v3" },
                    },
                },
            },
            // An older server says nothing; a newer one may send a mode this build does not know.
            { seq: 4n, event: { case: "subagentStarted", value: { subagentId: "s2" } } },
            {
                seq: 5n,
                event: {
                    case: "subagentStarted",
                    value: { subagentId: "s3", funding: 99 as Proto.FundingMode },
                },
            },
        ]);

        const events = await collect(
            service.watchRun({ runId: formatPublicId("assistantRun", 1n) }),
        );

        expect(events[0]).toMatchObject({ funding: "sponsored", creditCap: 500 });
        expect(events[1]).toMatchObject({ type: "tool_started", subagentId: "s1" });
        expect(events[2]).toMatchObject({
            deployUrl: "https://polyester.test/d",
            draftVersion: {
                strategyId: formatPublicId("strategy", 8n),
                revision: "3",
                versionId: "v3",
            },
        });
        expect(events[3]).toMatchObject({ funding: "unspecified", creditCap: null });
        expect(events[4]).toMatchObject({ funding: "unspecified" });
    });

    it("reads OCO, pegged limit and sell-by-proceeds order previews", async () => {
        const order = (value: MessageInitShape<typeof Proto.OrderPreviewSchema>) => ({
            seq: 1n,
            event: {
                case: "approvalRequested" as const,
                value: {
                    approvalId: 11n,
                    accountId: 42n,
                    preview: { case: "orderPreview" as const, value },
                },
            },
        });
        const { service } = streamingService([
            order({
                side: Side.SELL,
                quantity: "0.15",
                reservedAmount: "0.15",
                kind: {
                    case: "oco",
                    value: {
                        takeProfit: {
                            triggerPrice: "90",
                            triggerPriceSource: TriggerPriceSource.LAST_PRICE,
                            direction: Proto.TriggerDirection.AT_OR_ABOVE,
                        },
                        stopLoss: {
                            triggerPrice: "48",
                            triggerPriceSource: TriggerPriceSource.INDEX_PRICE,
                            direction: Proto.TriggerDirection.AT_OR_BELOW,
                            limitPrice: "47.5",
                        },
                        reservedAsset: "SOL",
                    },
                },
            }),
            order({
                side: Side.BUY,
                quantity: "0.001",
                kind: {
                    case: "peggedLimit",
                    value: {
                        reference: PegReference.BEST_BID,
                        offsetIncrements: -2n,
                        tickSize: "0.01",
                        currentPrice: "75939.37",
                        boundPrice: "76000",
                        timeInForce: TimeInForce.GTD,
                        expireAt: ts(60),
                        postOnly: true,
                    },
                },
            }),
            order({
                side: Side.SELL,
                quoteProceeds: "500",
                estimatedValue: "500",
                kind: { case: "market", value: {} },
            }),
        ]);

        const [oco, pegged, proceeds] = await collect(
            service.watchRun({ runId: formatPublicId("assistantRun", 1n) }),
        );

        expect(oco).toMatchObject({
            preview: {
                side: "sell",
                reservedAmount: "0.15",
                order: {
                    type: "oco",
                    takeProfit: {
                        triggerPrice: "90",
                        triggerPriceSource: "last",
                        direction: "at_or_above",
                        limitPrice: undefined,
                    },
                    stopLoss: {
                        triggerPrice: "48",
                        triggerPriceSource: "index",
                        direction: "at_or_below",
                        limitPrice: "47.5",
                    },
                    reservedAsset: "SOL",
                },
            },
        });
        expect(pegged).toMatchObject({
            preview: {
                order: {
                    type: "pegged_limit",
                    reference: "best_bid",
                    offsetIncrements: -2,
                    tickSize: "0.01",
                    currentPrice: "75939.37",
                    boundPrice: "76000",
                    timeInForce: "gtd",
                    expireAt: 60_000,
                    postOnly: true,
                },
            },
        });
        expect(proceeds).toMatchObject({
            preview: {
                side: "sell",
                quantity: undefined,
                quoteAmount: undefined,
                quoteProceeds: "500",
                estimatedValue: "500",
                order: { type: "market" },
            },
        });
    });

    it("reads an approval that cancels several triggers together", async () => {
        const trigger = (triggerId: bigint) => ({
            triggerId,
            symbolId: 1,
            symbol: "SOL-USDT",
            side: Side.SELL,
            quantity: "1",
            triggerPrice: "140",
        });
        const { service } = streamingService([
            {
                seq: 1n,
                event: {
                    case: "approvalRequested",
                    value: {
                        approvalId: 11n,
                        accountId: 42n,
                        preview: {
                            case: "cancelTriggers",
                            value: { triggers: [trigger(5n), trigger(6n)] },
                        },
                    },
                },
            },
        ]);

        const [event] = await collect(
            service.watchRun({ runId: formatPublicId("assistantRun", 1n) }),
        );

        expect(event).toMatchObject({
            type: "approval_requested",
            preview: {
                type: "cancel_triggers",
                triggers: [
                    { triggerId: formatPublicId("trigger", 5n), side: "sell", triggerPrice: "140" },
                    { triggerId: formatPublicId("trigger", 6n), symbol: "SOL-USDT" },
                ],
            },
        });
    });

    it("streams typed events from afterSeq and skips unknown cases", async () => {
        const { requests, service } = streamingService([
            { seq: 3n, createdAt: ts(1), event: { case: "textDelta", value: { text: "Hi" } } },
            {
                seq: 4n,
                event: {
                    case: "toolStarted",
                    value: { toolCallId: "t1", name: "get_candles", input: { symbol: "SOL" } },
                },
            },
            {
                seq: 5n,
                event: {
                    case: "approvalRequested",
                    value: {
                        approvalId: 11n,
                        summary: "Buy 1 SOL at 150",
                        accountId: 42n,
                        parameters: [{ label: "Price", value: "150 USDT" }],
                        preview: {
                            case: "orderPreview",
                            value: {
                                symbolId: 1,
                                symbol: "SOL-USDT",
                                baseAsset: "SOL",
                                quoteAsset: "USDT",
                                side: Side.BUY,
                                quantity: "1",
                                kind: {
                                    case: "limit",
                                    value: {
                                        price: "150",
                                        timeInForce: TimeInForce.GTC,
                                        postOnly: true,
                                    },
                                },
                            },
                        },
                    },
                },
            },
            {
                seq: 6n,
                event: {
                    case: "view",
                    value: {
                        kind: {
                            case: "priceAlert",
                            value: {
                                alertId: 9n,
                                symbolId: 1,
                                direction: Alerts.AlertDirection.ABOVE,
                                priceSource: Alerts.AlertPriceSource.LAST_PRICE,
                                priceTicks: 150_500_000_000n,
                                status: Alerts.AlertStatus.ACTIVE,
                                channels: [Alerts.AlertChannel.IN_APP],
                                revision: 1n,
                            },
                        },
                    },
                },
            },
            // Formatting needs the catalog, which does not know this market: skipped, not fatal.
            {
                seq: 7n,
                event: {
                    case: "view",
                    value: {
                        kind: {
                            case: "ordersTable",
                            value: { orders: [{ orderId: 1n, symbolId: 99 }], accountId: 42n },
                        },
                    },
                },
            },
            { seq: 8n, event: { case: undefined } },
            {
                seq: 9n,
                event: {
                    case: "runCompleted",
                    value: { usage: { inputTokens: 10n, outputTokens: 5n, cachedInputTokens: 2n } },
                },
            },
        ]);

        const events = await collect(
            service.watchRun({ runId: formatPublicId("assistantRun", 1n), afterSeq: 2 }),
        );

        expect(requests[0]).toMatchObject({ runId: 1n, afterSeq: 2n });
        expect(scales.ready).toHaveBeenCalled();
        expect(events).toEqual([
            { seq: 3, createdAt: 1000, type: "text_delta", text: "Hi" },
            {
                seq: 4,
                createdAt: undefined,
                type: "tool_started",
                toolCallId: "t1",
                name: "get_candles",
                input: { symbol: "SOL" },
            },
            {
                seq: 5,
                createdAt: undefined,
                type: "approval_requested",
                approvalId: formatPublicId("approval", 11n),
                summary: "Buy 1 SOL at 150",
                expiresAt: undefined,
                parameters: [{ label: "Price", value: "150 USDT" }],
                accountId: formatPublicId("account", 42n),
                preview: {
                    type: "order",
                    symbolId: 1,
                    symbol: "SOL-USDT",
                    baseAsset: "SOL",
                    quoteAsset: "USDT",
                    side: "buy",
                    quantity: "1",
                    quoteAmount: undefined,
                    quoteProceeds: undefined,
                    estimatedValue: undefined,
                    reservedAmount: undefined,
                    referencePrice: undefined,
                    order: {
                        type: "limit",
                        price: "150",
                        timeInForce: "gtc",
                        expireAt: undefined,
                        postOnly: true,
                        attached: undefined,
                    },
                    relativePrices: [],
                },
            },
            {
                seq: 6,
                createdAt: undefined,
                type: "view",
                view: {
                    type: "price_alert",
                    alert: expect.objectContaining({
                        alertId: formatPublicId("priceAlert", 9n),
                        price: "150.5",
                        direction: "above",
                        channels: ["in_app"],
                    }),
                },
            },
            { seq: 7, createdAt: undefined, type: "view", view: { type: "unspecified" } },
            { seq: 8, createdAt: undefined, type: "unspecified" },
            {
                seq: 9,
                createdAt: undefined,
                type: "run_completed",
                usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 2 },
            },
        ]);
    });

    it("maps an error raised mid-stream after the events already received", async () => {
        const { service } = streamingService(
            [{ seq: 1n, event: { case: "textDelta", value: { text: "a" } } }],
            new ConnectError("maintenance", Code.Unavailable),
        );

        const received: AssistantRunEvent[] = [];
        await expect(async () => {
            for await (const event of service.watchRun({
                runId: formatPublicId("assistantRun", 1n),
            })) {
                received.push(event);
            }
        }).rejects.toBeInstanceOf(ServiceUnavailableError);
        expect(received.map((e) => e.seq)).toEqual([1]);
    });

    it("sends uiTools with clientSessionId and assistantMayOpen, submits UI tool results, and decodes message choices", async () => {
        const { transport, service } = serviceWith({ runId: 7n, conversationId: 8n });
        await service.sendMessage({
            text: "open orders",
            idempotencyKey: "key-ui-1",
            destinations: [
                {
                    id: "page-orders",
                    title: "Orders",
                    assistantMayOpen: true,
                },
            ],
            uiTools: ["open_destination", "snapshot", "query", "act"],
            clientSessionId: "session-tab-0001",
        });

        expect(transport.lastCall()?.message).toEqual({
            text: "open orders",
            idempotencyKey: "key-ui-1",
            destinations: [
                {
                    id: "page-orders",
                    title: "Orders",
                    description: "",
                    assistantMayOpen: true,
                },
            ],
            uiTools: [
                Proto.UiTool.UI_OPEN_DESTINATION,
                Proto.UiTool.UI_SNAPSHOT,
                Proto.UiTool.UI_QUERY,
                Proto.UiTool.UI_ACT,
            ],
            clientSessionId: "session-tab-0001",
        });

        await expect(
            service.sendMessage({
                text: "missing session",
                idempotencyKey: "key-ui-2",
                uiTools: ["snapshot"],
            }),
        ).rejects.toBeInstanceOf(ValidationError);

        await expect(
            service.sendMessage({
                text: "bad session",
                idempotencyKey: "key-ui-3",
                uiTools: ["snapshot"],
                clientSessionId: "bad session!",
            }),
        ).rejects.toBeInstanceOf(ValidationError);

        const submit = serviceWith({});
        await submit.service.submitUiToolResult({
            runId: formatPublicId("assistantRun", 7n),
            toolCallId: "tc-1",
            clientSessionId: "session-tab-0001",
            outcome: "done",
            result: { opened: true, rows: 3 },
            page: { destinationId: "page-orders", route: "/orders", title: "Orders" },
        });
        expect(submit.transport.lastCall()?.method.localName).toBe("submitUiToolResult");
        expect(submit.transport.lastCall()?.message).toEqual({
            runId: 7n,
            toolCallId: "tc-1",
            clientSessionId: "session-tab-0001",
            outcome: Proto.UiToolStatus.TOOL_DONE,
            result: { opened: true, rows: 3 },
            page: { destinationId: "page-orders", route: "/orders", title: "Orders" },
        });

        const messages = serviceWith(
            create(Proto.ListMessagesResponseSchema, {
                messages: [
                    {
                        messageId: 1n,
                        runId: 7n,
                        role: Proto.MessageRole.ASSISTANT,
                        text: "Pick a side",
                        choices: {
                            toolCallId: "tc-choices",
                            options: [{ label: "Buy" }, { label: "Sell" }],
                            allowOther: true,
                            multiSelect: false,
                        },
                    },
                ],
                nextPageToken: "",
            }),
        );
        await expect(
            messages.service.listMessages({ conversationId: formatPublicId("conversation", 8n) }),
        ).resolves.toMatchObject({
            messages: [
                {
                    choices: {
                        toolCallId: "tc-choices",
                        options: [{ label: "Buy" }, { label: "Sell" }],
                        allowOther: true,
                        multiSelect: false,
                    },
                },
            ],
        });
    });

    it("reads a balances table's side and total value", async () => {
        const table = (seq: bigint, value: { side?: Proto.BalanceSide; totalValue?: string }) => ({
            seq,
            event: {
                case: "view" as const,
                value: {
                    kind: { case: "balancesTable" as const, value: { accountId: 42n, ...value } },
                },
            },
        });
        const { service } = streamingService([
            table(1n, { side: Proto.BalanceSide.FUNDING, totalValue: "5" }),
            table(2n, { side: Proto.BalanceSide.TRADING, totalValue: "0.0042" }),
            table(3n, {}),
        ]);

        const events = await collect(
            service.watchRun({ runId: formatPublicId("assistantRun", 1n) }),
        );
        const accountId = formatPublicId("account", 42n);
        expect(events.map((event) => (event.type === "view" ? event.view : event))).toEqual([
            {
                type: "balances_table",
                balances: [],
                accountId,
                side: "funding",
                totalValue: "5",
            },
            {
                type: "balances_table",
                balances: [],
                accountId,
                side: "trading",
                totalValue: "0.0042",
            },
            {
                type: "balances_table",
                balances: [],
                accountId,
                side: "unspecified",
                totalValue: undefined,
            },
        ]);
    });

    it("reads POV, iceberg, market slippage, attached exits, cancel-orders triggers, order-change attached, swap TWAP, UI tool events, and choices_offered", async () => {
        const approval = (
            seq: bigint,
            preview: MessageInitShape<typeof Proto.ApprovalRequestedSchema>["preview"],
        ) => ({
            seq,
            event: {
                case: "approvalRequested" as const,
                value: {
                    approvalId: seq,
                    accountId: 42n,
                    preview,
                },
            },
        });

        const { service } = streamingService([
            approval(1n, {
                case: "orderPreview",
                value: {
                    side: Side.BUY,
                    quantity: "10",
                    kind: {
                        case: "pov",
                        value: {
                            limitPrice: "155",
                            participationRateBps: 500,
                            durationMs: 3_600_000n,
                        },
                    },
                },
            }),
            approval(2n, {
                case: "orderPreview",
                value: {
                    side: Side.BUY,
                    quantity: "5",
                    kind: {
                        case: "limit",
                        value: {
                            price: "150",
                            timeInForce: TimeInForce.GTC,
                            displayQuantity: "1",
                            attached: {
                                takeProfit: {
                                    triggerPrice: "180",
                                    triggerPriceSource: TriggerPriceSource.MARK_PRICE,
                                },
                                trailingStop: {
                                    trailingDistance: { case: "distanceBps", value: 500 },
                                    triggerPriceSource: TriggerPriceSource.INDEX_PRICE,
                                    maxSlippageBps: 50,
                                    maxSlippage: "0.5",
                                },
                            },
                        },
                    },
                },
            }),
            approval(3n, {
                case: "orderPreview",
                value: {
                    side: Side.BUY,
                    quoteAmount: "100",
                    kind: {
                        case: "market",
                        value: { maxSlippage: "1.25" },
                    },
                },
            }),
            approval(4n, {
                case: "cancelOrders",
                value: {
                    orders: [{ orderId: 10n, symbol: "SOL-USDT", clientOrderId: "c-1" }],
                    triggers: [
                        {
                            triggerId: 20n,
                            symbolId: 1,
                            symbol: "SOL-USDT",
                            side: Side.SELL,
                            quantity: "1",
                            triggerPrice: "140",
                        },
                    ],
                },
            }),
            approval(5n, {
                case: "orderChange",
                value: {
                    symbolId: 1,
                    symbol: "SOL-USDT",
                    orders: [
                        {
                            orderId: 10n,
                            side: Side.BUY,
                            attached: {
                                stopLoss: {
                                    triggerPrice: "140",
                                    triggerPriceSource: TriggerPriceSource.LAST_PRICE,
                                },
                            },
                            newAttached: {
                                stopLoss: {
                                    triggerPrice: "142",
                                    triggerPriceSource: TriggerPriceSource.MARK_PRICE,
                                },
                            },
                            changesAttached: true,
                        },
                    ],
                    behavior: ModifyBehavior.AMEND_ONLY,
                },
            }),
            approval(6n, {
                case: "swap",
                value: {
                    sourceAsset: "USDT",
                    destinationAsset: "SOL",
                    amount: "500",
                    twap: {
                        durationMs: 300_000n,
                        sliceIntervalMs: 60_000n,
                        sliceCount: 5,
                        jitterEnabled: true,
                    },
                },
            }),
            {
                seq: 7n,
                event: {
                    case: "uiToolRequested",
                    value: {
                        toolCallId: "tc-act",
                        clientSessionId: "sess-1",
                        expiresAt: ts(120),
                        request: {
                            case: "act",
                            value: {
                                steps: [
                                    {
                                        ref: "amount-input",
                                        action: "fill",
                                        args: create(ListValueSchema, {
                                            values: [
                                                { kind: { case: "stringValue", value: "100" } },
                                                { kind: { case: "boolValue", value: true } },
                                            ],
                                        }),
                                    },
                                ],
                            },
                        },
                    },
                },
            },
            {
                seq: 8n,
                event: {
                    case: "uiToolResolved",
                    value: {
                        toolCallId: "tc-act",
                        status: Proto.UiToolStatus.TOOL_DONE,
                    },
                },
            },
            {
                seq: 9n,
                event: {
                    case: "choicesOffered",
                    value: {
                        toolCallId: "tc-ch-1",
                        options: [{ label: "Yes" }, { label: "No" }],
                        allowOther: false,
                        multiSelect: true,
                    },
                },
            },
        ]);

        const events = await collect(
            service.watchRun({ runId: formatPublicId("assistantRun", 1n) }),
        );

        expect(events[0]).toMatchObject({
            preview: {
                order: {
                    type: "pov",
                    limitPrice: "155",
                    participationRateBps: 500,
                    durationMs: 3_600_000,
                },
            },
        });
        expect(events[1]).toMatchObject({
            preview: {
                order: {
                    type: "limit",
                    displayQuantity: "1",
                    attached: {
                        takeProfit: { triggerPrice: "180", triggerPriceSource: "mark" },
                        trailingStop: {
                            trailingDistance: { kind: "bps", bps: 500 },
                            triggerPriceSource: "index",
                            maxSlippageBps: 50,
                            maxSlippage: "0.5",
                        },
                    },
                },
            },
        });
        expect(events[2]).toMatchObject({
            preview: {
                order: { type: "market", maxSlippage: "1.25" },
            },
        });
        expect(events[3]).toMatchObject({
            preview: {
                type: "cancel_orders",
                orders: [{ orderId: formatPublicId("order", 10n), clientOrderId: "c-1" }],
                triggers: [
                    {
                        triggerId: formatPublicId("trigger", 20n),
                        side: "sell",
                        triggerPrice: "140",
                    },
                ],
            },
        });
        expect(events[4]).toMatchObject({
            preview: {
                type: "order_change",
                orders: [
                    {
                        orderId: formatPublicId("order", 10n),
                        attached: { stopLoss: { triggerPrice: "140", triggerPriceSource: "last" } },
                        newAttached: {
                            stopLoss: { triggerPrice: "142", triggerPriceSource: "mark" },
                        },
                        changesAttached: true,
                    },
                ],
                behavior: "amend_only",
            },
        });
        expect(events[5]).toMatchObject({
            preview: {
                type: "swap",
                twap: {
                    durationMs: 300_000,
                    sliceIntervalMs: 60_000,
                    sliceCount: 5,
                    jitterEnabled: true,
                },
            },
        });
        expect(events[6]).toEqual({
            seq: 7,
            createdAt: undefined,
            type: "ui_tool_requested",
            toolCallId: "tc-act",
            clientSessionId: "sess-1",
            expiresAt: 120_000,
            request: {
                type: "act",
                steps: [{ ref: "amount-input", action: "fill", args: ["100", true] }],
            },
        });
        expect(events[7]).toEqual({
            seq: 8,
            createdAt: undefined,
            type: "ui_tool_resolved",
            toolCallId: "tc-act",
            status: "done",
        });
        expect(events[8]).toEqual({
            seq: 9,
            createdAt: undefined,
            type: "choices_offered",
            toolCallId: "tc-ch-1",
            options: [{ label: "Yes" }, { label: "No" }],
            allowOther: false,
            multiSelect: true,
        });
    });
});
