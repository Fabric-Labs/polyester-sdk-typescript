---
"@polyester/sdk": patch
---

`marketData.subscribePriceBand` emits `state: "unknown"` as soon as a reconnect seed is refused `PRICE_BAND_STALE` or `PRICE_BAND_UNKNOWN`, instead of keeping the last band active until its `validUntilMs` passes.
