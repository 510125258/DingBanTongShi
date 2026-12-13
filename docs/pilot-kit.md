# Pilot guide

Updated: 2026-12-12

Use a pilot to validate installation, real workflows and failure recovery before
a production rollout.

## 1. Goals

- Install and activate without developer assistance.
- Run at least three real workflows end to end.
- Measure success rate and crash rate over a continuous test period.
- Recover from the top failure classes within two minutes.
- Collect redacted diagnostics for any unresolved failure.

## 2. Environment

- Windows 10/11 x64 with WebView2 and Microsoft Edge.
- A test account and a non-production copy of the target data.
- An unlocked interactive session for desktop automation.
- Android platform tools only when mobile automation is in scope.

Do not use production credentials, customer files or personal data during a
pilot. Use synthetic or redacted data.

## 3. Setup

1. Build or download the release, and verify its SHA256.
2. Install the current-user package and confirm the version.
3. Open the app and configure the local worker paths if needed.
4. For cloud features, start the self-hosted cloud API and set
   `DINGBANTONGSHI_ADMIN_PASSWORD` before first start.
5. Create a test tenant, approve the device and run a sample workflow.

## 4. Acceptance checklist

- [ ] Install, start, upgrade and uninstall work on a clean machine.
- [ ] Browser, desktop, mobile or data workflows relevant to the pilot pass.
- [ ] Variables, conditions, retries and failure recovery behave as documented.
- [ ] Credentials are stored in the DPAPI vault and never appear in logs.
- [ ] Diagnostics contain no passwords, cookies or business files.
- [ ] A failed run can be retried, skipped, resumed or stopped.
- [ ] Cloud tenants, licenses and run summaries work when enabled.

## 5. Data handling

- Keep pilot data on the test machine.
- Redact task names, file paths and screenshots before sharing diagnostics.
- Delete pilot data and test accounts when the pilot ends.
- Report security issues through [SECURITY.md](../SECURITY.md).
