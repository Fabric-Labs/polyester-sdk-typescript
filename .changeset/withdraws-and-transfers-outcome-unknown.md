---
"@polyester/sdk": patch
---

Trading withdraws refused with `CONFLICT`, `FUNDS_LOCK_CONFLICT` or `WITHDRAWAL_UNRESOLVED`, and internal transfers refused with `FUNDS_LOCK_CONFLICT`, throw a non-retryable `OutcomeUnknownError`, since funds may already have moved. Keep the same idempotency key; never retry with a new one.
