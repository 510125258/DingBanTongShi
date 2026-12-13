# Roadmap

This is a direction, not a delivery commitment. Priorities may change based on
security, feedback and community contributions.

## Open-source milestones

- [x] Full Apache-2.0 repository, including cloud and consoles
- [x] Public README, quickstart and extension examples
- [x] Open-core build that runs offline without cloud activation
- [x] Community files, CI checks and secret scanning
- [x] Plugin SDK and connector specification preview
- [ ] SBOM generation and signed public releases with checksums
- [ ] Demo video and sample workflow gallery

## Core priorities

### P0 — execution reliability

- Worker lifecycle: version pinning, health checks, restart and offline detection
- Idempotency keys, dead-letter handling, compensation and replay
- Backup/restore and disaster-recovery drills for local run data
- Plugin sandbox, permission and signing boundaries
- Metrics, traces and actionable failure diagnostics

### P1 — scale and ecosystem

- Connector contract: auth, pagination, rate limits, retries, idempotency,
  schema and versioning
- AI governance: model routing, privacy, offline fallback, evaluation sets,
  cost controls and human review
- Human-in-the-loop operations: assignment, escalation and approval
- Workflow test and regression matrix: mocks, test data, assertions and CI

### P2 — platform expansion

- Plugin marketplace and review tooling
- iOS automation, MDM distribution and device farms
- Industry packs and partner connectors
- More languages and RTL support

## Endpoint roadmap

- Browser: cross-origin iframe, Shadow DOM, file chooser, print/PDF, CAPTCHA
  handoff and real-site regression
- Desktop: Win32/MSAA fallback, Java/SAP GUI, Citrix/RDP, terminals, tray and
  multi-monitor/DPI compatibility
- Mobile: device health, reservations, WebView/H5, permission/biometric dialogs
  and OEM compatibility
- Data: reporting, data quality and incremental synchronization

The cloud control plane, enterprise governance, customer console and platform
admin are part of this repository. Hosted runners, billing integrations and a
managed device farm remain future work.

See [README.md](README.md) for the repository layout and [docs/adr](docs/adr)
for architecture decisions.
