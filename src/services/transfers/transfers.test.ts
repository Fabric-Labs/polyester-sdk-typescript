import { afterEach, describe, expect, it, vi } from "vitest";
import { create, fromBinary, fromJson, toBinary, toJson } from "@bufbuild/protobuf";
import * as Proto from "../../gen/ledger/read/v1/ledger_read_pb.js";
import { U128Schema } from "../../gen/polyester/type/v1/u128_pb.js";
import { realtimeClientStub, unaryTransport } from "../../testing/service-harness.js";
import { formatDecimalPublicId, formatPublicId } from "../../utils/public-id.js";
import type { SubaccountResolver } from "../subaccount-resolver.js";
import { TransfersService } from "./transfers.js";

const onePointFiveE18 = 1_500_000_000_000_000_000n;
const twoPointFiveE18 = 2_500_000_000_000_000_000n;

function transferRow(overrides: Partial<Proto.TransferRow> = {}): Proto.TransferRow {
    return {
        assetId: 1,
        amountE18: { hi: 0n, lo: onePointFiveE18 },
        balanceAfterE18: { hi: 0n, lo: twoPointFiveE18 },
        isDebit: false,
        transferCode: 1030,
        accountCode: 301,
        tsUs: 1_781_190_257_836_112n,
        linkId: 22n,
        flowId: " flow-1 ",
        transferId: "340282366920938463463374607431768211455",
        source: {
            kind: Proto.TransferSideKind.FUNDING_ACCOUNT,
            accountId: 11n,
            address: "0x1111111111111111111111111111111111111111",
        },
        destination: {
            kind: Proto.TransferSideKind.EXTERNAL_ADDRESS,
            address: "0x2222222222222222222222222222222222222222",
            chainId: 8453,
        },
        ...overrides,
    } as Proto.TransferRow;
}

describe("TransfersService", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("normalizes list inputs, resolver defaults, signals, and converts decimal amounts", async () => {
        const controller = new AbortController();
        const resolver: SubaccountResolver = {
            getDefaultSubaccountId: () => formatPublicId("account", 11n),
        };
        const transport = unaryTransport({
            transfers: [transferRow()],
            nextPageToken: "42",
        });
        const service = new TransfersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            resolver,
        );

        await expect(
            service.list(
                {
                    ledger: 1,
                    limit: 25,
                    reversed: true,
                    timestampMin: 1_700_000_000_123,
                    timestampMax: 1_700_000_001_123,
                    transferCode: "internal_transfer",
                    pageToken: "cursor-1",
                },
                { signal: controller.signal },
            ),
        ).resolves.toEqual({
            transfers: [
                {
                    transferId: formatDecimalPublicId(
                        "transfer",
                        "340282366920938463463374607431768211455",
                    ),
                    assetId: 1,
                    amount: "1.5",
                    type: "internal_transfer",
                    accountCode: "trading",
                    timestamp: 1_781_190_257_836,
                    tsNs: "0",
                    balanceAfter: "2.5",
                    isDebit: false,
                    linkId: "22",
                    flowId: "flow-1",
                    source: {
                        kind: "funding_account",
                        accountId: formatPublicId("account", 11n),
                        address: "0x1111111111111111111111111111111111111111",
                    },
                    destination: {
                        kind: "external_address",
                        accountId: undefined,
                        address: "0x2222222222222222222222222222222222222222",
                        chainId: 8453,
                    },
                },
            ],
            nextPageToken: "42",
        });

        const captured = transport.lastCall();
        expect(captured?.method.localName).toBe("listTransfers");
        expect(captured).toMatchObject({
            signal: controller.signal,
            message: {
                subaccountId: 11n,
                ledger: 1,
                limit: 25,
                reversed: true,
                tsMinUs: 1_700_000_000_123_000n,
                tsMaxUs: 1_700_000_001_123_999n,
                transferCode: 1030,
                pageToken: "cursor-1",
            },
        });
    });

    it("keeps an omitted upper time bound distinct from an explicit zero on both wire formats", async () => {
        const transport = unaryTransport({ transfers: [], nextPageToken: "" });
        const service = new TransfersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
        );

        const sent = async (input: Parameters<TransfersService["list"]>[0]) => {
            await service.list(input);
            const message = create(
                Proto.ListTransfersRequestSchema,
                transport.lastCall()?.message as Proto.ListTransfersRequest,
            );
            const binary = fromBinary(
                Proto.ListTransfersRequestSchema,
                toBinary(Proto.ListTransfersRequestSchema, message),
            );
            const json = toJson(Proto.ListTransfersRequestSchema, message);
            return {
                binary: binary.tsMaxUs,
                json: fromJson(Proto.ListTransfersRequestSchema, json).tsMaxUs,
                jsonHasKey: typeof json === "object" && json !== null && "tsMaxUs" in json,
            };
        };

        await expect(sent({})).resolves.toEqual({
            binary: undefined,
            json: undefined,
            jsonHasKey: false,
        });
        await expect(sent({ timestampMax: 0 })).resolves.toEqual({
            binary: 999n,
            json: 999n,
            jsonHasKey: true,
        });
        await expect(sent({ timestampMaxUs: 0n })).resolves.toEqual({
            binary: 0n,
            json: 0n,
            jsonHasKey: true,
        });
        await expect(sent({ timestampMaxUs: 1_700_000_001_123_456n })).resolves.toEqual({
            binary: 1_700_000_001_123_456n,
            json: 1_700_000_001_123_456n,
            jsonHasKey: true,
        });
    });

    it("lists transfers when input is omitted or undefined and validates null", async () => {
        const transport = unaryTransport({
            transfers: [],
            nextPageToken: "",
        });
        const service = new TransfersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
        );
        const expected = { transfers: [], nextPageToken: "" };

        await expect(service.list()).resolves.toEqual(expected);
        await expect(service.list(undefined)).resolves.toEqual(expected);
        await expect(service.list(null as never)).rejects.toThrow(
            "Account-scoped input must be an object when provided.",
        );
        expect(transport.lastCall()?.method.localName).toBe("listTransfers");
    });

    it("returns empty nextPageToken when the backend has no further page", async () => {
        const transport = unaryTransport({
            transfers: [],
            nextPageToken: "",
        });
        const service = new TransfersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
        );

        await expect(service.list({})).resolves.toEqual({
            transfers: [],
            nextPageToken: "",
        });
    });

    it("preserves balanceAfter when the backend reports zero", async () => {
        const transport = unaryTransport({
            transfers: [transferRow({ balanceAfterE18: create(U128Schema) })],
            nextPageToken: "",
        });
        const service = new TransfersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
        );

        const { transfers } = await service.list({});

        expect(transfers[0]?.balanceAfter).toBe("0");
    });

    it("omits balanceAfter when the backend does not provide it", async () => {
        const transport = unaryTransport({
            transfers: [transferRow({ balanceAfterE18: undefined })],
            nextPageToken: "",
        });
        const service = new TransfersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
        );

        const { transfers } = await service.list({});

        expect(transfers[0]?.balanceAfter).toBeUndefined();
    });

    it("preserves unknown asset ids using the catalog fallback path", async () => {
        const transport = unaryTransport({
            transfers: [transferRow({ assetId: 404 })],
            nextPageToken: "",
        });
        const service = new TransfersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
        );

        await expect(service.list({})).resolves.toMatchObject({
            transfers: [{ assetId: 404, amount: "1.5" }],
            nextPageToken: "",
        });
    });

    it("preserves every transfer and exposes unspecified display-side metadata", async () => {
        const incompleteSideTransfer = transferRow({
            linkId: 23n,
            source: create(Proto.TransferSideSchema),
        });
        const transport = unaryTransport({
            transfers: [transferRow(), incompleteSideTransfer],
            nextPageToken: "",
        });
        const service = new TransfersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
        );

        const { transfers } = await service.list({});

        expect(transfers).toHaveLength(2);
        expect(transfers[1]).toMatchObject({
            assetId: 1,
            amount: "1.5",
            type: "internal_transfer",
            accountCode: "trading",
            timestamp: 1_781_190_257_836,
            isDebit: false,
            linkId: "23",
            source: {
                kind: "unspecified",
                address: "",
            },
            destination: {
                kind: "external_address",
                address: "0x2222222222222222222222222222222222222222",
            },
        });
    });

    it("rejects malformed backend transfers", async () => {
        const transport = unaryTransport({
            transfers: [transferRow({ tsUs: undefined })],
            nextPageToken: "",
        });
        const service = new TransfersService(
            { authApi: transport.transport },
            realtimeClientStub().realtime,
            undefined,
        );

        await expect(service.list({})).rejects.toThrow();
    });

    it("uses private transfer channels and delivers publications without catalog readiness", () => {
        const realtime = realtimeClientStub();
        const service = new TransfersService(
            { authApi: unaryTransport({}).transport },
            realtime.realtime,
            undefined,
        );
        const onEvent = vi.fn();
        const onOpen = vi.fn();
        const onClose = vi.fn();
        const onError = vi.fn();

        const accountId = formatPublicId("account", 1n);
        const unsubscribe = service.subscribe({
            accountId,
            onEvent,
            onOpen,
            onClose,
            onError,
        });

        expect(realtime.params?.channel).toBe(`private:ledger:transfers:${accountId}:proto`);
        expect(realtime.params?.schema).toBe(Proto.TransferRowBatchSchema);
        realtime.params?.onConnected?.();
        realtime.params?.onDisconnected?.();
        realtime.params?.onError?.({
            channel: "channel",
            type: "transport",
            error: new Error("boom"),
        });
        realtime.params?.onPublication({ events: [transferRow()] } as Proto.TransferRowBatch);

        expect(onOpen).toHaveBeenCalledTimes(1);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith({
            channel: "channel",
            type: "transport",
            error: new Error("boom"),
        });
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                transferId: formatDecimalPublicId(
                    "transfer",
                    "340282366920938463463374607431768211455",
                ),
                assetId: 1,
                amount: "1.5",
                balanceAfter: "2.5",
                timestamp: 1_781_190_257_836,
                source: expect.objectContaining({ kind: "funding_account" }),
                destination: expect.objectContaining({ kind: "external_address", chainId: 8453 }),
            }),
        );

        onEvent.mockClear();
        realtime.params?.onPublication({
            events: [transferRow({ tsUs: 1_700_000_000_123_456n })],
        } as Proto.TransferRowBatch);

        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                timestamp: 1_700_000_000_123,
            }),
        );

        unsubscribe();
        expect(realtime.unsubscribe).toHaveBeenCalledTimes(1);
    });

    it("stops the rest of a batch when the handler disconnects realtime", () => {
        const realtime = realtimeClientStub();
        const service = new TransfersService(
            { authApi: unaryTransport({}).transport },
            realtime.realtime,
            undefined,
        );
        const onEvent = vi.fn(() => realtime.params?.onDropped?.());
        service.subscribe({ accountId: formatPublicId("account", 1n), onEvent });

        realtime.params?.onPublication({
            events: [transferRow(), transferRow()],
        } as Proto.TransferRowBatch);

        expect(onEvent).toHaveBeenCalledOnce();
    });

    it("routes malformed transfer publications to the subscription onError", () => {
        const realtime = realtimeClientStub();
        const onEvent = vi.fn();
        const onError = vi.fn();
        const service = new TransfersService(
            { authApi: unaryTransport({}).transport },
            realtime.realtime,
            undefined,
        );

        const accountId = formatPublicId("account", 1n);
        service.subscribe({ accountId, onEvent, onError });

        realtime.params?.onPublication({
            events: [transferRow({ tsUs: undefined }), transferRow()],
        } as Proto.TransferRowBatch);

        // The malformed leg is reported on its own; the rest of the batch still arrives.
        expect(onEvent).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith({
            channel: `private:ledger:transfers:${accountId}:proto`,
            type: "publication_handler",
            error: expect.any(Error),
        });
    });
});
