---
"@polyester/sdk": minor
---

Emit and accept canonical kind-prefixed public IDs (`acc_…`, `ord_…`, `trg_…`, `ol_…`, `bat_…`, `xfr_…`, `cnv_…`, `swp_…`, `pol_…`, `inv_…`, `stg_…`, `prop_…`, `bt_…`, `bot_…`, `lst_…`, `ret_…`, `conv_…`, `msg_…`, `run_…`, `apr_…`, `mem_…`, `img_…`, `setup_…`, etc.) natively across all typed SDK outputs, inputs, error details, and realtime private channels, and export the kind-aware public ID codec helpers (`publicIdPrefixes`, `formatPublicId`, `formatDecimalPublicId`, `parsePublicId`, `parseAnyPublicId`, `isPublicId`, `parseRoutePublicId`, and their types) from `@polyester/sdk`.

Breaking: SDK inputs, `switchAccount`/`hydrateAuthState`, and private subscriptions now strictly require canonical non-zero kind-prefixed IDs and reject bare base58 IDs, wrong-kind prefixes, leading `1`s, zero (`<prefix>_1`), and out-of-range values with `ValidationError`. Bumped `POLYESTER_SESSION_COOKIE_NAME` to `polyester_session_5` so legacy pre-upgrade bare-ID display cookies are cleanly ignored while keeping auth tokens intact. Finished-text backend IDs (`flow_…`, `ak_…`, `dq_…`, `twb_…`, `dcl_…`, EVM addresses, `clientOrderId`, `clientTriggerId`, `matchId`, `requestId`, etc.) remain unchanged. Also log a one-time warning in `enumLabel` when unknown nonzero protobuf enum values fall back to `"unspecified"`.
