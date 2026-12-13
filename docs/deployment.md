# Deployment guide

This guide deploys the optional cloud API, customer console and platform admin
on a server. The desktop client does not need a server unless cloud features are
enabled.

For local development see [development.md](development.md); for the installer
see [packaging.md](packaging.md).

## 1. Topology

```mermaid
flowchart LR
  Browser["Browser"] --> Proxy["Caddy / Nginx<br/>HTTPS"]
  Desktop["Desktop client"] --> Proxy
  Proxy --> API["Cloud API<br/>127.0.0.1:8788"]
  API --> DB[("PostgreSQL")]
  API --> Artifacts[("Local disk or S3")]
  Website["Static website"] --> Proxy
  CDN["Static host / CDN"] --> Website
```

The Node process serves the API, the `/console` SPA and the `/admin` SPA. A
reverse proxy terminates TLS. The marketing website is a separate static build
and can be hosted on any static host or CDN.

## 2. Requirements

- Node.js 20.11+
- pnpm 10 for building
- PostgreSQL 15+ (recommended; the file store is for evaluation only)
- A reverse proxy with HTTPS (Caddy, Nginx, or a cloud load balancer)
- Optional: S3-compatible storage for artifacts
- Optional: LDAP/AD for enterprise login

## 3. Build

From the repository root:

```bash
corepack enable
pnpm install
pnpm build
```

This builds the cloud API, customer console, platform admin and website. The
console builds write to `apps/customer-console/public` and
`apps/platform-admin/public`; the API serves those directories.

## 4. Configuration

Create an environment file outside the repository, for example
`/etc/dingbantongshi/cloud-api.env`, with permissions `0600`.

| Variable | Required | Purpose |
|---|---|---|
| `NODE_ENV` | Yes | Set `production` |
| `HOST` | No | Bind address; default `127.0.0.1` behind a proxy |
| `PORT` | No | API port; default `8788` |
| `DATABASE_URL` | Recommended | PostgreSQL connection string |
| `DINGBANTONGSHI_STORE_DRIVER` | No | `postgres` or `snapshot`; inferred from `DATABASE_URL` |
| `DINGBANTONGSHI_STORE_FILE` | No | File-store path when PostgreSQL is not used |
| `DINGBANTONGSHI_ADMIN_PASSWORD` | Yes on first production start | Initial platform admin password |
| `DINGBANTONGSHI_ADMIN_TOTP_SECRET` | Recommended | Platform admin TOTP secret |
| `LICENSE_PRIVATE_KEY` | Production | Ed25519 private key PEM for license/content signing |
| `LICENSE_PUBLIC_KEY` | Production | Matching public key PEM |
| `AUTH_SECRET` | Production | HMAC secret for bearer tokens |
| `DINGBANTONGSHI_ARTIFACT_DIR` | No | Local artifact directory |
| `DINGBANTONGSHI_ARTIFACT_S3_BUCKET` | No | S3-compatible bucket |
| `DINGBANTONGSHI_ARTIFACT_S3_REGION` | With S3 | Bucket region |
| `DINGBANTONGSHI_ARTIFACT_S3_ENDPOINT` | With S3 | MinIO or compatible endpoint |
| `DINGBANTONGSHI_ARTIFACT_S3_FORCE_PATH_STYLE` | With S3 | Set `1` for MinIO |
| `DINGBANTONGSHI_ARTIFACT_S3_ACCESS_KEY_ID` | With S3 | Access key |
| `DINGBANTONGSHI_ARTIFACT_S3_SECRET_ACCESS_KEY` | With S3 | Secret key |
| `DINGBANTONGSHI_ARTIFACT_S3_PREFIX` | No | Object key prefix |
| `DINGBANTONGSHI_ARTIFACT_RETENTION_DAYS` | No | Retention; default 30, `0` disables cleanup |
| `DINGBANTONGSHI_INTERNAL_TOKEN` | Optional | Shared token for instance heartbeats |
| `DINGBANTONGSHI_DEPLOYMENT_LICENSE` | Optional | Signed offline deployment license |
| `DINGBANTONGSHI_DEPLOYMENT_PUBLIC_KEY` | Optional | Deployment license public key |

The API reads the full set of artifact, backup, SLO and telemetry variables;
see [apps/cloud-api/API.md](../apps/cloud-api/API.md) and
[apps/cloud-api/README.md](../apps/cloud-api/README.md).

Never use the development keys in `apps/cloud-api/.data/keys.json` in
production. Set `LICENSE_PRIVATE_KEY` and `LICENSE_PUBLIC_KEY`, and store the
private key in a secret manager.

## 5. Database

Create a database and a dedicated user:

```sql
CREATE USER dingbantongshi WITH PASSWORD 'replace-me';
CREATE DATABASE dingbantongshi OWNER dingbantongshi;
```

Set:

```text
DATABASE_URL=postgresql://dingbantongshi:replace-me@127.0.0.1:5432/dingbantongshi
```

The API applies pending migrations at startup and takes a PostgreSQL advisory
lock, so run one writer instance. Read replicas can be used for reporting only.
See [postgres-backup.md](postgres-backup.md) for backup and restore commands.

## 6. Start the API

Linux with systemd:

```ini
[Unit]
Description=DingBanTongShi Cloud API
After=network.target postgresql.service
Wants=postgresql.service

[Service]
Type=simple
User=dingbantongshi
WorkingDirectory=/opt/dingbantongshi
EnvironmentFile=/etc/dingbantongshi/cloud-api.env
ExecStart=/usr/bin/node apps/cloud-api/dist/server.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now dingbantongshi-cloud
sudo journalctl -u dingbantongshi-cloud -f
```

On Windows, run the same command under a service wrapper such as NSSM or
WinSW, with the environment variables set for the service account.

Manual smoke test:

```bash
curl -fsS http://127.0.0.1:8788/health
curl -fsS http://127.0.0.1:8788/console/ >/dev/null
curl -fsS http://127.0.0.1:8788/admin/ >/dev/null
```

## 7. HTTPS reverse proxy

Caddy:

```caddy
cloud.example.com {
  encode zstd gzip
  reverse_proxy 127.0.0.1:8788
}
```

Nginx:

```nginx
server {
  listen 443 ssl http2;
  server_name cloud.example.com;

  ssl_certificate     /etc/letsencrypt/live/cloud.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/cloud.example.com/privkey.pem;

  client_max_body_size 10m;

  location / {
    proxy_pass http://127.0.0.1:8788;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 60s;
  }
}
```

The API does not terminate TLS itself. Do not expose port 8788 directly to the
internet. Add HSTS at the proxy after HTTPS works.

## 8. Artifact storage

Without S3 variables, artifacts are stored under `DINGBANTONGSHI_ARTIFACT_DIR`
(default `apps/cloud-api/.data/artifacts`). For production, use an S3-compatible
bucket or a backed-up persistent volume. The default retention is 30 days.

S3/MinIO example:

```text
DINGBANTONGSHI_ARTIFACT_S3_BUCKET=dingbantongshi-artifacts
DINGBANTONGSHI_ARTIFACT_S3_REGION=us-east-1
DINGBANTONGSHI_ARTIFACT_S3_ENDPOINT=https://s3.example.com
DINGBANTONGSHI_ARTIFACT_S3_FORCE_PATH_STYLE=1
DINGBANTONGSHI_ARTIFACT_S3_ACCESS_KEY_ID=...
DINGBANTONGSHI_ARTIFACT_S3_SECRET_ACCESS_KEY=...
DINGBANTONGSHI_ARTIFACT_S3_PREFIX=dingbantongshi
```

## 9. Website

Build and upload the static site:

```bash
SITE_URL=https://www.example.com \
SITE_API_URL=https://cloud.example.com \
pnpm --filter @dingbantongshi/website build
```

Upload `apps/website/dist/` to your static host. Keep `/downloads/` and the
installer metadata in sync with the release produced by
[packaging.md](packaging.md).

## 10. Backups, monitoring and upgrades

- Back up PostgreSQL with `pg_dump -Fc`; back up artifacts separately.
- Verify `/health` from the proxy and an external monitor.
- Keep the previous application build and a database snapshot before upgrades.
- Apply migrations by starting the new build; do not run two writers.
- Roll back the application and restore the database snapshot together if a
  migration is incompatible.
- See [postgres-backup.md](postgres-backup.md),
  [rollback-plan.md](rollback-plan.md) and
  [instance-telemetry.md](instance-telemetry.md).

## 11. Production checklist

- [ ] `NODE_ENV=production`
- [ ] `DINGBANTONGSHI_ADMIN_PASSWORD` set before first start
- [ ] `LICENSE_PRIVATE_KEY`, `LICENSE_PUBLIC_KEY` and `AUTH_SECRET` set
- [ ] PostgreSQL backed up and migrations tested on a copy
- [ ] Artifact storage backed up
- [ ] HTTPS, HSTS and firewall configured
- [ ] Platform admin TOTP enabled
- [ ] `/health`, `/console/` and `/admin/` reachable through the proxy
- [ ] Dependency, secret and container/host scans current
- [ ] Rollback drill completed

## 12. Known limits

- PostgreSQL mode is single-writer (advisory lock); horizontally scaling writes
  requires a queue or a repository redesign.
- Login rate limiting is in-process, so multiple instances do not share counters.
- Notifications use polling; WebSocket delivery is not implemented.
- The API serves the consoles as static files; deploy both from the same build.
