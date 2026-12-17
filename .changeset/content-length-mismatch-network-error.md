---
"@polyester/sdk": patch
---

In Node, a response body cut short on a `Connection: close` response (`UND_ERR_RES_CONTENT_LENGTH_MISMATCH`) now maps to a retryable `NetworkError`, as the same drop already did on keep-alive connections, instead of a non-retryable `InternalServerError`.
