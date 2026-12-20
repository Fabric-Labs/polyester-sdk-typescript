---
"@polyester/sdk": patch
---

Reject unpaired UTF-16 surrogates in idempotency keys with `ValidationError` before transport across internal transfers and sibling services, and cap `balances.subscribe` snapshot retries at 3 attempts with jittered exponential backoff (1s to 30s) before pausing until the next reconnect or resubscribe.
