# Third-party notices

DingBanTongShi includes third-party software. This file summarizes the major
components and the license families found in the JavaScript workspace. Exact
versions come from `pnpm-lock.yaml`, `apps/desktop/src-tauri/Cargo.lock` and the
Python requirements files; regenerate this notice and the SBOM before each
release.

## Major components

| Component | Used by | License |
|---|---|---|
| Tauri | Desktop shell | Apache-2.0 or MIT |
| React / React DOM | Desktop UI | MIT |
| Ant Design | Desktop UI | MIT |
| React Flow / xyflow | Workflow canvas | MIT |
| Playwright | Browser worker and E2E | Apache-2.0 |
| pywinauto | Desktop worker | BSD-3-Clause |
| PyInstaller | Python sidecar packaging | GPL-2.0-or-later with bootloader exception |
| RapidOCR | OCR fallback | Apache-2.0 |
| ONNX Runtime | OCR inference | MIT |
| OpenCV | Image matching | Apache-2.0 |
| openpyxl | Excel files | MIT |
| pandas | Table processing | BSD-3-Clause |
| psycopg2-binary | PostgreSQL access | LGPL with exceptions |
| PyMySQL | MySQL access | MIT |
| pg | Cloud API PostgreSQL client | MIT |
| @aws-sdk/client-s3 | Cloud artifact storage | Apache-2.0 |
| ldapts | Cloud LDAP/AD login | MIT |
| precond | Transitive LDAP dependency | MIT (upstream; package metadata omits the field) |
| sharp | Cloud image redaction | Apache-2.0; platform binary LGPL-3.0-or-later |
| Apache ECharts | Customer and platform dashboards | Apache-2.0 |

The JavaScript workspace currently resolves to permissive licenses, including
MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0, 0BSD, BlueOak-1.0.0,
Artistic-2.0, PSF-2.0 and CC0-1.0. No AGPL, SSPL or source-available dependency
is intentionally included.

## Bundled runtime assets

Release builds also need notices and license texts for Playwright browser
builds, fonts, icons, OCR models and the PyInstaller sidecars. Review any
LGPL/GPL component with counsel before shipping a commercial installer.

## Generation commands

```bash
pnpm licenses list --json > sbom/npm-licenses.json
pnpm dlx @cyclonedx/cyclonedx-npm --output-file sbom/npm.cdx.json
.venv/Scripts/python -m pip install pip-licenses
.venv/Scripts/pip-licenses --format=json --with-license-file --output-file sbom/python-licenses.json
```

Collect the lockfiles, generated SBOM and this notice into the release bundle.
