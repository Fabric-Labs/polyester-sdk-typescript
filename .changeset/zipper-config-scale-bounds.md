---
"@polyester/sdk": patch
---

`zipper.getDepositWithdrawConfig`, and the catalog refresh that calls it, now refuses an asset `quantityScale` that is not an integer from 0 to 18 with `ValidationError` before formatting any route supply, instead of formatting with it first.
