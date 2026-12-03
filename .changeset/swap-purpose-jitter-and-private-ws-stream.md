---
"@polyester/sdk": patch
---

`Swap` exposes `purpose` (`user`, `yield_routing`, `emergency_fund_disposal`) and TWAP `jitterEnabled`, and `client.swap.subscribe` / `realtime.connectPrivateSwaps` stream live swaps over the private WebSocket `SWAPS` channel.
