---
"@polyester/sdk": patch
---

`client.internalTransfers` adds `hashBatchRequest` and `computeInternalTransferBatchRequestHash`, accepts `expectedRequestHash` on `getBatch` and `abandonBatch`, exposes `requestHash` on key-based batch reads, and maps `BATCH_REQUEST_HASH_MISMATCH` to a non-retryable `PreconditionFailedError`.
