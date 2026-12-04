---
"@polyester/sdk": patch
---

Cancel pending realtime connection and subscription token requests when a private stream unsubscribes or `realtime.disconnect()` / `disconnectPrivate()` runs before the request starts.
