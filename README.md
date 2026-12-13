# DingBanTongShi

**顶班同事 · Local-first automation for Windows**

Browser, desktop applications, Android, Excel, files, data and APIs in one
workflow.

English | [简体中文](README.zh-CN.md)

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078D4.svg)](#requirements)
[![Node](https://img.shields.io/badge/node-%3E%3D20.11-339933.svg)](package.json)
[![pnpm](https://img.shields.io/badge/pnpm-10-F69220.svg)](package.json)
[![Status](https://img.shields.io/badge/status-early%20preview-orange.svg)](ROADMAP.md)
[![Release](https://img.shields.io/github/v/release/510125258/DingBanTongShi?include_prereleases&display_name=tag)](https://github.com/510125258/DingBanTongShi/releases)

**[Download the Windows installer](../../releases/latest/download/DingBanTongShi-setup.exe)**
· [All releases](../../releases)

> **Status:** early public preview. The desktop core runs offline and locally;
> the cloud API, customer console, platform admin and website are included as
> optional, self-hostable components. APIs, manifest schemas and workflow files
> may change before 1.0.

## Contents

- [Screenshots](#screenshots)
- [Why DingBanTongShi](#why-dingbantongshi)
- [Features](#features)
- [Architecture](#architecture)
- [Quick start](#quick-start)
- [Custom nodes](#custom-nodes)
- [Plugins](#plugins)
- [Connectors](#connectors)
- [Repository layout](#repository-layout)
- [Tech stack](#tech-stack)
- [Development](#development)
- [Deployment](#deployment)
- [Packaging](#packaging)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [Security](#security)
- [License](#license)

## Screenshots

| Workspace | Tasks |
| --- | --- |
| [![Workspace](docs/screenshots/home.png)](docs/screenshots/home.png) | [![Tasks](docs/screenshots/tasks.png)](docs/screenshots/tasks.png) |
| **Workflow designer: browser automation** | **Run history and failure evidence** |
| [![Workflow designer](docs/screenshots/designer.png)](docs/screenshots/designer.png) | [![Run history](docs/screenshots/runs.png)](docs/screenshots/runs.png) |

> Captured from the running desktop app with sample tasks for demonstration.

## Why DingBanTongShi

- **Local-first.** Workflows, credentials, screenshots and run evidence stay on
  the machine. A cloud runner is not required.
- **One workflow, many surfaces.** Mix browser, Windows desktop, Android, Excel,
  files, databases and HTTP APIs in the same process.
- **Fully open source.** Desktop, workers, SDKs, cloud API, customer console,
  platform admin and marketing site are all Apache-2.0.
- **Extensible without forking.** Plugins can add actions and designer nodes;
  connectors describe new HTTP integrations in a manifest.
- **Built for operators.** Variables, conditions, loops, retries, checkpoints,
  human hand-off and failure evidence are part of the engine, not an add-on.

## Features

- Browser automation with Playwright: pages, iframes, Shadow DOM, downloads,
  uploads, tabs, dialogs, network routing and evidence.
- Windows desktop automation through UI Automation, OCR and image fallback.
- Android automation through ADB: devices, apps, input, UI hierarchy, files,
  WebView and screen capture.
- Excel/CSV, table transforms, file operations, archives, databases, SFTP/FTP,
  cloud storage, email, MQTT and webhooks.
- A visual workflow designer with typed variables, a variable picker, preflight
  validation, run history and resume-from-failure.
- A plugin SDK, connector SDK and signed plugin installation.
- A Tauri 2 desktop shell with a React 18 + Ant Design interface.
- A self-hostable cloud API for tenants, members, devices, licenses, content,
  run summaries, artifacts, SSO/SCIM, audit and remote operations.
- A customer console and platform admin UI, plus a static marketing site with
  pricing, template pages and lead capture.

## Architecture

DingBanTongShi is a local orchestration core with isolated workers, extension
runtimes and an optional self-hosted cloud. The desktop shell owns the UI; the
workflow engine owns execution; data and credentials stay in local storage until
the user enables cloud sync.

```mermaid
flowchart LR
  User["User"]

  subgraph App["Desktop app"]
    UI["Desktop UI<br/>Tauri 2 + React"]
    Engine["Workflow engine<br/>variables · conditions · loops · retries · checkpoints"]
    Schema["Workflow schema<br/>validation · migration"]
    Store[("Run store<br/>history · evidence")]
    Vault[("DPAPI vault<br/>credentials")]
  end

  subgraph Workers["Isolated workers"]
    Browser["Browser worker<br/>Playwright"]
    Desktop["Desktop worker<br/>Windows UIA · OCR"]
    Mobile["Mobile worker<br/>Android ADB"]
    Data["Data worker<br/>Excel · CSV · DB · files"]
  end

  subgraph Extensions["Extension runtimes"]
    Plugins["Plugin host<br/>signed child process"]
    Connectors["Connector runtime<br/>HTTP · auth · pagination"]
  end

  subgraph Cloud["Optional self-hosted cloud"]
    API["Cloud API<br/>tenants · licenses · summaries"]
    Console["Customer console"]
    Admin["Platform admin"]
    CloudDB[("PostgreSQL / local store")]
  end

  PluginSDK["Plugin SDK"]
  ConnectorSDK["Connector SDK"]
  Website["Marketing site"]

  User --> UI
  User --> Website
  UI --> Engine
  UI --> API
  Engine --> Schema
  Engine --> Store
  Engine --> Browser
  Engine --> Desktop
  Engine --> Mobile
  Engine --> Data
  Engine --> Plugins
  Engine --> Connectors
  UI --> Vault
  Console --> API
  Admin --> API
  API --> CloudDB
  PluginSDK -. packages .-> Plugins
  ConnectorSDK -. manifests .-> Connectors
  Plugins -. custom nodes .-> UI
```

The execution model:

1. The designer compiles the canvas into a versioned workflow document.
2. The engine validates and migrates the schema, resolves variables and runs
   nodes in order.
3. Browser, desktop, mobile, data, plugin and connector work runs outside the UI
   process. Credentials are read from the local DPAPI vault.
4. Checkpoints and evidence are written to the local run store.
5. The UI streams progress and offers retry, skip, resume and human hand-off.
6. If enabled, the optional cloud API stores tenant, license and run-summary
   metadata for the customer console and platform admin. It does not run
   workflows.

See [ADR-0010](docs/adr/0010-worker-architecture.md) and
[ADR-0011](docs/adr/0011-workflow-execution-engine.md) for the design decisions.

## Quick start

### Requirements

- Windows 10/11 x64
- Node.js 20.11+ and pnpm 10
- Python 3.12
- Rust stable and WebView2
- Android platform tools only if you use mobile automation

The desktop client is Windows-only. macOS and iOS automation are not supported
in the current release.

### Run from source

From the repository root:

```powershell
corepack enable
pnpm install

py -3.12 -m venv .venv
.\.venv\Scripts\python -m pip install -r workers/desktop-worker/requirements.txt `
  -r workers/data-worker/requirements.txt -r workers/ocr-worker/requirements.txt

pnpm --filter @dingbantongshi/browser-worker exec playwright install chromium
pnpm --filter @dingbantongshi/desktop tauri:dev
```

If you only need the browser worker, install Chromium and run its tests:

```powershell
pnpm --filter @dingbantongshi/browser-worker test:e2e
```

### Run the cloud stack

The desktop client works without a server. To self-host the optional cloud API,
customer console and platform admin:

```powershell
pnpm build
pnpm --filter @dingbantongshi/cloud-api start
```

Then open:

- `http://127.0.0.1:8788/console` — customer console
- `http://127.0.0.1:8788/admin` — platform admin
- `http://127.0.0.1:8788/health` — health check

The development seed prints test accounts on startup. For production, set
`DINGBANTONGSHI_ADMIN_PASSWORD`, `DATABASE_URL` and HTTPS before exposing the
service. See [apps/cloud-api/README.md](apps/cloud-api/README.md).

#### Demo accounts (development only)

| Console | Role | Email | Password |
|---|---|---|---|
| `/admin` | Platform admin | `admin@dingbantongshi.dev` | `DingBanTongShi!2026` |
| `/console` | Tenant owner | `owner@yunfan.example` | `Yunfan!2026` |
| `/console` | Tenant member | `member@yunfan.example` | `Member!2026` |

The login pages prefill these accounts in Vite dev mode. For a locally built
demo bundle, set `VITE_DEMO_ACCOUNTS=1` before `pnpm build`. Change or remove
the demo accounts before exposing a production deployment.

### Download the desktop client

After packaging and publishing a release, the latest Windows installer is:

- [Download DingBanTongShi-setup.exe](../../releases/latest/download/DingBanTongShi-setup.exe)
- [All releases](../../releases)

The self-hosted website exposes the same installer at `/download` after running
`scripts/release.ps1`. If no release has been published yet, build the installer
with [docs/packaging.md](docs/packaging.md).

The marketing site is a static build:

```powershell
pnpm --filter @dingbantongshi/website build
pnpm --filter @dingbantongshi/website serve
```

## Custom nodes

A custom node is a designer card backed by a plugin action. The plugin manifest
describes the card; the plugin module contains the behavior. The desktop client
renders the form automatically and compiles the node to the generic
`code.pluginAction` node, so extending the palette does not require forking the
designer.

### 1. Declare the node

Add a `nodes` entry to `plugin.manifest.json`:

```json
{
  "schemaVersion": 1,
  "id": "com.acme.greeting",
  "name": "Acme Greeting",
  "version": "1.0.0",
  "entry": "dist/index.mjs",
  "permissions": ["workspace:read"],
  "nodes": [
    {
      "id": "greet",
      "name": "Greet someone",
      "description": "Return a greeting message.",
      "icon": "👋",
      "actionId": "greet",
      "fields": [
        {
          "key": "name",
          "label": "Name",
          "kind": "text",
          "required": true,
          "placeholder": "Ada"
        }
      ],
      "output": { "name": "greeting", "type": "string" }
    }
  ]
}
```

Supported field kinds are `text`, `longText`, `number`, `select`, `boolean`,
`json` and `path`. Output types are `string` and `table`.

### 2. Implement the action

```ts
import { defineAction, definePlugin, inputString } from '@dingbantongshi/plugin-sdk';

export default definePlugin({
  greet: defineAction<{ name?: string }>(({ input, log }) => {
    const name = inputString(input, 'name') ?? 'World';
    log('Greeting', name);
    return `Hello, ${name}!`;
  }),
});
```

The `actionId` in the manifest must match the key in the `definePlugin` actions
map. The action can read workflow variables, log progress and return a value;
the value is stored under the declared `output.name`.

### 3. Build, sign and install

```powershell
pnpm exec esbuild src/index.ts --bundle --format=esm --platform=node --target=node20 `
  --outfile=dist/index.mjs

node packages/plugin-loader/bin/plugin-tool.mjs sign .\my-plugin `
  --key .\signing-private.pem `
  --key-id acme-release-2026
```

Add the matching public key in **Settings → Plugins**, then install the plugin
directory. The signed copy is verified again when it is loaded.

A complete example is in [examples/hello-plugin](examples/hello-plugin/README.md).
See [docs/plugin-security.md](docs/plugin-security.md) for the permission and
sandbox model.

## Plugins

A plugin is an ESM bundle plus `plugin.manifest.json`. It exports a map of
actions and can optionally declare custom nodes.

```ts
import { defineAction, definePlugin, inputString } from '@dingbantongshi/plugin-sdk';

export default definePlugin({
  sendMessage: defineAction(({ input, variables, log }) => {
    const text = inputString(input, 'text') ?? '';
    log('Sending', text);
    return { sent: true, workflowVariable: variables.customerId ?? null };
  }),
});
```

The manifest entry must be a relative path inside the plugin directory:

```json
{
  "schemaVersion": 1,
  "id": "com.acme.messaging",
  "name": "Acme Messaging",
  "version": "1.0.0",
  "entry": "dist/index.mjs",
  "permissions": ["workspace:read", "network"]
}
```

Permissions determine the profile:

| Permission | Profile | Notes |
|---|---|---|
| `workspace:read`, `workspace:write`, `clipboard` | standard | Restricted child process |
| `network`, `desktop`, `mobile`, `process`, `secrets` | trusted | Broader local access; install only trusted packages |

Plugins are signed with Ed25519. The loader verifies the signature, copies the
package into the app data directory and verifies the copy again. Never commit a
private signing key.

## Connectors

A connector describes an HTTP API declaratively: base URL, authentication,
operations, input fields, pagination, retries and rate limits. Connectors do not
execute arbitrary code.

`connector.manifest.json`:

```json
{
  "schemaVersion": 1,
  "id": "acme.crm",
  "name": "Acme CRM",
  "version": "1.0.0",
  "baseUrl": "https://api.example.com",
  "auth": { "type": "bearer", "tokenSecret": "crm-token" },
  "permissions": ["network", "secrets"],
  "operations": [
    {
      "id": "listContacts",
      "method": "GET",
      "path": "/v1/contacts",
      "input": [
        { "name": "limit", "type": "number" },
        { "name": "query", "type": "string" }
      ],
      "pagination": {
        "mode": "page",
        "pageParam": "page",
        "limitParam": "limit",
        "maxPages": 20
      },
      "retry": { "attempts": 3, "backoffMs": 500 },
      "rateLimitPerMinute": 120
    }
  ]
}
```

The SDK produces the same manifest with type checking:

```ts
import {
  bearerAuth,
  defineConnector,
  defineOperation,
  defineOperationInput,
} from '@dingbantongshi/connector-sdk';

export default defineConnector({
  schemaVersion: 1,
  id: 'acme.crm',
  name: 'Acme CRM',
  version: '1.0.0',
  baseUrl: 'https://api.example.com',
  auth: bearerAuth('crm-token'),
  permissions: ['network', 'secrets'],
  operations: [
    defineOperation({
      id: 'listContacts',
      method: 'GET',
      path: '/v1/contacts',
      input: [defineOperationInput({ name: 'limit', type: 'number' })],
      pagination: { mode: 'page', pageParam: 'page', limitParam: 'limit', maxPages: 20 },
    }),
  ],
});
```

Place the manifest in a directory listed in `DINGBANTONGSHI_CONNECTOR_DIRS`
(separate multiple directories with the platform path separator), then use the
`integration.connector` node:

```json
{
  "type": "integration.connector",
  "params": {
    "connectorId": "acme.crm",
    "operationId": "listContacts",
    "input": "{\"limit\":20}",
    "output": "contacts"
  }
}
```

Manifests contain secret **names**, never secret values; the runtime resolves
them from the local encrypted vault. See
[docs/connector-contract.md](docs/connector-contract.md) and the
[hello-connector example](examples/hello-connector/README.md).

## Repository layout

| Path | Contents |
|---|---|
| `apps/desktop` | Tauri 2 shell, React designer and local runtime |
| `apps/cloud-api` | Self-hosted cloud API: tenants, licenses, summaries, artifacts, SSO/SCIM |
| `apps/customer-console` | Customer-facing web console served at `/console` |
| `apps/platform-admin` | Platform operations UI served at `/admin` |
| `apps/website` | Static marketing site, pricing, templates and lead capture |
| `apps/unattended-service` | Windows service host for unattended runs |
| `packages/workflow-schema` | Workflow DSL, node schemas and validation |
| `packages/workflow-engine` | Execution engine, variables, loops, retries and recovery |
| `packages/business-actions` | Built-in action cards and parameter definitions |
| `packages/plugin-*` | Plugin contract, loader, runtime and SDK |
| `packages/connector-*` | Connector contract, HTTP runtime and SDK |
| `packages/cloud-domain` | Cloud licensing, content signing and shared domain types |
| `packages/local-scheduler`, `packages/run-store`, `packages/recorder-core`, `packages/execution-logger`, `packages/python-worker-client` | Local runtime services |
| `workers/browser-worker` | Playwright browser automation |
| `workers/desktop-worker` | Windows UIA, OCR and image fallback |
| `workers/mobile-worker` | Android ADB automation |
| `workers/data-worker` | Excel, CSV, databases, files and archives |
| `workers/ocr-worker` | OCR fallback |
| `workers/script-sandbox` | Rust sidecar for code sandboxing |
| `examples/hello-plugin` | Custom node and plugin example |
| `examples/hello-connector` | HTTP connector example |
| `docs` | ADRs, security, cloud operations and extension docs |

## Tech stack

| Layer | Stack |
|---|---|
| Desktop shell | Tauri 2 (Rust) |
| UI | React 18, Ant Design, React Flow |
| Core | TypeScript 5, Node.js 20 |
| Automation | Playwright, Windows UIA, OCR, Android ADB |
| Data | Python 3.12, openpyxl, pandas |
| Cloud | Node.js HTTP API, PostgreSQL, S3-compatible storage, Ed25519 |
| Build and test | pnpm, Turborepo, Vite, Vitest, pytest, Cargo |

## Development

Install dependencies, start the desktop client and run the checks:

```powershell
pnpm install
pnpm --filter @dingbantongshi/desktop tauri:dev

pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm i18n:check
pnpm secretlint
pnpm audit --audit-level high
```

Python and Rust checks:

```powershell
.\.venv\Scripts\python -m pytest
.\.venv\Scripts\python -m ruff check workers/desktop-worker workers/data-worker workers/ocr-worker
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --lib --locked
cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --locked
```

The browser matrix has its own E2E suite:

```powershell
pnpm --filter @dingbantongshi/browser-worker test:e2e
```

Full setup, per-app commands and troubleshooting:
[docs/development.md](docs/development.md).

## Deployment

The cloud API and consoles are optional self-hosted components:

```powershell
pnpm build
pnpm --filter @dingbantongshi/cloud-api start
```

For production, set `NODE_ENV=production`, `DINGBANTONGSHI_ADMIN_PASSWORD`,
`DATABASE_URL`, `LICENSE_PRIVATE_KEY`, `LICENSE_PUBLIC_KEY` and `AUTH_SECRET`,
then put the API behind an HTTPS reverse proxy. PostgreSQL, S3-compatible
artifact storage and the customer/platform consoles are covered in
[docs/deployment.md](docs/deployment.md).

## Packaging

Build the Windows runtime, NSIS installer, signature and website release
metadata:

```powershell
.\scripts\prepare-pilot-runtime.ps1 -IncludeOcr
.\scripts\build-installer.ps1
signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /a <installer.exe>
.\scripts\release.ps1 -SkipBuild
```

The installer is written to
`apps/desktop/src-tauri/target/release/bundle/nsis/`. Runtime contents, signing,
auto-update configuration, clean-VM verification and release gates are covered
in [docs/packaging.md](docs/packaging.md).

## Documentation

| Document | Contents |
|---|---|
| [Development](docs/development.md) | Local setup, per-app commands, tests and troubleshooting |
| [Deployment](docs/deployment.md) | Cloud API, PostgreSQL, TLS, consoles and backups |
| [Packaging](docs/packaging.md) | Runtime, NSIS installer, signing, updater and release |
| [Plugin security](docs/plugin-security.md) | Manifest, signatures, permissions and sandboxing |
| [Connector contract](docs/connector-contract.md) | Auth, operations, pagination and versioning |
| [Threat model](docs/threat-model.md) | Assets, trust boundaries and mitigations |
| [Licensing](docs/licensing.md) | Tenant plans, feature gates and deployment licenses |
| [Marketplace](docs/marketplace.md) | Plugin and connector review, publishing and revocation |
| [Cloud API](apps/cloud-api/API.md) | HTTP API reference |
| [Release checklist](docs/release-checklist.md) | Build, signing, cloud and rollback gates |
| [Node lifecycle](docs/node-lifecycle.md) | Deprecation, migration and schema changes |
| [Open-source decision](docs/open-source.md) | License, public scope and contribution model |
| [ADRs](docs/adr/README.md) | Architecture decisions |
| [Roadmap](ROADMAP.md) | Open-source and core engineering priorities |

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and
[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) first.

### Community

Scan the QR code to join the DingBanTongShi QQ group (group number: 921122091):

<a href="docs/community/qq-group.png"><img src="docs/community/qq-group.png" alt="DingBanTongShi QQ group QR code" width="320"></a>

- Use the issue templates for bugs and feature requests.
- Sign off every commit with `git commit -s` (Developer Certificate of Origin).
- Run `pnpm lint`, `pnpm typecheck` and `pnpm test` before opening a pull request.
- Keep extension manifests backward compatible and document breaking changes.
- Do not include customer data, credentials or unredacted screenshots.

## Security

Do not open a public issue for a suspected vulnerability. Follow
[SECURITY.md](SECURITY.md) and use GitHub's private security advisory flow.

DingBanTongShi performs browser, desktop and mobile automation. Use it only
against systems you are authorized to operate. It must not be used for
credential theft, bypassing access controls, malware or unauthorized mass
automation.

## License

Apache-2.0 for the desktop client, workers, SDKs, cloud API, customer console,
platform admin and website. See [LICENSE](LICENSE), [NOTICE](NOTICE) and
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The DingBanTongShi name, logo and visual identity are not licensed under
Apache-2.0.
