---
"@polyester/sdk": patch
---

`orders.subscribe` and `swap.subscribe` call no `onRemoved` for a publication once the consumer unsubscribes, including from inside `onEvent`.
