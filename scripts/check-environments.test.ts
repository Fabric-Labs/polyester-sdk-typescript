import { describe, expect, it } from "vitest";
import { checkEnvironments } from "./check-environments.js";

const published = async (version: string) => version === "0.37.0";

describe("checkEnvironments", () => {
    it("accepts null and published minimums", async () => {
        const config = {
            devnet: { minimum: null },
            testnet: { minimum: "0.37.0" },
            mainnet: { minimum: null },
        };
        expect(await checkEnvironments(config, published)).toEqual([]);
    });

    it("reports missing, unknown and unpublished environments", async () => {
        const config = { devnet: { minimum: "0.0.1" }, testnet: {}, staging: { minimum: null } };
        expect(await checkEnvironments(config, published)).toEqual([
            'Unknown environment "staging".',
            "devnet.minimum 0.0.1 is not published on npm.",
            'testnet must be an object with a "minimum".',
            'mainnet must be an object with a "minimum".',
        ]);
    });
});
