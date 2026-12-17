---
"@polyester/sdk": patch
---

`strategies.subscribeBot` delivers no update held during the snapshot once the consumer unsubscribes from inside `onEvent`.
