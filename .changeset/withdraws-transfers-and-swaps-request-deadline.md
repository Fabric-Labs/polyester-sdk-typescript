---
"@polyester/sdk": patch
---

Withdraws, internal transfers, swaps and dust conversions throw a retryable `RequestDeadlineExceededError` on `REQUEST_DEADLINE_EXCEEDED`. Send the same request again, with the same idempotency key if it has one.
