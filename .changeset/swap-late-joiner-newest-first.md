---
"@polyester/sdk": patch
---

A `swap.subscribe` that joins an account stream already open gets its `onSnapshot` newest first, including swaps created after the stream started.
