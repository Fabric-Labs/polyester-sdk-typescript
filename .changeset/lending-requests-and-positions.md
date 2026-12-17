---
"@polyester/sdk": patch
---

`client.lending` adds `getRequest` and `listRequests` to read an account's lending requests and their results, with the `lrq_` public ID prefix, and `getAccount` to read the account's supplied and borrowed amounts per pool together with an opaque `version`. Pools and emergency funds carry an opaque `version`/`poolVersion` string to compare snapshots.
