---
"@polyester/sdk": patch
---

Adds `apiKeys.policies.subscribePolicies`, which streams the root account's API key policy updates from `private:auth:api-policies:{accountId}:proto`, or with `delegated: true` the policies of keys on subaccounts it administers, as `get` returns them.
