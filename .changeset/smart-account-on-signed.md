---
"@polyester/sdk": patch
---

`sendPolyesterUserOperation` takes `onSigned`, called with `{ userOpHash, nonce, validUntil }` after signing and awaited before sending, so you can save the operation first. If it throws, nothing is sent.
