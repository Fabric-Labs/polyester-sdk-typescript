/**
 * Opens the CHANGELOG section of the current package version with
 * `Targets Polyester backend <release>`, read from `manifest.json` `backendRelease`.
 * Runs after `changeset version` (stable and devnet snapshot); the GitHub release
 * notes of both are that CHANGELOG section.
 */
import { readFileSync, writeFileSync } from "node:fs";

/**
 * Inserts the target line under `## <version>`. A section that already names a
 * backend keeps its line.
 *
 * @throws {Error} When the release is empty or the section is missing.
 */
export function addBackendReleaseLine(
    changelog: string,
    version: string,
    backendRelease: unknown,
): string {
    if (typeof backendRelease !== "string" || backendRelease === "") {
        throw new Error("manifest.json has no backendRelease.");
    }
    const heading = `## ${version}\n`;
    const at = changelog.indexOf(heading);
    if (at === -1) throw new Error(`CHANGELOG.md has no "## ${version}" section.`);
    const body = at + heading.length;
    if (/^\s*Targets Polyester backend /.test(changelog.slice(body))) return changelog;
    return `${changelog.slice(0, body)}\nTargets Polyester backend ${backendRelease}\n${changelog.slice(body)}`;
}

if (import.meta.main) {
    const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
    const { backendRelease } = JSON.parse(readFileSync("manifest.json", "utf8")) as {
        backendRelease?: unknown;
    };
    const changelog = readFileSync("CHANGELOG.md", "utf8");
    writeFileSync("CHANGELOG.md", addBackendReleaseLine(changelog, version, backendRelease));
}
