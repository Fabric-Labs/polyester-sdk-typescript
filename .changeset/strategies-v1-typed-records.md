---
"@polyester/sdk": patch
---

`client.strategies` reads the typed strategies.v1 records (polyester.be-moonrepo!9745, breaking). Bot decisions replace `orders` with `actions`, an `order`, `trigger` or `oco` carrying its `orders.v1`/`triggers.v1` intent as protobuf JSON with its market's scales, a `cancel` with its `target`, or a `refused` order with its typed `code`. Behaviour-example `expected` and `actual` are typed `StrategyScenarioAction`s. Money card `events`, flow node `event` and film `checks` are `StrategyEvent`s. Timeframes are the candles labels (`1h`, `1mo`). Film times are epoch milliseconds named as the contract names them (`startTime`, `placedAt`, `time`, `firstOpenTime`, `decidedAt`), null when the event didn't happen, and the tape's packed rows are typed `buckets`, `quotes`, `trades`, `calls` and snapshot rows.
