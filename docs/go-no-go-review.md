# Release readiness review

Updated: 2026-12-12

Status: **public preview**

## 1. Current status

The desktop core, workers, SDKs, cloud API, customer console, platform admin and
website are in the public repository. The public build runs locally; the cloud
stack is optional and self-hosted.

Engineering checks that must stay green:

- format, lint, typecheck, unit tests and build;
- Python ruff and pytest;
- Rust cargo test and cargo check;
- browser E2E and secret scanning;
- dependency audit with no high-severity findings.

## 2. Quality evidence

| Area | Expected evidence |
|---|---|
| Workspace tests | All packages and apps pass |
| Browser E2E | Core browser matrix passes; optional certificate tests skip when OpenSSL cannot issue certificates |
| Python | Worker tests pass; interactive Windows tests are marked separately |
| Rust | DPAPI, signing and local runtime tests pass |
| Cloud | Tenant isolation, licensing, content signing and API tests pass |
| Dependency and secret scans | `pnpm audit --audit-level high` and `secretlint` pass |

## 3. Security evidence

- No known unresolved P0.
- Cloud API stores summaries and metadata, not customer business files or
  passwords.
- Tenant isolation and role checks are tested at the API layer.
- Credentials use Windows DPAPI on the desktop and secret names in connector
  manifests.
- Plugin packages use Ed25519 signatures and a trusted-key list.
- See [threat-model.md](threat-model.md).

## 4. Remaining public-release gates

1. OV/EV code signing and clean-VM install/upgrade verification.
2. Production HTTPS, secret management and PostgreSQL backup/restore drill.
3. Rollback and monitoring runbook validation on a real deployment.
4. Sidecar packaging and integrity verification for signed installers.
5. SBOM and third-party notice generation for the exact release versions.

Commercial pricing, paid pilots and customer contracts are business operations
and are not part of this repository.
