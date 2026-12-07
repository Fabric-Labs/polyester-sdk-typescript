---
"@polyester/sdk": patch
---

Private order WebSocket streams scope `stale.orderIds` strictly to `ORDER_UNAVAILABLE` (marking the whole view stale for other reasons) and keep `stale` ordered before `ready` on late-consumer catch-up.
