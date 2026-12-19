---
"@polyester/sdk": patch
---

Breaking: bot decisions replace `orders` with `actions`: an `order`, `trigger` or `oco` carrying its intent as protobuf JSON with its market's scales, a `cancel` with its `target`, or a `refused` order with its typed `code`. Behaviour-example `expected` and `actual` are typed `StrategyScenarioAction`s, and money card `events`, flow node `event` and film `checks` are `StrategyEvent`s. Timeframes are the candles labels (`1h`, `1mo`). Film times are epoch milliseconds named as the contract names them (`startTime`, `placedAt`, `time`, `firstOpenTime`, `decidedAt`), null when the event didn't happen, and the tape's packed rows are typed `buckets`, `quotes`, `trades`, `calls` and snapshot rows.
