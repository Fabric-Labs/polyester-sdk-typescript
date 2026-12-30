# @polyester/sdk

## 0.39.0

Targets Polyester backend 0.94.16

### Minor Changes

- Breaking: removed unused `error` and `servicesReady` keys from `AccountSignerAuthEvents`. Neither event was ever emitted by `AccountSignerAuthService`; auth methods reject their promises directly with typed errors and browser client services are created lazily on access. ([#370](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/370))

- Breaking: error detail codes the server no longer names are gone from the types. In `withdraw`, `FAILED_PRECONDITION` is now `WITHDRAWAL_NOT_ACCEPTED`, `WITHDRAWAL_UNRESOLVED` or `WITHDRAWAL_CAPACITY_EXCEEDED`, `NOT_FOUND` is now the code of the missing resource, and `INVALID_ACTION`, `SIGNATURE_REQUIRED`, `SIGNATURE_SCHEME_UNSUPPORTED`, `SIGNER_WALLET_INVALID` and `CHAIN_METADATA_UNAVAILABLE` are removed. Also removed: `NOT_FOUND` in `market_data`, `CONFLICT` in `internal_transfer`, and the account and wallet codes in `ledger`. ([#365](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/365))

- Breaking: market trades replace `matchId`, `isBuy` and `sideLabel` with `firstTradeId` and `lastTradeId`, the trade IDs the print covers, `aggressorSide` (`buy`, `sell`, or `none` for an auction print) and `tradeType` (`continuous` or `auction`). Dedupe `marketData.subscribeTrades` and walk `marketData.listTrades` by `lastTradeId`. ([#348](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/348))

- Breaking: `OrderErrorCode` renames `BORROW_NOT_AVAILABLE` to `ASSET_NOT_BORROWABLE` and adds `BORROW_CAPACITY_UNAVAILABLE`, `ACCOUNT_MARGIN_NOT_ENABLED`, `ACCOUNT_DEBT_LIMIT_REACHED`, `BORROW_APR_ABOVE_LIMIT`, `INSUFFICIENT_MARGIN`, `INDEX_PRICE_STALE`, `INDEX_PRICE_UNAVAILABLE`, `LENDING_POOL_UNAVAILABLE`, `ACCOUNT_LIQUIDATING`, `CAPITAL_VIEW_UNAVAILABLE`, `CANCEL_ALL_AFTER_KEY_LIMIT_REACHED`, `API_KEY_CANCEL_ON_DISCONNECT_DENY` and `TRIGGER_STOPPING`. ([#348](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/348))

- Breaking: trigger `failureReason` and `fireRefusalReason` labels follow the order error codes they now share. Renamed: `tick_size` to `price_tick_size`, `step_size` to `qty_step_size`, `min_quantity` to `min_qty`, `max_quantity` to `max_qty`, `invalid_sizing` to `bad_qty`, `limit_price_invalid` to `bad_price`, `qty_invalid` to `trigger_qty_invalid`, `duplicate_client_id` to `conflict_duplicate_client_order_id`, `engine_busy` to `unavailable`, `rate_limited` to `rate_limit_exceeded`, `mode_not_supported` to `trigger_type_not_supported` and `triggers_exhausted` to `trigger_capacity_reached`. Removed `missing_reason_code` and `fee_ceiling_exceeded`. Added `insufficient_margin`, `index_price_stale`, `lending_pool_unavailable`, `account_liquidating` and `capital_view_unavailable`. ([#348](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/348))

- Breaking: removes `networkFeeTsSec` from `ZipperAssetChainVariant` and the enriched catalog chain type. The backend sends no fee timestamp, so it was always `0`. `networkFee` is unchanged. ([#366](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/366))

### Patch Changes

- Adds `apiKeys.policies.subscribePolicies`, which streams the root account's API key policy updates from `private:auth:api-policies:{accountId}:proto`, or with `delegated: true` the policies of keys on subaccounts it administers, as `get` returns them. ([#351](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/351))

- The assistant's `balances_table` view adds `side`, which balance it shows (`funding`, `trading`, or both when `unspecified`), and `totalValue`, its worth in USDT. ([#365](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/365))

- `AUTH_ACCOUNT_CAPACITY_REACHED`, from a wallet login or `subaccounts.create` that would create an account, throws a non-retryable `PreconditionFailedError` instead of a retryable `RateLimitError`. ([#365](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/365))

- `auth.setAccountSigner(null)` now clears any constructor-configured `accountSigner` or factory as well, so subsequent `login()`, `refreshSession()`, and `restoreSession()` calls no longer invoke the cleared signer. ([#369](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/369))

- Wallet login takes an optional `invitationCode`, for creating an account while signup requires an invitation. ([#365](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/365))

- When the rate limiter itself is down (`authority_unavailable`), a refused order or trigger write throws a non-retryable `OutcomeUnknownError` instead of a retryable `RateLimitError`, since it may already have been taken. Other calls throw a retryable `ServiceUnavailableError`. `orders.createOrderList` also reports a timeout or dropped connection as `OutcomeUnknownError`. ([#367](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/367))

- `expandColumnarTimestampsSec` and `columnarTimestampSecAt` take the response's `bucket`: point i is at `startTsSec + i * bucket` and the last at `endTsSec`, which can follow the point before it by less than a bucket. Pass the whole balance or equity history response to get each point's time. ([#348](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/348))

- `balances.subscribe` no longer shows an older Funding balance, or repeats one, when Funding changes while Trading balances reload. ([#368](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/368))

- - Keep `catalog.state()` in `"stale"` with its refresh error after a failed `refresh()` when a custom `catalogCell` returns a copy of the same snapshot, until a different snapshot replaces it. ([#374](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/374))
  - Report throwing `onOpen` and `onClose` callbacks as `"subscribed_handler"` and `"unsubscribed_handler"` instead of `"publication_handler"` on ready-gated and private realtime streams.
- With a shared `catalogCell`, `catalog.state()` goes from `stale` to `fresh` once another client replaces the snapshot this client failed to refresh. ([#373](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/373))

- `catalog.state()` reflects the snapshot in a shared `catalogCell` when another client loaded it, instead of staying `empty` or reporting an old source. ([#371](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/371))

- `realtime.disconnect()` now clears pending lapse timers for `marketData.subscribePriceBand` and `marketData.subscribeAuction` immediately instead of keeping Node alive until they expire. ([#375](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/375))

- `realtime.disconnect()` called from inside `onEvent` stops the rest of the current batch in `marketData.subscribeTrades`, `transfers.subscribe`, `triggers.subscribeEvents` and `swap.subscribe`, as unsubscribing does. `disconnectPrivate()` does the same for the private streams. ([#372](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/372))

- `lending.getAccount` returns the account's margin `health` (`healthFactor` and `valuedAt`), and `healthStatus`, which says why when there is no figure. ([#363](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/363))

- `lending.getAccount` returns `liquidationStatus`, the open `liquidation` and the `lastLiquidation` that ended. Only `not_liquidating` means no liquidation is open; `liquidation_unavailable` and `unspecified` mean it is not known. ([#365](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/365))

- Adds `lending.listLiquidationReceipts` and `lending.getLiquidationReceipt`, which show what a liquidation sold, repaid and charged. ([#367](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/367))

- `LendingPool` and `LendingPoolUpdate` add `minSupply`, the least amount one supply may carry, and `amountDecimals`, the most decimal places an amount of the asset may have. ([#363](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/363))

- `lending.repay` reports a timeout, dropped connection or bare 502/504 as a non-retryable `OutcomeUnknownError`, as `lending.supply` and `lending.withdraw` do, since the repay may already have been taken. Resend the identical input with the same `requestId` and `notAfter`. ([#364](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/364))

- Adds `lending.repay`, which repays a borrow with a decimal `amount` or `all: true`. Its request reads back with the command `repay_debt`, and `poolRefusal` adds `nothing_owed` and `repay_all_not_covered`. `REPAY_ALREADY_OPEN` throws a retryable `ServiceUnavailableError`. ([#348](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/348))

- Adds `lending.subscribePools`, which streams `public:lending:pools` as `LendingPoolUpdate`s: the figures `listPools` returns, `version` included. It emits every update in the order it arrives; `version` compares for equality only. Adds `lending.subscribeRequests`, which streams `private:lending:account:{accountId}` as `LendingRequestUpdate`s: `request` and `withdrawal_queue` name a lending request to read again with `getRequest`, and `liquidation` says to read `getAccount` again. ([#351](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/351))

- Market data, heatmap and order book errors carry the server's own error `code`: the `market_data` detail adds codes such as `UNAVAILABLE`, `PRICE_BAND_STALE` and `AUCTION_UNKNOWN`, and order book errors get a new `orderbook` detail. ([#365](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/365))

- Adds `marketData.getAuction`, a market's live call auction: its `phase`, `closeAtMs`, `indicativePrice`, `executableQty`, and `imbalanceQty` with `imbalanceSide`. ([#348](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/348))

- Adds `marketData.subscribeAuction`, which streams a pair's live call auction from `public:spot:market:auction:{symbolId}:proto` as the `LiveAuction` that `getAuction` returns. It seeds each connection with `getAuction`, emits only newer states by `epoch`, `updateId` and `asOfTsNs` (a state with both at 0 is a reset), and emits phase `unknown`, never `closed`, when no newer state arrives within its validity or `getAuction` refuses it. ([#350](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/350))

- `marketData.listTrades` takes `throughTradeId` to return trades up to and including that trade ID. ([#348](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/348))

- `marketData.subscribePriceBand` no longer turns live bands `unknown`, or keeps expired ones, on a device whose clock is wrong: a band's validity is timed from its arrival. ([#367](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/367))

- `marketOverview.subscribe` copies `symbolIds` and `sparklineIntervals`, so changing the arrays later no longer changes what a reconnect loads. ([#367](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/367))

- Telegram approval `notSentReason` adds `trigger_changed_before_send`, for an approved trigger that changed before the action was sent, so nothing was sent. ([#352](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/352))

- `orders.create`, `orders.preview` and `orders.batchCreate` items take `allowBorrow`, which lets an order borrow what the account is short of. It cannot be combined with attached risk. ([#367](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/367))

- Order `cancelReason` adds `liquidation` and `borrow_paused`, and trigger `cancelReason` adds `liquidation`. ([#363](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/363))

- `orders.batchCreate` and `orders.batchCancel` throw a non-retryable `OutcomeUnknownError` when the exchange is busy or unavailable, since some items may already have been taken. Resend the same items with the same `requestId` within 90 seconds. ([#367](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/367))

- `CANCEL_ALL_AFTER_KEY_LIMIT_REACHED` throws a non-retryable `PreconditionFailedError` instead of a retryable `RateLimitError`: it clears only when another API key disarms its cancel-all-after timer. ([#348](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/348))

- `OrderErrorCode` adds `CREDIT_ORDER_NOT_MODIFIABLE`: `orders.modify` and `orders.batchReplace` refuse an order funded by borrowing. Cancel it and place another. ([#363](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/363))

- `orders.modify`, `orders.cancel` and `orders.cancelOrderList` take `dryRun` to check the request as a submit would now and change nothing. The result carries `dryRunResult`: whether a submit is `admissible` or its `rejection`, balance holds, the orders, triggers and order lists it would affect, legs it would not place, and market checks. Dry runs count against the read budget. ([#348](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/348))

- `orders.getDetails` returns `null` only when the order does not exist. An unknown or inaccessible `subaccountId` now throws `ResourceNotFoundError`. ([#367](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/367))

- Order `cancelReason` adds `margin_guard`, for an open order canceled because the account's margin may not cover it. ([#365](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/365))

- Order and trigger writes decide by the error code, not the HTTP status. `UNAVAILABLE`, `UPSTREAM_ERROR` and any other 503 whose code doesn't say that nothing changed throw a non-retryable `OutcomeUnknownError`: read the order back before sending it again. Refusals that changed nothing and can be retried, such as `ORDER_MODIFY_IN_PROGRESS` or `OCO_EXIT_WORKING`, stay retryable under any status, and `ACCOUNT_ROUTING_INVALID` is no longer retryable. A whole `orders.batchCreate` or `orders.batchCancel` refused with `SETTLEMENT_BACKLOGGED` is retryable, and one refused with `BORROW_CAPACITY_UNAVAILABLE` is an `OutcomeUnknownError`. ([#368](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/368))

- Adds `orders.subscribeOrderLists`, which streams an account's order list revisions from `private:spot:order-lists:{accountId}:proto` as the `OrderList` that `getOrderList` returns. Keep the highest `revision` per `orderListId`, and read lists again with `getOrderList` after a gap or a reconnect. ([#351](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/351))

- `client.partners` submits applications for the Quick Swap partner (broker) and ambassador programs, without sign-in. ([#365](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/365))

- `PolicyAction` adds `lending-repay` and `SubaccountPermission` adds `lending_repay`, for `lending.repay`. ([#348](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/348))

- Rate limit classes add `partner_application`. ([#365](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/365))

- Realtime token requests time out after 15 seconds and retry, stop when the last subscription that needs them ends, and refuse a response over 64 KiB. ([#367](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/367))

- Errors from the smart account's RPC, bundler and paymaster endpoints no longer contain API keys or passwords from their URLs. ([#367](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/367))

- `sendPolyesterUserOperation` takes `onSigned`, called with `{ userOpHash, nonce, validUntil }` after signing and awaited before sending, so you can save the operation first. If it throws, nothing is sent. ([#367](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/367))

- Bot `pauseReason` adds `market_closed`, and bot refusal codes add `dry_run_unavailable`. ([#348](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/348))

- - Isolate throwing `onError` callbacks across realtime streams and order book subscriptions so an error handler failure cannot re-trigger `onError` or leave an unhandled rejection. ([#370](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/370))
  - Finish tearing down terminated private order and swap stream channels before running `onError` or `onClose`, so replacement subscriptions opened inside `onError` stay active and connect.
  - Emit the regrouped order book view immediately when `setBucket()` is called inside a snapshot's `onEvent` callback (including after reconnects), without waiting for the next market update.
  - Reject superseded `auth.login()` calls with `AbortError` even when the pending signer or network step rejects afterward, and stop submitting `loginWithWallet` once superseded.
  - Allow `EventEmitter.off(event, callback)` to remove listeners registered with `once(event, callback)`.
- `subaccounts.list` returns `subaccountLimit`, the most sub-accounts the main account may create and how many are `used`. `AUTH_SUBACCOUNT_LIMIT_REACHED` throws a non-retryable `PreconditionFailedError` instead of a retryable `RateLimitError`. ([#363](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/363))

- User trade `liquidityLabel` adds `auction`, for a fill in a call auction's uncrossing. ([#348](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/348))

- A prepared Trading withdraw resends the identical request, also past its deadline, once an earlier `submit` may have been accepted. Before, it signed a new request under the same key, which the server refused with `IDEMPOTENCY_CONFLICT`. ([#365](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/365))

- The transfers `timestampMax` filter includes the whole millisecond. It left out transfers made up to 999 microseconds after that millisecond began. ([#367](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/367))

- `triggers.modify`, `triggers.cancel`, `triggers.cancelOco`, `triggers.pause` and `triggers.resume` take `dryRun` and return `dryRunResult`, as the order calls do. ([#348](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/348))

- `Trigger` adds `hold`, the trading balance a live trigger holds, and `fireRefusalReason`, why its latest fire was refused while it stays live. Trigger failure reasons add `exit_price_out_of_bounds` and `exit_margin_insufficient`, which are temporary: the trigger tries again. ([#365](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/365))

- Updates `viem` to 2.58.10, which depends on the patched `ws` 8.23.1 (GHSA-37g9-w4hg-h9qr). ([#367](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/367))

- VIP tiers from `vip.listTiers` add `subaccountLimit`, how many sub-accounts a main account at that tier may create. ([#365](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/365))

- Trading withdraws refused with `CONFLICT`, `FUNDS_LOCK_CONFLICT` or `WITHDRAWAL_UNRESOLVED`, and internal transfers refused with `FUNDS_LOCK_CONFLICT`, throw a non-retryable `OutcomeUnknownError`, since funds may already have moved. Keep the same idempotency key; never retry with a new one. ([#365](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/365))

- Withdraws, internal transfers, swaps and dust conversions throw a retryable `RequestDeadlineExceededError` on `REQUEST_DEADLINE_EXCEEDED`. Send the same request again, with the same idempotency key if it has one. ([#365](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/365))

## 0.38.3

Targets Polyester backend 0.94.12

### Patch Changes

- `autoWithdraw.setRule` names the destination or conversion source in its amount errors, such as `payout.destinations.2.maxAmount`. Its docs now say a conversion on a subaccount also needs `trade-spot` in the policy, and that a fixed payout's recipient can receive up to one network fee more than `amount`. ([#357](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/357))

- `balances.subscribe` no longer requests a snapshot every round trip while snapshots answer from behind the stream. The first reload for a sequence gap or a new epoch is still immediate; further ones back off with jitter (1s to 30s), and the updates received meanwhile are kept, so balances catch up as soon as a snapshot reaches them. A snapshot that still answers the previous epoch no longer makes the subscription ignore the new one. ([#357](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/357))

- `marketOverview.subscribe` keeps the row with the greatest version when updates arrive out of order before the first snapshot, instead of the last one to arrive. ([#357](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/357))

## 0.38.2

Targets Polyester backend 0.94.12

### Patch Changes

- Enforce the wire `int64` upper bound in strict market catalog converters (`decimalPriceToTicks`, `decimalQuantityToScaled`, `decimalQuoteAmountToScaled`), accept signed decimal amounts in display formatters such as `catalog.ledger.formatAmount`, preserve small positive representable shares in `povParticipation`, fix numeric nanosecond and pre-epoch millisecond conversions in timestamp utilities, and align the `completeThrough` JSDoc on statement exports with the Statements guide. ([#346](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/346))

## 0.38.1

Targets Polyester backend 0.94.12

### Patch Changes

- Fix catalog display formatters throwing on high-precision ledger balances and trade fees, and truncate display values toward zero instead of rounding balances up. Also include exact `listingAt` timestamps in `catalog.market.listPairs({ everListed: true })`, align JSDoc comments across `isRetryableError`, `cancelAll().matchedTriggers`, `batchReplace`, `getBatchReplaceStatus`, and `normalizePriceInput`, and trim `README.md` to a minimal quickstart with docs links. ([#345](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/345))

- Fix `formatUserFacingError()` telling users to try again after a write whose outcome is unknown. An `OutcomeUnknownError` (including `UserOperationSendTimeoutError`) wrapping a timeout or network error now reads "We couldn't confirm whether this went through. Check its status before trying again." instead of the transport error's retry copy. ([#343](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/343))

## 0.38.0

Targets Polyester backend 0.94.12

### Minor Changes

- Breaking: `assistant.setTelegramApprovalLimits` changes only the limits given and requires `expectedRevision` from the last read or save; set a limit to `null` to turn it off. Both Telegram approval limit reads return `revision`, and a stale save throws `RevisionConflictError` (`TELEGRAM_APPROVAL_LIMITS_REVISION_CONFLICT`). ([#325](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/325))

- `client.assistant` renames pegged-limit preview `offsetTicks` to `offsetIncrements` (breaking), adds `submitUiToolResult`, `uiTools`/`clientSessionId`/`assistantMayOpen` on `sendMessage`, `ui_tool_requested`/`ui_tool_resolved`/`choices_offered` run events, `choices` on `AssistantMessage`, `uiToolStatus` on assistant error details, and expanded approval previews (POV, iceberg `displayQuantity`, market `maxSlippage`, attached-exit `triggerPriceSource`/trailing-stop slippage, `cancel_orders` `triggers`/`clientOrderId`, `order_change` attached exits/`behavior`, and `swap` TWAP). ([#307](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/307))

- `client.autoWithdraw` moves to rule-addressed CRUD (`listRules`, `getRule({ ruleId })`, `setRule`, `setRuleEnabled({ ruleId, ... })`, `deleteRule`, and `previewRuns` replacing `previewRun`), introduces the open `payout` union (`sweep` with `target` and `keepAtLeast`) and explicit `conversion.sources` with presence-preserving `keepAtLeast`/`maxPerRun` caps, adds `runId`/`ruleId` on runs and `sellAmount` on preview conversions, and maps `AUTO_WITHDRAW_RULE_LIMIT_REACHED` (`detail.maxRules`) to `PreconditionFailedError` (breaking). ([#312](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/312))

- Breaking: `DailyClaimStatus.claimId` is `undefined` until today's claim is created, so while `state` is `available` or `unavailable`. It was an empty string, and `claims.getDailyClaimStatus` threw a `ValidationError` once the server stopped sending it. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- `client.lifecycle.listFlows` and `listAccountFlows` replace single `flowKind`/`flowState` filters with `flowKinds`/`flowStates` arrays (breaking), and `LifecycleFlowSummary` and `LifecycleFlowTxMatch` expose optional decimal `zipperRequestId` (preserving `"0"`). ([#307](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/307))

- Rename `StaticPeg` input field `offsetTicks` to `offsetIncrements` on `client.orders` (breaking). ([#302](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/302))

- Add `createPolyesterBetaEnvironment({ apiUrl, websocketUrl })` for the beta chain (888170), including its smart account deployment and trading gateway. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- Emit and accept canonical kind-prefixed public IDs (`acc_…`, `ord_…`, `trg_…`, `ol_…`, `bat_…`, `xfr_…`, `cnv_…`, `swp_…`, `pol_…`, `inv_…`, `stg_…`, `prop_…`, `bt_…`, `bot_…`, `lst_…`, `ret_…`, `conv_…`, `msg_…`, `run_…`, `apr_…`, `mem_…`, `img_…`, `setup_…`, etc.) natively across all typed SDK outputs, inputs, error details, and realtime private channels, and export the kind-aware public ID codec helpers (`publicIdPrefixes`, `formatPublicId`, `formatDecimalPublicId`, `parsePublicId`, `parseAnyPublicId`, `isPublicId`, `parseRoutePublicId`, and their types) from `@polyester/sdk`. ([#303](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/303))

  Breaking: SDK inputs, `switchAccount`/`hydrateAuthState`, and private subscriptions now strictly require canonical non-zero kind-prefixed IDs and reject bare base58 IDs, wrong-kind prefixes, leading `1`s, zero (`<prefix>_1`), and out-of-range values with `ValidationError`. Bumped `POLYESTER_SESSION_COOKIE_NAME` to `polyester_session_5` so legacy pre-upgrade bare-ID display cookies are cleanly ignored while keeping auth tokens intact. Finished-text backend IDs (`flow_…`, `ak_…`, `dq_…`, `twb_…`, `dcl_…`, EVM addresses, `clientOrderId`, `clientTriggerId`, `matchId`, `requestId`, etc.) remain unchanged. Also log a one-time warning in `enumLabel` when unknown nonzero protobuf enum values fall back to `"unspecified"`.
- Send the `Polyester-SDK` version header on every request and warn once when a newer SDK is available. ([#320](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/320))

- `client.strategies.resumeBot` now requires `expectedPauseId` (mapping `BOT_PAUSE_ID_MISMATCH` to `RevisionConflictError`) and `client.strategies.listBotLogs` removes `deployedAgain` (breaking). Also exposes `Bot.pauseId`, `Bot.attention`, `callSeq` on bot decisions and errors, `StrategyReference.botMarkets`, `BacktestReport.dataGapsLeftOut`, and explanation film `bars`, `steps[].sizing`, `watch.sizingStepId`, and `film_failed`/`settings_unsupported` absent reasons. ([#311](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/311))

- `client.strategies` adds `resumeBot`, accepts `settings` on `explain` (returning `effectiveSettings`, `requiredFunding`, and `SettingField.spend`), exposes `settings` and `initialBalances` on backtests, `requiredFunding` on deploy proposals and `FUNDING_BELOW_SPEND` error details, `version` on `getBot` alongside `formatBotUpdate`, `StrategyBotUpdate`, and `isStrategyBotNewer`, adds `order_update_unreadable`/`start_failed` pause reasons and `resume-strategy-bots` policy action, and removes the obsolete `failures_in_a_row`, `places_limit_orders`, `places_triggers`, and `NOTHING_TO_RETURN` enum values (breaking). ([#302](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/302))

- Breaking: ladder triggers take either `priceMin`, `priceMax` and `levels` or a `prices` list for custom levels, and size them with `sizeDistribution` (`even` by default, `linear_increasing`, `linear_decreasing`, `exponential` with `ratioBps`, or `custom` with `weightsBps`). A ladder's `configuration` reads `{ type: "unspecified" }`: read its `runtimeDetails` instead, which add `side`, `postOnly` and `customPrices`. `runtimeDetails.ladderDistribution` reads the new distribution names instead of `linear`, `geometric` and `weighted_favorable`. `ratioBps` and `weightsBps` are not returned on `runtimeDetails`, so callers who need them after create must store them. ([#327](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/327))

### Patch Changes

- Treat Connect `ABORTED` (HTTP 409) replies carrying a backend error detail—whether its error code is recognised or newer than this SDK build—as definite, non-retryable `PreconditionFailedError` refusals rather than retryable `TransientError`s, keeping only contract-retryable `claims` `CONFLICT` and unstructured `ABORTED` replies transient. ([#308](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/308))

- Account activity decodes guard-signer, withdraw/internal-transfer whitelist, auto-withdraw rule, and bridge-deposit entity kinds, actions (`added`, `exported`), system reasons (`chain_confirmed`, `auto_withdraw_rule_paused`), and detail payloads. ([#307](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/307))

- Account activity decodes the `strategy_bot_stopped` system reason and auth error details include `AUTH_STRATEGY_BOT_SUBACCOUNT_KEY_REFUSED`. ([#298](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/298))

- Account-scoped calls in `orders`, `triggers`, `balances`, `trades` and `tradingWithdraws` now read the active account when called, before waiting for the catalog, so an `auth.switchAccount()` during that wait can no longer redirect an order, trigger or withdrawal to the newly selected account. ([#335](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/335))

- Account and sub-account activity adds the `"deposit_destination"` entity kind and detail payload (`funding`/`trading`), plus `ruleId` and `name` on `"auto_withdraw_rule"` details. ([#312](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/312))

- `client.auth.refreshSession` takes an optional `installationId`. A page reload forgets the one passed to `login`, so pass it again to keep refreshed sessions grouped under their device. ([#330](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/330))

- `client.auth` adds `listSessions`, `endSessions` and `signOut` to review and end signed-in sessions. Where session management is off they reject with `NotImplementedError`. `login` takes an optional `installationId`, remembered for `refreshSession`, so the session list groups an install's sessions as one device. `AUTH_SESSION_ENDED` maps to a non-retryable `AuthenticationError`. Session account activity reports `sessionsEnded`. ([#327](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/327))

- `AutoWithdrawConversion` exposes `waitReason` (such as `"open_swap_limit"`) separately from terminal `skipReason`. ([#298](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/298))

- Auto-withdraw rules add the fixed payout mode `{ type: "fixed", destinations: [{ target, amount }] }`, which pays each destination an exact amount with the network fee on top, and run steps add `fixedAmount` and `fundsLocation`. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- Auto-withdraw rules add `updatedAt`, runs add `ruleName`, conversions add `payoutAssetId`, and run and step reasons add `converted_below_minimum`, `balance_no_longer_available`, `conversion_credit_pending` and `account_liquidating`. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- `client.autoWithdraw` adds `getRun({ runId })` and `listChecks`, which pages the account's scheduled checks newest first with each slot's `outcome` (`no_payout`, `run_started`, `deferred` or `missed`), reason, started or blocking run, and per-destination decision inputs. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- Count buffered wait time toward the 2-second incomplete Trading balance step timeout so a slow snapshot does not delay reload recovery. ([#318](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/318))

- Return transfers oldest first across all updates in a completed Trading balance step. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- Reject order and trigger batch cancellation responses whose accepted or rejected counts disagree with the individual results. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- Batched subscriptions (orders, trades, market trades, swaps, transfers, trigger events) stop delivering the rest of a batch, and call no `onError`, once the consumer unsubscribes, including from inside its own event handler. ([#323](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/323))

- Continue processing the remaining events in a batch when an `onError` callback throws. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- Preserve a successor bot’s update across reconnects while `strategies.subscribeBot` loads the original bot’s snapshot. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- Check the market catalog before opening `candles.subscribe` or `candles.subscribeInts`. If a refresh still cannot find the market, report the error through `onError`. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- Honor cancellation and the original request deadline while order book, order, trade and trigger reads wait for a shared catalog refresh. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- `ChangelogPostSummary` and `ChangelogPost` expose optional release banner `artwork` (`ChangelogPostArtwork`) alongside `parseChangelogArtworkDocument` and `parseChangelogArtworkSeed` helpers. ([#301](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/301))

- Doc comment fixes: after a `ClaimOutcomeUnknownError`, `claims.claimDailyReward()` says to poll until the claim's `state` is `claimed`, not its `claimId`. `changelog.getPost()` says a release post's slug is `v<releaseVersion>`, such as `v0.92.9`. `StatementExportDownloadUrl.filename` lists the `order-history-<exportId>` and `trade-history-<exportId>` names. Behavior is unchanged. ([#326](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/326))

- `connectedApps.getConnectionRequest` returns the offered `lendingPositionsConsentVersion`, `approveConnectionRequest` accepts it once the owner opts in, and connected apps report `lendingPositionsGranted`. ([#325](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/325))

- `ConnectedAppClient` exposes `clientIdHost`, `AppConnectionRequest` exposes `redirectLoopback`, and `ConnectedApp` exposes `redirectHost` and `redirectLoopback` for self-describing and loopback OAuth apps. ([#301](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/301))

- A connection listener removed and registered again during a status notification waits for the next status change. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- In Node, a response body cut short on a `Connection: close` response (`UND_ERR_RES_CONTENT_LENGTH_MISMATCH`) now maps to a retryable `NetworkError`, as the same drop already did on keep-alive connections, instead of a non-retryable `InternalServerError`. ([#328](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/328))

- Discard publications waiting for catalog readiness when the realtime client explicitly disconnects. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- `dustConversion.create` throws a non-retryable `PreconditionFailedError` with the `internal_transfer` code `ACCOUNT_LIQUIDATING` while the account is being liquidated. Quote again once the liquidation has ended. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- `dustConversion.quote` returns an empty `quoteId` when nothing converts. It threw a `ValidationError` once the server stopped sending it. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- `client.dustConversion.quote` accepts optional `sourceAssetIds` (up to 20 distinct asset IDs), `DustAssetEligibility` decodes `"no_balance"`, and `DUST_NOT_ELIGIBLE` errors expose per-asset `dustNotEligible` details (`sources` and `payoutRoundsToZero`) on `detail`. ([#307](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/307))

- Fix `events.once()` running twice when a listener emits the same event, such as calling `logout()` from a `stateChange` listener. A listener removed during an emission, by a nested emit or an earlier listener, is no longer called for the rest of that emission. ([#338](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/338))

- - Keep the selected subaccount's `smartAccountAddress` and `label` in `auth.getState().activeAccount` and `stateChange` events across `switchAccount()`, `refreshSession()`, `hydrateAuthState()`, and `restoreSession()`, reverting to the main account address when switching back to the main account. ([#339](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/339))
  - Include `manifest.json` and `environments.json` at the published npm package root so backend SDK version checks can read both files from published builds.
- Reject unpaired UTF-16 surrogates in idempotency keys with `ValidationError` before transport across internal transfers and sibling services, and cap `balances.subscribe` snapshot retries at 3 attempts with jittered exponential backoff (1s to 30s) before pausing until the next reconnect or resubscribe. ([#342](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/342))

- Add `client.integrators` (`@polyester/sdk/services/integrators`) wrapping `IntegratorRegistrationService` and `IntegratorApprovalService` for integrator registration profiles and per-account fee approvals, together with `integrators.v1.IntegratorErrorDetail` decoding, the `integrator_fee` transfer code, and the `read-integrator-fee-approvals` policy action. ([#311](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/311))

- `client.internalTransfers.hashBatchRequest` and the standalone `computeInternalTransferBatchRequestHash` export compute the SHA-256 create-request fingerprint (omitted leg accounts default to the main account in the standalone helper), `getBatch` and `abandonBatch` accept `expectedRequestHash`, key-based batch reads expose `requestHash`, and `BATCH_REQUEST_HASH_MISMATCH` maps to a non-retryable `PreconditionFailedError`. ([#298](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/298))

- A 504 whose body is JSON without a Connect `code` on `CreateApiKey`, `CreateApiPolicy`, `CreateSubaccountPolicy` and the other non-idempotent writes now throws a non-retryable `OutcomeUnknownError` instead of a retryable `ServiceUnavailableError`. Errors from non-2xx responses keep the real HTTP `status`. ([#329](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/329))

- `TransferCodeValue` and `client.transfers` decode and filter by the fifteen `lending_*` transfer codes. ([#302](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/302))

- Lending rate history points add `lenderAprPercent`, empty when no lender APR is recorded for the interval. ([#322](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/322))

- `client.lending` adds `getRequest` and `listRequests` to read an account's lending requests and their results, with the `lrq_` public ID prefix, and `getAccount` to read the account's supplied and borrowed amounts per pool together with an opaque `version`. Pools and emergency funds carry an opaque `version`/`poolVersion` string to compare snapshots. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- Add `client.lending` (`@polyester/sdk/services/lending`) wrapping `LendingReadService`, `LendingSettingsService`, and `LendingExplorerService` for public lending pool reads, authenticated per-account margin and auto-lend settings, and emergency fund and pool loss explorer queries, along with `liq_`/`lls_`/`lot_` public ID prefixes and `lending.v1.ErrorDetail` mapping. ([#311](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/311))

- `client.lending` adds `supply`, `withdraw` and `cancelWithdrawal`. Each call sends a `requestId` (generated when omitted) and a `notAfter` deadline (10 minutes ahead by default); pass both yourself to resend the identical request after an unknown outcome. `OUTCOME_UNKNOWN` throws `OutcomeUnknownError`, and `POSITION_CHANGED` throws `RevisionConflictError` with `detail.currentPositionRevision`. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- Clarify that `getFlow` also returns ledger-settled flows without a chain transaction, including internal transfers. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- `ZipperReasonCode` adds `withdrawal_rejected_before_payout` and `withdrawal_failed_after_destination_transaction`. A withdrawal that failed after its destination transaction and is under manual review carries the second. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- Market overview rows add `version`, and `marketOverview.subscribe` keeps a held row unless a buffered, live or refreshed snapshot row has a greater version. ([#341](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/341))

- `client.notifications` adds the `"auto_withdraw"` category, four `auto_withdraw_*` notification types, the `"auto_withdraw"` detail payload (`awrl_…`/`awr_…` IDs, `ruleName`, and `AutoWithdrawFundsLocation`), and the `stop_bot`, `resume_bot`, `return_bot_funds`, and `claim_daily_reward` Telegram approval actions. ([#307](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/307))

- Bot notices add `sentAt`, when a `bot_message` was sent; the notification's `createdAt` is its delivery, which can be later. ([#341](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/341))

- `client.notifications` adds the `"bots"` category, `bot_orders_refused`, `bot_orders_resumed`, `bot_paused`, `bot_calls_failing`, `bot_calls_recovered` and `bot_message` notification types, and the `"bot"` detail payload with `callFailures`, the bot's `message` (untrusted plain text) and `heldBackMessages`. ([#312](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/312))

- `TelegramApprovalAction` decodes `"cancel_swap"`. ([#302](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/302))

- `client.notifications` adds the `"lending"` category and the `margin_restricted`, `liquidation_started`, `liquidation_ended` and `lending_pool_covering` notification types, each with its own detail payload. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- Document that `orders.getDetails()` can throw a retryable `ServiceUnavailableError` right after an accepted create, before the new order is readable: retry with the same `orderId` or `clientOrderId`, and treat only `null` as not found. `orders.listOpen()` and `orders.listHistory()` document the same error while an order's current state is briefly unavailable. Behavior is unchanged. ([#304](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/304))

- `OrderTransfer` (from `orders.getDetails()` and `trades.list({ includeTransfers })`) exposes the exact nanosecond `tsNs` string alongside `timestamp`, so it can be compared with a balance snapshot's `tradingAppliedThroughTsNs`. ([#324](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/324))

- Reject invalid price buckets when creating a managed order book or calling `setBucket`. A rejected change keeps the previous grouping. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- Keep `setBucket` from publishing stale liquidity while a managed order book waits for a reset after a sequence gap. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- Reject and retry reconnect snapshots behind the last applied order book sequence in the same epoch. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- Return an empty `bookEpoch` after a live reset restarts the sequence until a snapshot establishes the new epoch. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- Order error details add the codes `CELL_BACKLOGGED`, `CELL_BOOK_FULL`, `OCO_EXIT_WORKING`, `PAIR_NOT_IN_SERVICE` and `SHARD_BACKLOGGED`. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- `client.orders` and `client.trades` add `integratorFee` on order intents (disallowed alongside `risk`) and `integratorId`/`integratorFee` on `UserTrade`, omit `MarketIoc.clientRefPriceTicks` when `clientRefPrice` is omitted, decode optional `Order.stpReducedQty`, allow repeated `clientOrderId` values in `batchCreate` for per-item server evaluation, and map `TRIGGER_WRITE_VERSION_MISMATCH` to `RevisionConflictError`. ([#311](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/311))

- `OrderErrorCode` adds `ROLE_MARGIN_TRADE_DENY`, `API_KEY_MARGIN_TRADE_DENY`, `POLICY_MARGIN_TRADE_DENY` and `BORROW_NOT_AVAILABLE`, which refuse an order that may borrow, and `TWAP_SIZE_VARIANCE_INVALID`. ([#341](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/341))

- `client.orders.getModifyOrderResult` reads an in-flight or answered modification outcome by `requestId`, `listOpen` and `listHistory` accept a `lineageId` filter, and `modify` and `batchReplace` accept an empty `newClientOrderId` as omission. ([#298](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/298))

- `client.orders` adds `createOrderList`, `cancelOrderList`, `getOrderList` and `listOrderLists` for an order list: a working limit order whose pending member, a limit order (`pendingOrder`) or a take-profit and stop-loss OCO (`pendingOco`), is submitted once it fully executes and settles. An OCO's legs are read by `takeProfitTriggerId` and `stopLossTriggerId`. Orders in a list carry `orderList` (`orderListId`, `role`), and `OrderErrorCode` adds `ORDER_LIST_NOT_SUPPORTED` and `ORDER_LIST_MEMBER_NOT_MODIFIABLE`. ([#327](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/327))

- `Order.origin.triggerType` decodes `"pov"`, order error details include the POV validation codes, and new client order IDs on `create`, `modify`, and `batchReplace` reject the reserved `trg:` prefix while lookup, cancel, and target keys continue accepting trigger-assigned `trg:` IDs. ([#301](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/301))

- An order or trigger write whose deadline lies too far ahead of the exchange clock (`REQUEST_TIMESTAMP_AHEAD`) throws a retryable `TimestampSkewError` instead of `PreconditionFailedError`, with `detail.deadlineHorizon` carrying the clock reading, deadline, and limit in milliseconds. ([#315](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/315))

- `Order.origin` decodes `"swap"` scope and public `swapId` (`swp_…`). ([#307](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/307))

- Adds the `TRAILING_LIMIT_PRICE_BUY_ONLY` order error code, returned when a maximum price is set on a trailing stop that sells. ([#315](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/315))

- Clarify the retry windows for `client.orders` and `client.triggers`. Retry `batchCreate` with the same request ID and payload only within 90 seconds of the first attempt. A later retry can place the orders again. Client order IDs stay reserved for at least 90 seconds after the order ends. Trigger and OCO client IDs stay reserved for 90 seconds after the trigger or both legs end. The 90-second replay window starts at the final answer for `modify` and at acceptance for `batchReplace`. A `batchCancel` retried with the same request ID replays its answer within 90 seconds of the first attempt, down from 2 minutes. After that a repeat is a new request. `cancelAll` keeps its 2-minute window. ([#315](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/315))

- `client.profitAndLoss.getTradingStatistics` accepts an explicit UTC `range` in addition to `window`, and daily PnL and trading statistics expose completed-sell counts, win rate, best/worst trade PnL, `sharpeDays`, `closedTradesAsOf`, `coverageStartTime`, and the closed-trade notices. ([#302](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/302))

- `ProfitAndLossNotice` decodes `"sharpe_zero_variance"` when a period has zero return variance (`sharpe` is `null`), and `listDaily` documents that days after the current UTC day are omitted. ([#307](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/307))

- `PolicyAction` adds `export-order-history` and `export-trade-history`, and `SubaccountPermission` adds `export_order_history` and `export_trade_history`. ([#325](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/325))

- `PolicyAction` adds `read-lending-settings`, `read-lending-positions`, `manage-lending-settings`, `enable-margin`, `lending-supply`, and `lending-withdraw`, and `SubaccountPermission` adds `read_lending_settings`, `read_lending_positions`, `manage_lending_settings`, `enable_margin`, `lending_supply`, and `lending_withdraw`. ([#315](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/315))

- `PolicyAction` adds `trade-margin` and `SubaccountPermission` adds `trade_margin`, for orders that may borrow. Only the main account's owner grants it; anyone else gets a `PermissionError` (`AUTH_OWNER_GRANT_REQUIRED`). ([#341](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/341))

- `priceAlerts.create` and `priceAlerts.update` report a timeout, dropped connection or bare 502/504 as a non-retryable `OutcomeUnknownError`, since the change may already have been applied; `list` stays retryable. ([#323](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/323))

- `priceAlerts.create` and `update` throw the new `PriceAlertAlreadyExistsError` (an `AlreadyExistsError`, code `"ALERT_ALREADY_EXISTS"`) when one of your active alerts already has the same market, direction, price source and price. Nothing is created or changed. Its `existingAlertId`, also on the alerts `detail`, is that other alert's ID. An `IDEMPOTENCY_CONFLICT` stays a plain `AlreadyExistsError`. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- An alerts `SERVICE_UNAVAILABLE` on `priceAlerts.create` or `update` now throws `OutcomeUnknownError` (`retryable: false`) instead of a retryable `ServiceUnavailableError`, because the change may have been applied. Resend the request with the same `idempotencyKey`, or list the alerts before retrying. `cancel` and `list` still throw a retryable `ServiceUnavailableError`, and `PRICE_UNAVAILABLE` still means nothing changed. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- `subscribePriceBand` no longer emits an expired `unknown` band after `realtime.disconnect()` drops the subscription, and `marketOverview.subscribe()` keeps the snapshot's price band when a buffered row with the same `lastTradeTsNs` carries an older one. ([#333](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/333))

- `marketData.subscribePriceBand` emits `state: "unknown"` as soon as a reconnect seed is refused `PRICE_BAND_STALE` or `PRICE_BAND_UNKNOWN`, instead of keeping the last band active until its `validUntilMs` passes. ([#329](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/329))

- Use `acc_`-prefixed account IDs in private realtime channel names (Centrifuge and private order/swap WebSocket subscribe tokens) and normalize bare account IDs for `accounts.resolve` `id`/`public_id` hints so callers passing bare base58 IDs work seamlessly with devnet 0.94.2. If you pass raw channel names directly to `realtime.subscribe` or `connectProtoChannel`, use the full `acc_…` ID because bare channel IDs are now rejected by the server. ([#302](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/302))

- Keep the private order and swap streams' stale marker across a reconnect or resubscribe until the stream shows the view current again (`Available`, or a `Ready` with no `Unavailable` before it), instead of clearing it as soon as the server acknowledges the subscription. A consumer that joins during the handshake now receives the cached rows with their stale marker. ([#309](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/309))

- Private order WebSocket streams scope `stale.orderIds` strictly to `ORDER_UNAVAILABLE` (marking the whole view stale for other reasons) and keep `stale` ordered before `ready` on late-consumer catch-up. ([#307](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/307))

- `profile.update` refuses an avatar URL that is not an uploaded avatar on the Polyester avatar host under your own root account. It throws a `ValidationError` with the profile code `PROFILE_AVATAR_URL_NOT_ALLOWED`. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- Realtime token requests honor `Retry-After` on HTTP 503 responses, and the private order WebSocket retries close code 1013 with jittered backoff of at least 1 second. ([#298](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/298))

- Cancel pending realtime connection and subscription token requests when a private stream unsubscribes or `realtime.disconnect()` / `disconnectPrivate()` runs before the request starts. ([#302](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/302))

- Stop snapshot retries and cancel queued order lifecycle callbacks when an explicit realtime disconnect drops the subscription. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- Fix a realtime subscription error or close being delivered to a consumer registered while it was being dispatched. A resubscribe from `onError` no longer receives the same error again and starts extra recovery attempts. Every subscription event now reaches only the consumers registered when it started, and skips those removed during it. ([#340](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/340))

- Realtime channel subscriptions (order book, candles, trades, balances, bots and the rest) now call `onClose` when their socket drops and `onOpen` again once they resubscribe, as private order streams already do. A snapshot still loading when the socket drops is discarded instead of being delivered during the outage, and a drop followed by a terminal close calls `onClose` once. ([#326](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/326))

- A subscriber added during event delivery starts with the next publication and receives `onOpen` before its first event. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- `auth.refreshSession()` now keeps an account selected with `switchAccount()` while the refresh was in flight, instead of restoring the account that was active when the refresh started. ([#336](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/336))

- `orders.subscribe` and `swap.subscribe` call no `onRemoved` for a publication once the consumer unsubscribes, including from inside `onEvent`. ([#326](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/326))

- A throwing `console.warn` no longer fails a call: the unknown-enum warning still falls back to `"unspecified"`, and the outdated-SDK warning returns the response unchanged. ([#323](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/323))

- A request refused for an outdated SDK throws `PreconditionFailedError` with the detail `{ service: "request", code: "SDK_VERSION_UNSUPPORTED" }` over both ConnectRPC and REST. ([#322](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/322))

- Update `permissionless` to `0.5.2` so importing `@polyester/sdk/smart-account` after `npm install` no longer crashes Node with `ERR_MODULE_NOT_FOUND: Cannot find package 'ox'`. ([#334](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/334))

- `client.statementExports.create` accepts the `order_history` and `trade_history` types with an optional `symbolId`, and `StatementExport` reports its `symbolId`. ([#325](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/325))

- `client.statementExports.create` accepts `format` (`"csv"` or `"pdf"`, rejecting `"pdf"` client-side unless `type` is `"account_statement"`) and `reportingCurrency`, and `StatementExport` exposes both fields. ([#298](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/298))

- `client.statementExports.create` accepts `format: "xlsx"` for every export type, and `StatementExport.format` can read `xlsx`. ([#322](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/322))

- Add `client.statementExports.getHistory`, `startMs`/`endMs` filters and `chain.lifecycle.v1.ErrorDetail` on `client.lifecycle`, `SwapOrder.orderUnavailable` and `minSliceAmount`/`routeMinimumAmountOut` swap error details, `TriggerEventType` `"exit_modified"`, enriched notification details (`funds_location_unconfirmed`, approval outcomes/amounts, broker allowlist `currentState`, `telegramLink`, `adminKeyAction`), `"copied"` and policy/destination activity updates, auto-withdraw supply hold reasons, and error mappings for `AUTH_STEP_UP_PROOF_CONSUMED` and `BATCH_OUTCOME_UNAVAILABLE`. ([#311](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/311))

- `statementExports.getHistory()` and the `STATEMENT_HISTORY_UNAVAILABLE` error detail round `historyAvailableFrom` up to the next millisecond when the server instant has a sub-millisecond part, so an export starting at that value is accepted. ([#323](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/323))

- Backtest reports and summaries add `failedCalls`, the number of calls of the bot's code that failed, as a decimal string, and `firstFailedCall`, the first of them or null. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- Breaking: backtest report `warnings` are `StrategyBacktestWarning`s: the warning's `text`, and a `detail` with its facts when it carries them, such as `buy_funds_ran_out` for buys the quote balance couldn't pay for. ([#341](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/341))

- Breaking: backtest reports replace `windowMaxDrawdownPercent`, `windowMaxDrawdownStart` and `windowMaxDrawdownEnd` with `windowMetrics` and `windowBaselines`, the results over the whole window, held-back months included. ([#341](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/341))

- `StrategyBot` adds `callFailures` (type `StrategyBotCallFailures`): set while calls of a running bot's code keep failing, with the failed call count, when the failures started, the `first` and `latest` failed calls (`StrategyBotError`) and the `failingHandlers`. It is null once every failing handler runs without error again, and it never changes the bot's `status`. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- `client.strategies` adds `listBotDecisions`, a bot's decisions that did something, newest first, a page at a time with the `archived` history no longer listed; `getBotOrderDecision`, the decision that placed one of a bot's orders and the ones that cancelled it, by client order ID; and `listBotActivityHours`, a bot's hourly activity over a window of up to 31 days. ([#332](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/332))

- `client.strategies` adds `addBotFunds`, `getBotFundingChange` (`fch_…`), `getLatestBotFundingChange`, `listBotFundingChanges`, and explanation films (`getFilm`, `getTemplateFilm`, `getCommunityFilm`), and exposes `Bot.funding.added`, `Strategy.scenarios`/`StrategyRevision.scenarios`, and `StrategyTemplate.versionId`. ([#307](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/307))

- Bot decisions add `error` and `pauseMessage`, and each hour of a bot's `activity` adds `acted`, `failed` and `idle` decision counts. ([#332](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/332))

- Bot funding changes add `totalBudgetApplied`, `settingsRevision` and `budgetDeclineReason`, recording the budget a delivered raise left in effect, and `strategies.getBot` returns the current `settingsRevision`. ([#325](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/325))

- `client.strategies` adds `getLatestBotFundsReturn` to read a bot's latest return by `botId`, exposes `sparkline` on community backtests, and decodes `unconfirmed_trigger` and `replaced_order_untracked`. ([#298](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/298))

- Bot and `bot_paused` notification pause reasons add `missing_exit_order`: the bot could not find a completed exit order, and any remaining position is unprotected. ([#325](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/325))

- Strategy templates and deploy proposal summaries add `priceHistory` (type `StrategyPriceHistory`): each candle series the bot's indicators read, with the closed candles needed and available and when it has enough, and `readyAt`, when every indicator has a value. Both `readyAt` values are null when nothing is short. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- `StrategyBotRefusalCode` adds `quantity_below_step`. ([#327](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/327))

- Setting fields add `options`, the choices for the new `market` and `timeframe` kinds. `strategies.explain` returns the `priceHistory` its effective settings need, and `strategies.getTemplateFilm` takes optional `settings`. ([#332](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/332))

- Add `strategies.subscribeBot({ botId, subaccountId, onEvent })` for live bot updates from `private:strategies:bot:{subaccountId}:proto`. It emits a `getBot` snapshot on every (re)subscribe, then only updates at a higher version per bot, and passes through updates for a later bot on the same subaccount. Updates carry no log lines: re-read `listBotLogs` after each one. ([#304](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/304))

- Strategy templates add `rules`, what the template's bot does in plain sentences, and `fillStrategyTemplateRule` fills their `{name}` placeholders from a settings list. ([#341](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/341))

- Breaking: bot decisions replace `orders` with `actions`: an `order`, `trigger` or `oco` carrying its intent as protobuf JSON with its market's scales, a `cancel` with its `target`, or a `refused` order with its typed `code`. Behaviour-example `expected` and `actual` are typed `StrategyScenarioAction`s, and money card `events`, flow node `event` and film `checks` are `StrategyEvent`s. Timeframes are the candles labels (`1h`, `1mo`). Film times are epoch milliseconds named as the contract names them (`startTime`, `placedAt`, `time`, `firstOpenTime`, `decidedAt`), null when the event didn't happen, and the tape's packed rows are typed `buckets`, `quotes`, `trades`, `calls` and snapshot rows. ([#341](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/341))

- `strategies.subscribeBot` no longer loses a newer update that arrives before an older one while the first `getBot` is loading: it keeps the highest version per bot, so updates 12 then 11 deliver 12. ([#321](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/321))

- `strategies.subscribeBot` keeps delivering live bot updates while a failed `getBot` is retried, instead of holding them until the retry returns. ([#323](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/323))

- `strategies.subscribeBot` delivers no update held during the snapshot once the consumer unsubscribes from inside `onEvent`. ([#326](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/326))

- `swap.create` refuses an idempotency key starting `aw:` with the swap code `IDEMPOTENCY_KEY_RESERVED` (`ValidationError`). That prefix is reserved for auto-withdraw conversions. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- A `swap.subscribe` that joins an account stream already open gets its `onSnapshot` newest first, including swaps created after the stream started. ([#326](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/326))

- `SwapReason` adds `price_band_violation`, for a swap the market's price band kept from trading. ([#332](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/332))

- `Swap` exposes `purpose` (`user`, `yield_routing`, `emergency_fund_disposal`) and TWAP `jitterEnabled`, and `client.swap.subscribe` / `realtime.connectPrivateSwaps` stream live swaps over the private WebSocket `SWAPS` channel. ([#301](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/301))

- Swap error details add the code `SLICE_COUNT_EXCEEDS_DEPTH` (`ValidationError`) with `maxSlices`, the slice count to quote a TWAP again with. ([#322](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/322))

- `client.swap.listOrders` pages through a swap's orders newest first, `Swap` exposes decimal `version` and `ordersTruncated` alongside the standalone `isSwapNewer` export, and `OPEN_SWAP_LIMIT` (with `maxOpenSwaps` on `detail`) maps to a non-retryable `PreconditionFailedError`. ([#298](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/298))

- `client.system.getVersion` returns `sdks`, the minimum and latest version the environment expects for each official SDK. ([#322](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/322))

- Keep trade and trigger events ahead of subsequent close and reopen callbacks during catalog refreshes. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- `client.tradingWithdraws.createToFundingBatch` and `prepareToFundingBatch` accept up to 100 legs (up from 10). ([#302](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/302))

- Accept up to 18 decimal places on trading withdrawal quantities (`createToExternalChain`, `createToFunding`, and `createToFundingBatch`) instead of capping them at the asset's order-quantity scale, matching `amount_e18` and letting the backend enforce per-route precision. ([#334](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/334))

- A transfer code this SDK build doesn't name yet now reads `code_<n>` (for example `code_1200`) in the `type` of ledger and order transfers, instead of `unspecified`. Known codes and the real `unspecified` (0) are unchanged. The new `UnknownTransferCodeLabel` type names this form. ([#321](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/321))

- `client.transfers.list` accepts `timestampMinUs` and `timestampMaxUs`: inclusive microsecond bounds as `bigint`, sent unchanged, so consecutive history windows can end one microsecond before the next starts. Each one replaces its millisecond counterpart, and passing both for the same edge throws. ([#313](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/313))

- `transfers.list` without a lower time bound now pages through the whole transfer history instead of the last 7 days. Follow `nextPageToken` until it comes back empty, because a page can hold fewer rows than `limit`, or none, and still be followed by another. A set lower bound still limits the range to 31 days. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- Expose exact Unix-nanosecond decimal string timestamps (`createdTsNs`, `updatedTsNs`, `armedTsNs`, `completedTsNs`, and POV `expiresAtNs`) alongside millisecond fields on `Trigger`. ([#334](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/334))

- `TriggerFailureReason` adds `cell_book_full`. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- `triggers.modify` no longer refuses a `maxSlippage` above 10000 bps locally. The server checks the cap for the trigger's kind and side. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- Adds `leg_child_limit` to `TriggerFailureReason` (with `OCO_LEG_MAX_CHILD_ORDERS = 4` and `LEG_CHILD_LIMIT` on order error details) and adds `share_basis_unknown` and `share_too_small` to `StrategyBotRefusalCode`. ([#312](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/312))

- `TriggerFailureReason` adds `pair_cancel_only` and `pair_reduce_only`. ([#322](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/322))

- `client.triggers.create` supports percent-of-volume (`pov`) triggers with participation rate (`100`–`5000` bps) and duration (`60000`–`86400000` ms) validation, `Trigger` decodes POV configuration, 128-bit `eligibleVolume`, and POV terminal reasons alongside `povParticipation` and `POV_*` bounds constants, and standalone `sell` trailing stops cap `trailingDistance` bps at `9999`. ([#301](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/301))

- TWAP triggers take and return `jitterEnabled`, which randomizes each slice's start within its interval, and `sliceSizeVarianceBps`, which varies each slice's size around the even slice. `TriggerFailureReason` adds `twap_size_variance_invalid`. ([#341](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/341))

- Stop delivering queued publications immediately when a callback unsubscribes during catalog startup. ([#317](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/317))

- Reject misaligned candle columns with a `ValidationError` in `listColumnar`, `listColumnarInts`, and `listIndexPrice`. Reference candles use their own timestamps. Empty quote volume and closed flag arrays remain supported. ([#316](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/316))

- `verifySession()` rethrows when a custom JWT `getToken()` throws or rejects, instead of returning `null` as if the user were logged out. ([#329](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/329))

- `auth.createWalletChallenge`, and so `auth.login` and `auth.refreshSession`, throw `ValidationError` before anything is signed when the returned message is not an EIP-4361 sign-in to the requested `uri` (domain and URI, ignoring case and default ports) as the requested signer. The account signer is never asked to sign a challenge that would sign the wallet in to another site. ([#326](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/326))

- `tradingWithdraws.createToFunding()`, `createToExternalChain()` and `createToFundingBatch()` now apply `timeoutMs` and `signal` to the catalog wait, as `orders.create()` does: a deadline that passes while the catalog loads rejects with `TimeoutError` before anything is signed or sent, and the request carries only the time left. Wallet signing is not counted against the deadline. ([#337](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/337))

- Withdraw error details add `maxLimit` and `unit`, and the withdraw code `ACCOUNT_LIQUIDATING` throws a non-retryable `PreconditionFailedError`. ([#319](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/319))

- `zipper.getDepositWithdrawConfig`, and the catalog refresh that calls it, now refuses an asset `quantityScale` that is not an integer from 0 to 18 with `ValidationError` before formatting any route supply, instead of formatting with it first. ([#326](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/326))

- Zipper asset routes add `groupId`, the zipped asset group to pass to `chainAnalytics.getZippedAssetSupplyGroup`. ([#341](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/341))

## 0.37.0

Targets Polyester backend 0.93.12

### Minor Changes

- Orders now carry `createdTsNs` and `terminalTsNs`, the exact Unix-nanosecond times as decimal strings, next to the millisecond `createdTs` and `terminalTs`. Two orders that end within the same millisecond no longer read as simultaneous. An open order's `terminalTsNs` is `"0"`, matching its `terminalTs` of `0`. ([#296](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/296))

### Patch Changes

- Realtime `subscribe()` no longer throws when the browser blocks site data. Centrifuge reads `localStorage` when its client is built, and with site data blocked that read throws a `SecurityError`. The error now reaches the subscription's `onError` as a `transport_load` error, so the snapshot half of `snapshotThenStream` still loads. ([#294](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/294))

## 0.36.0

### Minor Changes

- Breaking: activity events from `subaccounts.listEvents` and `accountActivity.list` drop `actorAccountId` and `payloadJson`. Read `actor` for who acted (its `kind`, base58 `accountId` and `username`; for an API key its `apiKeyId`, `apiKeyKind` and `apiKeyLabel`; for Polyester itself its `systemReason`), `item` for what the event affected, tagged by `type` (such as `{ type: "subaccount", id, name }`), and `details` for what it changed, tagged by `type`, with before and after values as `{ from, to }`. Events Polyester records by itself have the new `"system"` source. ([#280](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/280))

- Breaking: `assistant.listKeys` takes an input before its request options. Pass `{ view: "full" }` to get each key's account name as `label`. Available on devnet only. ([#258](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/258))

- Breaking: `balances.subscribe` keeps the account's balances exact from the new sequenced balance stream and emits the whole balance list after each change (a `snapshot` on every subscribe, then each complete Trading step and each newer Funding balance) instead of one asset row; it takes an optional `account` for the snapshot's scope. `LedgerBalance` drops `tradingRevision` and `mergeLedgerBalances` is removed. `balances.getSnapshot` returns the balances with their Trading position. ([#274](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/274))

- Breaking: `orders.batchReplace` resolves an item refused for its value, such as a price off the tick size or an invalid attached-risk price, as a rejected item in `results` with its `code` and `error`, whose violations name the item's fields under its `items[i]` index (for example `items[1].new_price_ticks`), instead of failing the whole batch. Resend only the corrected rejected items under a fresh `requestId`. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- Breaking: price alert status and the assistant `run_failed` failure category now spell canceled `"canceled"` (was `"cancelled"`), matching orders, triggers and the rest of the SDK. This covers `PriceAlert["status"]`, the `priceAlerts.list` `statuses` filter and `AssistantFailureCategory`. There are no aliases: `"cancelled"` is now rejected as an input. ([#254](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/254))

- Breaking: `candles.list` returns a `CandlePage` instead of `Candle[]`: the market's `candles`, its composite `reference` candles when `includeReference` is set (before, they were dropped), and `nextPageToken` for older candles. Read `page.candles` where you used the array. ([#287](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/287))

- Breaking: order, trigger and trade reads no longer drop or fail on a pair listed after the client loaded its catalog. When a result names a symbol the catalog lacks, the SDK refreshes the catalog and formats it again; misses within 30 seconds share one refresh. A symbol still unknown after that throws `CatalogLookupError`. Before, `orders.listOpen`, `orders.listHistory` and `orders.subscribe` silently skipped those orders. This covers `orders.listOpen`, `orders.listHistory`, `orders.getDetails`, `triggers.get`, `triggers.list`, `triggers.fromProto` and `trades.list`. On `orders.subscribe`, `triggers.subscribe` and `trades.subscribe`, a publication naming such a symbol waits for the refresh, and later publications wait behind it, so callbacks keep their order; an order still unknown then reaches `onError` as a `CatalogLookupError` and is left out of `onSnapshot`. ([#265](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/265))

- Breaking: `lifecycle.listFlows` selects an account only by `{ kind: "smartAccountAddress" }`; the `accountId` and `ownerAccountId` selectors are gone, and flow summaries and transaction matches no longer carry `ownerAccountId`. Use `listAccountFlows` for the signed-in account's flows. ([#258](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/258))

- Breaking: Lifecycle `zipperReason.code` is a label such as `"deposit_amount_below_minimum"` instead of a number, like every other enum. An uncataloged code reads `unknown_zipper_reason_${code}`. ([#255](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/255))

- `client.marketData.subscribePriceBand({ symbolId, onEvent })` streams a pair's live price band from `public:spot:market:price_band:{symbolId}:proto`, emitting the same `LivePriceBand` as `getPriceBand`. Each connection is seeded with `getPriceBand`, and only a newer band (by `epoch`, then `updateId`, then `asOfTsNs`) is emitted, so repeated, late and reconnect-replayed messages are dropped. An unknown band arrives as `state: "unknown"` with null prices, not as an error: when the seed is refused `PRICE_BAND_STALE` or `PRICE_BAND_UNKNOWN`, when the stream sends `UNKNOWN`, and when `validUntilMs` passes with no newer band, so a band other than `unknown` is current until the next event. ([#273](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/273))

- Breaking: a refusal caused by the API key's policy now reads `API_KEY_SPOT_TRADE_DENY` (no Spot Trading Write on the key) or `API_KEY_POLICY_REQUIRED` (no policy on the key) instead of `POLICY_SPOT_TRADE_DENY`, which now means only the sub-account's policy. All three still surface as `PermissionError`; handle them together. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- Breaking: The order error code `MAX_QUOTE_DEBIT_TOO_SMALL` is renamed `QUOTE_SIZE_TOO_SMALL`, the refusal of either quote sizing, in `OrderErrorCode`, error details and `rejectReason`. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- Breaking: `orderbook.get` takes `depth` as a depth tier (1, 5, 10, 20, 50, 100, 200, 500, 1000 or 5000, default 50) and throws `ValidationError` for any other count before sending. Snapshots report the tier they were served at in `depth` and no longer return `maxDepth`. ([#266](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/266))

- Breaking: `profile.update` no longer takes `twitter`; only X verification sets the profile's X handle. ([#258](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/258))

- Breaking: `orderbook.createSubscription()` and `orderbook.subscribe()` throw `ValidationError` for a `depth` above 500 instead of silently serving 500 levels. A realtime subscribe the server refuses, including a resubscribe after a server unsubscribe, now reports a non-retryable error with the server's code and message through `onError` before `onUnsubscribed`, instead of only closing. ([#261](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/261))

- Breaking: `marketData.getSpotConfig()` returns `tsSec` in Unix seconds, matching its name and the REST API. It was in milliseconds, and so was the catalog's market `tsSec`. Multiply by 1000 where you need a `Date`. ([#283](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/283))

- Breaking: `subaccounts.get` leaves `policy` out when the sub-account has no policy attached, instead of returning a made-up read-only "Subaccount Policy". `policy` is now optional in the return type. ([#263](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/263))

- Breaking: trading withdraws without a wallet signer are now signed by the client's API key, so `tradingWithdraws.createToFunding`, `createToExternalChain` and their `prepare*` variants work for API-key clients with no extra input. The `payloadSignature` input is removed: the SDK picked the nonce after the caller had signed, so a caller-supplied signature could never match. Without a wallet signer or API-key auth the call throws `ConfigurationError`, and an API-key withdraw that targets a subaccount throws `ValidationError` instead of silently withdrawing from the key's account. API-key withdraws now also sign again on `submit` when the deadline is near, like wallet withdraws. ([#257](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/257))

- Breaking: Trigger IDs are now opaque public IDs, like order IDs, and every existing trigger gets a new ID once: drop stored trigger IDs, list triggers again and restart trigger listings from the first page. A zero trigger ID is now rejected before it is sent. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- Breaking: The trigger failure reason `max_quote_debit_too_small` is renamed `quote_size_too_small`. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

### Patch Changes

- `client.accountActivity.list` lists the security and activity events of the main account and its sub-accounts in one feed, newest first, filtered by sub-account, entity kind, action, source, API key (`apiKeyId`, the key's `keyId`) and time. Each event names its `subaccountId` (undefined for the main account). API keys need `read-account-activity`; a key scoped to a sub-account reads only that sub-account. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- `addressBook.listTransferCounterparties` and the recent destinations in `addressBook.getView` return an empty `addressBookEntryId` for unsaved rows instead of `"1"`, the public ID of entry 0. ([#257](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/257))

- The SDK is now licensed under the Apache License 2.0, where it was proprietary: `package.json` declares `"license": "Apache-2.0"` in place of `UNLICENSED`, `LICENSE` holds the license text and `NOTICE` the attribution notice it asks redistributions to keep. Both ship in the npm package. ([#290](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/290))

- `apiKeys.create` and `apiKeys.update` take `purpose: "admin"` to create or promote an admin key (and `"standard"` to demote one), and listed keys report `purpose: "admin"`. Admin keys need the owner's session with a fresh step-up proof. ([#266](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/266))

- `apiKeys.setAssistantKeys` can bound a key with a permission `preset` (`read_only` or `trade_with_approval`) instead of a `policyId`. Available on devnet only. ([#255](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/255))

- `apiKeys.policies.apply` now throws `ValidationError` for a blank `policyId` (`""` or whitespace) instead of clearing the key's policy. Pass `null` to clear the binding. ([#269](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/269))

- `apiKeys.setStrategyBotAccess` gives a strategy bot its trade key on its own sub-account, bounded by trading limits, and `apiKeys.endStrategyBotAccess` revokes it. Both are safe to retry under the same `deployOperationId`. ([#287](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/287))

- Listed API keys report `purpose: "strategy_bot"` with the bot's `strategyBotId` for a key a strategy bot trades with. ([#274](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/274))

- API-key signing timestamps lead the local clock by at most 500 ms. A burst that signs more requests than milliseconds pass now waits for the clock instead of running past the backend's 1000 ms future limit and getting `TimestampSkewError`. Timestamps still strictly increase, and a single call or a slow sequence is signed as before. This covers `createApiKeyEd25519AuthHeaders` and every `api-key-ed25519` client. ([#257](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/257))

- Assistant approvals add the `cancelled` status for a run that ended before a decision. A `RUN_ACTIVE` error detail carries `pendingApprovalId` while the run waits for an approval. ([#292](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/292))

- Approval previews add `cancel_triggers`, the triggers one approval cancels together. ([#280](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/280))

- `assistant.sendMessage` and `assistant.listConversations` take a `subject` (`{ strategyId }`) to use the one conversation about a strategy, and conversations report their `subject`. ([#274](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/274))

- `client.assistant.sendMessage` takes the `page` the user is on, named by route template and title. Available on devnet only. ([#255](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/255))

- `client.assistant.sendMessage` takes the `displaySettings` the client can change, and runs emit `display_setting_action` events asking the client to change one or show its choices. Available on devnet only. ([#255](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/255))

- `client.assistant.sendMessage` takes `expectedLatestRunId` to send only while that run is still the conversation's latest; otherwise nothing is recorded and the call fails with `CONVERSATION_ADVANCED`. Available on devnet only. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- `client.assistant.sendMessage` takes `images` (PNG, JPEG or WebP), with `text` optional when images are attached; `listMessages` returns each message's `images`, and `getMessageImage` reads one. Available on devnet only. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- `assistant.listConversations` and `assistant.listMessages` return `lastAccount`, the account the conversation's latest message selected, as `accountSelection` and `subaccountId` to pass back to `sendMessage`. ([#280](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/280))

- `assistant.listMessages` returns the conversation's `subject`, so a client that opens a conversation by its ID learns whether it is about one of the caller's strategies. ([#287](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/287))

- `assistant.sendMessage` takes `accountSelection: "none"` for a run that reads no account. Available on devnet only. ([#258](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/258))

- Approval order previews add the `oco` order type, a take-profit leg and a stop-loss leg that share one reserve. ([#287](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/287))

- `client.assistant.setModelKey`, `getModelKey` and `deleteModelKey` save, read and delete the caller's own OpenAI API key, which then pays for their messages instead of credits. A run that OpenAI refuses the key for fails with category `model_key_refused`. Available on devnet only. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- Approval order previews add the `pegged_limit` order type, a limit order priced once from the best bid or ask plus `offsetTicks`, with its `currentPrice` and `boundPrice`. ([#287](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/287))

- Approval order previews add `quoteProceeds`, set on a sell sized by the quote it brings in before fees instead of `quantity`. ([#287](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/287))

- `subagent_finished` run events carry `draftVersion`, the last strategy revision the subagent's saves are known to have landed. ([#280](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/280))

- Assistant `subagent_started` events carry `funding` (which adds `sponsored`) and `creditCap`, `subagent_finished` carries `deployUrl`, and tool events carry the `subagentId` of the subagent that made the call. ([#271](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/271))

- `client.assistant.getTelegramApprovalLimits` and `setTelegramApprovalLimits` read and replace the per-approval and rolling 24-hour US dollar limits on what can be approved from Telegram. Available on devnet only. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- `client.assistant.getUsage` returns today's free assistant credits for the caller's VIP tier, how many are used and left, when they reset, and what pays for the next messages. A run with no credits left fails with category `daily_limit_reached`, and one sent while the assistant is paused for the day with `assistant_paused`. Available on devnet only. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- `subaccounts.subscribe` and `subaccounts.policies.subscribePolicies` take `delegated: true`, and `addressBook.subscribeViewInvalidations` takes `subaccounts: true`, for the records reached through a subaccount role, which the default streams no longer carry. Signed-in sessions only. ([#274](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/274))

- `auth.me()` returns `apiKeyScope` (`root`, `subaccount`, or `unspecified` for a session) and, for a sub-account key, its `subaccountId`. ([#266](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/266))

- A `TimestampSkewError` from an `AUTH_TIMESTAMP_SKEW` refusal carries `detail.timestampWindow`: the server time and the receive and future windows the request timestamp was checked against. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- Auto-withdraw rules can pay out in one asset: `setRule` takes a `payoutAssetId` and `conversionTwapDurationMs`, and each run first converts every other asset into it through swaps from the account. Runs add the `converting` state and their `conversions`, and preview assets add the `conversion` quote with the `converts` hold reason. ([#287](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/287))

- Auto-withdraw step reasons add `supply_unavailable`: the destination route's Zipper supply is missing or stale, and the funds stay for a later run. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- Auto-withdraw step reason `withdrawals_disabled`: the environment does not allow withdrawals, and the funds stay on the account. ([#287](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/287))

- `balances.getBalanceHistory` series and `balances.getPortfolioEquitySnapshot` asset balances read the exact 18-decimal balances the server now returns, instead of values rounded to 7 decimals. Requires the server release that ships them. ([#258](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/258))

- `balances.getPortfolioEquityHistory` docs: a root-scoped API key with `read-balances` can now read the portfolio equity history, as it already reads the snapshot. ([#287](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/287))

- SDK requests read at most 1 MiB of a non-Connect response body, such as an error page or a problem+json error, whatever its Content-Length. A longer body is canceled and the request fails with an `InternalServerError` carrying the HTTP status, instead of being buffered whole. ([#257](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/257))

- `candles.listColumnar` and `candles.listColumnarInts` return `isClosed`, a closed-bucket flag per row. ([#274](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/274))

- `candles.listIndexPrice` returns one page of a market's closed index price candles, newest first, each marked with its `source`: composite `reference` candles before the pair's listing and `index` candles after, both scaled by the pair's reference price scale. ([#280](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/280))

- Catalog snapshots passed to `createPolyesterCatalog`, `catalog.setSnapshot` or `buildCatalogSnapshot` now refuse asset and pair scales (`quantityScale`, `marketDataVolumeScale`, `baseQuantityScale`, `quoteQuantityScale`, `referencePriceScale`) outside 0 to 18 with `ValidationError`, instead of hanging on the first formatted value. ([#257](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/257))

- The ledger catalog amount helpers (`amountScaledToDecimalString`, `amountScaledToDisplayString`, `decimalAmountToScaled`, `normalizeAmountInput` and `formatAmount`) throw `CatalogLookupError` for a ledger id missing from the catalog, instead of converting at scale 6. The `unknownLedgerAsset` and `unknownZipperAsset` fallbacks that `getAssetByLedgerId` returns now have a `quantityScale` and `quantityDisplayDecimals` of 0, so applying their scale leaves the amount unscaled. ([#257](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/257))

- `timeoutMs` and `signal` now cover the wait for the client catalog that order, balance, candle, trigger and other catalog-backed calls do first. A call whose deadline passes or whose signal aborts during a cold catalog load rejects right away and never sends its request; the backend gets only the time left. Other callers still share the catalog load. ([#293](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/293))

- Changelog entries can carry the `assistant` surface, and `changelog.listChanges` can filter by it. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- `client.changelog.listDeploymentGroups` and `getDeploymentGroup` read the deployments that brought releases to the environment, with their release posts, changes that need attention and highlights. ([#255](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/255))

- Changelog release posts carry `releaseVersion`, the release's status in each environment (`environments`) and `deploymentGroupSlug`, and changes carry `environmentExceptions` where they differ from their release. ([#255](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/255))

- Changelog surface `trading_bots`, as an output label and a `surfaces` filter. ([#280](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/280))

- A ConnectRPC request over the API's size limit now throws the non-retryable `RequestTooLargeError`, as a REST 413 does, instead of a retryable `RateLimitError`. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- `client.connectedApps` connects outside apps to the account with OAuth: `getConnectionRequest`, `approveConnectionRequest` (needs a fresh `stepUpToken`) and `denyConnectionRequest` drive the consent page, and `list` and `revoke` manage connected apps. Session only; API keys are refused. ([#266](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/266))

- `client.dustConversion` converts dust, Trading balances too small to trade, into one target asset: `listBalances` shows each balance's eligibility, `quote` prices a conversion for 30 seconds, `create` converts the quote, and `get` and `list` read conversions. API keys need the `convert-dust` policy action and subaccount members the `convert_dust` permission. ([#258](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/258))

- Caller-chosen IDs and keys are sent exactly as given instead of trimmed: `triggers.create` `clientTriggerId` (an empty one is now refused), `statementExports.create` `idempotencyKey` (a padded key is refused by its pattern), and `dustConversion.create` / `get` `quoteId`, `idempotencyKey` and `conversionId`. `lifecycle.subscribeOpenFlows` uses the public all-accounts channel only when `accountId` is omitted, not when it is empty. `orders.subscribe` / `realtime.connectPrivateOrders` subscribe with the trimmed account ID they validate. ([#263](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/263))

- `internalTransfers.abandonBatch` abandons an unused batch idempotency key with terminal status `abandoned`, returns any batch already submitted under that key unchanged, and causes later `batchCreate` calls under the key to throw a non-retryable `PreconditionFailedError` (`IDEMPOTENCY_KEY_ABANDONED`). ([#289](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/289))

- `client.internalTransfers.batchCreate` moves up to 500 transfers together under one idempotency key and one MFA check: every leg is credited or nothing moves. The batch is `accepted`, `refused` or, when its outcome is not known within the request, `processing`; each leg is `credited`, `not_moved` or `processing`, with `creditedAtUnixMs` once credited. ([#258](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/258))

- `internalTransfers.create` and `internalTransfers.batchCreate` now accept quantities with up to 18 decimals, so a balance from `balances.list` can be transferred exactly as reported. They no longer cap input at the asset's order-quantity scale. ([#277](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/277))

- `internalTransfers.getBatch({ requestId })` reads a batch's current status and every leg's state, for example to follow a batch that `batchCreate` returned as `processing`. `getBatch({ idempotencyKey })` reads it by the key sent to `batchCreate` instead, so a caller whose answer was lost, or whose batch was refused before it got a `requestId`, can still learn the outcome. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- Transfer type `dust_convert`: one leg of a dust conversion, a source asset's dust debited or the target asset's payout credited after the fee. ([#280](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/280))

- Docs: the `trading_withdraw_request_fee` and `withdraw_failed` transfer types are the whole debit of a rejected or failed withdrawal, not a fee. ([#255](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/255))

- Transfer type `funding_opening_balance`: the balance a Funding account held when its transfer history starts. ([#274](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/274))

- A ledger transfer that is one leg of an internal transfer batch reads as type `internal_batch` instead of `unspecified`, and `transfers.list` accepts `internal_batch` as a `transferCode` filter. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- `client.lifecycle.listAccountFlows` and `getAccountFlow` read the signed-in account's own flows, including transfers between Trading accounts and other flows no chain transaction started. API keys need the `read-funding-flows` policy action. ([#258](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/258))

- Lifecycle reasons add `zipper_deposit_delivered_to_wallet`, which appears on a completed flow whose deposit was delivered to the wallet, not on a failure. ([#258](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/258))

- `client.marketData.listAssetInfo` reads asset information: team-maintained description, official links and launch date and price, and `marketStats` (circulating, total and maximum supply, market caps and rank as exact decimal strings, each with its `source` and `asOf` time). ([#256](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/256))

- Market data errors carry a `market_data` error detail with the error `code` (`BAD_REQUEST`, `INVALID_ARGUMENT`, `UNKNOWN_SYMBOL`, `NOT_FOUND` or `PAGE_TOKEN_INVALID`) and a readable `reason`, which stays the error message. On `PAGE_TOKEN_INVALID` from a candle read, drop the page token and request the first page again. ([#287](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/287))

- `client.marketData.getPriceBand` reads a pair's live price band: its reference price and the limit prices it admits now, with absent limits as `null`. ([#271](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/271))

- `marketOverview.subscribe` keeps each market's sparklines from the snapshot when live updates arrive. The live channel carries no sparklines, so before every emitted row had `sparklines: []`, even with `includeSparklines` on (the default). ([#268](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/268))

- Market overview rows carry the pair's live `priceBand` while a fresh one is known. ([#274](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/274))

- `marketOverview.list` filters markets server-side by `lastPrice`, `change24hBps` and `volume24hUsd`, each an inclusive `{ min?, max? }` range; a market must match every filter given. ([#287](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/287))

- Market overview rows add `open24h`, `tradeCount24h`, `vwap24h`, `openUtcDay` and rolling `stats1h`, `stats4h` and `stats7d` (`open`, `high`, `low` and `changeBps`). An unknown open, and a window without one, is `undefined`; `change24hBps` is meaningful only while `open24h` is set. ([#287](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/287))

- `client.notifications` decodes `admin_key_action` security notices, sent when an admin API key creates, changes or revokes a key or changes a policy. ([#266](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/266))

- `client.notifications` decodes `broker_allowlist_change` notices about QuickSwap broker vault payout address changes. These previously decoded as `"unspecified"`. Available on devnet only. ([#255](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/255))

- `client.notifications` lists, reads, counts and marks the caller's notifications. `list`, `get` and `getCounts` also take a main-account API key whose policy grants `read-notifications`; marking takes a session only. Available on devnet only. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- Telegram approval notices decode the `convert_dust` action. ([#266](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/266))

- `client.notifications` decodes `telegram_linked` security notices, with the link's `linkedAt`, sent when a Telegram account is linked to the caller's account. Available on devnet only. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- `orders.cancelAll` and `orders.cancelAllAfter` take `includeTriggers` to also stop the matching triggers, and `cancelAll` returns `matchedTriggers`. ([#266](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/266))

- Orders report the cancel reason `cancel_on_disconnect` when the trading WebSocket's cancel-on-disconnect canceled them, apart from `cancel_all_after`. These orders previously read `"unspecified"`. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- Order error codes add `CLIENT_LIST_ID_INVALID`, which the server answers for a malformed OCO `clientListId` on `triggers.createOco` and the `triggers.list` filter. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- An order error code newer than the installed SDK now reads as `"UNSPECIFIED"` instead of throwing `ValidationError`, so `orders.preview` keeps `admissible: false`, and rejected items in `orders.batchCreate`, `orders.batchCancel` and `orders.getBatchReplaceStatus` still decode. A newer account code in `balances.getBalanceHistory` and `balances.getEquityHistory` series reads as `"unspecified"`. ([#257](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/257))

- GTC and GTD limit orders take `execution.displayQty` to show only that much on the book at a time (iceberg), below `qty` and at least `qty` divided by 100; orders report it as `displayQty` with the hidden part of `leavesQty` as `hiddenQty`. Refusals use the new codes `ICEBERG_NOT_ALLOWED`, `ICEBERG_DISPLAY_TOO_SMALL` and `ICEBERG_DISPLAY_INVALID`. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- Order `clientOrderId` / `newClientOrderId` and order `requestId` are sent exactly as given instead of trimmed. A padded or blank ID now throws `ValidationError` before sending, so an order is never placed under a different ID than the caller holds, or with none. This covers `orders.create`, `batchCreate`, `modify`, `batchReplace`, `cancel`, `batchCancel`, `cancelAll`, `cancelAllAfter` and `getDetails`. An omitted ID behaves as before. ([#268](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/268))

- Order error details add `causeCode` and `levelIndex` on `LADDER_LEVEL_REJECTED`: the code the refused ladder order would return on its own and its zero-based index among the ladder's levels. ([#258](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/258))

- Order error details add `priceBandLimit` with `PRICE_BAND_VIOLATION` on `orders.preview`: the highest admitted buy price or lowest admitted sell price, as a decimal price. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- A SELL market or limit IOC order can be sized by `quoteProceeds`, the quote it sells for before fees, instead of `qty`; BUY, GTC, GTD, FOK, attached risk and a peg are rejected before sending. Create and batch create results and orders echo it as `submittedQuoteProceeds`, and the order's `cumQuote` is what it received. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- `orders.getDetails` reads a refused batch replacement's successor (`symbolId` 0, placeholder terms) instead of failing a catalog lookup, and order errors add `MODIFY_APPLY_EXPIRED`. ([#271](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/271))

- Order intents, single and batch, take `peg: { reference: "best_bid" | "best_ask", offsetTicks? }` to take the limit price from the book at entry, offset by a signed count of the pair's tick size and bounded by `execution.price`. It needs `qty` sizing, a limit execution and no attached risk; refusals use the new codes `PEG_LIMIT_VIOLATION`, `PEG_REFERENCE_UNAVAILABLE` and `INVALID_PEG`. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- `selfTradePreventionMode` takes and reports `"decrement"`, which reduces both orders by the quantity that would have traded, also on orders with attached risk; an order left with nothing is canceled with the new cancel reason `stp_decrement`. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- A server 504, client-side timeout (`timeoutMs` / `AbortSignal.timeout()`), or dropped connection (`NetworkError`) on an order or trigger write (create, batch create, modify, batch replace, cancel, batch cancel, cancel all, cancel all after; trigger create, OCO create, modify, cancel, batch cancel, OCO cancel, pause, resume) now throws `OutcomeUnknownError` (`retryable: false`) even without the `*_OUTCOME_UNKNOWN` detail, which the public edge strips. Read the order or trigger back before sending it again. Timeouts and network failures on reads and `previewOrder`, and caller cancellations, are unchanged. ([#268](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/268))

- Order book snapshots return `bookEpoch`, and order book subscriptions discard a refetched snapshot from an older epoch. ([#260](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/260))

- Order book subscriptions apply a delta only when it starts at the book's current sequence, and after a gap wait for the server's next reset instead of refetching snapshots. ([#255](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/255))

- An order book subscription whose snapshot fails with an error that isn't retried (such as a 500) now rebuilds the book from the server's next reset, instead of ignoring every later reset and delta until the socket reconnects. ([#268](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/268))

- An order book subscription keeps asking for the snapshot while `GetOrderBook` answers that the book is not available yet (backoff from 1 s up to 8 s), and shows the book as soon as it is ready. Before, it stopped after three tries and stayed empty until the socket reconnected. A non-retryable snapshot error is not retried. ([#263](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/263))

- `orderbook.subscribe` on a symbol that does not exist now reports `ResourceNotFoundError` through `onError` instead of emitting an available, empty book. ([#270](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/270))

- `PolicyAction` adds `manage-api-keys`, `manage-api-key-policies` and `manage-subaccount-policies`, API-key policy permissions that take effect only on an admin key. ([#266](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/266))

- `PolicyAction` adds `convert-dust` and `read-funding-flows`, which sub-account and API-key policies both accept, and sub-account permissions add `convert_dust` and `read_funding_flows`. ([#258](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/258))

- `subaccounts.policies.create` and `update` reject a negative or fractional `maxOpenOrders` with a `ValidationError` before sending. They used to send it as 0 (no cap) or truncate it. 0, `null` and an omitted field still mean no cap. ([#259](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/259))

- `PolicyAction` adds `read-pnl` and `stop-strategies`, and subaccount permissions add `read_pnl` and `stop_strategies`. ([#274](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/274))

- `PolicyAction` adds `read-price-alerts` and `manage-price-alerts`, which API keys now need for `priceAlerts.list` and for `create`, `update` and `cancel`. Both are main-account permissions, so sub-account policies reject them, and like price alerts they are available on devnet only. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- `PolicyAction` adds `read-notifications`, a main-account permission, and `read-account-activity`. Both are accepted by API-key policies only. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- `PolicyAction` adds `read-statements`, which sub-account and API-key policies both accept, and sub-account permissions add `read_statements`, which API keys and members need to export account statements. ([#256](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/256))

- `PolicyAction` adds `read-strategies`, `draft-strategies` and `propose-strategy-deploy`, API-key permissions for bot strategies. ([#271](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/271))

- `apiKeyPolicies.apply` and `subaccountPolicies.apply` return the attached `policyId`, a new copy when the applied policy is a template. Policies report `sourceTemplateRevision`, and `subaccountPolicies.create` takes `isTemplate`. ([#266](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/266))

- `priceAlerts.create` and `update` throw `PreconditionFailedError` with the alerts detail `TELEGRAM_NOT_LINKED` when the `telegram` channel is asked for without a linked Telegram account, and `TELEGRAM_UNAVAILABLE` where Telegram delivery is not available. Neither is retryable. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- `realtime.connectPrivateOrders` delivers `{ type: "ready" }` once the stream reflects every order change acknowledged before it subscribed, again after each resubscribe or reconnect, and replayed after the snapshot to a consumer that joins later. `orders.subscribe` calls the new `onReady` for it. ([#257](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/257))

- `realtime.connectPrivateOrders` and `orders.subscribe` no longer wait forever for a subscribe the server never answers. After 30 seconds a subscription the server never confirmed ends with a retryable `subscribe` error and `onDisconnected`; one it confirmed before reports the error and subscribes again. A late confirmation of the expired request is unsubscribed. ([#257](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/257))

- `client.profitAndLoss` wires the profit and loss API (`pnl.v1.ProfitAndLossService`): `get` returns PnL over a `window` (`today`, `days_7`, `days_30`, `lifetime`) by product and market with current holdings, `listDaily` lists PnL per UTC day with start and end equity and net flow, and `getTradingStatistics` returns trade count, volume, fees and realized PnL with the return, maximum drawdown and Sharpe ratio. USD amounts are decimal strings, and a figure that needs an unavailable price is `null` with a `notices` entry saying why. API keys need the `read-pnl` policy action. ([#274](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/274))

- Docs: trading placement, cancellation and read rate limits apply per account and are shared by all its API keys and sessions; in `getTradingLimits`, `apiKeyRules` enforces the per-key read rule alongside the account read limit while its placement and cancellation rules are informational. ([#258](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/258))

- `tradingRateLimits` decodes `trading_read` rules: the selected account's own limit on trading reads, and the calling API key's in `apiKeyRules`. ([#266](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/266))

- The order book stops retrying its snapshot once `realtime.disconnect()` closes the socket. `lifecycle.subscribeOpenFlows` trims a padded `accountId` again, and a `null` `accountId` throws instead of opening the public all-accounts channel. A `ServiceUnavailableError` from a gateway that only says "service temporarily unavailable" now carries `retryAfterMs` from `Retry-After`. ([#265](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/265))

- A realtime subscription whose transport can't be constructed (for example, no global `WebSocket` on the runtime) now reports `type: "transport_load"` to `onError` instead of `type: "auth"`. ([#269](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/269))

- `auth.refreshSession()` keeps the account selected with `switchAccount` even when the display-session cookie can't be read (Node, Bun, workers, or a browser with cookies blocked). Before, the refresh fell back to the main account, so later calls without an explicit `account` ran on the main account. ([#268](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/268))

- `RequestTooLargeError` carries the exceeded `limitBytes` in its `detail` when the server sends a `RequestErrorDetail`, whatever the message. ([#266](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/266))

- `orderbook.get` returns the snapshot's `ts`, `orders.cancelAll` returns `tsNs`, and `internalTransfers.create` returns `acceptedAtNs`, fields the server already sent but the SDK dropped. ([#258](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/258))

- `ServiceUnavailableError` carries the server's `Retry-After` as `retryAfterMs`, as `RateLimitError` already does. ([#263](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/263))

- Social verifications add `changeAvailableAt`: while the once-per-30-days limit applies, when the linked X or Discord account may be changed or unlinked again. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- `socialVerification.unlink` unlinks X and Discord accounts as well as Telegram. Changing or unlinking a linked X or Discord account needs a `stepUpToken` and is allowed once per provider every 30 days: auth error details and verifications carry `retryAfter`, and verifications add the `social_account_cooldown` and `social_change_limit_reached` error codes. ([#258](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/258))

- Spot config pairs and the catalog add an optional `priceBand` (`lowerBps`, `upperBps`, `referenceWindowMs`), absent when the pair has no band, and orders report the cancel reason `price_band` when the band stopped a market order. Older snapshots without it still validate. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- Doc comments describe the MFA-elevated session (an MFA challenge completed in the last 30 minutes) instead of recent MFA, and say that a release post's `publishedAt` is when the release went live in this environment and can change without a new revision. ([#267](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/267))

- `statementExports.cancel({ exportId })` stops a queued or processing export, which ends `canceled` and frees its place under the root account's limit of 5. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- `statementExports.getDownloadUrl({ exportId })` returns a link to a ready export's file, valid for 60 seconds and usable without credentials, so a browser can save the file. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- `statementExports.create` takes a required `type`: `account_statement`, `ledger` or `balances`. A `balances` period that starts before the account history throws `STATEMENT_HISTORY_UNAVAILABLE`, and the error detail carries `historyAvailableFrom`. ([#292](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/292))

- `statementExports.list` also returns `inProgressExports` and `maxInProgressExports`, the root account's exports queued or processing and the most it may have at once. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- `client.statementExports` creates, gets and lists whole-period statement exports produced in the background as one CSV file each, downloadable for 7 days. API keys need `read-statements`; a root account at its limit of 5 exports in progress gets `PreconditionFailedError` (`STATEMENT_EXPORT_LIMIT_REACHED`) instead of a retryable `RateLimitError`. ([#258](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/258))

- `strategies` adds `listBacktests`, a strategy's backtests newest first as headlines, and `listBacktestTrades`, every trade of a finished backtest a page at a time. ([#280](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/280))

- Backtest reports add the low, base and high cost scenarios, the equity curve, held-back baselines and the whole window's largest fall, and their metrics add the Sharpe ratio, realized profit and loss and exact start and end equity. A bot that cannot be backtested ends as `not_backtestable` with a `notBacktestableReason`, which deploy proposals and the `NOT_BACKTESTABLE` error detail carry too. ([#280](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/280))

- Bots and the runs `listBotVersions` returns add `strategy`, the strategy and revision they were deployed from, or null once the strategy is unlinked. ([#292](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/292))

- `strategies` adds `publishVersion` and `unpublish` for a strategy's community listing, from the user's own session, and `listCommunity` and `getCommunity` to browse and read public listings with their platform backtest, without credentials. Strategies add their `listing`, and `LISTING_CAP_REACHED` carries a `listingCap` detail. ([#287](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/287))

- Bot templates add their `moneyCard`, strategies add their `markets` and notes `summary`, bots add their last 24 hours of `activity`, `getVersion` returns the stored `validation`, and `listBotLogs` returns a `followToken` and `deployedAgain`. Deploys add the `setting_access` step, bots the `unrecorded_order` pause reason, and `BACKTEST_LIMIT_REACHED` a `backtestLimit` detail, without `retryAfter` for the limit on backtests at once. ([#280](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/280))

- Deploy statuses add `wait`, what a running deploy waits for from the user: `whitelist_required` gives the bot subaccount's `address` to add to the internal whitelist before calling `deployBot` again. ([#287](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/287))

- Adds `strategies.fork`, which copies a public community listing into a new strategy whose `origin` names the listing (needs `fork-strategies`). Community listings add `forks` and `forkedFrom`. ([#292](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/292))

- `strategies` adds `getNotes`, `saveNotes` and `listNotesRevisions` for a strategy's notes, a one-line summary and a Markdown body saved as revisions; a stale `expectedNotesRevision` throws `RevisionConflictError` (`NOTES_REVISION_CONFLICT`). `saveDraftVersion` takes an optional `expectedNotesRevision` to save the draft only against the notes it was written with. ([#280](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/280))

- Adds `strategies.reportCommunity`, which reports a community listing to moderation from the user's own session. Listings add the `held` state with the author-only `holdReason`, and a held listing throws `LISTING_HELD`. ([#292](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/292))

- Adds `strategies.returnBotFunds` and `getBotFundsReturn`, which return a stopped bot's spendable balances to the main account and follow the return until it completes (needs `return-strategy-bot-funds`). ([#292](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/292))

- `client.strategies` writes, tests and proposes trading bots: it creates strategies and saves their drafts as versions, runs behaviour examples and backtests, records a deploy proposal of a strategy's revision and deploys it with `deployBot` from an MFA-elevated session, and reads, lists and stops bots. Errors carry a `strategies` detail, and a stale draft revision throws `RevisionConflictError`. ([#271](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/271))

- Reject unknown keys with `ValidationError` on `candles.list`, `candles.listColumnar`, `candles.listColumnarInts`, `marketData.listTrades`, `orderbook.get`, `heatmap.getOrderbookHeatmap`, and `accounts.resolve` instead of silently ignoring misspelled filters such as `startTime`/`endTime`. Validate `marketData.listTrades` input before awaiting catalog scale readiness. ([#279](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/279))

- Sub-account activity events add the `requested` and `applied` actions: a requested change records a later `applied` or `failed` event. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- Events from `subaccounts.listEvents` add `subaccountId`. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- `subaccounts.create` and `auth.createSubaccount` accept an optional `idempotencyKey` so a retry never creates a second sub-account: resending the identical signed request returns the one it created with `replayed: true`, and any other request under the key throws `AlreadyExistsError` (`AUTH_SUBACCOUNT_IDEMPOTENCY_CONFLICT`); find that sub-account in `subaccounts.list()` by its new `idempotencyKey`. ([#280](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/280))

- `subaccounts.policies.apply` only clears the binding for `policyId: null`. A blank or whitespace `policyId` now throws `ValidationError("policyId: empty")` before any request is sent. ([#276](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/276))

- Sub-accounts add `strategyBot`, which is true once a strategy bot has held the sub-account. Use it to keep these sub-accounts out of funding-source choices. ([#292](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/292))

- `client.swap` adds `cancel` to stop a running swap (`canceling` and `canceled` statuses, `user_canceled` reason, `canceled` slice reason and `cancelRequestedAt`) and `list` to page through an account's swaps newest first with an `openOnly` filter. ([#289](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/289))

- `client.swap` quotes, creates and reads swaps that convert one asset of an account's Trading balance into another, on the direct market or through USDT or USDC, at market or as a TWAP. A `create` that fails with a retryable error may have run; resend the same input under the same `idempotencyKey` to get the same swap. Available on devnet only. ([#272](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/272))

- `SWAP_TWAP_MAX_DURATION_MS` is raised from 60 minutes (`3_600_000` ms) to 24 hours (`86_400_000` ms). ([#289](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/289))

- `client.system.getTime` returns the server time as `serverTimeMs`, the clock that checks the timestamp of API-key-signed requests. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- `client.system.listStatusEvents` lists scheduled maintenance and incidents, with their affected services, markets and assets and their progress notes. ([#256](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/256))

- `client.tradingWithdraws.createToFundingBatch` and `prepareToFundingBatch` move up to 10 amounts from one Trading account to Funding accounts with one wallet signature and one MFA check. The legs move together or not at all. ([#271](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/271))

- Wallet-signed trading withdraws also refuse line and paragraph separators and format characters, such as a right-to-left override or a zero-width space, in the destination and idempotency key, so the signing prompt reads the same as the signed message. ([#257](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/257))

- Ledger transfers carry `tsNs`, the exact transfer time in nanoseconds, to compare with a balance `tradingAppliedThroughTsNs`. ([#274](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/274))

- Order error code `TRIGGER_ACTIVATION_PRICE_NOT_MODIFIABLE` rejects a trigger patch that sets a new activation price after a trailing stop started tracking. ([#255](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/255))

- `triggers.batchCancel({ triggerIds })` cancels 1 to 50 triggers in one request and answers each, in order, as `accepted` or `rejected` with a `code`. A `requestId` is generated when omitted; retry a timed-out batch with the same one. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- Triggers report the `cancel_all` cancel reason and the `trigger_stopping` failure reason. ([#266](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/266))

- `triggers.cancelAll` cancels every trigger matching `symbolIds`, `side` and `triggerTypes` in one request, with the orders those triggers are working; other orders stay open, and `dryRun` returns the count only. ([#274](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/274))

- Canceling a trigger that has already ended, including a repeated cancel, now throws with code `TRIGGER_STATUS_INVALID`, or `TRIGGER_NOT_FOUND` after 60 seconds, instead of returning the canceled trigger: treat either as done. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- `triggers.createOco` and the `triggers.list` filter check `clientListId` with the same rule as `clientOrderId` (1 to 36 letters, digits, `.`, `_`, `:`, `/` or `-`) and send it unchanged instead of trimming it, like the other SDKs. An ID with spaces or other characters is refused with `ValidationError` before the request. ([#257](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/257))

- Ladder trigger `runtimeDetails` add `requestedLevels`, `placedLevels`, `rejectedLevels` and `canceledLevels`, and `outcome` (`all_admitted`, `mixed_rejections` or `all_children_rejected`; `"unspecified"` while the ladder runs). ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- Triggers add `orderListId` and `clientListId`, set on both legs of an OCO, and `triggers.list` filters by either to read one OCO's legs. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- `triggers.createOco` creates an OCO, a take-profit and a stop-loss that share one reserved quantity the account already holds and cancel each other, and returns its `orderListId` with both legs' trigger IDs. `triggers.cancelOco({ orderListId })` cancels both legs. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- `triggers.list` filters by `clientTriggerId` to find the triggers a create used, such as one that threw `OutcomeUnknownError`. ([#287](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/287))

- `triggers.create` rejects a sell TWAP whose market slices cap slippage at 10000 bps before sending it. A sell TWAP takes 1 to 9999 bps, as the server requires; a buy still takes up to 10000. ([#284](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/284))

- A trading withdraw or internal transfer `quantity` too large for the 128-bit wire amount now throws `CatalogConversionError` (a `ValidationError`) naming `quantity`, instead of a plain `RangeError`. ([#259](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/259))

- A server or client-side timeout (`deadline_exceeded`, 504, `timeoutMs`, or `AbortSignal.timeout()`) or dropped connection (`NetworkError`) on `apiKeys.create`, API-key policy create, sub-account policy create and MFA recovery-code regeneration now throws `OutcomeUnknownError` (`retryable: false`) instead of a retryable `TimeoutError`, `ServiceUnavailableError`, or `NetworkError`. The write may have been applied, so read it back before trying again. Reads and caller cancellations are unchanged. ([#263](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/263))

- `@polyester/sdk/unstable/gen` adds `activityPb` (account activity) and `quickswapExplorerPb` (QuickSwap explorer). ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- `@polyester/sdk/unstable/gen` adds `assetInfoPb` (asset information). ([#256](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/256))

- `@polyester/sdk/unstable/gen` adds `depthTierPb` (`DepthTier`, which replaces `orderbookPb.Depth` and `heatmapPb.HeatmapDepth`), `connectedAppsPb` (connected apps) and `requestErrorPb` (request errors), and drops the removed recent-MFA bindings from `mfaPb`. ([#266](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/266))

- `@polyester/sdk/unstable/gen` adds `dustConversionPb` (dust conversion) and `statementExportPb` (statement exports). ([#258](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/258))

- `@polyester/sdk/unstable/gen` adds `notificationsPb` (notifications, devnet only). `quickswapBrokerPb` adds the vault ledger and vault allowlist methods, and `quickswapPb` adds execution slices to execution progress. ([#251](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/251))

- `@polyester/sdk/unstable/gen` adds `strategiesPb` (bot strategies) and `accountScopePb`, which now holds `AccountScopeType` instead of `addressBookPb`. `quickswapExplorerPb` adds `getCompletedQuickSwap` and multi-asset and USD filters and replaces its stats rows with parallel lists, and `quickswapReferralPb` adds the referral ledger. ([#271](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/271))

- Inputs the SDK rejects before sending now throw `ValidationError`: a TWAP `durationMs` or `sliceIntervalMs` out of range and ladder `levels` outside 2 to 100 in `triggers.create`, an `afterMatchId`, `afterTradeId`, `startTsNs` or `endTsNs` filter that is not a positive integer, unknown keys in `orders.modify` and `orders.batchReplace` items, and a missing `accountId` in `orders.subscribe`. Messages are unchanged. ([#257](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/257))

- `tradingWithdraws.getWalletBalances` adds `unavailableAssets`: zTokens whose balance could not be read, with a `reason` (`no_contract`, `read_failed` or `invalid_balance`). Their balance is unknown, not zero; the read is complete only when the list is empty. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

- Withdraw error details add `ROUTE_SUSPENDED` and auto-withdraw step reasons add `route_suspended` for a destination network whose withdrawals are suspended. Docs: while a Zipper route is `suspended`, do not send funds on it. ([#258](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/258))

- `tradingWithdraws.validateDestination` adds code `swap_deposit_address` for a QuickSwap deposit address, which can never receive a withdrawal, and withdraw error details add `DESTINATION_SWAP_DEPOSIT_ADDRESS`, the `ValidationError` a withdrawal or auto-withdraw rule to such an address gets. ([#287](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/287))

- Zipper chain variants carry `depositStatus` and `withdrawalStatus` (`normal` or `suspended`); treat `"unspecified"` or an absent value as unknown, not as suspended. Older snapshots without them still validate. ([#256](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/256))

- Zipper chain variants add `supplyStatus` (`available`, `stale`, `missing`) and `supplyObservedAt`, and `supply` is now set only while the status is `available` or `stale`, so an unknown supply no longer reads as `"0"`. `zipper.subscribeZippedAssetSupply` updates add `status` and `observedAt` and leave out routes whose supply is unknown. ([#264](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/264))

## 0.35.0

### Minor Changes

- Auto-withdraw rules now pause and resume instead of being disabled. `autoWithdraw.disableRule` is removed: call `autoWithdraw.setRuleEnabled({ expectedVersion, enabled: false })` to pause, which needs no step-up, and `enabled: true` with a fresh `stepUpToken` to resume. A paused version keeps its schedule and destinations, so it resumes to the same addresses; resuming checks every destination again and clears a pause the rule set itself. Treat a rule as running only while `enabled` is true and `pause` is null. Rules add `createdByAccountId`, the public account ID of whoever created the version. A stale `expectedVersion`, now sent as the withdraw code `VERSION_CONFLICT`, still throws `RevisionConflictError`. ([#247](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/247))

- Breaking: order enum values are now lowercase everywhere, like the rest of the SDK and the Python, Rust and Go SDKs. `order.timeInForce` returns `"gtc" | "ioc" | "fok" | "gtd"` (was `"GTC" | "IOC" | "FOK" | "GTD"`), and `actionTaken` from `orders.modify`, `orders.batchReplace` and `orders.getBatchReplaceStatus` returns `"amended" | "replaced"` (was `"AMENDED" | "REPLACED"`). `orders.modify` and `orders.batchReplace` take `behavior: "amend_or_replace" | "amend_only" | "replace_only"`, and `orders.listHistory` takes `status: "filled" | "canceled" | "rejected"`. Uppercase inputs are now rejected. ([#245](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/245))

- Breaking: `realtime.isConnected` is removed. It was true whenever a socket object existed, even one that never connected. Read `realtime.connection` instead: `{ public, private }`, each `{ state, error }`, where `state` is `"connecting"`, `"connected"` or `"disconnected"` and `error` is the first failure of the current outage (a socket failure after a connection token failure replaces it), cleared once the socket connects. `realtime.onConnectionChange(listener)` calls the listener with the current value after each change, in a microtask, and returns an unsubscribe function. Private order streams run on their own socket and are not included. Custom `PolyesterRealtime` implementations must add both members. ([#232](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/232))

  A realtime socket that cannot connect now reports it. On the first failed attempt, every channel on that socket gets one `onError` with `type: "transport"` and a retryable `RealtimeError`, not one per reconnect retry; a channel subscribed while the socket is still failing gets it on subscribe. On the private socket, a failed connection token request is reported as `"connection_token"` on each attempt instead. The order book (whose snapshot waits for the channel to open) and trades no longer wait silently forever when the socket is unreachable; `onOpen` follows once it recovers.

  Once a channel's unsubscribe function has run, that consumer gets no further `onError` or `onUnsubscribed`, even from a notification already in progress (for example, unsubscribing from inside a terminal close's `onError` no longer also calls `onUnsubscribed`). Channels that actually closed are still told, even if a handler calls `disconnect()` meanwhile.

### Patch Changes

- `createApiKeyEd25519AuthHeaders` now builds the same canonical string as the server's API-key verifier, so requests with escaped or unusual URLs stop failing signature checks. It signs the upper-cased method and the percent-decoded path, sorts query pairs by their decoded bytes (key, then value), and escapes everything outside `A-Z a-z 0-9 - . _ ~`, keeping bytes that are not UTF-8. A URL with a `;` in its query or a malformed percent-escape now throws `ConfigurationError` before signing, because the server rejects those requests whatever the signature. The tests pin the signing vectors shared with the Go, Python and Rust SDKs. ([#238](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/238))

- `checkpoints.list` docs no longer say API keys are refused: an API key scoped to the main account whose policy grants `read-checkpoints` can call it. Each method that API keys can now call names the permission it needs in its docs: API keys, policies, profile, accounts, social verification, VIP status, deposit addresses, withdraw validation, Guard Signer status and the sub-account reads. ([#250](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/250))

- API keys add `purpose`: `"standard"` for keys the account holder made, `"assistant"` for keys made for the Polyester AI assistant, whose policy can never move value out of the account, or `"unspecified"` from older servers. Assistant keys are listed, updated and revoked like any other key. ([#247](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/247))

- The API-key `recvWindow` docs now give the backend default of 5000 ms, down from 10000. The backend also refuses timestamps more than 1000 ms ahead of its clock, so keep the client clock synchronized. Signing is unchanged: HTTP requests never sent `X-API-NONCE`. ([#247](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/247))

- API-key auth takes an optional `recvWindow`: a whole number of milliseconds from 1 to 60000, sent as `X-API-RECV-WINDOW` and signed on the line after the timestamp. The backend processes a request only until its timestamp plus the window, which defaults to 10000 when omitted. A value outside the range throws `ConfigurationError` before the request is sent. An `AUTH_RECV_WINDOW_INVALID` refusal maps to a non-retryable `ValidationError` rather than `AuthenticationError`, because the credentials are not at fault. ([#237](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/237))

- `apiKeys` adds `setAssistantKeys`, `listAssistantKeys` and `deleteAssistantKeys`. Available on devnet only. ([#248](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/248))

- Asset configs from `marketData.getSpotConfig` and the catalog add `includedInEquity`. When it is `false`, balances of the asset are still reported but count for nothing in total equity. An absent value, from older servers or snapshots, means unknown, so it is never defaulted to `false`. ([#247](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/247))

- `client.assistant` wraps the Polyester AI assistant: send messages, stream runs with `watchRun`, decide approvals, and manage conversations, memories and assistant keys. Available on devnet only. ([#248](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/248))

- Auto-withdraw destinations add `minFloor`, the least one payout can pay now (the route minimum, above its current network fee). A new rule's `minAmount` must be at least the floor, and it is null when the route or fee is unknown: show no floor then, not zero. Run steps add `networkFee`, the fee charged on the withdrawal, which is null until the step is final. Steps and previews can report `destination_cooling_down` for a broker vault destination whitelisted less than 24 hours ago. ([#247](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/247))

- `autoWithdraw.previewRun({ account })` shows what the next run would pay from the balances, prices and fees now: `status` (`will_pay`, `rolls_over`, `no_destination`, `paused` or `no_rule`), `nextRunAt`, `ruleVersion`, the self-set `pause`, `minUsdValue`, `computedAt`, and one entry per asset with `available`, `payable`, `heldBack`, `holdReason`, `minimum`, `valueUsd` with `pricedAt`, `networkFee` with `networkFeeSampledAt`, and `payableFrom`. Amounts are decimal strings and times epoch milliseconds. Unknown values are null, never zero, and an asset the rule pays nowhere has a null destination. The preview can change before `nextRunAt`. API keys with `read-auto-withdraw` can read it. ([#247](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/247))

- The `orders.batchCreate` JSDoc now gives the batch's 15-minute idempotency window. It previously said 60 seconds, which is the `batchReplace` window. Within 15 minutes, a retry with the same `requestId` and payload returns each decided item's original result and retries the unresolved ones. After that the ID is free, and a repeat can place its orders again. ([#235](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/235))

- `orders.batchReplace` now accepts a `newPrice` or `newQty` change together with `clearRisk: true` in the same item, matching `orders.modify`. Previously the SDK rejected the combination before sending it. ([#243](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/243))

- The `orders.batchReplace` JSDoc now explains back-to-back refreshes. The receipt answers admission, before each admitted change completes, so the next refresh of the same order can be rejected with the retryable item code `ORDER_MODIFY_IN_PROGRESS`, or `ORDER_PLACEMENT_PENDING` when it names the returned `replacementOrderId`. Resend only those items in a new batch under a fresh `requestId` after a short jittered backoff. Never resend admitted items, and never resend a batch whose outcome you did not receive under a new `requestId`. ([#240](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/240))

- The `orders.getBatchReplaceStatus` JSDoc now gives the 60-second status window. The status is readable as soon as `batchReplace` returns. Retry a `ServiceUnavailableError` with the same request within the window. A `ResourceNotFoundError` never means the replacement was rejected: reconcile the individual orders and never resubmit an accepted batch. An item's `updatedTsNs` can be a later recovery time, so it does not identify a refusal. ([#236](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/236))

- Changelog post summaries add `revision` and `updatedAt`. A post can now be republished to correct its copy or withdraw a change: `revision` starts at 1 and increases with each republication, and `updatedAt` is when the current revision was published. To follow edits, read a post again when its `revision` changes. `listChanges` restarts paging at the first change of a post republished during the walk, so deduplicate changes by `id`. ([#236](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/236))

- `Checkpoint` now carries `openingValueUsd`, the season-end USD value of the holdings restored when the season opened (`"0"` when it opened with no balances, `undefined` when a restored balance had no USD value). With it, `seasonResultUsd` reconciles as `finalValueUsd - openingValueUsd - netInflowUsd`. ([#235](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/235))

- A daily claim whose payout was submitted but not confirmed maps to the new `ClaimOutcomeUnknownError` (code `"CLAIM_OUTCOME_UNKNOWN"`, retryable), which carries the claim's `claimId`. Before, `claims.claimDailyReward` answered with a timeout in this case. Show the claim as pending, not failed: it is never paid twice, so poll `claims.getDailyClaimStatus` until its `claimId` is `claimed`, or call `claimDailyReward` again. Both calls now also accept an API key scoped to the main account whose policy grants `read-daily-claims` or `claim-daily-reward`. ([#240](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/240))

- `expandColumnarTimestampsSec` and `columnarTimestampSecAt` now end at `endTsSec`, so the last columnar history point is no longer one bucket early. ([#233](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/233))

- If the connection drops while the SDK is reading a successful response body, the SDK now raises a retryable `NetworkError`. Before, it raised a non-retryable `InternalServerError` with the message "Failed to fetch". The SDK now handles the browser fetch messages "Failed to fetch", "NetworkError when attempting to fetch resource.", "Load failed" and "network error" the same way. Other `Unknown` errors map as before. ([#241](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/241))

- `formatLedgerBalance` is now exported from the package root. It converts a `ledger.read.v1.AssetBalance` message to the `LedgerBalance` that `balances.list` returns. Its U128 amounts are always at the 18-decimal ledger scale, whatever the asset's own decimals, so callers holding these messages from other APIs no longer convert them by hand. ([#239](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/239))

- `internalTransfers.get({ requestId } | { transferId })` reads an accepted transfer of the resolved source account and returns `requestId`, `transferId`, `flowId`, `acceptedAtUnixMs` and the exact `acceptedAtNs` as a decimal string. `internalTransfers.create` results also carry `flowId`. Use them to reconcile a transfer without resubmitting it, and pass `flowId` to `lifecycle.getFlow`. Pass exactly one identifier. An unknown, pending or inaccessible transfer is a `ResourceNotFoundError`. The read needs a session JWT; API keys are refused. ([#240](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/240))

- `internalTransfers.create()` results now carry `status`: `"accepted"`, `"rejected"`, `"failed"`, or `"unspecified"` for a value this SDK version doesn't know. The response field was previously dropped. Rejected and failed transfers, such as insufficient funds or a missing step-up, still raise errors rather than returning a result. ([#239](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/239))

- Ledger transfer types add `trading_withdraw_fee_leg`, `quickswap_polyester_fee`, `quickswap_broker_fee`, `quickswap_affiliate_fee`, `fee_sweep`, `fee_refill` and `system_adjustment`, in `transfers.list` rows and filters, `transfers.subscribe` and order transfer legs. These rows previously decoded as `"unspecified"`. A `system_adjustment` can be a seeding credit or a correction that debits the account, so read `isDebit` for its direction rather than counting it as a credit. ([#240](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/240))

- Ledger transfer types add `withdraw_failed`, funds that left the account for a withdrawal that was rejected or failed to execute, in `transfers.list` rows and filters, `transfers.subscribe` and order transfer legs. These rows previously decoded as `"unspecified"`. The withdrawal fee is not refunded. ([#247](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/247))

- `lifecycle.listFlows` with an `accountSelector` now also returns the transfers the account received from other accounts, such as transfers from other users or subaccounts and reward payouts. Each row carries `participation`: `"owner"` for a flow the account owns, including a transfer it sent, and `"recipient"` for a received transfer. Rows are `"unspecified"` without an account selector and in flow detail and realtime updates. Pass `participation: "owner"` to keep the previous owner-only list or `"recipient"` for received transfers only. `participation` requires `accountSelector` and throws `ValidationError` without one. A `pageToken` now resumes only the request it came from, so change nothing but `limit` between pages. ([#237](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/237))

- Lifecycle steps add `refundAddress`, the Polyester Chain smart account a rejected withdrawal's zTokens were returned to. It is set only on a withdrawal's `refunded` step and is `""` otherwise. Request fees add the status `"kept"`, a fee charged although the request did not complete, and lifecycle reasons add `zipper_compliance_transferred`, a deposit whose funds were moved out by compliance, which is not a refund. `tradingWithdraws.getWalletBalances({ account })` reads the zTokens that wallet holds, with `amount` as a decimal string, so you can offer to move a refund back. API keys need `read-balances`. ([#247](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/247))

- `orders.listOpen()`, `orders.listHistory()` and `transfers.list()` reject a `limit` that isn't an integer from 1 to 1000 with a `ValidationError`. A negative or fractional limit previously failed while encoding a binary request and surfaced as `InternalServerError`. ([#242](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/242))

- `auth.login()` and `auth.refreshSession()` results now carry `session`, the issued token's assurance details (`sessionId`, `sessionLevel`, `authenticationMethods`, `authTimeMs`) in the same shape as `auth.me().session`. The wallet login response sent them, but the SDK dropped them. `session` is `undefined` when the response omits it. ([#239](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/239))

- `auth.me()` now returns `rootSmartAccountAddress`, the caller's root smart-account address as lowercase `0x` hex, or `""` when the account has none. It was previously dropped. A new account can read `""` for a moment right after its first login, until the backend records the address. ([#239](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/239))

- `PolicyAction` adds thirteen account permissions for API-key policies: `read-api-keys`, `read-api-policies`, `read-subaccount-policies`, `read-subaccount-permissions`, `read-vip-status`, `read-social-verification`, `read-profile`, `read-account-directory`, `read-withdraw-validation`, `read-daily-claims`, `claim-daily-reward`, `read-checkpoints` and `read-rewards`. Each grants exactly the calls it names, so an API key can now list API keys and policies, read sub-account permissions, VIP status, social verification, profile, checkpoints and reward awards, resolve accounts, validate withdraw destinations, and read or claim the daily reward. Permissions for main-account data apply only to a key scoped to the main account. A sub-account policy refuses account permissions, so `subaccounts.policies.create` and `update` now reject them with `ValidationError` before sending. ([#240](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/240))

- `PolicyAction` adds seven account permissions for API-key policies: `create-deposit-address`, `read-deposit-addresses`, `read-subaccounts`, `read-subaccount-activity`, `read-subaccount-members`, `read-subaccount-invites` and `read-guard-signer-status`. API keys now need them for the deposit-address, sub-account and Guard Signer reads, so add them to existing key policies that use those calls. A sub-account policy refuses them, so `subaccounts.policies.create` and `update` reject them with `ValidationError` before sending. ([#247](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/247))

- `client.priceAlerts` creates, lists, updates and cancels price alerts. Available on devnet only. ([#248](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/248))

- Bound the private order stream's memory: frames over 4 MiB are dropped undecoded and the connection reconnects, and a snapshot staging more than 100,000 orders or 64 MiB ends its subscription with a `snapshot` error. ([#246](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/246))

- `quickswapBrokerPb` in `@polyester/sdk/unstable/gen` adds `listVaultBalances`, which pages a broker's vault balances, with `VaultBalance` and `VaultAssetBalance`. The SDK has no QuickSwap broker client yet. ([#240](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/240))

- Rate-limit details add the policy classes `assistant_message`, `assistant_control` and `assistant_read`. These previously decoded as `"unspecified"`. ([#247](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/247))

- A ConnectRPC `resource_exhausted` that carries a `RateLimitDetail`, as wallet sign-in and the public catalog calls now send, maps to a `RateLimitError` with `rateLimit` set and `retryAfterMs` taken from the detail. Its `detail` is `{ service: "rate_limit", code: "RATE_LIMIT_EXCEEDED", rateLimit }`. The gateway's own refusal has no detail: `retryAfterMs` comes from `Retry-After` when present and is `undefined` for a concurrency refusal, so back off without a server hint. ([#236](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/236))

- Unsubscribing from a private channel, or from `connectPrivateOrders()`, in the same tick as subscribing without credentials no longer delivers the queued missing-authentication error to that consumer's `onError`. ([#242](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/242))

- Realtime token requests (`/v1/rt/token` and `/v1/rt/subscribe`) now go through the `fetch` passed to `PolyesterClient`, like every other SDK request. They used the global `fetch` before, so proxies, mocks and request logging never saw them. `RealtimeClient` takes the same optional `fetch`. Without one, both keep using the global `fetch`. ([#238](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/238))

- Realtime token requests honor `Retry-After`. When the connection or subscription token endpoint answers 429 with a `Retry-After` header, the `RateLimitError` carries it as `retryAfterMs`, and the realtime client sends no further token request until it has passed (at most 60 seconds), even when the socket retries sooner. This covers public, private and private order stream sockets. ([#232](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/232))

- A signed request refused with `AUTH_REPLAY_CAPACITY_EXHAUSTED` maps to a retryable `RateLimitError` without `retryAfterMs`. Before, a full replay store answered `SIGNATURE_INVALID`. Now each API key and account holds a fixed share, so only the key or account at its share is refused. Back off briefly and retry, which signs again. A shorter `recvWindow` frees room sooner. ([#237](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/237))

- An order or trigger write refused with `REQUEST_DEADLINE_EXCEEDED` maps to the new `RequestDeadlineExceededError` (code `"REQUEST_DEADLINE_EXCEEDED"`, retryable), a subclass of `TimestampSkewError`. The signed request passed authentication, but its receive window ended before admission. Nothing changed, and this is never an unknown outcome, so retrying, which signs again with a fresh timestamp, is safe. Every signed request now has this deadline, including requests sent without `recvWindow`, which get the 10-second default. ([#237](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/237))

- An HTTP 413 now maps to the new `RequestTooLargeError` (code `"REQUEST_TOO_LARGE"`, not retryable) instead of a plain `RequestError`. Every service now refuses an oversized body with the same 413 problem, including ledger reads and API-key authentication of ConnectRPC calls. Send a smaller request; the size limit does not change. A ConnectRPC message over the limit still arrives as `resource_exhausted` and maps as before. ([#236](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/236))

- `rewards.acknowledgeAward({ awardId, revealed, deliverySeen })` records that the recipient revealed an award or saw a paid award's delivery, and reward awards add `revealedAt` and `deliverySeenAt`, absent until acknowledged. The marks are shared across sessions and devices, so gate reveal and delivery dialogs on them instead of per-device storage. Set at least one mark; `awardId` must be a UUID. Marks are independent, permanent and idempotent, so a failed call can be retried as is. `deliverySeen` on an award that is not paid fails the whole call with `PreconditionFailedError`. A fresh `listAwards` shows acknowledgements from other sessions even when `awardsMayChange` is false. `listAwards` now also accepts an API key scoped to the main account whose policy grants `read-rewards`. ([#240](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/240))

- `rewards.listAwards` now returns `awardsMayChange`. It is `true` while a campaign can still publish awards or one of the account's awards is awaiting a destination, ready for payout, or failed and retryable. When it is `false`, polling cannot return new awards or award changes until a new campaign is created. ([#235](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/235))

- `PolyesterErrorCode` now includes `"SUBACCOUNT_CHALLENGE_INVALID"`, the code `SubaccountChallengeInvalidError` already carries, so an exhaustive `switch` over the union covers it. ([#235](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/235))

- `Subaccount` records now carry `removed`. `subaccounts.subscribe` emits `removed: true` (with `role: "unspecified"`) when the caller loses access to a subaccount, for example after the owner removes them as a member, so drop it from local state. List and get responses always return `false`. Access and role changes do not bump `revision` or `updatedAt`, so apply them in arrival order. ([#235](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/235))

- `client.system.getVersion()` returns the version, commit and environment the API serves. ([#248](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/248))

- Social verification links Telegram accounts. `socialVerification.start({ provider: "telegram" })` returns an `actionUrl` that opens the Polyester bot with the code. Poll `get` until the status is `"awaiting_confirmation"`, show the account's `handle`, `displayName` and `providerUserId`, then call `confirm({ provider: "telegram", providerUserId })` with a fresh `stepUpToken` to link exactly that account. `unlink({ provider: "telegram" })` removes the link or cancels one in progress. `providerUserId` stays a decimal string. Telegram does not use `markReady`, and starting again while an account is linked fails until it is unlinked. ([#247](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/247))

- `tradeWsPb` in `@polyester/sdk/unstable/gen` adds the `cancelAllAfter` client command and acknowledgement, which arm, refresh or disarm the account's dead-man switch, plus the `ClientFrame` fields `timestampMs` and `recvWindowMs`, which set a per-command receive window. The SDK has no trading WebSocket client yet. ([#237](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/237))

- `Trigger.configuration` now includes `triggerPriceSource` for stop loss, take profit and trailing stop triggers, so `triggers.get` and `triggers.list` return the price source set at create. ([#244](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/244))

- `triggers.create()` validation errors name the field missing from the trigger type you chose, e.g. `durationMs` for a TWAP or `triggerPrice` for a take-profit. They previously said `triggerType: Expected "stop_loss"` for every type except stop-loss. An unknown `triggerType` now says which values are allowed. ([#242](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/242))

- `triggers.modify()` accepts `maxSlippage: { kind: "bps", bps: 10000 }`, which a buy stop-loss or take-profit with a market child allows. It previously rejected anything above 9999 locally. The server still rejects 10000 for a sell stop-loss or take-profit and for trailing stops, with `ERROR_CODE_MAX_SLIPPAGE_INVALID`. ([#242](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/242))

- `triggers.fromProto(trigger)` converts a `triggers.v1.Trigger` message received from another API into the same `Trigger` record that `triggers.get`, `list`, and `subscribe` return, with quantities and prices scaled by the client's catalog. It waits for the catalog and throws when the trigger's market isn't in it. ([#239](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/239))

- `@polyester/sdk/unstable/gen` adds `assistantPb` (the AI assistant), `priceAlertsPb` (price alerts), `systemPb` (`getVersion`) and `quickswapReferralPb` (QuickSwap referrals). `quickswapBrokerPb` adds broker payouts and vault payout rules, and `apiKeysPb` adds the assistant key methods. The assistant, price alerts and assistant keys are available on devnet only. ([#247](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/247))

- A wallet login refused with `AUTH_WALLET_ALREADY_LINKED` maps to a non-retryable `AlreadyExistsError`. The wallet already belongs to another account, so the same login fails again. Log in with the account address the wallet already uses. ([#236](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/236))

- Withdraw error details now carry `fieldPath` (the request field refused, such as `destinations[0].min_amount_e18`), `minFloor` (a decimal string, with `MIN_AMOUNT_BELOW_FLOOR`) and `payableFrom` (epoch milliseconds), each only when the server sends it. Map auto-withdraw refusals to form fields with `fieldPath`. The new codes `DESTINATION_INVALID`, `MIN_AMOUNT_BELOW_FLOOR`, `ROUTE_UNSUPPORTED` and `VERSION_CONFLICT` replace `INVALID_DESTINATION_ADDRESS`, `AMOUNT_BELOW_MINIMUM`, `UNSUPPORTED_ASSET` or `INVALID_DESTINATION_CHAIN`, and `CONFLICT` on rule writes. Treat `EXTERNAL_DESTINATION_COOLING_DOWN` as retryable after `payableFrom`, not as a whitelist error: the destination is listed. ([#247](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/247))

- Chain configs from `zipper.getDepositWithdrawConfig` and the catalog add `memoRequirement` (`"required"`, `"optional"`, `"not_supported"` or `"unspecified"`), `memoLabel` (such as `"Destination tag"`) and `memoFormatHint`. The requirement covers withdrawal destinations and QuickSwap destination, return and refund targets, not deposit instructions. Use it as the rule and the label and hint for display only, without parsing the hint. Treat `"unspecified"`, or a value absent from an older catalog snapshot, as unknown: never assume the memo can be omitted. ([#240](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/240))

## 0.34.0

### Minor Changes

- **Breaking:** every SDK label, key and filter value now uses the `canceled` spelling. Trigger status (output and the `triggers.list` `status` filter), sub-account invite status and social-verification status change from `"cancelled"` to `"canceled"`, matching order status and trigger events. The `orders.cancelAll` result renames `cancelledOrders` to `canceledOrders` and `totalCancelled` to `totalCanceled`. There are no aliases: update any code that compares against `"cancelled"` or reads the old keys. ([#230](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/230))

### Patch Changes

- Order, trade, market trade, balance and candle streams (and their list reads) no longer re-validate protobuf-decoded messages with Valibot before formatting them. Payloads are unchanged; per-message formatting is roughly 1.5-2.5x faster. ([#231](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/231))

- `ValidationError` messages name the field that failed. When an input matches none of the shapes a method accepts, the message now comes from the closest shape and is prefixed with its path, such as `items.0.symbolId: Invalid key: Expected "symbolId" but received undefined` for `orders.batchCreate` with `symbolId` on the request instead of each item. Before, this was the generic `Invalid type: Expected Object but received Object`. The same applies to an unsupported `execution.clientRefPrice` on `orders.create`, and `triggers.create` now reports `sliceIntervalMs cannot exceed durationMs` for a TWAP. Messages that already name their field are unchanged. ([#228](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/228))

## 0.33.0

### Minor Changes

- Breaking: the holds list is removed. `ledgerReadPb` in `@polyester/sdk/unstable/gen` drops `LedgerReadService.ListHolds`, `ListHoldsRequest`, `ListHoldsResponse` and `HoldRow`. Read held amounts from each asset's `reserved` amount in `balances.list`. ([#225](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/225))

- `trades.list` takes `symbolId` as a number, like every other symbol filter and like the `symbolId` on returned trades, orders and triggers. A string, `0`, negative or fractional `symbolId` is rejected. "symbolId is required when afterMatchId is set" now appears only when `afterMatchId` is set without `symbolId`. ([#226](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/226))

### Patch Changes

- API key refusals on ConnectRPC now carry an auth `detail.code` that names the reason: `AUTH_SIGNATURE_INVALID`, `AUTH_TIMESTAMP_SKEW`, `AUTH_MISSING_HEADERS`, `AUTH_KEY_EXPIRED`, `AUTH_KEY_DISABLED`, `AUTH_IP_NOT_ALLOWED` or `AUTH_API_KEY_NOT_ACCEPTED`. `AUTH_TIMESTAMP_SKEW` still maps to the retryable `TimestampSkewError`, and a retry signs the request again. ([#223](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/223))

- Attached take-profit, stop-loss and trailing stop exits never trade with the order they protect. Order `cancelReason` adds `attached_exit_fired`: the exit fired while the order still rested, so its unfilled remainder was canceled first. Fills before the cancel stand. Trigger failure reasons add `self_trade_prevented`, reported only as a `"fire_refused"` event's `fireRefusalReason`: self-trade prevention expired the exit's order against another of the account's resting orders, and the trigger stays live and fires again. That event's `childSeq` names the expired child order. ([#224](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/224))

- An order's `attachedRisk.trailingStop` now carries `limitPrice`, the most its buy-back pays per unit, set when the order sells and `undefined` when it buys. Previously it was dropped, so a selling order's trailing stop read back and passed to `modifyOrder` lost its limit price and was rejected with a bad-price error. ([#227](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/227))

- Add `autoWithdraw`, which manages an account's scheduled auto-withdraw rule: `getRule`, `setRule`, `disableRule` and `listRuns`. `setRule` and `disableRule` need a fresh `stepUpToken`, and a stale `expectedVersion` throws `RevisionConflictError`. ([#222](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/222))

- Changelog surfaces add `market_data`, `quickswap` and `rewards`, for output and for `listChanges` filters. Each post section has a `surface`, the product area it covers, or `"unspecified"` when it covers more than one. ([#223](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/223))

- Order and trigger `cancelReason` add `market_halted`: the exchange halted the market and canceled every open order and trigger of it, attached take-profit and stop-loss included, and released their reserved funds. Fills before the cancel stand, and the market refuses new orders until it trades again. Show it as "market halted", not as a user cancel. ([#221](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/221))

- Orders carry their exact execution totals. `avgPx` is now the exact average execution price, up to 18 decimal places instead of rounded down to 9. `cumQuote` is the quote amount the fills used before fees, `"0"` with no fills. `feeTotal` (`{ amount, isRebate, qty }`) is the net fee in the order's `feeAsset`: order history and `getDetails` include it, open orders leave it out. It covers every fill once `feeTotal.qty` equals `cumQty`. ([#223](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/223))

- Add `changelog`, a public reader for the environment's product changelog: `listPosts`, `getPost({ slug })` and `listChanges`, which filters changes by category, audience, surface and time. The generated protobufs are exported as `changelogPb`. ([#218](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/218))

- `fees.getSpotRates` rows add `reserveFeeRatePercent` and `postOnlyReserveFeeRatePercent`, the rates a new order reserves its quote-asset fee at: the highest rate of any VIP tier on the market, so at least the effective rates. Size buy orders by the reserve rate, not the effective one. `breakdown` lists the components of the effective rates: the VIP tier rates, an optional `marketMultiplier`, `accountDiscounts` (`[]` when none) and an optional `referralDiscount`, with `effectiveFrom` and `effectiveTo` in Unix milliseconds. `nextChangeAt` is when a component next starts or ends, or `undefined` when no change is scheduled. ([#225](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/225))

- `subaccounts.get` accepts `includeBalances: true` and then returns the sub-account's current `balances`, in the shape of `balances.list`. It needs the read-balances action on the sub-account or fails with PermissionDenied. When balances cannot be read right now it fails with the retryable `AUTH_TEMPORARILY_UNAVAILABLE`. Without `includeBalances`, `get` is unchanged and returns no `balances`. ([#224](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/224))

- Trigger events add the `"fire_refused"` event type: a fire was refused and the trigger stayed live, so it is not terminal. The event's `fireRefusalReason` says why, using the trigger failure reason labels. `listEvents` accepts `eventType: "fire_refused"` as a filter, and trigger failure reasons add `account_repairing`. ([#223](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/223))

## 0.32.1

### Patch Changes

- An order's attached `risk.trailingStop` takes `limitPrice`, the most its buy-back pays per unit. A selling order's attached trailing stop buys back, and the API now rejects it without this price, so `limitPrice` is required when the order sells and must be omitted when it buys; the SDK rejects either mismatch with `ValidationError` before sending. It must be at least `activationPrice` when both are set. `orders.modify` and batch replace pass it through; the API checks it against the order's side. ([#216](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/216))

## 0.32.0

### Minor Changes

- Add a `timeoutMs` request option, passed to Connect as the call deadline, so timed-out requests reject with `TimeoutError`. It must be a positive integer of at most 2147483647; other values throw `ValidationError`. `AbortSignal.timeout()` expiries also map to `TimeoutError`, whether the signal comes from the caller or an interceptor; previously they rejected as an abort or as a `ConnectError` with `Code.Canceled`. A caller signal that already expired before the call started still rejects as a non-retryable abort, so retry loops stop instead of spinning on it. `isTimeoutAbortError` is exported alongside `isAbortError`. ([#190](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/190))

- Trailing-stop triggers can buy. Pass `side: "buy"` with a `limitPrice`, the most the child pays. It must be at least `activationPrice` when that is set. A sell trailing stop is still the default and rejects `limitPrice`. Trigger configurations decode `limitPrice` for a buy trailing stop. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- `orders.cancelAllAfter` returns the armed switch's `effectiveScope`: `{ accountId, symbolId, side }`, where an unset `symbolId` or `side` covers all of them. It is absent while the switch is disabled. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- `orders.cancelAll` returns `listingStatus`. A retry with the same `requestId` returns `"not_retained_read_open_orders"` with an empty `cancelledOrders`, which does not mean nothing was canceled; read open orders instead. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- `orders.cancelAll` returns `cancelledOrders`: up to 200 `{ orderId, clientOrderId }` entries, oldest first. It also returns `totalCancelled`, and `truncated` when not every canceled order is listed. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- Candle timeframes add `3m`, `2h`, `6h`, `8h` and `3d`. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- Checkpoint asset amounts add `excludedFromValue`. When it is true, the asset is not account equity (for example a testnet faucet token): it is listed by amount only, `usd` is always absent, and it counts toward no USD total. A missing `usd` on such an asset is not a pricing gap. A response that gives such an asset a `usd` value is rejected with `ValidationError`. ([#210](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/210))

- Daily claims add the `payout_delayed` state and `payoutDelayReason`, a claims error code name such as `CLAIM_PAYOUT_UNAVAILABLE`. Claims errors add `CLAIM_PAYOUT_UNAVAILABLE`. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- `claims.claimDailyReward` takes an input object before the request options, so `claimDailyReward({ subaccountId })` pays the daily reward to a subaccount owned by the authenticated root account. Omit `subaccountId` to pay the root account as before. Breaking: pass request options as the second argument, as in `claimDailyReward({}, { signal })`; options passed first now throw `ValidationError`. A `subaccountId` that decodes to zero also throws `ValidationError` instead of silently paying the root account. The first claim of the day fixes the destination, and retries return that claim and its destination. `DailyClaimStatus` and `ClaimDailyRewardResult` add `subaccountId`, which is `undefined` when the reward goes to the root account. Claims errors add `SUBACCOUNT_NOT_FOUND` and `SUBACCOUNT_INACTIVE`. ([#202](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/202))

- Stop-loss, take-profit and trailing-stop triggers, and the attached `takeProfit`, `stopLoss` and `trailingStop` legs of an order, take `triggerPriceSource: "last" | "index"`. Omitted watches the last traded price as before. `"index"` watches the market's index price and waits while it is stale. Spot markets do not support `"mark"`, which the SDK rejects with `ValidationError`. Attached legs decode their `triggerPriceSource`. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- Lifecycle flows add `isDelayed` on summaries, `milestoneTxChainId` on steps and `txChainId` on step activities. The lifecycle reason adds `deposit_source_not_confirmed` and the lifecycle source adds `lifecycle`. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- Buy stop-loss and take-profit triggers accept a `market_ioc` child. A `market_ioc` child takes an optional `maxSlippage`: 1 to 10000 bps for a buy, 1 to 9999 for a sell. Without it, the pair's default market slippage applies. Trigger configurations decode the child's `maxSlippage`. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- `OrderErrorCode` adds `MAX_OPEN_ORDERS_PER_PAIR`, and trigger failure reasons add `max_open_orders_per_pair`. Order error details add `existingOrderId`: on a `CONFLICT_DUPLICATE_CLIENT_ORDER_ID` rejection, it is the ID of the order that already holds the client order ID, when that order is known. Batch create rejections carry it too. ([#210](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/210))

- Breaking: `triggers.modify` no longer takes `limitPrice`, because the backend rejects any change to a child's limit price. Cancel the trigger and create a new one instead. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- `OrderErrorCode` gains the new order validation, capacity, auction, trigger, TWAP, ladder, batch, and Quick Swap codes. Breaking: `TRIGGER_CANCEL_REJECTED` is removed; a refused trigger cancel now returns `TRIGGER_STATUS_INVALID` or `TRIGGER_NOT_MODIFIABLE`. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- `orders.getDetails` returns `executionsComplete`. It is true once the trades across every page add up to the filled quantity; while it is false, read again for the rest. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- Breaking: order reads drop `terminalReason` and `terminalReasonCode`. A rejected order carries `rejectReason`, the `OrderErrorCode` the Orders API returns for the same refusal, such as `"TWAP_CAPACITY_REACHED"`. A canceled order carries `cancelReason`, such as `"user_request"`, `"ioc_remainder"`, `"stp_expire_maker"`, `"replaced"`, `"gtd_expired"`, `"pair_drain"` (market disabled), `"cancel_all_after"` or `"twap_rollover"`. Both are omitted for every other status. A code newer than this build reads as `"UNSPECIFIED"` or `"unspecified"`: treat it as a generic refusal or cancel. On `orders.subscribe`, order updates drop `reasonCode`: read `rejectReason` for a rejected order and `cancelReason` for a canceled order or for the replaced update of the order a replace ended. `OrderErrorCode` adds `ATTACHED_LEGS_EXCEEDED`, `FEE_ASSET_INVALID`, `FEE_CEILING_INVALID`, `UNSUPPORTED_FIELD_SET`, `TRIGGER_FIRE_LIMIT_REACHED`, `CONDITION_FLAGS_INVALID`, `CONDITION_PARAMETER_SET`, `TWAP_CAPACITY_REACHED` and `CHILD_ORDER_INCONSISTENT`. ([#212](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/212))

- `orders.subscribe`'s `onStale` receives `orderIds` when only those orders are behind. Their rows show an earlier state while the rest of the view is current. A later call replaces the earlier one, and `onStale(false)` means every order is current again. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- Breaking: every order and trigger outcome-unknown code (`ORDER_CREATE_OUTCOME_UNKNOWN`, `ORDER_CANCEL_OUTCOME_UNKNOWN`, `ORDER_MODIFY_OUTCOME_UNKNOWN`, `TRIGGER_CREATE_OUTCOME_UNKNOWN` and `TRIGGER_CONTROL_OUTCOME_UNKNOWN`) now throws the new non-retryable `OutcomeUnknownError` instead of a retryable `TimeoutError`. The change may already have applied, so read the order by its client order ID, or list triggers by client trigger ID, before sending it again. `detail.code` names the operation. A deadline without one of these details is still a retryable `TimeoutError`. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- Pair status adds `halted`: only cancellations are accepted. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- Stream `orders.subscribe` over the private WebSocket (`/v1/ws/private`), since the realtime channels `private:spot:orders:<account>` (JSON and `:proto`) and `private:spot:orders:batch-replace:<account>` are no longer served. `onEvent` still receives each changed order complete; keep the copy with the higher `version`. A new order now arrives with `version` 0 while it is still pending. Orders on symbols missing from the catalog are skipped, as order reads already do, instead of reaching `onError`. New optional callbacks: `onSnapshot` receives the account's full live view when the subscription starts and after a server resync, and it takes over snapshot orders from `onEvent`. `onRemoved` receives IDs of orders that left the live view, including, without `onSnapshot`, orders missing from a resync snapshot. `onStale` reports when that view is temporarily behind. Subscriptions to the same account share one server subscription, and one that joins later starts from the current live view; a connection carries up to 64 accounts. The stream resumes from its last cursor after a sequence gap, an expired token, a dropped heartbeat, or a reconnect, reporting each interruption through `onClose` and `onOpen` rather than `onError`; token fetch failures along the way still reach `onError`. Reconnects back off from 0.5 to 10 seconds with jitter; close codes 4400 and 4403 end the stream instead. ([#203](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/203))

  Breaking: `orders.subscribe` throws `ValidationError` unless `accountId` is the account's base58 public ID. Custom `PolyesterRealtime` implementations passed as `realtimeClient` must add `connectPrivateOrders`.
- Add the `privatews.v1` messages as `privateWsPb` in `@polyester/sdk/unstable/gen`, and the trade WebSocket batch create, replace, and cancel commands. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- Breaking: the whiteboard, layout and chart-layer APIs are no longer published. `client.whiteboard`, its types and the `@polyester/sdk/services/whiteboard` subpath are removed, as are the `whiteboardPb`, `layoutPb`, `polychartPb` and `polychartEventsPb` namespaces of `@polyester/sdk/unstable/gen`. The generated sub-account detail drops `includeBalances` and `balances`; read sub-account balances with the balances read and its sub-account filter. ([#212](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/212))

- Spot config pairs add `maxMarketNotionalQuote`, the largest notional of one market order as a decimal string in quote units. A buy is valued at its protection price and a sell at its reference price, before slippage; an order above it is rejected with `MAX_NOTIONAL`. It is absent when the pair has no maximum, so treat absence as no cap. Catalog snapshots carry it, and older snapshots without it still validate. `OVERLOADED` order errors now mean the account already has its maximum order requests in flight; they still surface as a retryable `RateLimitError` with no `retryAfterMs`, so retry after an outstanding request completes. ([#211](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/211))

- Spot config pairs add `maxLimitQtyBase`, `maxMarketQtyBase` and `maxOrderNotionalQuote`, decimal strings that are absent when the pair has no maximum, and `maxOpenOrdersPerPair`. `SpotConfig` adds `maxOpenOrdersTotal`. The open-order counts are the venue's defaults for a typical account; an account may have a lower limit of its own. Catalog snapshots carry these fields, and older snapshots without them still validate. ([#210](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/210))

- `marketData.listTrades` takes `afterTradeId` (a uint64 decimal string; start from `"0"`) to walk a symbol's trades oldest first with no gaps. The result then carries `backfill` with `completeThroughTradeId`, `nextAfterTradeId` and `epochEnds`. `afterTradeId` cannot be combined with `side`, `startTsNs`, `endTsNs` or `pageToken`. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- Trigger events decode the new `"armed"` event type: an attached take-profit, stop-loss or trailing-stop leg reports it once, when its parent order's first fill makes the leg live (or when a leg paused before that fill resumes). It is not terminal. `listEvents` also accepts `eventType: "armed"` as a filter. Attached trailing stops still report `"activated"` when they start tracking. ([#214](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/214))

- `triggers.modify` and `triggers.resume` no longer require `symbolId`. Omitted, it targets the trigger's own market; when set, it must be that market. An API key limited to specific markets must still pass it. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- `sendPolyesterUserOperation` throws `UserOperationSendTimeoutError` (code `USER_OPERATION_SEND_TIMEOUT`, not retryable) when `eth_sendUserOperation` times out after signing. The bundler may still have accepted the operation, so the error carries its deterministic `userOpHash`: wait on it with `waitForPolyesterUserOperationReceipt` instead of signing again. Bundler requests now time out after 30s instead of viem's 10s default. ([#205](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/205))

- VIP status adds `settledVolumeQuality` and `averageAopQuality`, each `{ status, incompleteHours }` with status `complete`, `price_unavailable` or `incomplete_history`. With `price_unavailable`, `settledVolume30dUsd` is a lower bound. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

### Patch Changes

- Attached trailing stops now take 1 to 9999 bps `maxSlippage` on either side. The trailing stop of a sell order previously accepted 10000, which the backend now rejects. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- `AUTH_TEMPORARILY_UNAVAILABLE` maps to a retryable `ServiceUnavailableError`. `OrderErrorCode` adds `TRIGGER_WOULD_TRIGGER_IMMEDIATELY`, `ORDER_CREATE_OUTCOME_UNKNOWN` and `TRIGGER_CREATE_OUTCOME_UNKNOWN`. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- Browser clients now confirm a backend session rejection with `me()` before ending the session, so one endpoint wrongly answering `unauthenticated` no longer signs the user out. When `me()` is also rejected, the session ends and `loggedOut` is emitted once. Concurrent rejections, including the confirming `me()` itself, share a single check. Rejections for a token that is no longer current (refreshed, replaced, or after logout), and requests sent without a token, are still ignored. `AccountSignerAuthService.handleRejectedToken` now returns a promise that settles when the check completes. ([#204](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/204))

- Errors mapped from failed responses now carry the HTTP `status`, including realtime token request failures. ([#190](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/190))

- Trigger `cancelReason` adds `account_repair` and, for a disabled market, `pair_drain_trigger`, `pair_drain_twap`, `pair_drain_ladder` and `pair_drain_attached_leg`. Show the drain reasons as "market disabled", not as a user cancel. `failureReason` adds `index_price_unavailable` and `trigger_would_trigger_immediately`. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- Trigger `failureReason` adds `child_order_inconsistent`. `OrderErrorCode` adds `CHILD_QTY_EXCEEDS_REMAINING`, `ORDER_CANCEL_OUTCOME_UNKNOWN`, `ORDER_MODIFY_OUTCOME_UNKNOWN`, `ORDER_REPAIRING`, `ACCOUNT_REPAIRING` and `QUICKSWAP_ACCOUNT_OWNER_UNKNOWN`. For either outcome-unknown code, read the order back before retrying. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- `orderbook.get` returns `available`. When it is false the book is being built or was invalidated: its levels are unknown, not empty, so read it again later instead of showing no liquidity. Order book subscriptions no longer emit such a snapshot as an empty book: it reaches `onError` as a `ServiceUnavailableError` and is retried, and the first event arrives once the book is available. ([#212](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/212))

- Add `checkpoints.list({ subaccountId })`, which returns the signed-in account's testnet season checkpoints, newest first, and is empty when the account has none. It needs a session login; API keys are refused with `PERMISSION_DENIED`. A `subaccountId` reads its root account's checkpoints, and one that decodes to zero throws `ValidationError`. USD values are decimal strings and are `undefined`, not zero, when unavailable; `incomplete` lists the values computed from partial evidence. The generated protobufs are exported from `@polyester/sdk/unstable/gen` as `checkpointsPb`. ([#208](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/208))

- `tradingRateLimits.getConfig` and `vip.listTiers`, the public catalog reads, now use cacheable ConnectRPC GET. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- `@polyester/sdk/unstable/gen` adds `QuickSwapBrokerService.GetQuickSwap` and the new QuickSwap status reasons. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- Decode market trade, user fill, ledger transfer, and trigger event subscriptions as the batched publications the realtime channels now send, and emit each event in order through the existing `onEvent`. Previously a batch decoded as a single event, dropping or zeroing the rest, or failed with a decode error. A malformed event is reported through `onError` without dropping the rest of its batch. `LedgerTransfer` adds `transferId`, an unsigned 128-bit decimal string shared by both legs of a transfer, and `TriggerEvent` adds the exact `tsNs`, so subscribers can replace repeated events by their identity. ([#195](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/195))

- Reject a 10000 bps max slippage on a market order or trailing stop that sells, which the backend rejects with `MAX_SLIPPAGE_INVALID`. Sell market orders, the attached trailing stop of a buy order, and standalone trailing-stop triggers, including `triggers.modify`, now accept 1 through 9999 bps; buy market orders and the attached trailing stop of a sell order still accept 10000. ([#195](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/195))

- Sync the protobufs for Swaps, auto-withdraw, and the QuickSwap broker API, exported from `@polyester/sdk/unstable/gen` as `swapPb`, `autoWithdrawPb`, and `quickswapBrokerPb`. The SDK does not wire these services yet. Policy actions add `read-auto-withdraw`, `manage-auto-withdraw`, and `swap`, and sub-account permissions add `read_auto_withdraw`, `manage_auto_withdraw`, and `swap`, so policies and roles that grant them decode with their labels instead of as unknown. Order errors add `ERROR_CODE_MAX_QTY` and `ERROR_CODE_MAX_NOTIONAL`, and withdraw errors add `ERROR_CODE_INVALID_AUTO_WITHDRAW_SCHEDULE`. ([#200](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/200))

- `tradingRateLimits.getConfig` and `vip.listTiers` use cacheable ConnectRPC GET on testnet too. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- Trigger `failureReason` labels add the new trigger failure reasons, each the lowercased reason name, such as `duplicate_order_id` and `market_quote_stale`. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- Decode the `SELF_TRADE_PREVENTION` trigger cancel reason as `cancelReason: "self_trade_prevention"` instead of `"unspecified"`. Triggers report it when self-trade prevention canceled their child orders. ([#195](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/195))

- Triggers return `version`: 1 for a trigger's first state, higher for every later change. Across `triggers.get`, `triggers.list` and `triggers.subscribe`, keep the copy with the highest version and ignore copies whose version is not higher than the one you hold, since a reconnect can repeat an earlier state. ([#212](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/212))

- Uint64 decimal filters such as `startTsNs` now reject values above 18446744073709551615 with `ValidationError` instead of failing to encode. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

- Fix raw `ConnectError`s surfacing as unhandled promise rejections when the backend or a proxy returns a non-Connect response (for example a gateway 502, a redirect, or an HTML page with status 200). The SDK now buffers those response bodies before Connect aborts the request. ([#190](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/190))

- `sendPolyesterUserOperation` throws `UserOperationAlreadyKnownError` (code `USER_OPERATION_ALREADY_KNOWN`, an `AlreadyExistsError` subclass) when the bundler answers "Already known", meaning the identical operation is already pending. Its `userOpHash` is that pending operation's hash: wait on its receipt instead of signing again. Previously this surfaced as a raw viem RPC error. ([#190](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/190))

- `waitForPolyesterUserOperationReceipt` throws `UserOperationNotExecutedError` (code `USER_OPERATION_NOT_EXECUTED`) instead of a plain `Error` when the bundler reports the operation `rejected` or `failed`. It carries `userOpHash` and `bundlerStatus`; either status means the operation was not executed and nothing moved. Both new UserOperation errors are exported from the root, `@polyester/sdk/errors`, and `@polyester/sdk/smart-account`. ([#190](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/190))

- `PreparedTradingWithdraw.submit` throws `WithdrawDeadlineExpiredError` once the deadline has passed instead of sending a request the backend would reject. The backend's `deadline_ts_sec has expired` rejection also maps to `WithdrawDeadlineExpiredError`, a `ValidationError` subclass, instead of a generic `ValidationError`. ([#190](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/190))

  Trading withdraw inputs accept an optional `deadline` to sign a different expiry.

  Wallet-signed withdraws sign a fresh deadline and nonce, with the same idempotency key, when `submit` is called within a minute of the deadline, so a retry after a slow MFA step-up just works; `deadline` then reflects the new signature. Payload-signed withdraws can't be signed again: prepare them again before resubmitting.
- Withdraw errors add `AMOUNT_EXCEEDS_ROUTE_PRECISION`, returned before any funds are reserved when an external-chain `amount_e18` is finer than the destination token's decimals. Round the amount down before signing. ([#209](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/209))

## 0.31.0

### Minor Changes

- Realtime `onError` contexts now always carry an `Error`. Server and websocket failures arrive as the new `RealtimeError` (code `REALTIME_ERROR`) with the Centrifugo code on `realtimeCode`, instead of plain `{ code, message }` objects. `retryable` is true for errors the realtime client is already retrying on its own, such as code 109 (token expired), so callers can skip reporting them. Snapshot failures keep their original typed SDK error. ([#193](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/193))

  Browser clients end the session and emit `loggedOut` when an authenticated RPC is rejected as unauthenticated with the current token, for example when the backend revoked it or the device clock lags. Rejections of a token that has since been replaced, and those arriving while a login or refresh is in flight, are ignored. `AccountSignerAuthService.handleRejectedToken` exposes the same check.

  `PreparedTradingWithdraw` exposes the signed `deadline` and `isExpired()`, which turns true a minute before the deadline. Prepare again before resubmitting an expired withdraw, for example after a slow MFA enrollment.

## 0.30.2

### Patch Changes

- `patchZipperCatalogSupply` caches the snapshot it returns as already validated, so passing it to `catalog.setSnapshot` no longer re-validates the whole catalog on every supply update. ([#191](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/191))

## 0.30.1

### Patch Changes

- Add `rewards.listAwards` (also `rewardsService(core)` from `@polyester/sdk/services/rewards`) to list published reward campaign awards for the authenticated root account, newest first. Each award includes its campaign, asset, exact `amountBaseUnits`, `fulfillmentMethod`, `fulfillmentState`, `publishedAt`, payout `network`, `fulfillmentRevision`, `destinationAddress`, and `transactionId`. `limit` accepts 0 through 100 (0 or omitted uses 50), and `pageToken` is capped at 256 characters. Requires a session token; API keys are not accepted. ([#187](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/187))

- Add `rewards.setDestination` to record a write-once payout destination for an award owned by the authenticated root account. Pass the award's `fulfillmentRevision` as `expectedRevision` (a positive decimal string) and a client-generated `requestId` (1 through 128 characters, reused on retry); `awardId` accepts 1 through 128 characters and `destinationAddress` 1 through 512. Requires a session token and a fresh step-up proof via `stepUpToken`; it does not execute a transfer or mark the award delivered. ([#189](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/189))

## 0.30.0

### Minor Changes

- Add a `fetch` option to the client config, `createPolyesterServerClientFromCookies`, and `createPolyesterServerClientFromRequest` for sending SDK HTTP requests through a custom fetch implementation. SDK auth, error mapping, and timestamp-skew detection still apply. Defaults to the global `fetch`. ([#184](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/184))

- Add tree-shakable client cores. `PolyesterCore`, `PolyesterBrowserCore`, and `PolyesterServerCore` (plus `createPolyesterServerCoreFromCookies`/`FromRequest`) wire transports, realtime, catalogs, and auth, and reach every other service through `@polyester/sdk/services/*` accessors such as `ordersService(core)`, so bundles only include the services they call. The full clients are unchanged and return the same instances as the accessors (`client.orders === ordersService(client)`). ([#186](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/186))

  Error-detail decoders and API-key signing now load on demand. SDK transports load decoders before mapping errors; call `loadErrorDetailDecoders(error)` before synchronously mapping a raw `ConnectError` that did not come through an SDK transport, or `loadErrorDetailDecoders()` to preload all of them.

### Patch Changes

- Throw a retryable `NetworkError` when the global `fetch` resolves without a `Response` (for example, when a browser extension patches `fetch`) instead of crashing with a `TypeError` while checking for timestamp-skew errors. ([#184](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/184))

## 0.29.2

### Patch Changes

- Decode the `MAX_SLIPPAGE_INVALID` trigger failure as `failureReason: "max_slippage_invalid"` instead of `"unspecified"`. Triggers fail with this reason when their maximum slippage cannot produce a valid execution price bound. ([#182](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/182))

## 0.29.1

### Patch Changes

- Surface the claims `SOCIAL_VERIFICATION_REQUIRED` error code as a non-retryable `PreconditionFailedError` detail when a daily reward claim needs a verified X or Discord account. ([#177](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/177))

- Expose `SocialVerification.errorCode` (`"social_account_already_linked"`, `"unspecified"` when no typed failure applies) and map `AUTH_SOCIAL_ACCOUNT_ALREADY_LINKED` RPC failures to a non-retryable `AlreadyExistsError`. Treat an already-linked verification as final for the current account: direct the user to the Polyester account already linked to that social identity instead of restarting verification. ([#180](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/180))

- Clarify `subaccounts.listInvites` docs: omit `direction` to list both incoming and outgoing invitations, or pass `"incoming"` or `"outgoing"` to filter. `"all"` is not an accepted value. ([#181](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/181))

- Map API-key `TIMESTAMP_SKEW` rejections to a new retryable `TimestampSkewError` (`code: "TIMESTAMP_SKEW"`) instead of a generic non-retryable `AuthenticationError`. This covers both `application/problem+json` and Connect error responses. Retrying the call signs it again with a fresh timestamp. For large bursts of API-key requests, bound concurrency so requests don't wait in the runtime's fetch queue past the skew window. ([#181](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/181))

- Require `lineageId` when passing `throughGeneration` to `trades.list`. Combining `throughGeneration` with `orderId` or no execution scope now fails validation and type checking instead of reaching the backend. ([#177](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/177))

## 0.29.0

### Minor Changes

- Decode address-book account scopes as the `AddressBookAccountScope` union keyed by `scopeType`. Root scopes no longer expose the wire placeholder `subaccountId` (previously `"1"`), subaccount scopes always include `subaccountId`, and unspecified scopes include it only when non-zero. Narrow on `scopeType` before reading `scope.subaccountId`. ([#175](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/175))

- `ApiKey.policyId` is now `""` instead of `undefined` when no policy is attached, matching `DEFAULT_API_KEY_POLICY.id` so keys can be matched to policies by ID. `apiKeyPolicies.get({ policyId: "" })` now returns the default policy instead of throwing. Replace any `policyId === undefined` checks with `!policyId`. ([#175](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/175))

### Patch Changes

- Format an unset `subaccountPolicyId` as `""` instead of `"1"`, so subaccounts on the placeholder policy match its `""` ID ([#175](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/175))

## 0.28.1

### Patch Changes

- Encode and decode absolute max-slippage ticks as int64 `bigint` values instead of int32 numbers. Absolute slippage inputs now accept values up to the int64 price ceiling, and `maxQuoteSlippage` on spot order constraints reports that ceiling instead of `2.147483647`. ([#173](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/173))

## 0.28.0

### Minor Changes

- Map HTTP 501 and Connect `unimplemented` to the new `NotImplementedError` instead of `InternalServerError`. Bare HTTP error responses without a Connect body now map by their status code instead of collapsing to `InternalServerError`. ([#171](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/171))

## 0.27.3

### Patch Changes

- Expose `actionTaken` on batch replacement admission and status items so callers can distinguish successor replacements from cancel-only outcomes. Clarify single-order timeout reconciliation and the 15-minute batch-create replay window. ([#168](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/168))

- Encode and decode trading prices, price deltas, and slippage ticks at scale 9 instead of 6. Price inputs now accept up to nine decimal places, and absolute max-slippage values are capped at `2.147483647` quote units by the int32 wire field. ([#170](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/170))

- Expose the current trailing threshold as `triggerPrice` on trailing trigger runtime details, and add the `activated` trigger event type for list filters and event output. ([#170](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/170))

## 0.27.2

### Patch Changes

- Expose `marketDataVolumeScale` on assets and `referencePriceScale` on pairs from spot config, and use them to decode candle volume, market-overview 24h base volume, and composite reference candle prices. Catalog snapshots without the new scales fall back to the asset quantity scale and the primary price scale. ([#166](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/166))

## 0.27.1

### Patch Changes

- Accept `phantom` as a wallet provider in login and refresh, preserving its metadata in browser and server sessions. ([#164](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/164))

## 0.27.0

### Minor Changes

- Add `subaccounts.createChallenge`, which returns the server-derived smart account address, salt nonce, and EIP-191 authorization. `auth.createSubaccount` now uses it and accepts a signer or a signer factory plus an optional `ownerAddress`. ([#162](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/162))

- Remove the `purpose` field from `auth.createWalletChallenge`; wallet challenges are login-only. ([#162](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/162))

### Patch Changes

- Decode structured `claims` error details, mapping rate-limit and temporarily-unavailable codes to the typed retryable errors. ([#162](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/162))

- Expose `inheritedCumQty` on orders, the filled quantity carried over from predecessors when a replacement was accepted. ([#162](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/162))

- Map `AUTH_SUBACCOUNT_CHALLENGE_INVALID` to the new `SubaccountChallengeInvalidError` so callers can reissue a stale subaccount challenge. ([#162](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/162))

## 0.26.1

### Patch Changes

- Fix UserOperations accepted then rejected by the bundler by using per-operation paymaster stubs and `pm_getPaymasterData`. ([#160](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/160))

- Restore paymaster gas estimate buffering (+20%, 50k floor), while preserving stub-provided limits during preparation. ([#160](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/160))

## 0.26.0

### Minor Changes

- Memoize `createPolyesterSmartAccountClient` per account, environment and options so the gas price cache and warmed connections survive across submissions. ([#157](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/157))

- Add `waitForPolyesterUserOperationReceipt`, which polls `pimlico_getUserOperationStatus` at a 250ms default interval, fetches the receipt only once included, fails fast on `rejected` or `failed`, and keeps checking the chain for operations the bundler reports as `not_found`. The client default `pollingInterval` is now 250ms, so viem's built-in `waitForUserOperationReceipt` also polls four times as often. ([#157](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/157))

- Sponsor smart-account UserOperations with `pm_sponsorUserOperation` instead of `pm_getPaymasterData`, signing over client-buffered account gas limits, and cache the paymaster stub so warm-up removes one round trip per submission. The stub is fetched once with a synthetic operation and reused, which relies on the Polyester paymaster returning constant stub data regardless of the operation or context. ([#157](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/157))

- Add an `onPhase` timing hook to `sendPolyesterUserOperation` and `waitForPolyesterUserOperationReceipt` reporting `prepare`, `sign`, `send`, and `receipt` durations. Observer errors never affect the result. ([#157](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/157))

### Patch Changes

- Raise the smart-account gas price cache TTL from 10s to 60s. `sendPolyesterUserOperation` clears the cache when submission fails after signing, and `waitForPolyesterUserOperationReceipt` clears it on a bundler `rejected` status. ([#157](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/157))

- Return zero from `getSessionTimeToExpiry()` for malformed JWTs even when their payload contains a future expiration. ([#159](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/159))

- Scope local bearer and display-session cookies by port across browser storage and server parsing, including default ports and custom bearer-cookie names. Framework cookie stores must provide `cookieLocation`; local sessions do not fall back to shared legacy cookies. ([#159](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/159))

- Retain foreign environment fingerprints during display-session reads so the next bearer-token read can reject and clear the mismatched session. ([#159](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/159))

- Prevent superseded restoration, login, and refresh operations from clearing or overwriting a newer session. Superseded restores return `null`, and superseded logins reject with `AbortError`. ([#159](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/159))

- Preserve authentication when session restoration fails because of a transient request or signer initialization error. Propagate these failures for retry while continuing to clear expired or backend-rejected sessions. ([#159](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/159))

## 0.25.1

### Patch Changes

- Preserve auth sessions across regional gateways and bump the display-session cookie version. ([#154](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/154))

## 0.25.0

### Minor Changes

- Add daily reward claim status and claiming, and support good-til-date limit orders with expiry validation and order expiry output. ([#152](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/152))

- Decode unknown proto enum values on read paths as `"unspecified"` instead of throwing a `ValidationError`. When the server adds a new enum member that this SDK build does not know, the affected field now degrades to `"unspecified"` and the rest of the payload stays readable. Public output unions are unchanged since they already included `"unspecified"`. ([#152](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/152))

- Validate wallet login signatures as 65-byte hexadecimal EOA signatures while preserving universal signature support for subaccount creation. ([#152](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/152))

## 0.24.1

### Patch Changes

- Notify consumers of terminal realtime server disconnects and unsubscribes with their code and reason, and remove stopped channels from active tracking. ([#148](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/148))

- Read the current JWT provider value for every realtime token request so additional subscribers cannot retain stale credentials after token rotation or logout. ([#149](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/149))

- Declare the account signer's `ownerAddress` (the connected EOA) as the LOGIN challenge `signerAddress` instead of the Safe `accountAddress`, so wallet login and session refresh authenticate a Safe smart account with a distinct EOA signer. Subaccount creation challenges are unchanged. ([#151](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/151))

## 0.24.0

### Minor Changes

- Add order lineage, paginated execution history, and settlement transfers to order and trade reads. ([#143](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/143))

### Patch Changes

- Honor market overview subscription symbol filters in live and buffered updates. ([#144](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/144))

- Normalize caller transport cancellations so `isAbortError` recognizes them, prevent pre-aborted requests from starting, and format cancellations as "Request canceled." ([#145](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/145))

## 0.23.1

### Patch Changes

- Update devnet and testnet API and WebSocket URLs. ([#141](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/141))

## 0.23.0

### Minor Changes

- Replace nonce authentication with server-issued SIWE challenges for wallet login and subaccount creation. ([#138](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/138))

- Replace wallet Trading withdrawal `signTypedData` with EIP-191 `signMessage` authorization. ([#137](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/137))

## 0.22.3

### Patch Changes

- Point the testnet Multicall3 address at the verified deployment `0xfc9B0991DC84E419C9b164dE89795958a5B0A0cF` (block 179823). ([#135](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/135))

## 0.22.2

### Patch Changes

- Fix the testnet environment chain ID to `888169` and chain name to `Polyester Chain Testnet`. ([#133](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/133))

## 0.22.1

### Patch Changes

- Export `POLYESTER_TESTNET_ENVIRONMENT` from the SDK package entrypoint so consumers can import the testnet preset alongside devnet. ([#131](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/131))

## 0.22.0

### Minor Changes

- feat(sdk)!: add currency conversion config and rates; remove `polyesterChainId` from Zipper config and catalogs. ([#129](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/129))

- feat: add testnet environment ([#130](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/130))

### Patch Changes

- Require Web Crypto for generated trading-withdraw nonces and order mutation request IDs, with a secure random-byte fallback when `randomUUID` is unavailable. ([#127](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/127))

## 0.21.1

### Patch Changes

- Preserve `polyesterChainId` and pair quantity scales in reactive catalogs. ([#125](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/125))

## 0.21.0

### Minor Changes

- fix(social-verification)!: omit `handle` when starting Discord verification; the authenticated bot supplies the identity. Remove `handle` from Discord `start()` inputs. `method` is now provider-specific: Twitter accepts only `"profile"`, Discord accepts `"channel"` or `"dm"`. Omitted `method` uses the provider default: Twitter profile or Discord channel. ([#124](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/124))

- feat(market-overview)!: expose `volume24hUsd` and preserve unavailable volumes in list and subscription responses. `volume24hBase` and `volume24hQuote` can now be `undefined` when scaled amounts overflow; `volume24hUsd` is `undefined` when reliable valuation is unavailable. Handle missing values separately from zero (`"0"`). ([#124](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/124))

- feat(market-overview)!: replace `orderBy: "volume_24h_quote"` with `"volume_24h_usd"`. Market lists now default to descending canonical USD volume. ([#124](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/124))

- Rename `POLYESTER_TESTNET_ENVIRONMENT` to `POLYESTER_DEVNET_ENVIRONMENT`. The bundled preset already targeted Polyester devnet (`api-devnet.polyester.ai`); the export, environment `name`, and chain `name` now match. Import `POLYESTER_DEVNET_ENVIRONMENT` instead. ([#122](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/122))

### Patch Changes

- feat(candles): expose exact decimal `quoteVolume` on candle rows and realtime updates, and aligned `quoteVolume` arrays on columnar responses. ([#124](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/124))

- feat(market-overview): add `getSpotVolumeHistory()` for pair and total trailing-24h USD volume series as decimal strings. Accept up to 2,000 distinct `symbolIds`; empty or omitted filters select all pairs. The 97 samples overlap at 15-minute intervals and must not be summed as period volume. ([#124](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/124))

## 0.20.1

### Patch Changes

- Expose `auth.acceptTerms()` for explicit consent through an interactive JWT session and `Profile.currentTermsAccepted` on profile responses. Preserve the typed `AUTH_TERMS_NOT_ACCEPTED` error detail when provisioning requires consent. Login does not accept terms automatically; creating subaccounts, API keys, and deposit addresses requires current acceptance. ([#120](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/120))

## 0.20.0

### Minor Changes

- feat(orders): replace `symbolId` with `symbolIds` in `orders.cancelAll()` to cancel orders across up to 100 symbols. Use `symbolIds: [id]` for one symbol; empty or omitted filters match all symbols. ([#118](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/118))

- refactor(errors)!: remove `isStaleQuoteError()`. Use `error instanceof StaleQuoteError` for SDK failures, or inspect `error.detail` for the structured orders rejection code. ([#118](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/118))

- feat(errors): expose recognized backend rejections as typed `PolyesterError.detail` values, discriminated by service. `getOrderErrorDetail()` is removed; read `error.detail` instead. ([#118](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/118))

### Patch Changes

- feat(orders): expose the `CANCEL_REQUEST_EXPIRED` rejection code when a cancellation exceeds its replay window. ([#118](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/118))

- feat(triggers): expose `executedQty` and `executedLevels` on ladder runtime details. Quantity is a decimal base-asset amount, and levels count distinct levels with any fill, including partial fills. ([#118](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/118))

- fix(transfers): map structured withdrawal and internal-transfer rate-limit errors to `RateLimitError` and temporary dependency failures to `ServiceUnavailableError`, preserving retryability when the transport status alone does not identify the failure. ([#118](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/118))

- feat(triggers): add `execution.maxSlippage` to market IOC TWAPs, accepting a decimal price delta or 1 to 10,000 basis points. The protection applies to each slice; omitting it uses the pair default. ([#118](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/118))

## 0.19.3

### Patch Changes

- Stop automatic realtime connection and subscription token retries for non-retryable SDK errors while preserving the original errors in `onError`. Transient failures retain Centrifuge backoff, and explicit private subscriptions can restart after authentication or request inputs are corrected. ([#116](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/116))

## 0.19.2

### Patch Changes

- fix(triggers): reject trailing-distance inputs above 10,000 bps before sending trigger requests. ([#114](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/114))

## 0.19.1

### Patch Changes

- feat(balances): add root portfolio equity history and snapshot methods. ([#112](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/112))

## 0.19.0

### Minor Changes

- fix(trades)!: `trades.list()` input is now a discriminated union. Passing `afterMatchId` requires a positive `symbolId`, matching the backend's `after_match_requires_symbol` rule; violating it is a compile error and an SDK `ValidationError` instead of a 400. ([#110](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/110))

### Patch Changes

- fix(market-overview): skip rows whose symbolId the catalog cannot resolve instead of failing the whole `list()` result or `subscribe()` snapshot; `subscribe()` now accepts an optional `symbolIds` filter forwarded to its snapshot request. ([#110](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/110))

## 0.18.0

### Minor Changes

- feat(orders): expose typed cancellation submission statuses across order cancellation methods. ([#108](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/108))

- feat(accounts): expose typed resolved-account kinds from account resolution results. ([#108](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/108))

- feat(subaccounts): encode typed invitation direction filters for invitation reads. ([#108](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/108))

## 0.17.0

### Minor Changes

- feat(auth)!: expose public API key identifiers as `ak_` handles in caller introspection. ([#105](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/105))

- feat(subaccounts): expose typed lifecycle statuses for subaccount reads and updates. ([#104](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/104))

### Patch Changes

- feat(profile): add generated username offer and claim methods for onboarding. ([#105](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/105))

## 0.16.0

### Minor Changes

- **Breaking:** Remove `subaccounts.delete()`, the `DeleteSubaccountInput` type and schema, and the `"deleted"` subaccount status. `auth.v1.SubaccountService` exposes no delete RPC, and both `Subaccount.status` and `SubaccountUpdateSpec.status` document only `"active"` and `"disabled"`, so `delete()` was sending a `status: "deleted"` update the backend does not accept. Use `subaccounts.update({ status: "disabled" })` instead; `status` on reads and updates is now `"active" | "disabled"`. ([#101](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/101))

### Patch Changes

- Omit attached-risk legs whose only content is a `not_configured` runtime state, so consumers do not mistake absent risk configuration for a configured leg. ([#103](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/103))

## 0.15.1

### Patch Changes

- feat(transfers): expose external chain IDs on transfer source and destination details. ([#99](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/99))

## 0.15.0

### Minor Changes

- fix(policies): scale subaccount policy `maxOrderSize` to the quote microunits that `max_order_notional` expects. It is now a decimal USDT string on read and write, so a 100,000 USDT cap is `"100000"`, and `"0"` still means no cap. ([#97](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/97))

  It was previously a `number` written straight to the wire, so a cap of 100000 took effect as 0.1 USDT and small orders failed with `POLICY_MAX_NOTIONAL`. Caps saved before this fix hold raw microunits and read back at their true value now, so re-set any that look a million times too small.

### Patch Changes

- fix(services): reject inputs that overflow their protobuf `uint32` field with a validation error, instead of accepting them and failing later in the encoder. Covers deposit and address-book chain IDs, market-data, candles and heatmap symbol IDs, `limit` on market overview, and `maxOpenOrders` on subaccount policies. ([#97](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/97))

- fix(triggers): enforce the 1 to 10,000 bps `maxSlippage` cap on standalone trigger create and modify, matching attached trailing stops and market IOC orders. ([#97](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/97))

## 0.14.2

### Patch Changes

- Restore the `feesPb`, `tradingRateLimitPb`, and `vipPb` namespaces from the `unstable/gen` entrypoint. ([#95](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/95))

## 0.14.1

### Patch Changes

- docs(orders): clarify batch-create idempotency and optional per-item client order IDs. ([#93](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/93))

- feat(triggers): add explicit activation-price and max-slippage clearing to trigger modifications. ([#93](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/93))

## 0.14.0

### Minor Changes

- feat(orders): rename `Order.origQty` to `Order.totalQty` to represent the current accepted total after successful modifies. ([#91](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/91))

## 0.13.0

### Minor Changes

- refactor(services): replace positional Connect transport constructor arguments with capability-scoped transport objects. Direct service construction now passes `{ authApi }`, `{ publicApi }`, or both as the first argument. ([#89](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/89))

### Patch Changes

- fix(subaccounts): route `listRoles` through the public transport without authentication headers while keeping caller-effective permission reads authenticated. ([#89](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/89))

## 0.12.0

### Minor Changes

- feat(triggers): replace the free-form trigger event `reason` string with typed `cancelReason` and `failureReason` labels on trigger and trigger-event outputs. ([#86](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/86))

### Patch Changes

- feat(address-book): add a `minimumViewRevision` option to `getView` and expose `viewRevision` on views and invalidation events to support revision-aware refetching. ([#86](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/86))

- feat(mfa): expose the MFA-elevated session details and access token returned when finishing TOTP and passkey enrollments. ([#86](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/86))

## 0.11.0

### Minor Changes

- feat(rate-limits): rename the trading rate-limit rule field from `tier` to `vipTier` so quota catalog rows match the VIP policy field name. ([#85](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/85))

### Patch Changes

- feat(subaccounts): add `listRoles` and `getEffectivePermissions` methods exposing the built-in role/permission catalog and the caller's effective role-granted permissions for a subaccount. ([#83](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/83))

- feat(trades): add an `afterMatchId` replay-cursor filter to the user trades list method for gap-free backfill alongside the execution WebSocket. ([#83](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/83))

## 0.10.0

### Minor Changes

- Expose attached-risk leg lifecycle state, timestamps, trigger IDs, and child order IDs on order reads, and preserve both stop-loss and trailing-stop legs returned by the backend. ([#81](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/81))

- Make public IDs round-trip as base58 strings, and preserve order-transfer match IDs and ledger-transfer link IDs as decimal strings without uint64 precision loss. ([#81](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/81))

### Patch Changes

- Bound catalog-readiness event queues without leaving subscriptions silently connected after continuity loss, let snapshot-backed feeds own coalescing and recovery, defer listeners added during an event until the next emission, and retry the lazy realtime transport import after a transient chunk-load failure. ([#81](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/81))

- Keep ledger-transfer list and realtime data available without catalog readiness now that transfer amounts use the protocol's fixed E18 scale. ([#81](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/81))

- Keep orderbook price buckets and sequence recovery correct by rounding asks upward, ignoring stale resets, stopping replay after a gap, and retrying failed snapshots. ([#81](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/81))

- Preserve bearer authentication when the unsigned display-session cookie is missing, expire JWTs at their exact expiration time, serialize fractional JWT expirations with integer cookie lifetimes, and let server session verification distinguish unauthenticated sessions from transient API failures even when using injected transports. ([#81](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/81))

- Reject invalid integer inputs, fail closed when a catalog-backed scale is unavailable, and make timestamp and u128 conversion exact at their wire boundaries. ([#81](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/81))

- Reject malformed or out-of-range order and trigger inputs before protobuf encoding, including symbol IDs, client order IDs, trailing distances, maximum-slippage BPS, TWAP intervals, and ladder price ranges. ([#81](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/81))

- Preserve trigger timestamp milliseconds, fail loudly for trigger symbols absent from the catalog, and align spot-order validation with advertised int64 wire ceilings. ([#81](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/81))

- Return typed SDK errors for credential-provider failures across HTTP and realtime, reject private realtime subscriptions immediately when a synchronous JWT provider has no token, preserve JWT authentication visibility and overrides in user interceptors, validate Ed25519 secret keys before signing, sign API-key requests after user interceptors finalize unary messages, reject unsupported Connect stream signing, align raw retry classification with mapped errors, parse Retry-After safely, and reject query strings in Connect API base URLs. ([#81](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/81))

## 0.9.1

### Patch Changes

- Reject trailing-stop maximum slippage above 10,000 basis points. ([#79](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/79))

- Accept exact decimal inputs with zero padding beyond the configured wire scale. ([#79](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/79))

- Reject OCO risk policies that do not include both take-profit and a stop leg. ([#79](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/79))

- Reject duplicate non-empty client order IDs in one batch create request. ([#79](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/79))

- Reject unsupported characters in cancel-all request IDs, matching other order mutations. ([#79](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/79))

## 0.9.0

### Minor Changes

- [#76](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/76) [`b1ae171`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1ae171854e8e66ab699dc228fbf01cbeff6ff47) Thanks [@aiiven](https://github.com/aiiven)! - feat(policies): use stable symbol IDs in API-key and subaccount policy selectors.

- [#76](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/76) [`b1ae171`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1ae171854e8e66ab699dc228fbf01cbeff6ff47) Thanks [@aiiven](https://github.com/aiiven)! - feat(trading): use stable symbol IDs for spot-market requests and responses.

## 0.8.0

### Minor Changes

- [#75](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/75) [`f9590a0`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/f9590a0fbfabfc6a4bb5ba6d12870e7dd30f1a4a) Thanks [@aiiven](https://github.com/aiiven)! - feat(orders): require symbol IDs for order modifications and expose policy-specific rejection codes.

- [#75](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/75) [`f9590a0`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/f9590a0fbfabfc6a4bb5ba6d12870e7dd30f1a4a) Thanks [@aiiven](https://github.com/aiiven)! - feat(triggers): require symbol IDs for policy-routed modifications and resumes, and expose failed trigger events.

- [#75](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/75) [`f9590a0`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/f9590a0fbfabfc6a4bb5ba6d12870e7dd30f1a4a) Thanks [@aiiven](https://github.com/aiiven)! - feat(policies): expose the spot-only policy contract, including read-address-book permissions and no-permission API-key defaults.

### Patch Changes

- [#75](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/75) [`f9590a0`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/f9590a0fbfabfc6a4bb5ba6d12870e7dd30f1a4a) Thanks [@aiiven](https://github.com/aiiven)! - perf(gen): omit unused option-only descriptor metadata from published protobuf modules.

- [#72](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/72) [`1a5fa52`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/1a5fa52df5ac8a8bd4bb4b64dfb705c8abb3ac60) Thanks [@huntabyte](https://github.com/huntabyte)! - fix(auth): Ed25519 API-key signing now allocates strictly increasing `X-API-TIMESTAMP` values, so concurrent requests in the same millisecond no longer share a timestamp and risk replay rejection on strict servers.

## 0.7.0

### Minor Changes

- [#70](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/70) [`a198991`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/a1989916b770136e38c9b9dc368f40e0a60a8856) Thanks [@aiiven](https://github.com/aiiven)! - fix(social-verification): align provider handle validation with backend limits and forbidden characters.

### Patch Changes

- [#70](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/70) [`a198991`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/a1989916b770136e38c9b9dc368f40e0a60a8856) Thanks [@aiiven](https://github.com/aiiven)! - feat(address-book): add atomic tag creation to address-book entry updates.

- [#70](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/70) [`a198991`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/a1989916b770136e38c9b9dc368f40e0a60a8856) Thanks [@aiiven](https://github.com/aiiven)! - feat(auth): map structured internal authentication failures to the SDK internal-server error.

## 0.6.0

### Minor Changes

- [#68](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/68) [`a1a35ec`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/a1a35ecaa2948bfd6c9f0a392426ea83fadc166f) Thanks [@huntabyte](https://github.com/huntabyte)! - Reject decimal order and trigger inputs that exceed protobuf signed-integer bounds with `CatalogConversionError`. `getSpotOrderConstraints()` now exposes the derived `maxPrice`, `maxQtyBase`, `maxNotionalQuote`, and `maxQuoteSlippage` wire ceilings.

## 0.5.0

### Minor Changes

- [#66](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/66) [`e8a5721`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/e8a5721b57be7ebd0b7edf80c4ed85919fccdb0a) Thanks [@huntabyte](https://github.com/huntabyte)! - `sendPolyesterUserOperation` now prepares the operation in a single pass, halving the network round-trips before the wallet signature prompt appears. Gas estimation errors now propagate instead of triggering a silent resend.

- [#66](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/66) [`e8a5721`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/e8a5721b57be7ebd0b7edf80c4ed85919fccdb0a) Thanks [@huntabyte](https://github.com/huntabyte)! - `sendPolyesterUserOperation` accepts a new `onWalletSignatureRequested` callback that fires right before the wallet is asked to sign, so UIs can show an accurate "confirm in your wallet" state.

- [#66](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/66) [`e8a5721`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/e8a5721b57be7ebd0b7edf80c4ed85919fccdb0a) Thanks [@huntabyte](https://github.com/huntabyte)! - New `warmPolyesterSmartAccountClient` helper pre-fetches the gas price and warms RPC connections ahead of a submission. The smart account client now caches gas prices, for 10 seconds by default, configurable via the new `options.gasPriceCacheTtlMs` setting.

### Patch Changes

- [#66](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/66) [`e8a5721`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/e8a5721b57be7ebd0b7edf80c4ed85919fccdb0a) Thanks [@huntabyte](https://github.com/huntabyte)! - The smart account client polls for UserOperation receipts every second instead of every 4 seconds, configurable via the new `options.pollingIntervalMs` setting.

## 0.4.5

### Patch Changes

- [#64](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/64) [`354cfd2`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/354cfd29d21c44a4b82203938c3c10d4848e3943) Thanks [@huntabyte](https://github.com/huntabyte)! - fix(orderbook): stop `orderbook.createSubscription()` from subscribing to order-book delta channels that have no publisher. The backend only publishes `public:spot:orderbook:deltas:depth:{depth}:...` for depths `1, 20, 50, 200, 500`, but the REST snapshot accepts `1, 5, 10, 20, 50, 100, 200, 500, 1000`. Passing one of the REST-only depths (for example `depth: 10`) subscribed successfully and then never delivered a publication, leaving the book permanently empty with no `onError`. Requested depths now ride the smallest published channel depth that covers them and are sliced back down locally, so every documented depth delivers updates.

## 0.4.4

### Patch Changes

- [#62](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/62) [`ee6f75a`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/ee6f75a64294ffad0c05dfdfe65b802699509b7b) Thanks [@huntabyte](https://github.com/huntabyte)! - fix: `orders.batchCreate()` no longer throws a `ValiError` when the server rejects an item without a structured error detail; the item is surfaced as `status: "rejected"` with `error` possibly undefined. Also documents that `orders.listOpen()` is paginated and must be drained via `nextPageToken`.

## 0.4.3

### Patch Changes

- [#60](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/60) [`f91caab`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/f91caaba589ce689ffaa7d310f833373a8e61009) Thanks [@huntabyte](https://github.com/huntabyte)! - Declare the Multicall3 deployment (`0xF35A6AE5408fa1356064849D0BC3855f801aa6aC`, block 563457) on the Polychain testnet chain definition so viem clients can batch contract reads via multicall instead of issuing one `eth_call` per read.

## 0.4.2

### Patch Changes

- [#58](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/58) [`c253beb`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/c253beb9cbef0ab5d5d33cc330edc85ff585468b) Thanks [@aiiven](https://github.com/aiiven)! - feat(vip): add VIP tier catalog and status methods for public policy snapshots and authenticated caller-root qualification.

- [#58](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/58) [`c253beb`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/c253beb9cbef0ab5d5d33cc330edc85ff585468b) Thanks [@aiiven](https://github.com/aiiven)! - feat(fees): add a spot fee rate method for authenticated effective maker and taker rates.

- [#58](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/58) [`c253beb`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/c253beb9cbef0ab5d5d33cc330edc85ff585468b) Thanks [@aiiven](https://github.com/aiiven)! - feat(rate-limit): add trading rate-limit catalog and effective limit methods for public quota snapshots and authenticated account targets.

## 0.4.1

### Patch Changes

- [#56](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/56) [`1e34fde`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/1e34fde8be60b78006ee2c0c23595c0561ab5d6a) Thanks [@huntabyte](https://github.com/huntabyte)! - Repair the published TypeScript declarations so public contract and service callback types retain their precise inferred shapes.

## 0.4.0

### Minor Changes

- [#54](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/54) [`b1d07ad`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1d07ad58e7f691cbf0df32e5905bd679c1adfd6) Thanks [@huntabyte](https://github.com/huntabyte)! - Standardize market-data limits as positive integers, reject string and invalid candle or trade limits, and require a valid orderbook heatmap limit before sending requests.

### Patch Changes

- [#54](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/54) [`b1d07ad`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1d07ad58e7f691cbf0df32e5905bd679c1adfd6) Thanks [@huntabyte](https://github.com/huntabyte)! - Return exact nanosecond timestamp strings and epoch-millisecond timestamps from single-order cancel and modify operations.

- [#54](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/54) [`b1d07ad`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1d07ad58e7f691cbf0df32e5905bd679c1adfd6) Thanks [@huntabyte](https://github.com/huntabyte)! - Preserve server-side bearer authentication when the display-session cookie is missing or invalid, and discard it when an explicit display session belongs to another environment.

- [#54](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/54) [`b1d07ad`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1d07ad58e7f691cbf0df32e5905bd679c1adfd6) Thanks [@huntabyte](https://github.com/huntabyte)! - Clarify that single-order cancellation acknowledges the request and requires lifecycle reconciliation, while missing targets remain not-found errors.

- [#54](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/54) [`b1d07ad`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1d07ad58e7f691cbf0df32e5905bd679c1adfd6) Thanks [@huntabyte](https://github.com/huntabyte)! - Document that realtime callers must wait for `onOpen` before issuing writes whose events they need to observe.

- [#54](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/54) [`b1d07ad`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1d07ad58e7f691cbf0df32e5905bd679c1adfd6) Thanks [@huntabyte](https://github.com/huntabyte)! - Allow transfer history to be listed without an input object and return an SDK validation error for null account-scoped inputs.

- [#54](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/54) [`b1d07ad`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1d07ad58e7f691cbf0df32e5905bd679c1adfd6) Thanks [@huntabyte](https://github.com/huntabyte)! - Accept Next.js-style cookie getters when creating server clients.

- [#54](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/54) [`b1d07ad`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1d07ad58e7f691cbf0df32e5905bd679c1adfd6) Thanks [@huntabyte](https://github.com/huntabyte)! - Reject malformed client, environment, account signer, and catalog configuration with SDK error types before constructing clients or marking catalog snapshots fresh.

- [#54](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/54) [`b1d07ad`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1d07ad58e7f691cbf0df32e5905bd679c1adfd6) Thanks [@huntabyte](https://github.com/huntabyte)! - Isolate synchronously thrown auth event listener errors so one failing listener cannot reject a completed auth operation or prevent later listeners from running.

- [#54](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/54) [`b1d07ad`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1d07ad58e7f691cbf0df32e5905bd679c1adfd6) Thanks [@huntabyte](https://github.com/huntabyte)! - Return login nonce expiration timestamps as JSON-safe epoch-millisecond numbers instead of raw protobuf timestamp objects.

- [#54](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/54) [`b1d07ad`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1d07ad58e7f691cbf0df32e5905bd679c1adfd6) Thanks [@huntabyte](https://github.com/huntabyte)! - Route private realtime subscription authentication failures through `onError` when provided, and throw from `subscribe()` when no error observer exists.

- [#54](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/54) [`b1d07ad`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1d07ad58e7f691cbf0df32e5905bd679c1adfd6) Thanks [@huntabyte](https://github.com/huntabyte)! - Return `null` from `orders.getDetails` when the backend reports that the requested order was not found.

- [#54](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/54) [`b1d07ad`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1d07ad58e7f691cbf0df32e5905bd679c1adfd6) Thanks [@huntabyte](https://github.com/huntabyte)! - fix(auth): prevent malformed hex credentials from appearing in configuration error messages.

- [#54](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/54) [`b1d07ad`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1d07ad58e7f691cbf0df32e5905bd679c1adfd6) Thanks [@huntabyte](https://github.com/huntabyte)! - Return `false` from `isJwtValid` for non-string values instead of throwing.

- [#54](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/54) [`b1d07ad`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1d07ad58e7f691cbf0df32e5905bd679c1adfd6) Thanks [@huntabyte](https://github.com/huntabyte)! - Validate subaccount activity limits and balance-history ledger IDs as non-negative integers before serializing requests.

- [#54](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/54) [`b1d07ad`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b1d07ad58e7f691cbf0df32e5905bd679c1adfd6) Thanks [@huntabyte](https://github.com/huntabyte)! - Translate schema validation, authentication, RPC, and network failures into the documented `PolyesterError` hierarchy.

## 0.3.1

### Patch Changes

- [#52](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/52) [`4d78227`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/4d78227aa61b426e3ab8c0ac9bff6225a7865d42) Thanks [@aiiven](https://github.com/aiiven)! - feat(market-overview): expose the current multi-venue index price on market overview rows.

## 0.3.0

### Minor Changes

- [#50](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/50) [`b3412a0`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b3412a0f8376708be58f60b2d4e1537e35867757) Thanks [@aiiven](https://github.com/aiiven)! - feat(triggers): support time-scheduled trigger events that omit conditional fire prices.

### Patch Changes

- [#50](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/50) [`b3412a0`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/b3412a0f8376708be58f60b2d4e1537e35867757) Thanks [@aiiven](https://github.com/aiiven)! - feat(orders): add trigger ID filters for listing open and historical child orders.

## 0.2.2

### Patch Changes

- [#48](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/48) [`e363ba5`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/e363ba59cb1a5e52ac8ea04f843e2562c9e29f0d) Thanks [@huntabyte](https://github.com/huntabyte)! - feat(orders): export a canonical cause-chain parser for structured order error details.

## 0.2.1

### Patch Changes

- [#45](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/45) [`9e85a55`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/9e85a55432709b88257fb2bdd26a8c09b92935e2) Thanks [@aiiven](https://github.com/aiiven)! - feat(orders): add structured rate-limit details to order rejection results and typed errors.

- [#45](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/45) [`9e85a55`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/9e85a55432709b88257fb2bdd26a8c09b92935e2) Thanks [@aiiven](https://github.com/aiiven)! - feat(realtime): add structured error details to trading command rejections.

## 0.2.0

### Minor Changes

- [#43](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/43) [`0896e61`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/0896e61b83df934b090e7a31903fe3ba001c3a05) Thanks [@aiiven](https://github.com/aiiven)! - feat(ledger): add trading withdrawal request-fee codes to transfer filters and decoded records.

### Patch Changes

- [#43](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/43) [`0896e61`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/0896e61b83df934b090e7a31903fe3ba001c3a05) Thanks [@aiiven](https://github.com/aiiven)! - feat(withdraw): add a destination validation method to support preflight checks before external-chain withdrawals.

## 0.1.1

### Patch Changes

- [#41](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/41) [`4ee1746`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/4ee174671d677740aa9bfe911736dd51b758da6a) Thanks [@aiiven](https://github.com/aiiven)! - Expose trading withdrawal policy, contract, and execution failure reasons through lifecycle responses.

## 0.1.0

### Minor Changes

- [#39](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/39) [`7b7a16a`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/7b7a16a3ccaead38a0be19a19fcb23d3951db89c) Thanks [@huntabyte](https://github.com/huntabyte)! - Expose exact authenticated trade economics. `Trade.fee` now decodes the protobuf's E18 `U128` amount instead of the removed asset-scaled fee field. `Trade.referralShare` exposes the optional E18 referral amount, and `Trade.feeIsRebate` distinguishes rebates from charged fees.

- [#39](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/39) [`7b7a16a`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/7b7a16a3ccaead38a0be19a19fcb23d3951db89c) Thanks [@huntabyte](https://github.com/huntabyte)! - **Breaking:** Remove `Trade.tradeId` and `Trade.subaccountId`. Neither identifier exists in the upstream `UserTrade` response, so retaining them misrepresented the wire contract.

## 0.0.1

### Patch Changes

- [#34](https://github.com/Fabric-Labs/polyester-sdk-typescript/pull/34) [`95d43bb`](https://github.com/Fabric-Labs/polyester-sdk-typescript/commit/95d43bb278783b23f598bfe40fbc570531b9a857) Thanks [@huntabyte](https://github.com/huntabyte)! - initial alpha release
