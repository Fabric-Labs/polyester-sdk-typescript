---
"@polyester/sdk": patch
---

`orders.modify`, `orders.cancel` and `orders.cancelOrderList` take `dryRun` to check the request as a submit would now and change nothing. The result carries `dryRunResult`: whether a submit is `admissible` or its `rejection`, balance holds, the orders, triggers and order lists it would affect, legs it would not place, and market checks. Dry runs count against the read budget.
