---
"@polyester/sdk": patch
---

`strategies.subscribeBot` keeps delivering live bot updates while a failed `getBot` is retried, instead of holding them until the retry returns.
