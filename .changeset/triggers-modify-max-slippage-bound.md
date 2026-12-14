---
"@polyester/sdk": patch
---

`triggers.modify` no longer refuses a `maxSlippage` above 10000 bps locally. The server checks the cap for the trigger's kind and side.
