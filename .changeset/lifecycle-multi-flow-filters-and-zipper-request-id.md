---
"@polyester/sdk": minor
---

`client.lifecycle.listFlows` and `listAccountFlows` replace single `flowKind`/`flowState` filters with `flowKinds`/`flowStates` arrays (breaking), and `LifecycleFlowSummary` and `LifecycleFlowTxMatch` expose optional decimal `zipperRequestId` (preserving `"0"`).
