---
"@polyester/sdk": patch
---

`StrategyBot` adds `callFailures` (type `StrategyBotCallFailures`): set while calls of a running bot's code keep failing, with the failed call count, when the failures started, the `first` and `latest` failed calls (`StrategyBotError`) and the `failingHandlers`. It is null once every failing handler runs without error again, and it never changes the bot's `status`.
