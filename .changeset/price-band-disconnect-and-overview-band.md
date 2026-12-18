---
"@polyester/sdk": patch
---

`subscribePriceBand` no longer emits an expired `unknown` band after `realtime.disconnect()` drops the subscription, and `marketOverview.subscribe()` keeps the snapshot's price band when a buffered row with the same `lastTradeTsNs` carries an older one.
