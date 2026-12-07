---
"@polyester/sdk": patch
---

Treat Connect `ABORTED` (HTTP 409) replies carrying a backend error detail—whether its error code is recognised or newer than this SDK build—as definite, non-retryable `PreconditionFailedError` refusals rather than retryable `TransientError`s, keeping only contract-retryable `claims` `CONFLICT` and unstructured `ABORTED` replies transient.
