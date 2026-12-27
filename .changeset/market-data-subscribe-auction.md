---
"@polyester/sdk": patch
---

Adds `marketData.subscribeAuction`, which streams a pair's live call auction from `public:spot:market:auction:{symbolId}:proto` as the `LiveAuction` that `getAuction` returns. It seeds each connection with `getAuction`, emits only newer states by `epoch`, `updateId` and `asOfTsNs` (a state with both at 0 is a reset), and emits phase `unknown`, never `closed`, when no newer state arrives within its validity or `getAuction` refuses it.
