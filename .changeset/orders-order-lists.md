---
"@polyester/sdk": patch
---

`client.orders` adds `createOrderList`, `cancelOrderList`, `getOrderList` and `listOrderLists` for an order list: a working limit order whose pending member, a limit order (`pendingOrder`) or a take-profit and stop-loss OCO (`pendingOco`), is submitted once it fully executes and settles. An OCO's legs are read by `takeProfitTriggerId` and `stopLossTriggerId`. Orders in a list carry `orderList` (`orderListId`, `role`), and `OrderErrorCode` adds `ORDER_LIST_NOT_SUPPORTED` and `ORDER_LIST_MEMBER_NOT_MODIFIABLE`.
