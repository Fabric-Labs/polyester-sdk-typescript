---
"@polyester/sdk": patch
---

`client.internalTransfers.hashBatchRequest` and the standalone `computeInternalTransferBatchRequestHash` export compute the SHA-256 create-request fingerprint (omitted leg accounts default to the main account in the standalone helper), `getBatch` and `abandonBatch` accept `expectedRequestHash`, key-based batch reads expose `requestHash`, and `BATCH_REQUEST_HASH_MISMATCH` maps to a non-retryable `PreconditionFailedError`.
