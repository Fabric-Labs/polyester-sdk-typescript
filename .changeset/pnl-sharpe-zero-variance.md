---
"@polyester/sdk": patch
---

`ProfitAndLossNotice` decodes `"sharpe_zero_variance"` when a period has zero return variance (`sharpe` is `null`), and `listDaily` documents that days after the current UTC day are omitted.
