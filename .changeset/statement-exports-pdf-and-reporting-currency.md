---
"@polyester/sdk": patch
---

`client.statementExports.create` accepts `format` (`"csv"` or `"pdf"`, rejecting `"pdf"` client-side unless `type` is `"account_statement"`) and `reportingCurrency`, and `StatementExport` exposes both fields.
