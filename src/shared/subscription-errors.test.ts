import { expect, it, vi } from "vitest";
import { deliverBatch } from "./subscription-errors.js";

it("continues a batch even when the error observer also throws", () => {
    const seen: number[] = [];
    const onError = vi.fn(() => {
        throw new Error("observer failed");
    });
    deliverBatch(
        "test",
        [1, 2, 3],
        (event) => {
            seen.push(event);
            if (event === 1) throw new Error("bad item");
        },
        onError,
    );
    expect(seen).toEqual([1, 2, 3]);
    expect(onError).toHaveBeenCalledOnce();
});
