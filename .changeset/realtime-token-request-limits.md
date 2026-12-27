---
"@polyester/sdk": patch
---

Realtime token requests time out after 15 seconds and retry, stop when the last subscription that needs them ends, and refuse a response over 64 KiB.
