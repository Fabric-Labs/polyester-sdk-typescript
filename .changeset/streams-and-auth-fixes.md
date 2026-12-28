---
"@polyester/sdk": patch
---

- Isolate throwing `onError` callbacks across realtime streams and order book subscriptions so an error handler failure cannot re-trigger `onError` or leave an unhandled rejection.
- Finish tearing down terminated private order and swap stream channels before running `onError` or `onClose`, so replacement subscriptions opened inside `onError` stay active and connect.
- Emit the regrouped order book view immediately when `setBucket()` is called inside a snapshot's `onEvent` callback (including after reconnects), without waiting for the next market update.
- Reject superseded `auth.login()` calls with `AbortError` even when the pending signer or network step rejects afterward, and stop submitting `loginWithWallet` once superseded.
- Allow `EventEmitter.off(event, callback)` to remove listeners registered with `once(event, callback)`.
