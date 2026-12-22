---
"@polyester/sdk": patch
---

Adds `orders.subscribeOrderLists`, which streams an account's order list revisions from `private:spot:order-lists:{accountId}:proto` as the `OrderList` that `getOrderList` returns. Keep the highest `revision` per `orderListId`, and read lists again with `getOrderList` after a gap or a reconnect.
