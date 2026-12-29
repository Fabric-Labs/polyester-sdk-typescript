---
"@polyester/sdk": patch
---

- Keep `catalog.state()` in `"stale"` with its refresh error after a failed `refresh()` when a custom `catalogCell` returns a copy of the same snapshot, until a different snapshot replaces it.
- Report throwing `onOpen` and `onClose` callbacks as `"subscribed_handler"` and `"unsubscribed_handler"` instead of `"publication_handler"` on ready-gated and private realtime streams.
