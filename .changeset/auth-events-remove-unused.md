---
"@polyester/sdk": minor
---

Breaking: removed unused `error` and `servicesReady` keys from `AccountSignerAuthEvents`. Neither event was ever emitted by `AccountSignerAuthService`; auth methods reject their promises directly with typed errors and browser client services are created lazily on access.
