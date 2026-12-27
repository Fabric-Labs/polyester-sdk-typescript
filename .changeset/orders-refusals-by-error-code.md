---
"@polyester/sdk": patch
---

Order and trigger writes decide by the error code, not the HTTP status. `UNAVAILABLE`, `UPSTREAM_ERROR` and any other 503 whose code doesn't say that nothing changed throw a non-retryable `OutcomeUnknownError`: read the order back before sending it again. Refusals that changed nothing and can be retried, such as `ORDER_MODIFY_IN_PROGRESS` or `OCO_EXIT_WORKING`, stay retryable under any status, and `ACCOUNT_ROUTING_INVALID` is no longer retryable. A whole `orders.batchCreate` or `orders.batchCancel` refused with `SETTLEMENT_BACKLOGGED` is retryable, and one refused with `BORROW_CAPACITY_UNAVAILABLE` is an `OutcomeUnknownError`.
