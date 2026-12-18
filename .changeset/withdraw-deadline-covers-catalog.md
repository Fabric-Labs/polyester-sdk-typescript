---
"@polyester/sdk": patch
---

`tradingWithdraws.createToFunding()`, `createToExternalChain()` and `createToFundingBatch()` now apply `timeoutMs` and `signal` to the catalog wait, as `orders.create()` does: a deadline that passes while the catalog loads rejects with `TimeoutError` before anything is signed or sent, and the request carries only the time left. Wallet signing is not counted against the deadline.
