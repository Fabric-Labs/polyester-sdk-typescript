---
"@polyester/sdk": patch
---

Batched subscriptions (orders, trades, market trades, swaps, transfers, trigger events) stop delivering the rest of a batch, and call no `onError`, once the consumer unsubscribes, including from inside its own event handler.
