---
"@polyester/sdk": patch
---

Accept up to 18 decimal places on trading withdrawal quantities (`createToExternalChain`, `createToFunding`, and `createToFundingBatch`) instead of capping them at the asset's order-quantity scale, matching `amount_e18` and letting the backend enforce per-route precision.
