---
"@polyester/sdk": patch
---

`orders.create`, `orders.preview` and `orders.batchCreate` items take `allowBorrow`, which lets an order borrow what the account is short of. It cannot be combined with attached risk.
