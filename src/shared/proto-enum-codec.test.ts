import { afterEach, describe, expect, it, vi } from "vitest";
import { enumLabel, enumLabelSchema } from "./proto-enum-codec.js";
import { parse } from "./validation.js";

describe("enumLabel", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("maps known values without warning", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const mapping = { 1: "approve", 2: "reject" } as const;

        expect(enumLabel(mapping, 1)).toBe("approve");
        expect(enumLabel(mapping, 2)).toBe("reject");
        expect(warn).not.toHaveBeenCalled();
    });

    it("falls back to unspecified for 0 or undefined without warning", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const mapping = { 1: "approve" } as const;

        expect(enumLabel(mapping, 0)).toBe("unspecified");
        expect(enumLabel(mapping, undefined as unknown as number)).toBe("unspecified");
        expect(warn).not.toHaveBeenCalled();
    });

    it("warns once per (mapping, value) when an unknown nonzero enum value falls back to unspecified", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const mappingA = { 1: "approve", 2: "reject" } as const;
        const mappingB = { 1: "approve" } as const;

        expect(enumLabel(mappingA, 99)).toBe("unspecified");
        expect(enumLabel(mappingA, 99)).toBe("unspecified");
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0]?.[0]).toContain("99");

        // A different unknown value on the same mapping warns once.
        expect(enumLabel(mappingA, 100)).toBe("unspecified");
        expect(enumLabel(mappingA, 100)).toBe("unspecified");
        expect(warn).toHaveBeenCalledTimes(2);

        // The same numeric value on a different mapping warns once for that mapping.
        expect(parse(enumLabelSchema(mappingB), 99)).toBe("unspecified");
        expect(parse(enumLabelSchema(mappingB), 99)).toBe("unspecified");
        expect(warn).toHaveBeenCalledTimes(3);
    });

    it("still falls back to unspecified when console.warn throws", () => {
        vi.spyOn(console, "warn").mockImplementation(() => {
            throw new Error("console.warn is not allowed");
        });
        expect(enumLabel({ 1: "approve" } as const, 77)).toBe("unspecified");
    });
});
