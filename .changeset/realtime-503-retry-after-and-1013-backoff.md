---
"@polyester/sdk": patch
---

Realtime token requests honor `Retry-After` on HTTP 503 responses, and the private order WebSocket retries close code 1013 with jittered backoff of at least 1 second.
