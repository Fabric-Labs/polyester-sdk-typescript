---
"@polyester/sdk": patch
---

Adds `lending.repay`, which repays a borrow with a decimal `amount` or `all: true`. `REPAY_ALREADY_OPEN` throws a retryable `ServiceUnavailableError`.
