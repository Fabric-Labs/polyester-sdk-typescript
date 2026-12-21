import { describe, expect, expectTypeOf, it } from "vitest";
import {
    tsNsToISO,
    tsNsToMs,
    tsNsToSeconds,
    tsObjToMs,
    tsObjToNsString,
    tsUsToMs,
} from "./time.js";

describe("protobuf timestamp conversions", () => {
    it("returns required outputs for timestamps with required seconds", () => {
        const timestamp = { seconds: 2n, nanos: 345_678_901 };
        const milliseconds = tsObjToMs(timestamp);
        const nanoseconds = tsObjToNsString(timestamp);

        expectTypeOf(milliseconds).toEqualTypeOf<number>();
        expectTypeOf(nanoseconds).toEqualTypeOf<string>();
        expect(milliseconds).toBe(2_345);
        expect(nanoseconds).toBe("2345678901");
    });

    it("preserves optional outputs for partial or absent timestamps", () => {
        const timestamp: { seconds?: bigint; nanos?: number } | undefined = undefined;
        const milliseconds = tsObjToMs(timestamp);
        const nanoseconds = tsObjToNsString(timestamp);

        expectTypeOf(milliseconds).toEqualTypeOf<number | undefined>();
        expectTypeOf(nanoseconds).toEqualTypeOf<string | undefined>();
        expect(milliseconds).toBeUndefined();
        expect(nanoseconds).toBeUndefined();
    });

    it("interprets numeric and bigint nanoseconds identically in tsNsToISO", () => {
        expect(tsNsToISO(0)).toBe("1970-01-01T00:00:00.000Z");
        expect(tsNsToISO(0n)).toBe("1970-01-01T00:00:00.000Z");
        expect(tsNsToISO(1_000_000)).toBe("1970-01-01T00:00:00.001Z");
        expect(tsNsToISO(1_000_000n)).toBe("1970-01-01T00:00:00.001Z");
        expect(tsNsToISO(1_000_000_000)).toBe("1970-01-01T00:00:01.000Z");
        expect(tsNsToISO(1_000_000_000n)).toBe("1970-01-01T00:00:01.000Z");
        expect(tsNsToISO(1_000_000_000_000)).toBe("1970-01-01T00:16:40.000Z");
        expect(tsNsToISO(1_000_000_000_000n)).toBe("1970-01-01T00:16:40.000Z");
    });

    it("floors pre-epoch timestamps consistently for bigint and number inputs", () => {
        expect(tsObjToMs({ seconds: -1n, nanos: 999_999_999 })).toBe(-1);
        expect(tsNsToMs(-1n)).toBe(-1);
        expect(tsNsToMs(-1)).toBe(-1);
        expect(tsNsToMs(-1_000_000n)).toBe(-1);
        expect(tsNsToMs(-1_000_000)).toBe(-1);
        expect(tsNsToMs(-1_000_001n)).toBe(-2);
        expect(tsNsToMs(-1_000_001)).toBe(-2);
        expect(tsNsToISO(-1n)).toBe("1969-12-31T23:59:59.999Z");
        expect(tsNsToISO(-1)).toBe("1969-12-31T23:59:59.999Z");
        expect(tsNsToSeconds(-1n)).toBe(-1);
        expect(tsNsToSeconds(-1)).toBe(-1);
        expect(tsUsToMs(-1n)).toBe(-1);
        expect(tsUsToMs(-1)).toBe(-1);
    });
});
