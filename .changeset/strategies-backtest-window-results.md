---
"@polyester/sdk": patch
---

Breaking: backtest reports replace `windowMaxDrawdownPercent`, `windowMaxDrawdownStart` and `windowMaxDrawdownEnd` with `windowMetrics` and `windowBaselines`, the results over the whole window, held-back months included.
