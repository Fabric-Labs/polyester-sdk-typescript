---
"@polyester/sdk": patch
---

`client.lending` adds `supply`, `withdraw` and `cancelWithdrawal`. Each call sends a `requestId` (generated when omitted) and a `notAfter` deadline (10 minutes ahead by default); pass both yourself to resend the identical request after an unknown outcome. `OUTCOME_UNKNOWN` throws `OutcomeUnknownError`, and `POSITION_CHANGED` throws `RevisionConflictError` with `detail.currentPositionRevision`.
