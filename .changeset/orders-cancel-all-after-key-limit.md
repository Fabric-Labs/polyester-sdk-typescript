---
"@polyester/sdk": patch
---

`CANCEL_ALL_AFTER_KEY_LIMIT_REACHED` throws a non-retryable `PreconditionFailedError` instead of a retryable `RateLimitError`: it clears only when another API key disarms its cancel-all-after timer.
