---
"@polyester/sdk": patch
---

`balances.subscribe` no longer requests a snapshot every round trip while snapshots answer from behind the stream. The first reload for a sequence gap or a new epoch is still immediate; further ones back off with jitter (1s to 30s), and the updates received meanwhile are kept, so balances catch up as soon as a snapshot reaches them. A snapshot that still answers the previous epoch no longer makes the subscription ignore the new one.
