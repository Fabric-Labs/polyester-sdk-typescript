---
"@polyester/sdk": patch
---

Check the market catalog before opening `candles.subscribe` or `candles.subscribeInts`. If a refresh still cannot find the market, report the error through `onError`.
