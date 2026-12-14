---
"@polyester/sdk": patch
---

`profile.update` refuses an avatar URL that is not an uploaded avatar on the Polyester avatar host under your own root account. It throws a `ValidationError` with the profile code `PROFILE_AVATAR_URL_NOT_ALLOWED`.
