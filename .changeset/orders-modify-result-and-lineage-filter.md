---
"@polyester/sdk": patch
---

`client.orders.getModifyOrderResult` reads an in-flight or answered modification outcome by `requestId`, `listOpen` and `listHistory` accept a `lineageId` filter, and `modify` and `batchReplace` accept an empty `newClientOrderId` as omission.
