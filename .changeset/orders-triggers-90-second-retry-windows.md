---
"@polyester/sdk": patch
---

Document the backend's longer retry windows on `client.orders` and `client.triggers`: client order and trigger IDs stay reserved, and `modify` and `batchReplace` results replay, for 90 seconds (up from 60), and a `batchCreate` `requestId` replays for 90 seconds of the first attempt (down from 15 minutes). Behavior is unchanged.
