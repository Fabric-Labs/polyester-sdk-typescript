---
"@polyester/sdk": patch
---

An order or trigger write whose deadline lies too far ahead of the exchange clock (`REQUEST_TIMESTAMP_AHEAD`) throws a retryable `TimestampSkewError` instead of `PreconditionFailedError`, with `detail.deadlineHorizon` carrying the clock reading, deadline, and limit in milliseconds.
