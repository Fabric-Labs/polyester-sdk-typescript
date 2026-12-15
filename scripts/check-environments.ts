/**
 * Checks `environments.json`: devnet, testnet and mainnet are present and each
 * `minimum` is null or a version already published on npm.
 */
import { readFileSync } from "node:fs";

const ENVIRONMENTS = ["devnet", "testnet", "mainnet"] as const;

/** Returns the problems in a parsed `environments.json`; `isPublished` checks npm. */
export async function checkEnvironments(
    config: unknown,
    isPublished: (version: string) => Promise<boolean>,
): Promise<string[]> {
    if (typeof config !== "object" || config === null || Array.isArray(config)) {
        return ["environments.json must be an object."];
    }
    const errors: string[] = [];
    for (const name of Object.keys(config)) {
        if (!(ENVIRONMENTS as readonly string[]).includes(name)) {
            errors.push(`Unknown environment "${name}".`);
        }
    }
    for (const name of ENVIRONMENTS) {
        const env: unknown = (config as Record<string, unknown>)[name];
        if (typeof env !== "object" || env === null || !("minimum" in env)) {
            errors.push(`${name} must be an object with a "minimum".`);
            continue;
        }
        const { minimum } = env;
        if (minimum === null) continue;
        if (typeof minimum !== "string" || minimum === "") {
            errors.push(`${name}.minimum must be null or a version string.`);
        } else if (!(await isPublished(minimum))) {
            errors.push(`${name}.minimum ${minimum} is not published on npm.`);
        }
    }
    return errors;
}

if (import.meta.main) {
    const config: unknown = JSON.parse(readFileSync("environments.json", "utf8"));
    const errors = await checkEnvironments(config, async (version) => {
        const res = await fetch(
            `https://registry.npmjs.org/@polyester%2fsdk/${encodeURIComponent(version)}`,
        );
        return res.ok;
    });
    for (const error of errors) console.error(error);
    if (errors.length > 0) process.exit(1);
    console.log("environments.json is valid.");
}
