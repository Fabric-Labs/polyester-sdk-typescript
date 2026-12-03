---
"@polyester/sdk": patch
---

`client.triggers.create` supports percent-of-volume (`pov`) triggers with participation rate (`100`–`5000` bps) and duration (`60000`–`86400000` ms) validation, `Trigger` decodes POV configuration, 128-bit `eligibleVolume`, and POV terminal reasons alongside `povParticipation` and `POV_*` bounds constants, and standalone `sell` trailing stops cap `trailingDistance` bps at `9999`.
