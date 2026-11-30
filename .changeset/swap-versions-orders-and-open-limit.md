---
"@polyester/sdk": patch
---

`client.swap.listOrders` pages through a swap's orders newest first, `Swap` exposes decimal `version` and `ordersTruncated` alongside the standalone `isSwapNewer` export, and `OPEN_SWAP_LIMIT` (with `maxOpenSwaps` on `detail`) maps to a non-retryable `PreconditionFailedError`.
