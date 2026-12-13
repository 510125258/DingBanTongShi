# Hello Connector

Minimal HTTP connector example using `@dingbantongshi/connector-sdk`.

The runtime file is `connector.manifest.json`. It defines one operation:

- `listItems`: `GET /items?limit=...`

## Validate and test

```bash
pnpm install
pnpm --filter @dingbantongshi/example-hello-connector typecheck
pnpm --filter @dingbantongshi/example-hello-connector test
```

The test starts a local HTTP server, installs the manifest into
`ConnectorRuntime`, executes `listItems` and checks the query parameter and
response body.

## Install into a runner

Place `connector.manifest.json` in a connector directory and add that directory
to `DINGBANTONGSHI_CONNECTOR_DIRS`. Multiple directories use the system path
separator.

## Use in a workflow

Add an `integration.connector` node:

- Connector ID: `dingbantongshi.example.hello`
- Operation ID: `listItems`
- Input: `{"limit":20}`
- Output: `items`

See [docs/connector-contract.md](../../docs/connector-contract.md).
