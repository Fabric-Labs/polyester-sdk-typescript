---
"@polyester/sdk": patch
---

Adds `lending.subscribePools`, which streams `public:lending:pools` as `LendingPoolUpdate`s: the figures `listPools` returns, with the update's stream `position` (`epoch`, `sequence`) in place of `version`. It emits only an update newer than the last one for its pool. Adds `lending.subscribeRequests`, which streams `private:lending:account:{accountId}` as `LendingRequestUpdate`s, each naming a lending request to read again with `getRequest`.
