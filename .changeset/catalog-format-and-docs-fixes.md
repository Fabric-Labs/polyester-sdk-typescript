---
"@polyester/sdk": patch
---

Fix catalog display formatters throwing on high-precision ledger balances and trade fees, and truncate display values toward zero instead of rounding balances up. Also include exact `listingAt` timestamps in `catalog.market.listPairs({ everListed: true })`, align JSDoc comments across `isRetryableError`, `cancelAll().matchedTriggers`, `batchReplace`, `getBatchReplaceStatus`, and `normalizePriceInput`, and trim `README.md` to a minimal quickstart with docs links.
