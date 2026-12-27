---
"@polyester/sdk": patch
---

When the rate limiter itself is down (`authority_unavailable`), a refused order or trigger write throws a non-retryable `OutcomeUnknownError` instead of a retryable `RateLimitError`, since it may already have been taken. Other calls throw a retryable `ServiceUnavailableError`. `orders.createOrderList` also reports a timeout or dropped connection as `OutcomeUnknownError`.
