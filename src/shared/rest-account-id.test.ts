import { describe, expect, it } from "vitest";
import { formatRestAccountId, stripRestAccountIdPrefix } from "./rest-account-id.js";

describe("rest-account-id", () => {
    it("adds the acc_ prefix once and leaves empty inputs empty", () => {
        expect(formatRestAccountId("j")).toBe("acc_j");
        expect(formatRestAccountId(" j ")).toBe("acc_j");
        expect(formatRestAccountId("acc_j")).toBe("acc_j");
        expect(formatRestAccountId(" acc_j ")).toBe("acc_j");
        expect(formatRestAccountId("   ")).toBe("");
    });

    it("strips an optional acc_ prefix and trims whitespace", () => {
        expect(stripRestAccountIdPrefix("j")).toBe("j");
        expect(stripRestAccountIdPrefix(" j ")).toBe("j");
        expect(stripRestAccountIdPrefix("acc_j")).toBe("j");
        expect(stripRestAccountIdPrefix(" acc_j ")).toBe("j");
        expect(stripRestAccountIdPrefix("acc_")).toBe("");
        expect(stripRestAccountIdPrefix("ord_j")).toBe("ord_j");
    });
});
