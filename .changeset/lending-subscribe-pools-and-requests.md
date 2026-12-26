---
"@polyester/sdk": patch
---

Adds `lending.subscribePools`, which streams `public:lending:pools` as `LendingPoolUpdate`s: the figures `listPools` returns, `version` included. It emits every update in the order it arrives; `version` compares for equality only. Adds `lending.subscribeRequests`, which streams `private:lending:account:{accountId}` as `LendingRequestUpdate`s: `request` and `withdrawal_queue` name a lending request to read again with `getRequest`, and `liquidation` says to read `getAccount` again.
