/**
 * Internal sentinel thrown when a realtime token request is cancelled because
 * its client or subscription was torn down before the HTTP request was sent.
 */
export class TokenFetchCancelledError extends Error {
    constructor() {
        super("Realtime token request cancelled");
        this.name = "TokenFetchCancelledError";
    }
}
