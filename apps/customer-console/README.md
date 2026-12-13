# Customer console

Web console for tenant owners and members. It is served by the cloud API at
`/console` and uses the `/v1` HTTP API.

## Features

- Tenant overview, members, roles and permissions
- Devices, remote sessions and scheduler
- Plugins, connectors and marketplace submissions
- Run summaries, usage, audit and SLO views
- SSO, SCIM and license status

## Development

```bash
pnpm --filter @dingbantongshi/customer-console dev
```

The dev server runs at `http://127.0.0.1:5174` and proxies `/v1` to
`http://127.0.0.1:8788`.

## Production build

```bash
pnpm --filter @dingbantongshi/customer-console build
pnpm --filter @dingbantongshi/cloud-api start
# http://127.0.0.1:8788/console
```

The build writes to `apps/customer-console/public`, which the cloud API serves
at `/console`.
