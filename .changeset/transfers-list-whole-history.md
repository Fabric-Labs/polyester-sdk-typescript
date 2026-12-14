---
"@polyester/sdk": patch
---

`transfers.list` without a lower time bound now pages through the whole transfer history instead of the last 7 days. Follow `nextPageToken` until it comes back empty, because a page can hold fewer rows than `limit`, or none, and still be followed by another. A set lower bound still limits the range to 31 days.
