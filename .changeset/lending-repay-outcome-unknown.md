---
"@polyester/sdk": patch
---

`lending.repay` reports a timeout, dropped connection or bare 502/504 as a non-retryable `OutcomeUnknownError`, as `lending.supply` and `lending.withdraw` do, since the repay may already have been taken. Resend the identical input with the same `requestId` and `notAfter`.
