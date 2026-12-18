---
"@polyester/sdk": patch
---

`client.strategies` adds `listBotDecisions`, a bot's decisions that did something, newest first, a page at a time with the `archived` history no longer listed; `getBotOrderDecision`, the decision that placed one of a bot's orders and the ones that cancelled it, by client order ID; and `listBotActivityHours`, a bot's hourly activity over a window of up to 31 days.
