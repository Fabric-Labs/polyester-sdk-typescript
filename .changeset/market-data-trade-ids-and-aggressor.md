---
"@polyester/sdk": minor
---

Breaking: market trades replace `matchId`, `isBuy` and `sideLabel` with `firstTradeId` and `lastTradeId`, the trade IDs the print covers, `aggressorSide` (`buy`, `sell`, or `none` for an auction print) and `tradeType` (`continuous` or `auction`). Dedupe `marketData.subscribeTrades` and walk `marketData.listTrades` by `lastTradeId`.
