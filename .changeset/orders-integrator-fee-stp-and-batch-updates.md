---
"@polyester/sdk": patch
---

`client.orders` and `client.trades` add `integratorFee` on order intents (disallowed alongside `risk`) and `integratorId`/`integratorFee` on `UserTrade`, omit `MarketIoc.clientRefPriceTicks` when `clientRefPrice` is omitted, decode optional `Order.stpReducedQty`, allow repeated `clientOrderId` values in `batchCreate` for per-item server evaluation, and map `TRIGGER_WRITE_VERSION_MISMATCH` to `RevisionConflictError`.
