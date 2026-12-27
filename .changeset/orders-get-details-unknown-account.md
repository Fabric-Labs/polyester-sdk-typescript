---
"@polyester/sdk": patch
---

`orders.getDetails` returns `null` only when the order does not exist. An unknown or inaccessible `subaccountId` now throws `ResourceNotFoundError`.
