---
"@polyester/sdk": patch
---

`statementExports.getHistory()` and the `STATEMENT_HISTORY_UNAVAILABLE` error detail round `historyAvailableFrom` up to the next millisecond when the server instant has a sub-millisecond part, so an export starting at that value is accepted.
