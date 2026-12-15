---
"@polyester/sdk": patch
---

A throwing `console.warn` no longer fails a call: the unknown-enum warning still falls back to `"unspecified"`, and the outdated-SDK warning returns the response unchanged.
