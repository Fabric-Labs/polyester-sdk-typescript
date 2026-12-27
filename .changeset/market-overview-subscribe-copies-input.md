---
"@polyester/sdk": patch
---

`marketOverview.subscribe` copies `symbolIds` and `sparklineIntervals`, so changing the arrays later no longer changes what a reconnect loads.
