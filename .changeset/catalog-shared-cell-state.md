---
"@polyester/sdk": patch
---

`catalog.state()` reflects the snapshot in a shared `catalogCell` when another client loaded it, instead of staying `empty` or reporting an old source.
