---
"@polyester/sdk": patch
---

Realtime channel subscriptions (order book, candles, trades, balances, bots and the rest) now call `onClose` when their socket drops and `onOpen` again once they resubscribe, as private order streams already do. A snapshot still loading when the socket drops is discarded instead of being delivered during the outage, and a drop followed by a terminal close calls `onClose` once.
