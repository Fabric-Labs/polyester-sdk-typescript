---
"@polyester/sdk": patch
---

`priceAlerts.create` and `update` throw the new `PriceAlertAlreadyExistsError` (an `AlreadyExistsError`, code `"ALERT_ALREADY_EXISTS"`) when one of your active alerts already has the same market, direction, price source and price. Nothing is created or changed. Its `existingAlertId`, also on the alerts `detail`, is that other alert's ID. An `IDEMPOTENCY_CONFLICT` stays a plain `AlreadyExistsError`.
