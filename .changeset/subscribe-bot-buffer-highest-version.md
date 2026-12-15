---
"@polyester/sdk": patch
---

`strategies.subscribeBot` no longer loses a newer update that arrives before an older one while the first `getBot` is loading: it keeps the highest version per bot, so updates 12 then 11 deliver 12.
