---
"@polyester/sdk": patch
---

`expandColumnarTimestampsSec` and `columnarTimestampSecAt` take the response's `bucket`: point i is at `startTsSec + i * bucket` and the last at `endTsSec`, which can follow the point before it by less than a bucket. Pass the whole balance or equity history response to get each point's time.
