---
"@polyester/sdk": patch
---

`Order.origin.triggerType` decodes `"pov"`, order error details include the POV validation codes, and new client order IDs on `create`, `modify`, and `batchReplace` reject the reserved `trg:` prefix while lookup, cancel, and target keys continue accepting trigger-assigned `trg:` IDs.
