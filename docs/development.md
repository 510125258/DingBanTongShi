# Development guide

This guide covers local setup, the main development commands and the test
matrix. For production deployment see [deployment.md](deployment.md); for
installer and runtime packaging see [packaging.md](packaging.md).

## 1. Requirements

| Tool | Version | Used by |
|---|---|---|
| Windows | 10/11 x64 | Desktop client, desktop worker |
| Node.js | 20.11+ | Workspace, workers, cloud API, consoles |
| pnpm | 10 | Workspace |
| Python | 3.12 | Desktop, data and OCR workers |
| Rust | stable | Tauri shell, script sandbox |
| WebView2 | current | Tauri desktop client |
| PostgreSQL | 15+ | Optional cloud persistence |
| Android platform tools | current | Mobile automation only |

The desktop client is Windows-only. The browser worker, cloud API and consoles
use Node.js and can run on other platforms, but the current CI targets Windows.

## 2. Install

From the repository root:

```powershell
corepack enable
pnpm install

py -3.12 -m venv .venv
.\.venv\Scripts\python -m pip install -r workers/desktop-worker/requirements.txt `
  -r workers/data-worker/requirements.txt -r workers/ocr-worker/requirements.txt

pnpm --filter @dingbantongshi/browser-worker exec playwright install chromium
```

If `pnpm install` reports that `sharp` build scripts were ignored, run
`pnpm approve-builds` and allow `sharp` when native image processing is needed
by the cloud API.

Copy `.env.example` to `.env` only for local experiments. Do not commit secrets.
The desktop app and workers use local configuration; the cloud API reads
environment variables at process start.

## 3. Run the desktop client

```powershell
pnpm --filter @dingbantongshi/desktop tauri:dev
```

The Tauri dev server uses the Vite frontend and starts the Rust shell. To work
only on the React UI:

```powershell
pnpm --filter @dingbantongshi/desktop dev
```

The Tauri APIs are not available in a plain browser; use `tauri:dev` for
features that call Rust commands.

## 4. Run the cloud stack

Build everything once, then start the API:

```powershell
pnpm build
pnpm --filter @dingbantongshi/cloud-api start
```

Open:

| URL | Service |
|---|---|
| `http://127.0.0.1:8788/health` | Health check |
| `http://127.0.0.1:8788/console/` | Customer console |
| `http://127.0.0.1:8788/admin/` | Platform admin |

The development seed creates test accounts and prints them on startup:

| Console | Role | Email | Password |
|---|---|---|---|
| `/admin` | Platform admin | `admin@dingbantongshi.dev` | `DingBanTongShi!2026` |
| `/console` | Tenant owner | `owner@yunfan.example` | `Yunfan!2026` |
| `/console` | Tenant member | `member@yunfan.example` | `Member!2026` |

These accounts are **development-only**. The login pages prefill them in Vite
dev mode. For a locally built demo bundle, set `VITE_DEMO_ACCOUNTS=1` before
`pnpm build`. `NODE_ENV=production` requires
`DINGBANTONGSHI_ADMIN_PASSWORD` before the first seed. Change or remove the demo
accounts before exposing a production deployment.

Run the consoles in dev mode with Vite:

```powershell
pnpm --filter @dingbantongshi/customer-console dev
pnpm --filter @dingbantongshi/platform-admin dev
```

They run at `http://127.0.0.1:5174` and `http://127.0.0.1:5175` and proxy `/v1`
to the cloud API.

## 5. Run the website

```powershell
pnpm --filter @dingbantongshi/website build
pnpm --filter @dingbantongshi/website serve
```

Open `http://127.0.0.1:4173`. The output is a static site in
`apps/website/dist/`.

## 6. Test commands

Run the full workspace checks:

```powershell
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm i18n:check
pnpm secretlint
pnpm audit --audit-level high
```

Focused suites:

```powershell
pnpm --filter @dingbantongshi/desktop test
pnpm --filter @dingbantongshi/cloud-api test
pnpm --filter @dingbantongshi/browser-worker test
pnpm --filter @dingbantongshi/browser-worker test:e2e
pnpm --filter @dingbantongshi/example-hello-plugin test
pnpm --filter @dingbantongshi/example-hello-connector test
```

Python and Rust:

```powershell
.\.venv\Scripts\python -m ruff check workers/desktop-worker workers/data-worker workers/ocr-worker tests/python
.\.venv\Scripts\python -m pytest
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --lib --locked
cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --locked
```

Some cloud tests require PostgreSQL, S3/MinIO or LDAP fixtures and are skipped
when those services are not configured. The browser certificate E2E test skips
when the local OpenSSL cannot issue certificates.

## 7. Project conventions

- Keep workflow schema changes backward compatible; add migration aliases for
  renamed nodes.
- Every Answer/Question UI field should use the shared variable picker where a
  variable can be inserted.
- Plugins declare actions and optional custom nodes in
  `plugin.manifest.json`; connectors declare HTTP operations in
  `connector.manifest.json`.
- Do not commit `.env`, signing keys, certificates, customer data or real
  screenshots.
- Sign off commits with `git commit -s` (DCO).

## 8. Troubleshooting

| Symptom | Fix |
|---|---|
| `pnpm` command not found | Run `corepack enable` and use the pinned pnpm version |
| Playwright browser missing | Run `pnpm --filter @dingbantongshi/browser-worker exec playwright install chromium` |
| Python worker import failure | Recreate `.venv` with Python 3.12 and install all three requirements files |
| Tauri build fails with NSIS download | Run `scripts/build-installer.ps1`; it falls back to the cached NSIS toolchain |
| `sharp` native module missing | Run `pnpm approve-builds` and allow `sharp` |
| Port 8788 already in use | Set `PORT` (cloud API) or stop the existing process |
| Cloud API exits on first start in production | Set `DINGBANTONGSHI_ADMIN_PASSWORD` |
| Console page is blank after a build | Rebuild the console; the API serves `apps/*/public` |
