---
"@polyester/sdk": patch
---

Account-scoped calls in `orders`, `triggers`, `balances`, `trades` and `tradingWithdraws` now read the active account when called, before waiting for the catalog, so an `auth.switchAccount()` during that wait can no longer redirect an order, trigger or withdrawal to the newly selected account.
