---
"@polyester/sdk": patch
---

`triggers.modify`, `triggers.cancel`, `triggers.cancelOco`, `triggers.pause` and `triggers.resume` take `dryRun` and return `dryRunResult`, as the order calls do.
