---
"@polyester/sdk": patch
---

Strategy templates and deploy proposal summaries add `priceHistory` (type `StrategyPriceHistory`): each candle series the bot's indicators read, with the closed candles needed and available and when it has enough, and `readyAt`, when every indicator has a value. Both `readyAt` values are null when nothing is short.
