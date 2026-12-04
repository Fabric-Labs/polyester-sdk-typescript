const REST_ACCOUNT_ID_PREFIX = "acc_";

/**
 * Formats an account or subaccount public ID for endpoints and private realtime
 * channels that expect the `acc_`-prefixed REST ID. Accepts either a bare
 * base58 ID (as returned by ConnectRPC services) or an already-prefixed `acc_` ID.
 */
export function formatRestAccountId(accountId: string): string {
    const trimmed = accountId.trim();
    if (!trimmed) return "";
    return trimmed.startsWith(REST_ACCOUNT_ID_PREFIX)
        ? trimmed
        : `${REST_ACCOUNT_ID_PREFIX}${trimmed}`;
}

/**
 * Strips an optional `acc_` prefix before decoding a base58 account public ID to
 * its ConnectRPC or private-WS `fixed64` value.
 */
export function stripRestAccountIdPrefix(accountId: string): string {
    const trimmed = accountId.trim();
    return trimmed.startsWith(REST_ACCOUNT_ID_PREFIX)
        ? trimmed.slice(REST_ACCOUNT_ID_PREFIX.length)
        : trimmed;
}
