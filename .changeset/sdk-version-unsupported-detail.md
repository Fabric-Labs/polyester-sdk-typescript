---
"@polyester/sdk": patch
---

A request refused for an outdated SDK throws `PreconditionFailedError` with the detail `{ service: "request", code: "SDK_VERSION_UNSUPPORTED" }` over both ConnectRPC and REST.
