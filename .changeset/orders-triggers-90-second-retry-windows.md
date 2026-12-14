---
"@polyester/sdk": patch
---

Clarify the retry windows for `client.orders` and `client.triggers`. Retry `batchCreate` with the same request ID and payload only within 90 seconds of the first attempt. A later retry can place the orders again. Client order IDs stay reserved for at least 90 seconds after the order ends. Trigger and OCO client IDs stay reserved for 90 seconds after the trigger or both legs end. The 90-second replay window starts at the final answer for `modify` and at acceptance for `batchReplace`. A `batchCancel` retried with the same request ID replays its answer within 90 seconds of the first attempt, down from 2 minutes. After that a repeat is a new request. `cancelAll` keeps its 2-minute window.
