---
"@polyester/sdk": patch
---

Doc comment fixes: after a `ClaimOutcomeUnknownError`, `claims.claimDailyReward()` says to poll until the claim's `state` is `claimed`, not its `claimId`. `changelog.getPost()` says a release post's slug is `v<releaseVersion>`, such as `v0.92.9`. `StatementExportDownloadUrl.filename` lists the `order-history-<exportId>` and `trade-history-<exportId>` names. Behavior is unchanged.
