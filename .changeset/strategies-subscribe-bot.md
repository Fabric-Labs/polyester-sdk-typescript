---
"@polyester/sdk": patch
---

Add `strategies.subscribeBot({ botId, subaccountId, onEvent })` for live bot updates from `private:strategies:bot:{subaccountId}:proto`. It emits a `getBot` snapshot on every (re)subscribe, then only updates at a higher version per bot, and passes through updates for a later bot on the same subaccount. Updates carry no log lines: re-read `listBotLogs` after each one.
