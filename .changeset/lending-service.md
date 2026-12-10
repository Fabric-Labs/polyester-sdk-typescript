---
"@polyester/sdk": patch
---

Add `client.lending` (`@polyester/sdk/services/lending`) wrapping `LendingReadService`, `LendingSettingsService`, and `LendingExplorerService` for public lending pool reads, authenticated per-account margin and auto-lend settings, and emergency-fund/loss/holding/liquidation explorer queries, along with `liq_`/`lls_`/`lot_` public ID prefixes and `lending.v1.ErrorDetail` mapping.
