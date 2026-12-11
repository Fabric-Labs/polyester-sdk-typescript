---
"@polyester/sdk": patch
---

`client.transfers.list` accepts `timestampMinUs` and `timestampMaxUs`: inclusive microsecond bounds as `bigint`, sent unchanged, so consecutive history windows can end one microsecond before the next starts. Each one replaces its millisecond counterpart, and passing both for the same edge throws.
