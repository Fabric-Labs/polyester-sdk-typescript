---
"@polyester/sdk": minor
---

Breaking: error detail codes the server no longer names are gone from the types. In `withdraw`, `FAILED_PRECONDITION` is now `WITHDRAWAL_NOT_ACCEPTED`, `WITHDRAWAL_UNRESOLVED` or `WITHDRAWAL_CAPACITY_EXCEEDED`, `NOT_FOUND` is now the code of the missing resource, and `INVALID_ACTION`, `SIGNATURE_REQUIRED`, `SIGNATURE_SCHEME_UNSUPPORTED`, `SIGNER_WALLET_INVALID` and `CHAIN_METADATA_UNAVAILABLE` are removed. Also removed: `NOT_FOUND` in `market_data`, `CONFLICT` in `internal_transfer`, and the account and wallet codes in `ledger`.
