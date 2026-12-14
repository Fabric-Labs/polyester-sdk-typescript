---
"@polyester/sdk": patch
---

An alerts `SERVICE_UNAVAILABLE` on `priceAlerts.create` or `update` now throws `OutcomeUnknownError` (`retryable: false`) instead of a retryable `ServiceUnavailableError`, because the change may have been applied. Resend the request with the same `idempotencyKey`, or list the alerts before retrying. `cancel` and `list` still throw a retryable `ServiceUnavailableError`, and `PRICE_UNAVAILABLE` still means nothing changed.
