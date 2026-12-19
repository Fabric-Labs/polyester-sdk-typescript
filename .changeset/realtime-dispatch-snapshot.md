---
"@polyester/sdk": patch
---

Fix a realtime subscription error or close being delivered to a consumer registered while it was being dispatched. A resubscribe from `onError` no longer receives the same error again and starts extra recovery attempts. Every subscription event now reaches only the consumers registered when it started, and skips those removed during it.
