---
"@polyester/sdk": patch
---

Use `acc_`-prefixed account IDs in private realtime channel names (Centrifuge and private order/swap WebSocket subscribe tokens) and normalize bare account IDs for `accounts.resolve` `id`/`public_id` hints so callers passing bare base58 IDs work seamlessly with devnet 0.94.2. If you pass raw channel names directly to `realtime.subscribe` or `connectProtoChannel`, use the full `acc_…` ID because bare channel IDs are now rejected by the server.
