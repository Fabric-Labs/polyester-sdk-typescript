---
"@polyester/sdk": patch
---

`client.auth.refreshSession` takes an optional `installationId`. A page reload forgets the one passed to `login`, so pass it again to keep refreshed sessions grouped under their device.
