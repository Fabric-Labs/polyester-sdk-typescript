---
"@polyester/sdk": patch
---

Withdraw error details add `maxLimit` and `unit`, and the withdraw code `ACCOUNT_LIQUIDATING` throws a non-retryable `PreconditionFailedError`.
