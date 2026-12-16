---
"@polyester/sdk": patch
---

Bot and `bot_paused` notification pause reasons add `missing_exit_order`: the bot could not find a completed exit order, and any remaining position is unprotected.
