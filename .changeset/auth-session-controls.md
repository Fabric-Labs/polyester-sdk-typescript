---
"@polyester/sdk": patch
---

`client.auth` adds `listSessions`, `endSessions` and `signOut` to review and end signed-in sessions. Where session management is off they reject with `NotImplementedError`. `login` takes an optional `installationId`, remembered for `refreshSession`, so the session list groups an install's sessions as one device. `AUTH_SESSION_ENDED` maps to a non-retryable `AuthenticationError`. Session account activity reports `sessionsEnded`.
