---
"@polyester/sdk": patch
---

`client.profitAndLoss.getTradingStatistics` accepts an explicit UTC `range` in addition to `window`, and daily PnL and trading statistics expose completed-sell counts, win rate, best/worst trade PnL, `sharpeDays`, `closedTradesAsOf`, `coverageStartTime`, and the closed-trade notices.
