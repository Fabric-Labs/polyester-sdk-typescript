---
"@polyester/sdk": patch
---

`subaccounts.list` returns `subaccountLimit`, the most sub-accounts the main account may create and how many are `used`. `AUTH_SUBACCOUNT_LIMIT_REACHED` throws a non-retryable `PreconditionFailedError` instead of a retryable `RateLimitError`.
