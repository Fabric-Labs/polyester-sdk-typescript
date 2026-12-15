---
"@polyester/sdk": patch
---

A transfer code this SDK build doesn't name yet now reads `code_<n>` (for example `code_1200`) in the `type` of ledger and order transfers, instead of `unspecified`. Known codes and the real `unspecified` (0) are unchanged. The new `UnknownTransferCodeLabel` type names this form.
