/**
 * Logs a warning without letting a throwing or missing `console.warn` (e.g. a test setup that
 * fails on console output) escape: a diagnostic must never change an API result.
 */
export function safeWarn(message: string): void {
    try {
        globalThis.console?.warn?.(message);
    } catch {
        // The warning is best effort.
    }
}
