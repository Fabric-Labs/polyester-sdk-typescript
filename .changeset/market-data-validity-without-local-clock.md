---
"@polyester/sdk": patch
---

`marketData.subscribePriceBand` no longer turns live bands `unknown`, or keeps expired ones, on a device whose clock is wrong: a band's validity is timed from its arrival.
