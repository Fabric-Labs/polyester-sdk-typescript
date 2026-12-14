---
"@polyester/sdk": patch
---

`dustConversion.create` throws a non-retryable `PreconditionFailedError` with the `internal_transfer` code `ACCOUNT_LIQUIDATING` while the account is being liquidated. Quote again once the liquidation has ended.
