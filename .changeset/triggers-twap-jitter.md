---
"@polyester/sdk": patch
---

TWAP triggers take and return `jitterEnabled`, which randomizes each slice's start within its interval, and `sliceSizeVarianceBps`, which varies each slice's size around the even slice. `TriggerFailureReason` adds `twap_size_variance_invalid`.
