---
"@polyester/sdk": patch
---

Bot funding changes add `totalBudgetApplied`, `settingsRevision` and `budgetDeclineReason`, recording the budget a delivered raise left in effect, and `strategies.getBot` returns the current `settingsRevision`.
