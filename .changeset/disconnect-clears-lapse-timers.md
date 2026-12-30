---
"@polyester/sdk": patch
---

`realtime.disconnect()` now clears pending lapse timers for `marketData.subscribePriceBand` and `marketData.subscribeAuction` immediately instead of keeping Node alive until they expire.
