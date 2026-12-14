---
"@polyester/sdk": patch
---

`client.autoWithdraw` adds `getRun({ runId })` and `listChecks`, which pages the account's scheduled checks newest first with each slot's `outcome` (`no_payout`, `run_started`, `deferred` or `missed`), reason, started or blocking run, and per-destination decision inputs.
