---
"@polyester/sdk": patch
---

`priceAlerts.create` and `priceAlerts.update` report a timeout, dropped connection or bare 502/504 as a non-retryable `OutcomeUnknownError`, since the change may already have been applied; `list` stays retryable.
