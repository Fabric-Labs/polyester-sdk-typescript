---
"@polyester/sdk": patch
---

`autoWithdraw.setRule` names the destination or conversion source in its amount errors, such as `payout.destinations.2.maxAmount`. Its docs now say a conversion on a subaccount also needs `trade-spot` in the policy, and that a fixed payout's recipient can receive up to one network fee more than `amount`.
