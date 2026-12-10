---
"@polyester/sdk": minor
---

`client.strategies.resumeBot` now requires `expectedPauseId` (mapping `BOT_PAUSE_ID_MISMATCH` to `RevisionConflictError`) and `client.strategies.listBotLogs` removes `deployedAgain` (breaking). Also exposes `Bot.pauseId`, `Bot.attention`, `callSeq` on bot decisions and errors, `StrategyReference.botMarkets`, `BacktestReport.dataGapsLeftOut`, and explanation film `bars`, `steps[].sizing`, `watch.sizingStepId`, and `film_failed`/`settings_unsupported` absent reasons.
