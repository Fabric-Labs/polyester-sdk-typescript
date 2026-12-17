---
"@polyester/sdk": patch
---

`auth.createWalletChallenge`, and so `auth.login` and `auth.refreshSession`, throw `ValidationError` before anything is signed when the returned message is not an EIP-4361 sign-in to the requested `uri` (domain and URI, ignoring case and default ports) as the requested signer. The account signer is never asked to sign a challenge that would sign the wallet in to another site.
