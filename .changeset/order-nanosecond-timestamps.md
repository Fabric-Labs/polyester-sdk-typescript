---
"@polyester/sdk": minor
---

Orders now carry `createdTsNs` and `terminalTsNs`, the exact Unix-nanosecond times as decimal strings, next to the millisecond `createdTs` and `terminalTs`. Two orders that end within the same millisecond no longer read as simultaneous. An open order's `terminalTsNs` is `"0"`, matching its `terminalTs` of `0`.
