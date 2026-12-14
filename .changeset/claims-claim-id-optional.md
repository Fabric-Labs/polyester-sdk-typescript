---
"@polyester/sdk": minor
---

Breaking: `DailyClaimStatus.claimId` is `undefined` until today's claim is created, so while `state` is `available` or `unavailable`. It was an empty string, and `claims.getDailyClaimStatus` threw a `ValidationError` once the server stopped sending it.
