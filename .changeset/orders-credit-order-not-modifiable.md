---
"@polyester/sdk": patch
---

`OrderErrorCode` adds `CREDIT_ORDER_NOT_MODIFIABLE`: `orders.modify` and `orders.batchReplace` refuse an order funded by borrowing. Cancel it and place another.
