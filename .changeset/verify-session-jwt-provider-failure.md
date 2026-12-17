---
"@polyester/sdk": patch
---

`verifySession()` rethrows when a custom JWT `getToken()` throws or rejects, instead of returning `null` as if the user were logged out.
