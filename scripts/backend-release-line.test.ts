import { describe, expect, it } from "vitest";
import { addBackendReleaseLine } from "./backend-release-line.js";

const changelog = "# @polyester/sdk\n\n## 0.37.0\n\n### Minor Changes\n\n- x\n\n## 0.36.0\n\n- y\n";

describe("addBackendReleaseLine", () => {
    it("opens the version's section with the backend release", () => {
        expect(addBackendReleaseLine(changelog, "0.37.0", "0.93.12")).toBe(
            "# @polyester/sdk\n\n## 0.37.0\n\nTargets Polyester backend 0.93.12\n\n### Minor Changes\n\n- x\n\n## 0.36.0\n\n- y\n",
        );
    });

    it("keeps a section that already names a backend", () => {
        const once = addBackendReleaseLine(changelog, "0.37.0", "0.93.12");
        expect(addBackendReleaseLine(once, "0.37.0", "0.94.0")).toBe(once);
    });

    it("rejects a missing backend release or section", () => {
        expect(() => addBackendReleaseLine(changelog, "0.37.0", undefined)).toThrow(
            /backendRelease/,
        );
        expect(() => addBackendReleaseLine(changelog, "0.38.0", "0.93.12")).toThrow(/0\.38\.0/);
    });
});
