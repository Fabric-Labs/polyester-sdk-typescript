---
"@polyester/sdk": patch
---

`Trigger` adds `hold`, the trading balance a live trigger holds, and `fireRefusalReason`, why its latest fire was refused while it stays live. Trigger failure reasons add `exit_price_out_of_bounds` and `exit_margin_insufficient`, which are temporary: the trigger tries again.
