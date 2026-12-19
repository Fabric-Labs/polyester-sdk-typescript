---
"@polyester/sdk": patch
---

Market overview rows add `version`, and `marketOverview.subscribe` keeps a held row unless a buffered, live or refreshed snapshot row has a greater version.
