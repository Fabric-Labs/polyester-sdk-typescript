---
"@polyester/sdk": minor
---

Breaking: `assistant.setTelegramApprovalLimits` changes only the limits given and requires `expectedRevision` from the last read or save; set a limit to `null` to turn it off. Both Telegram approval limit reads return `revision`, and a stale save throws `RevisionConflictError` (`TELEGRAM_APPROVAL_LIMITS_REVISION_CONFLICT`).
