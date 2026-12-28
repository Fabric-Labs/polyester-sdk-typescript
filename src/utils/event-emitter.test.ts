import { describe, expect, it, vi } from "vitest";
import { EventEmitter } from "./event-emitter.js";

interface TestEvents {
    update: string;
}

describe("EventEmitter", () => {
    it("isolates listener errors and continues notifying later listeners", () => {
        const emitter = new EventEmitter<TestEvents>();
        const laterListener = vi.fn();

        emitter.on("update", () => {
            throw new Error("listener failed");
        });
        emitter.on("update", laterListener);

        expect(() => emitter.emit("update", "ready")).not.toThrow();
        expect(laterListener).toHaveBeenCalledOnce();
        expect(laterListener).toHaveBeenCalledWith("ready");
    });

    it("defers listeners re-armed during an emission until the next event", () => {
        const emitter = new EventEmitter<TestEvents>();
        const listener = vi.fn(() => {
            emitter.once("update", listener);
        });
        emitter.once("update", listener);

        emitter.emit("update", "first");
        expect(listener).toHaveBeenCalledOnce();

        emitter.emit("update", "second");
        expect(listener).toHaveBeenCalledTimes(2);
    });
    it("runs a once() listener at most once when a listener emits the same event", () => {
        const emitter = new EventEmitter<TestEvents>();
        emitter.on("update", (value) => {
            if (value === "outer") emitter.emit("update", "nested");
        });
        const onceListener = vi.fn();
        emitter.once("update", onceListener);

        emitter.emit("update", "outer");

        expect(onceListener).toHaveBeenCalledOnce();
        expect(onceListener).toHaveBeenCalledWith("nested");
    });

    it("skips listeners removed by an earlier listener in the same emission", () => {
        const emitter = new EventEmitter<TestEvents>();
        const removed = vi.fn();
        const cleared = vi.fn();
        let unsubscribe = () => {};
        emitter.on("update", () => unsubscribe());
        unsubscribe = emitter.on("update", removed);
        emitter.emit("update", "first");
        expect(removed).not.toHaveBeenCalled();

        emitter.on("update", () => emitter.removeAllListeners());
        emitter.on("update", cleared);
        emitter.emit("update", "second");
        expect(cleared).not.toHaveBeenCalled();
    });

    it("removes a once() listener when off() is called with its registered callback", () => {
        const emitter = new EventEmitter<TestEvents>();
        const callback = vi.fn();

        emitter.once("update", callback);
        emitter.off("update", callback);
        emitter.emit("update", "after-off");

        expect(callback).not.toHaveBeenCalled();

        // Removing a callback registered with both on() and once() removes both.
        emitter.on("update", callback);
        emitter.once("update", callback);
        emitter.off("update", callback);
        emitter.emit("update", "after-both-off");

        expect(callback).not.toHaveBeenCalled();
    });
});
