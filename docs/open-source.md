# Open-source decision

Updated: 2026-12-12

DingBanTongShi is fully open source under Apache-2.0. This includes the desktop
client, browser/desktop/mobile/data workers, workflow engine and schema, plugin
and connector SDKs, cloud API, customer console, platform admin, website and
public documentation.

## What is public

- All application and package source code.
- Workflow schema, migrations, tests and build scripts.
- Deployment and operations documentation.
- Public product, architecture and security documentation.
- Public brand assets, with the trademark exception described in `NOTICE`.

## What is never public

- Production credentials, private signing keys and deployment secrets.
- Customer business data, uploaded artifacts, run screenshots and logs.
- Real customer contracts, invoices, contact lists and support tickets.
- Personal data of customers, employees or pilot participants.

The repository uses placeholder values for local development. Production
deployments must set secrets through environment variables or a secret manager.

## Development model

The public repository is the main development repository. There is no private
core fork and no commercial source overlay. Commercial hosting, support and
training may be offered as services, but they do not change the Apache-2.0
license of the code.

## Contribution and release

- Contributions use the Developer Certificate of Origin (`git commit -s`).
- Security reports follow `SECURITY.md` and are handled privately until a fix
  is available.
- Releases are built from this repository, tagged, and published with
  checksums and third-party notices.
- Changes to the license require an ADR and contributor consent.
