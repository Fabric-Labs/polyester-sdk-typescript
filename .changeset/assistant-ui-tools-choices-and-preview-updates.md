---
"@polyester/sdk": minor
---

`client.assistant` renames pegged-limit preview `offsetTicks` to `offsetIncrements` (breaking), adds `submitUiToolResult`, `uiTools`/`clientSessionId`/`assistantMayOpen` on `sendMessage`, `ui_tool_requested`/`ui_tool_resolved`/`choices_offered` run events, `choices` on `AssistantMessage`, `uiToolStatus` on assistant error details, and expanded approval previews (POV, iceberg `displayQuantity`, market `maxSlippage`, attached-exit `triggerPriceSource`/trailing-stop slippage, `cancel_orders` `triggers`/`clientOrderId`, `order_change` attached exits/`behavior`, and `swap` TWAP).
