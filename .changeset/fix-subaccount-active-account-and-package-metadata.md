---
"@polyester/sdk": patch
---

- Keep the selected subaccount's `smartAccountAddress` and `label` in `auth.getState().activeAccount` and `stateChange` events across `switchAccount()`, `refreshSession()`, `hydrateAuthState()`, and `restoreSession()`, reverting to the main account address when switching back to the main account.
- Include `manifest.json` and `environments.json` at the published npm package root so backend SDK version checks can read both files from published builds.
