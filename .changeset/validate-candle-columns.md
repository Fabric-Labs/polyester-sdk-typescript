---
"@polyester/sdk": patch
---

Reject misaligned candle columns with a `ValidationError` in `listColumnar`, `listColumnarInts`, and `listIndexPrice`. Reference candles use their own timestamps. Empty quote volume and closed flag arrays remain supported.
