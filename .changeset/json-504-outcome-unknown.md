---
"@polyester/sdk": patch
---

A 504 whose body is JSON without a Connect `code` on `CreateApiKey`, `CreateApiPolicy`, `CreateSubaccountPolicy` and the other non-idempotent writes now throws a non-retryable `OutcomeUnknownError` instead of a retryable `ServiceUnavailableError`. Errors from non-2xx responses keep the real HTTP `status`.
