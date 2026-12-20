# Polyester TypeScript SDK

Typed TypeScript client for the Polyester Exchange API. Works in browsers, Node, Bun, and edge runtimes (ESM only).

## Install

```bash
npm install @polyester/sdk
```

## Quickstart

```ts
import { PolyesterClient, POLYESTER_TESTNET_ENVIRONMENT } from "@polyester/sdk";

const client = new PolyesterClient({
    environment: POLYESTER_TESTNET_ENVIRONMENT,
});

await client.catalog.ensureReady();
const pairs = client.catalog.market.listPairs({ listed: true });
```

## Documentation

Full guides, authentication, realtime streams, error handling, and API references live in the hosted docs:

- [TypeScript SDK Docs](https://polyester.com/docs/sdk/typescript)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, scripts, and releases, and [SECURITY.md](SECURITY.md) to report security issues.

## License

Licensed under the [Apache License 2.0](LICENSE); see also [NOTICE](NOTICE).
