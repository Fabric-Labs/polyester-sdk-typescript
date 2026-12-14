---
"@polyester/sdk": patch
---

`swap.create` refuses an idempotency key starting `aw:` with the swap code `IDEMPOTENCY_KEY_RESERVED` (`ValidationError`). That prefix is reserved for auto-withdraw conversions.
