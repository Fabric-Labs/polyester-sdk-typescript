---
"@polyester/sdk": patch
---

Adds `lending.repay`, which repays a borrow with a decimal `amount` or `all: true`. Its request reads back with the command `repay_debt`, and `poolRefusal` adds `nothing_owed` and `repay_all_not_covered`. `REPAY_ALREADY_OPEN` throws a retryable `ServiceUnavailableError`.
