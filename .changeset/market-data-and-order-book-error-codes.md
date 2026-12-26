---
"@polyester/sdk": patch
---

Market data, heatmap and order book errors carry the server's own error `code`: the `market_data` detail adds codes such as `UNAVAILABLE`, `PRICE_BAND_STALE` and `AUCTION_UNKNOWN`, and order book errors get a new `orderbook` detail.
