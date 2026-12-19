---
"@polyester/sdk": patch
---

Fix `events.once()` running twice when a listener emits the same event, such as calling `logout()` from a `stateChange` listener. A listener removed during an emission, by a nested emit or an earlier listener, is no longer called for the rest of that emission.
