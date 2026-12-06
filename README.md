# Polyester TypeScript SDK

Typed client for the Polyester Exchange public API. Covers markets, orders,
balances, transfers, auth, and realtime streams over ConnectRPC.

Works in browsers, Node, Bun, and edge runtimes. ESM only.

Trading withdrawal payloads require WebCrypto `crypto.getRandomValues` to
generate nonces. Automatically generated order mutation request IDs require
`crypto.randomUUID` or `crypto.getRandomValues`; callers can also provide an
explicit `requestId`. Missing secure randomness raises `ConfigurationError`.

## Install

```bash
npm install @polyester/sdk
```

## Browser

Polyester accounts are smart accounts. You bring an owner wallet, the SDK
derives the smart account address, and the owner EOA signs the login challenge.
Nothing gets deployed just to log in.

```ts
import { PolyesterBrowserClient, POLYESTER_TESTNET_ENVIRONMENT } from "@polyester/sdk";
import type { AccountSigner } from "@polyester/sdk";
import { createPolyesterAccountSigner } from "@polyester/sdk/account-signer";

const environment = POLYESTER_TESTNET_ENVIRONMENT;
const { accountAddress } = createPolyesterAccountSigner({ environment, owner });

const accountSigner: AccountSigner = {
    environmentFingerprint: environment.fingerprint,
    accountAddress,
    ownerAddress: owner.address,
    // Login expects a raw 65-byte EIP-191 signature from the owner EOA.
    signMessage: (message) => owner.signMessage({ message }),
};

const client = new PolyesterBrowserClient({ environment, accountSigner });

await client.auth.login({ provider: "turnkey" });

const { orders } = await client.orders.listOpen();
```

`createPolyesterAccountSigner` on its own returns Safe/ERC-6492 wrapped
signatures. Those are accepted for subaccount creation but rejected by login,
which is why the quickstart only uses it to derive the account address.

## Server

`createPolyesterServerClientFromRequest` reads the session cookies off an
incoming request. Useful for SSR loaders and route handlers.

```ts
import {
    createPolyesterServerClientFromRequest,
    POLYESTER_TESTNET_ENVIRONMENT,
} from "@polyester/sdk";

const client = createPolyesterServerClientFromRequest({
    request,
    environment: POLYESTER_TESTNET_ENVIRONMENT,
});

if (client.hasUsableBearerToken) {
    const me = await client.verifySession();
}
```

Framework cookie stores are accepted too. Await asynchronous helpers before
passing the store. For example, with current Next.js versions:

```ts
import { cookies } from "next/headers";
import {
    createPolyesterServerClientFromCookies,
    POLYESTER_TESTNET_ENVIRONMENT,
} from "@polyester/sdk";

const client = createPolyesterServerClientFromCookies({
    cookies: await cookies(),
    environment: POLYESTER_TESTNET_ENVIRONMENT,
});
```

This factory accepts a `Request`, a `{ [name]: value }` record, or a synchronous
`.get(name)` store that returns either the cookie value or an object containing
the value.

The `polyester_auth_token` (`POLYESTER_AUTH_TOKEN_COOKIE_NAME`) bearer cookie is
read independently from the `polyester_session_5` (`POLYESTER_SESSION_COOKIE_NAME`)
cookie. The latter contains unsigned display data for UI hydration; it is not
proof of authentication. The backend still verifies the bearer token and
authorizes every call.

For machine clients, pass an Ed25519 API key provider instead of a cookie
session:

```ts
import { PolyesterClient, POLYESTER_TESTNET_ENVIRONMENT } from "@polyester/sdk";

const client = new PolyesterClient({
    environment: POLYESTER_TESTNET_ENVIRONMENT,
    auth: {
        kind: "api-key-ed25519",
        getKeyId: () => process.env.POLYESTER_API_KEY_ID ?? null,
        getSecretKey: () => secretKeyBytes,
    },
});
```

## Realtime

Subscriptions start connecting immediately and return their own unsubscribe
function. The return value does not mean the channel is open. Wait for the first
`onOpen` callback to avoid the initial startup gap. This does not guarantee
delivery across a later disconnect; applications that require continuity must
reconcile after connection gaps. `onOpen` can run again after a successful
reconnect, so keep one-time writes outside the callback itself.

```ts
const unsubscribe = await new Promise<() => void>((resolve, reject) => {
    let stop = () => {};
    let pending = true;

    stop = client.orders.subscribe({
        accountId,
        onOpen: () => {
            if (!pending) return;
            pending = false;
            resolve(stop);
        },
        onEvent: (order) => console.log(order.orderId, order.status),
        onError: (ctx) => {
            console.warn(ctx.channel, ctx.error);
            if (!pending) return;
            pending = false;
            stop();
            reject(ctx.error);
        },
    });
});

await client.orders.create(order);
```

Call `unsubscribe()` when the subscription is no longer needed.

A socket that cannot connect keeps retrying. On its first failed attempt, every
channel on it gets one `onError` with `type: "transport"` and a retryable
`RealtimeError`, and a channel subscribed while it is still failing gets the same
error right away; the next `onOpen` means it recovered. On the private socket, a
failed connection token request is reported as `type: "connection_token"` on each
attempt instead. To show connection status
on its own, read `client.realtime.connection`, which holds `{ state, error }` for
the public and the private socket, and watch it with
`client.realtime.onConnectionChange(listener)`, which returns an unsubscribe
function. `state` is `"connecting"`, `"connected"` or `"disconnected"`; a socket
that is `"connecting"` with an `error` is failing, not just slow.

`client.orders.subscribe` streams over the private WebSocket (`/v1/ws/private`).
Each changed order arrives complete through `onEvent`; keep the copy with the
higher `version`. Pass `onSnapshot` to receive the account's full live view when
the subscription starts and whenever the server replaces it, and `onStale` to show
when that view is temporarily behind. Gaps, expired tokens, and reconnects resume
from the last applied position on their own.

## Entry points

| Import                          | Contains                                        |
| ------------------------------- | ----------------------------------------------- |
| `@polyester/sdk`                | clients, environments, errors, types            |
| `@polyester/sdk/errors`         | error classes and codes on their own            |
| `@polyester/sdk/account-signer` | `createPolyesterAccountSigner`                  |
| `@polyester/sdk/smart-account`  | UserOperations and on-chain smart account calls |
| `@polyester/sdk/catalogs`       | symbol catalog and decimal scales               |
| `@polyester/sdk/server-session` | cookie parsing without the client graph         |
| `@polyester/sdk/unstable/gen`   | raw protobuf types and service descriptors      |

`account-signer` and `smart-account` are separate subpaths on purpose. Both pull
in a large viem graph, and keeping them out of the root barrel means the app
shell does not pay for them.

Anything under `unstable/` can change in a patch release.

## Errors

Every failure surfaces as a `PolyesterError` subclass with a stable `code`, so
you can branch without string matching.

```ts
import { StaleQuoteError, RateLimitError } from "@polyester/sdk/errors";

try {
    await client.orders.create(input);
} catch (error) {
    if (error instanceof StaleQuoteError) return refreshQuote();
    if (error instanceof RateLimitError) return backOff(error.retryAfterMs);
    throw error;
}
```

`error.retryable` is true for `TransientError` and its subclasses, such as
`ServiceUnavailableError`. The SDK never retries on its own.

Right after an accepted `orders.create()`, `orders.getDetails()` can throw
`ServiceUnavailableError` because the new order is not readable yet. Retry it
after a short delay with the same `orderId` or `clientOrderId`. It does not
mean the order is missing, so do not place the order again: only a `null`
result means not found.

## Versioning

Pre-1.0, so the usual semver shift applies: patch bumps are compatible, minor
bumps can break. Pin with `^0.1.0` to ride `0.1.x` without jumping into `0.2.x`.

## Contributing

Setup, commands, and release process live in
[CONTRIBUTING.md](CONTRIBUTING.md). Security reports go to
[SECURITY.md](SECURITY.md), not the issue tracker.

Maintained by Fabric Labs and updated as the public API evolves.

## License

Licensed under the [Apache License 2.0](LICENSE); see also [NOTICE](NOTICE).
