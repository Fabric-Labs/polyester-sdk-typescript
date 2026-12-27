---
"@polyester/sdk": patch
---

The transfers `timestampMax` filter includes the whole millisecond. It left out transfers made up to 999 microseconds after that millisecond began.
