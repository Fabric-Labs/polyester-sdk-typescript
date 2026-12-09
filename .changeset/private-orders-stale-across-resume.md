---
"@polyester/sdk": patch
---

Keep the private order and swap streams' stale marker across a reconnect or resubscribe until the stream shows the view current again (`Available`, or a `Ready` with no `Unavailable` before it), instead of clearing it as soon as the server acknowledges the subscription. A consumer that joins during the handshake now receives the cached rows with their stale marker.
