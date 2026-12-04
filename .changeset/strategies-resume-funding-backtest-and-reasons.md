---
"@polyester/sdk": minor
---

`client.strategies` adds `resumeBot`, accepts `settings` on `explain` (returning `effectiveSettings`, `requiredFunding`, and `SettingField.spend`), exposes `settings` and `initialBalances` on backtests, `requiredFunding` on deploy proposals and `FUNDING_BELOW_SPEND` error details, `version` on `getBot` alongside `formatBotUpdate`, `StrategyBotUpdate`, and `isStrategyBotNewer`, adds `order_update_unreadable`/`start_failed` pause reasons and `resume-strategy-bots` policy action, and removes the obsolete `failures_in_a_row`, `places_limit_orders`, `places_triggers`, and `NOTHING_TO_RETURN` enum values (breaking).
