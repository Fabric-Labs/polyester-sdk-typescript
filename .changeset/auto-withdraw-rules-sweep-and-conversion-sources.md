---
"@polyester/sdk": minor
---

`client.autoWithdraw` moves to rule-addressed CRUD (`listRules`, `getRule({ ruleId })`, `setRule`, `setRuleEnabled({ ruleId, ... })`, `deleteRule`, and `previewRuns` replacing `previewRun`), introduces the open `payout` union (`sweep` with `target` and `keepAtLeast`) and explicit `conversion.sources` with presence-preserving `keepAtLeast`/`maxPerRun` caps, adds `runId`/`ruleId` on runs and `sellAmount` on preview conversions, and maps `AUTO_WITHDRAW_RULE_LIMIT_REACHED` (`detail.maxRules`) to `PreconditionFailedError` (breaking).
