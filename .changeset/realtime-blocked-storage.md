---
"@polyester/sdk": patch
---

Realtime `subscribe()` no longer throws when the browser blocks site data. Centrifuge reads `localStorage` when its client is built, and with site data blocked that read throws a `SecurityError`. The error now reaches the subscription's `onError` as a `transport_load` error, so the snapshot half of `snapshotThenStream` still loads.
