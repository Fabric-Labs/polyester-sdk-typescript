---
"@polyester/sdk": patch
---

`lending.getAccount` returns `liquidationStatus`, the open `liquidation` and the `lastLiquidation` that ended. Only `not_liquidating` means no liquidation is open; `liquidation_unavailable` and `unspecified` mean it is not known.
