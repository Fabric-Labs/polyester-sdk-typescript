---
"@polyester/sdk": patch
---

Add `client.statementExports.getHistory`, `startMs`/`endMs` filters and `chain.lifecycle.v1.ErrorDetail` on `client.lifecycle`, `SwapOrder.orderUnavailable` and `minSliceAmount`/`routeMinimumAmountOut` swap error details, `TriggerEventType` `"exit_modified"`, enriched notification details (`funds_location_unconfirmed`, approval outcomes/amounts, broker allowlist `currentState`, `telegramLink`, `adminKeyAction`), `"copied"` and policy/destination activity updates, auto-withdraw pause/supply hold reasons, and error mappings for `AUTH_STEP_UP_PROOF_CONSUMED`, `WITHDRAWALS_PAUSED`, and `BATCH_OUTCOME_UNAVAILABLE`.
