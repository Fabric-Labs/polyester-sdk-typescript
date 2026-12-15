import { afterEach, describe, expect, it, vi } from "vitest";
import { resetSdkUpdateWarningForTests, SDK_VERSION, withSdkVersion } from "./sdk-version.js";

const latest = (version: string) =>
    vi.fn<typeof fetch>(
        async () => new Response(null, { headers: { "Polyester-SDK-Latest": version } }),
    );

describe("withSdkVersion", () => {
    afterEach(() => {
        resetSdkUpdateWarningForTests();
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
    });

    it("sends the typescript SDK header and keeps caller headers", async () => {
        const inner = vi.fn<typeof fetch>(async () => new Response());
        await withSdkVersion(inner, { header: true, updateWarning: true })!("https://api.test", {
            headers: { authorization: "Bearer t" },
        });

        const headers = new Headers(inner.mock.calls[0]![1]?.headers);
        expect(headers.get("Polyester-SDK")).toBe(`typescript/${SDK_VERSION}`);
        expect(headers.get("authorization")).toBe("Bearer t");
    });

    it("returns the caller fetch unchanged when the header is off", () => {
        const inner = vi.fn<typeof fetch>();
        expect(withSdkVersion(inner, { header: false, updateWarning: true })).toBe(inner);
    });

    it("warns once per process when the backend reports a newer SDK", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const a = withSdkVersion(latest("9.9.9"), { header: true, updateWarning: true })!;
        const b = withSdkVersion(latest("9.9.9"), { header: true, updateWarning: true })!;
        await a("https://api.test");
        await a("https://api.test");
        await b("https://api.test");

        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0]![0]).toContain("npm install @polyester/sdk@9.9.9");
    });

    it("stays quiet when updateWarning is false or the env var opts out", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        await withSdkVersion(latest("9.9.9"), { header: true, updateWarning: false })!("https://a");
        vi.stubEnv("POLYESTER_SDK_NO_UPDATE_WARNING", "1");
        await withSdkVersion(latest("9.9.9"), { header: true, updateWarning: true })!("https://a");

        expect(warn).not.toHaveBeenCalled();
    });

    it("returns the response and counts the warning as shown when console.warn throws", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {
            throw new Error("console.warn is not allowed");
        });
        const wrapped = withSdkVersion(latest("9.9.9"), { header: true, updateWarning: true })!;
        await expect(wrapped("https://api.test")).resolves.toBeInstanceOf(Response);
        await expect(wrapped("https://api.test")).resolves.toBeInstanceOf(Response);
        expect(warn).toHaveBeenCalledTimes(1);
    });
});
