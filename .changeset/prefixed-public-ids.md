---
"@polyester/sdk": minor
---

Emit and accept canonical kind-prefixed public IDs (`acc_…`, `ord_…`, `trg_…`, `ol_…`, `bat_…`, `xfr_…`, `cnv_…`, `swp_…`, `pol_…`, `inv_…`, `stg_…`, `prop_…`, `bt_…`, `bot_…`, `lst_…`, `ret_…`, `conv_…`, `msg_…`, `run_…`, `apr_…`, `mem_…`, `img_…`, `setup_…`, etc.) natively across all typed SDK outputs, inputs, error details, and realtime private channels, and export the kind-aware public ID codec helpers (`publicIdPrefixes`, `formatPublicId`, `formatDecimalPublicId`, `parsePublicId`, `parseAnyPublicId`, `isPublicId`, `parseRoutePublicId`, and their types) from `@polyester/sdk`.

Breaking: SDK inputs and private subscriptions now strictly require canonical kind-prefixed IDs and reject bare base58 IDs, wrong-kind prefixes, leading `1`s, and out-of-range values with `ValidationError`. Finished-text backend IDs (`flow_…`, `ak_…`, `dq_…`, `twb_…`, `dcl_…`, EVM addresses, `clientOrderId`, `clientTriggerId`, `matchId`, `requestId`, etc.) remain unchanged. Also log a one-time warning in `enumLabel` when unknown nonzero protobuf enum values fall back to `"unspecified"`.
