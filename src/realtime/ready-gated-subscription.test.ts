import { create } from "@bufbuild/protobuf";
import { describe, expect, it, vi } from "vitest";
import { CatalogNotReadyError } from "../catalogs/types.js";
import * as Proto from "../gen/orders/v1/orders_read_pb.js";
import { realtimeClientStub } from "../testing/service-harness.js";
import { connectReadyGatedProtoChannel } from "./ready-gated-subscription.js";

function deferred() {
    let resolve: (() => void) | undefined;
    let reject: ((error: unknown) => void) | undefined;
    const promise = new Promise<void>((nextResolve, nextReject) => {
        resolve = nextResolve;
        reject = nextReject;
    });
    return { promise, resolve, reject };
}

describe("connectReadyGatedProtoChannel", () => {
    it("visibly closes the subscription when the readiness queue overflows", async () => {
        const readiness = deferred();
        const realtime = realtimeClientStub();
        const onPublication = vi.fn();
        const onDisconnected = vi.fn();
        const onError = vi.fn();

        connectReadyGatedProtoChannel(realtime.realtime, {
            channel: "private:spot:orders:account-1:proto",
            schema: Proto.OrderSchema,
            ready: () => readiness.promise,
            onPublication,
            onDisconnected,
            onError,
        });

        const publication = create(Proto.OrderSchema);
        for (let index = 0; index < 1_025; index++) {
            realtime.params?.onPublication(publication);
        }

        expect(onError).toHaveBeenCalledOnce();
        expect(onError.mock.calls[0]?.[0]).toMatchObject({
            channel: "private:spot:orders:account-1:proto",
            type: "publication_handler",
            error: expect.any(CatalogNotReadyError),
        });
        expect(realtime.unsubscribe).toHaveBeenCalledOnce();
        expect(onDisconnected).toHaveBeenCalledOnce();
        expect(onPublication).not.toHaveBeenCalled();

        readiness.resolve?.();
        await new Promise((resolve) => setTimeout(resolve, 0));
        realtime.params?.onPublication(publication);

        expect(onDisconnected).toHaveBeenCalledOnce();
        expect(onPublication).not.toHaveBeenCalled();
    });

    it("terminates on readiness rejection and clears pending publications", async () => {
        const readiness = deferred();
        const realtime = realtimeClientStub();
        const onPublication = vi.fn();
        const onDisconnected = vi.fn();
        const onError = vi.fn();

        connectReadyGatedProtoChannel(realtime.realtime, {
            channel: "private:spot:orders:account-1:proto",
            schema: Proto.OrderSchema,
            ready: () => readiness.promise,
            onPublication,
            onDisconnected,
            onError,
        });
        realtime.params?.onPublication(create(Proto.OrderSchema));

        readiness.reject?.(new Error("catalog unavailable"));
        await readiness.promise.catch(() => undefined);
        for (let index = 0; index < 3; index++) await Promise.resolve();

        expect(onError).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "publication_handler",
                error: expect.objectContaining({ message: "catalog unavailable" }),
            }),
        );
        expect(realtime.unsubscribe).toHaveBeenCalledOnce();
        expect(onDisconnected).toHaveBeenCalledOnce();
        expect(onPublication).not.toHaveBeenCalled();
    });

    it("does not deliver queued publications after caller unsubscribe", async () => {
        const readiness = deferred();
        const realtime = realtimeClientStub();
        const onPublication = vi.fn();
        const unsubscribe = connectReadyGatedProtoChannel(realtime.realtime, {
            channel: "private:spot:orders:account-1:proto",
            schema: Proto.OrderSchema,
            ready: () => readiness.promise,
            onPublication,
        });
        realtime.params?.onPublication(create(Proto.OrderSchema));

        unsubscribe();
        readiness.resolve?.();
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(realtime.unsubscribe).toHaveBeenCalledOnce();
        expect(onPublication).not.toHaveBeenCalled();
    });

    it("reports throwing onConnected and onDisconnected with their own handler types", async () => {
        const readiness = deferred();
        const realtime = realtimeClientStub();
        const onError = vi.fn();

        connectReadyGatedProtoChannel(realtime.realtime, {
            channel: "public:spot:market:trades:2:proto",
            schema: Proto.OrderSchema,
            ready: () => readiness.promise,
            onPublication: () => {
                throw new Error("pub boom");
            },
            onConnected: () => {
                throw new Error("open boom");
            },
            onDisconnected: () => {
                throw new Error("close boom");
            },
            onError,
        });

        // Queued before readiness resolves.
        realtime.params?.onConnected?.();
        realtime.params?.onPublication(create(Proto.OrderSchema));
        realtime.params?.onDisconnected?.();

        readiness.resolve?.();
        await new Promise((resolve) => setTimeout(resolve, 0));

        // Direct after readiness has resolved.
        realtime.params?.onConnected?.();
        realtime.params?.onDisconnected?.();

        expect(onError.mock.calls.map(([ctx]) => [ctx.type, ctx.error.message])).toEqual([
            ["subscribed_handler", "open boom"],
            ["publication_handler", "pub boom"],
            ["unsubscribed_handler", "close boom"],
            ["subscribed_handler", "open boom"],
            ["unsubscribed_handler", "close boom"],
        ]);
    });
});

it.each(["drop", "unsubscribe"])("stops a ready-gate flush on %s", async (mode) => {
    const realtime = realtimeClientStub();
    const ready = deferred();
    const onPublication = vi.fn(() => stop());
    const stop = connectReadyGatedProtoChannel(realtime.realtime, {
        channel: "test",
        schema: Proto.OrderSchema,
        ready: () => ready.promise,
        onPublication,
    });
    realtime.params?.onPublication(create(Proto.OrderSchema));
    realtime.params?.onPublication(create(Proto.OrderSchema));
    if (mode === "drop") realtime.params?.onDropped?.();
    ready.resolve?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onPublication).toHaveBeenCalledTimes(mode === "drop" ? 0 : 1);
});
