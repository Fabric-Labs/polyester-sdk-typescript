---
"@polyester/sdk": minor
---

Breaking: removes `networkFeeTsSec` from `ZipperAssetChainVariant` and the enriched catalog chain type. The backend sends no fee timestamp, so it was always `0`. `networkFee` is unchanged.
