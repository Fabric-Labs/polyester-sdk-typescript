---
"@polyester/sdk": patch
---

`OrderTransfer` (from `orders.getDetails()` and `trades.list({ includeTransfers })`) exposes the exact nanosecond `tsNs` string alongside `timestamp`, so it can be compared with a balance snapshot's `tradingAppliedThroughTsNs`.
