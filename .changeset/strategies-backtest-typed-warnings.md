---
"@polyester/sdk": patch
---

Breaking: backtest report `warnings` are `StrategyBacktestWarning`s: the warning's `text`, and a `detail` with its facts when it carries them, such as `buy_funds_ran_out` for buys the quote balance couldn't pay for.
