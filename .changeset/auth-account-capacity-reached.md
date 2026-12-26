---
"@polyester/sdk": patch
---

`AUTH_ACCOUNT_CAPACITY_REACHED`, from a wallet login or `subaccounts.create` that would create an account, throws a non-retryable `PreconditionFailedError` instead of a retryable `RateLimitError`.
