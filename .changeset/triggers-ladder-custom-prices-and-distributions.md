---
"@polyester/sdk": minor
---

Breaking: ladder triggers take either `priceMin`, `priceMax` and `levels` or a `prices` list for custom levels, and size them with `sizeDistribution` (`even` by default, `linear_increasing`, `linear_decreasing`, `exponential` with `ratioBps`, or `custom` with `weightsBps`). A ladder's `configuration` reads `{ type: "unspecified" }`: read its `runtimeDetails` instead, which add `side`, `postOnly` and `customPrices`. `runtimeDetails.ladderDistribution` reads the new distribution names instead of `linear`, `geometric` and `weighted_favorable`. `ratioBps` and `weightsBps` are not returned on `runtimeDetails`, so callers who need them after create must store them.
