---
"@polyester/sdk": patch
---

`realtime.disconnect()` called from inside `onEvent` stops the rest of the current batch in `marketData.subscribeTrades`, `transfers.subscribe`, `triggers.subscribeEvents` and `swap.subscribe`, as unsubscribing does. `disconnectPrivate()` does the same for the private streams.
