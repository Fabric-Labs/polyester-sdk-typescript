---
"@polyester/sdk": patch
---

Auto-withdraw rules add the fixed payout mode `{ type: "fixed", destinations: [{ target, amount }] }`, which pays each destination an exact amount with the network fee on top, and run steps add `fixedAmount` and `fundsLocation`.
