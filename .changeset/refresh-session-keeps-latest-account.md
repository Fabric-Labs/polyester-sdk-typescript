---
"@polyester/sdk": patch
---

`auth.refreshSession()` now keeps an account selected with `switchAccount()` while the refresh was in flight, instead of restoring the account that was active when the refresh started.
