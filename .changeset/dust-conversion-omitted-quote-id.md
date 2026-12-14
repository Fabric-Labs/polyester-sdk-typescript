---
"@polyester/sdk": patch
---

`dustConversion.quote` returns an empty `quoteId` when nothing converts. It threw a `ValidationError` once the server stopped sending it.
