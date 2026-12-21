---
"@polyester/sdk": minor
---

Breaking: trigger `failureReason` and `fireRefusalReason` labels follow the order error codes they now share. Renamed: `tick_size` to `price_tick_size`, `step_size` to `qty_step_size`, `min_quantity` to `min_qty`, `max_quantity` to `max_qty`, `invalid_sizing` to `bad_qty`, `limit_price_invalid` to `bad_price`, `qty_invalid` to `trigger_qty_invalid`, `duplicate_client_id` to `conflict_duplicate_client_order_id`, `engine_busy` to `unavailable`, `rate_limited` to `rate_limit_exceeded`, `mode_not_supported` to `trigger_type_not_supported` and `triggers_exhausted` to `trigger_capacity_reached`. Removed `missing_reason_code` and `fee_ceiling_exceeded`. Added `insufficient_margin`, `index_price_stale`, `lending_pool_unavailable`, `account_liquidating` and `capital_view_unavailable`.
