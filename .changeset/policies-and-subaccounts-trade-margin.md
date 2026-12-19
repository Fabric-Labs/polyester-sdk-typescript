---
"@polyester/sdk": patch
---

`PolicyAction` adds `trade-margin` and `SubaccountPermission` adds `trade_margin`, for orders that may borrow. Only the main account's owner grants it; anyone else gets a `PermissionError` (`AUTH_OWNER_GRANT_REQUIRED`).
