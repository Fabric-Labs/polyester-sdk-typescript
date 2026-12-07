import * as ProtoRead from "../../gen/chain/lifecycle/v1/lifecycle_read_pb.js";
import * as ProtoTypes from "../../gen/chain/lifecycle/v1/types_pb.js";
import { realtimeClientStub, unaryTransport } from "../../testing/service-harness.js";
import { ValidationError } from "../../shared/errors.js";
import { formatPublicId } from "../../utils/public-id.js";
import { describe, expect, it, vi } from "vitest";
import { LifecycleService } from "./lifecycle.js";

const txHash = "0x1111111111111111111111111111111111111111111111111111111111111111";

function flowSummary() {
    return {
        smartAccountAddress: "0x3333333333333333333333333333333333333333",
        flowId: "flow-1",
        flowKind: ProtoTypes.FlowKind.KIND_DEPOSIT,
        currentStep: ProtoRead.FlowStep.SOURCE,
        polyesterChainId: 1,
        sourceTxHash: txHash,
        sourceAddress: "0x1111111111111111111111111111111111111111",
        destinationAddress: "0x2222222222222222222222222222222222222222",
        sourceDomain: ProtoTypes.FlowDomain.DOMAIN_EXTERNAL_CHAIN,
        destinationDomain: ProtoTypes.FlowDomain.DOMAIN_FUNDING,
        latestTxRef: txHash,
        latestLifecycleSource: ProtoTypes.LifecycleSource.SOURCE_RELAYER,
        lifecycleReason: 0,
        startedAtUnixMs: 1n,
        updatedAtUnixMs: 2n,
        terminalAtUnixMs: 0n,
        lastActivityAtUnixMs: 2n,
        isOpen: true,
        isTerminal: false,
        currentStepSequence: 0,
        estimatedCompletionUnixMs: 3n,
    };
}

function flowDetail() {
    return {
        summary: flowSummary(),
        observedSteps: [],
        fromLiveState: true,
    };
}

describe("LifecycleService", () => {
    it("normalizes list/get/list-by-tx requests and parses empty result sets", async () => {
        const responses = [
            { flows: [], nextPageToken: "next" },
            { flow: flowDetail() },
            { txHash, matches: [], nextPageToken: "" },
        ];
        const transport = unaryTransport((_call, index) => responses[index] ?? {});
        const realtime = realtimeClientStub();
        const service = new LifecycleService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtime.realtime,
        );
        const signal = new AbortController().signal;

        await expect(
            service.listFlows(
                {
                    limit: 25,
                    sort: "oldest",
                    flowKinds: ["deposit"],
                    flowStates: ["completed"],
                    scope: "open",
                    accountSelector: {
                        kind: "smartAccountAddress",
                        smartAccountAddress: "0x3333333333333333333333333333333333333333",
                    },
                    pageToken: "cursor",
                    orderBy: "started_at",
                },
                { signal },
            ),
        ).resolves.toEqual({ flows: [], nextPageToken: "next" });
        await expect(service.getFlow({ flowId: " flow-1 " })).resolves.toMatchObject({
            flow: {
                summary: {
                    flowId: "flow-1",
                    flowKind: "deposit",
                    currentStep: "source",
                    smartAccountAddress: "0x3333333333333333333333333333333333333333",
                },
                fromLiveState: true,
            },
        });
        await expect(
            service.listFlowsByTx({ txHash: ` ${txHash} `, lookupKind: "any" }),
        ).resolves.toEqual({ txHash, matches: [], nextPageToken: "" });

        expect(transport.calls[0]?.message).toMatchObject({
            limit: 25,
            sort: ProtoRead.Sort.OLDEST,
            flowKinds: [ProtoTypes.FlowKind.KIND_DEPOSIT],
            flowStates: [ProtoTypes.FlowState.STATE_COMPLETED],
            scope: ProtoRead.ListScope.LIST_OPEN_ONLY,
            accountSelector: {
                case: "smartAccountAddress",
                value: "0x3333333333333333333333333333333333333333",
            },
            pageToken: "cursor",
            orderBy: ProtoRead.ListOrderBy.ORDER_BY_STARTED_AT,
        });
        expect(transport.calls[0]?.signal).toBe(signal);
        expect(transport.calls[1]?.message).toMatchObject({ flowId: "flow-1" });
        expect(transport.calls[2]?.message).toMatchObject({
            txHash,
            lookupKind: ProtoRead.TxLookupKind.TX_ANY,
            limit: 100,
            pageToken: "",
        });
    });

    it("reads the signed-in account's flows on the auth transport with its subaccount", async () => {
        const publicApi = unaryTransport({});
        const responses = [{ flows: [flowSummary()], nextPageToken: "" }, { flow: flowDetail() }];
        const authApi = unaryTransport((_call, index) => responses[index] ?? {});
        const service = new LifecycleService(
            { publicApi: publicApi.transport, authApi: authApi.transport },
            realtimeClientStub().realtime,
            { getDefaultSubaccountId: () => formatPublicId("account", 9n) },
        );

        await expect(
            service.listAccountFlows({ participation: "recipient", flowKinds: ["transfer"] }),
        ).resolves.toMatchObject({ flows: [{ flowId: "flow-1" }], nextPageToken: "" });
        await expect(
            service.getAccountFlow({ account: "main", flowId: " flow-1 " }),
        ).resolves.toMatchObject({ flow: { summary: { flowId: "flow-1" } } });

        expect(publicApi.calls).toHaveLength(0);
        expect(authApi.calls[0]?.method.name).toBe("ListAccountFlows");
        expect(authApi.calls[0]?.message).toMatchObject({
            subaccountId: 9n,
            participation: ProtoRead.FlowParticipation.PARTICIPATION_RECIPIENT,
            flowKinds: [ProtoTypes.FlowKind.KIND_TRANSFER],
            limit: 100,
        });
        expect(authApi.calls[1]?.method.name).toBe("GetAccountFlow");
        expect(authApi.calls[1]?.message).toMatchObject({ flowId: "flow-1" });
        expect(authApi.calls[1]?.message).not.toHaveProperty("subaccountId", 9n);
    });

    it("subscribes to public and private open-flow channels and parses publications", () => {
        const transport = unaryTransport({});
        const realtime = realtimeClientStub();
        const service = new LifecycleService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtime.realtime,
        );
        const onPublic = vi.fn();
        const onPrivate = vi.fn();

        service.subscribeOpenFlows({ onEvent: onPublic });
        expect(realtime.params?.channel).toBe("public:chain:lifecycle:flows:proto");
        expect(realtime.params?.schema).toBe(ProtoRead.FlowSummaryViewSchema);
        realtime.params?.onPublication(flowSummary() as never);
        expect(onPublic).toHaveBeenCalledWith(
            expect.objectContaining({ flowId: "flow-1", flowKind: "deposit" }),
        );

        expect(() => service.subscribeOpenFlows({ accountId: "", onEvent: onPrivate })).toThrow(
            ValidationError,
        );
        expect(() => service.subscribeOpenFlows({ accountId: "2", onEvent: onPrivate })).toThrow(
            ValidationError,
        );

        const accountId = formatPublicId("account", 9n);
        service.subscribeOpenFlows({ accountId: ` ${accountId} `, onEvent: onPrivate });
        expect(realtime.params?.channel).toBe(`private:chain:lifecycle:flows:${accountId}:proto`);
        realtime.params?.onPublication(flowSummary() as never);
        expect(onPrivate).toHaveBeenCalledWith(
            expect.objectContaining({ flowId: "flow-1", currentStep: "source" }),
        );
    });

    it("subscribes to detail channels and no-ops invalid detail inputs before connecting", () => {
        const transport = unaryTransport({});
        const realtime = realtimeClientStub();
        const service = new LifecycleService(
            { publicApi: transport.transport, authApi: transport.transport },
            realtime.realtime,
        );
        const onEvent = vi.fn();

        service.subscribeFlowDetail({ flowId: " flow-1 ", onEvent });
        expect(realtime.params?.channel).toBe("public:chain:lifecycle:flow:flow-1:proto");
        expect(realtime.params?.schema).toBe(ProtoRead.FlowDetailViewSchema);
        realtime.params?.onPublication(flowDetail() as never);
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                fromLiveState: true,
                summary: expect.objectContaining({ flowId: "flow-1" }),
            }),
        );

        const unsubscribe = service.subscribeFlowDetail({ flowId: " ", onEvent: vi.fn() });
        expect(unsubscribe()).toBeUndefined();
        expect(realtime.connectProtoChannel).toHaveBeenCalledTimes(1);
    });
});
