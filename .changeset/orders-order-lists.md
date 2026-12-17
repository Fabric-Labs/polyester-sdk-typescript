---
"@polyester/sdk": patch
---

`client.orders` adds `createOrderList`, `cancelOrderList`, `getOrderList` and `listOrderLists` for an order list: a working limit order whose pending limit order is submitted once it fully executes and settles. Orders in a list carry `orderList` (`orderListId`, `role`), and `OrderErrorCode` adds `ORDER_LIST_NOT_SUPPORTED` and `ORDER_LIST_MEMBER_NOT_MODIFIABLE`.
