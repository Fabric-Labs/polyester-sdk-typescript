---
"@polyester/sdk": patch
---

`client.swap` adds `listOrders` to page through a swap's orders newest first, exposes `version`, `ordersTruncated`, and `isSwapNewer`, and maps `OPEN_SWAP_LIMIT` (with `maxOpenSwaps` on `detail`) to a non-retryable `PreconditionFailedError`.
