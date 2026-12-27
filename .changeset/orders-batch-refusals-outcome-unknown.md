---
"@polyester/sdk": patch
---

`orders.batchCreate` and `orders.batchCancel` throw a non-retryable `OutcomeUnknownError` when the exchange is busy or unavailable, since some items may already have been taken. Resend the same items with the same `requestId` within 90 seconds.
