---
"@polyester/sdk": patch
---

`client.notifications` adds the `"bots"` category, `bot_orders_refused`, `bot_orders_resumed`, `bot_paused`, `bot_calls_failing`, `bot_calls_recovered` and `bot_message` notification types, and the `"bot"` detail payload with `callFailures`, the bot's `message` (untrusted plain text) and `heldBackMessages`.
