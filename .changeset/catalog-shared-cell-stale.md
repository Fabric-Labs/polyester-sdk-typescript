---
"@polyester/sdk": patch
---

With a shared `catalogCell`, `catalog.state()` goes from `stale` to `fresh` once another client replaces the snapshot this client failed to refresh.
