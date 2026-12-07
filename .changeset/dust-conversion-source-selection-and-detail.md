---
"@polyester/sdk": patch
---

`client.dustConversion.quote` accepts optional `sourceAssetIds` (up to 20 distinct asset IDs), `DustAssetEligibility` decodes `"no_balance"`, and `DUST_NOT_ELIGIBLE` errors expose per-asset `dustNotEligible` details (`sources` and `payoutRoundsToZero`) on `detail`.
