---
"@polyester/sdk": patch
---

Fix `formatUserFacingError()` telling users to try again after a write whose outcome is unknown. An `OutcomeUnknownError` (including `UserOperationSendTimeoutError`) wrapping a timeout or network error now reads "We couldn't confirm whether this went through. Check its status before trying again." instead of the transport error's retry copy.
