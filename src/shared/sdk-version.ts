import { safeWarn } from "../utils/safe-warn.js";

declare const __POLYESTER_SDK_VERSION__: string | undefined;

/** The npm version of this package, inlined at build time. */
export const SDK_VERSION: string =
    typeof __POLYESTER_SDK_VERSION__ === "string" ? __POLYESTER_SDK_VERSION__ : "0.0.0-dev";

/** Request header naming the SDK: `typescript/<version>`. */
export const SDK_HEADER = "Polyester-SDK";
/** Response header carrying the newest SDK version for the environment. */
export const SDK_LATEST_HEADER = "Polyester-SDK-Latest";

let warned = false;

function updateWarningDisabledByEnv(): boolean {
    try {
        return (
            (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
                ?.POLYESTER_SDK_NO_UPDATE_WARNING === "1"
        );
    } catch {
        return false;
    }
}

/**
 * Wraps fetch to send the `Polyester-SDK` header and, unless disabled, warn once
 * per process when the response names a newer SDK. Returns `fetchImpl` unchanged
 * when the header is off. Unset `fetchImpl` resolves the global `fetch` per request.
 */
export function withSdkVersion(
    fetchImpl: typeof fetch | undefined,
    options: { header: boolean; updateWarning: boolean },
): typeof fetch | undefined {
    if (!options.header) return fetchImpl;
    const warn = options.updateWarning && !updateWarningDisabledByEnv();
    return Object.assign(
        async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
            const headers = new Headers(init?.headers);
            headers.set(SDK_HEADER, `typescript/${SDK_VERSION}`);
            const res = await (fetchImpl ?? fetch)(input, { ...init, headers });
            const latest = warn && !warned ? res?.headers?.get(SDK_LATEST_HEADER) : null;
            if (latest) {
                warned = true;
                safeWarn(
                    `@polyester/sdk ${SDK_VERSION} is outdated: ${latest} is available. Update with: npm install @polyester/sdk@${latest}`,
                );
            }
            return res;
        },
        fetch,
    );
}

/** Test hook: re-arms the once-per-process warning. */
export function resetSdkUpdateWarningForTests(): void {
    warned = false;
}
