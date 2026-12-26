---
"@polyester/sdk": patch
---

A prepared Trading withdraw resends the identical request, also past its deadline, once an earlier `submit` may have been accepted. Before, it signed a new request under the same key, which the server refused with `IDEMPOTENCY_CONFLICT`.
