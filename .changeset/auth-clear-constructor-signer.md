---
"@polyester/sdk": patch
---

`auth.setAccountSigner(null)` now clears any constructor-configured `accountSigner` or factory as well, so subsequent `login()`, `refreshSession()`, and `restoreSession()` calls no longer invoke the cleared signer.
