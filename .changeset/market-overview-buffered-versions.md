---
"@polyester/sdk": patch
---

`marketOverview.subscribe` keeps the row with the greatest version when updates arrive out of order before the first snapshot, instead of the last one to arrive.
