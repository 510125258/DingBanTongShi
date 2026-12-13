# Packaging and release guide

This guide builds the Windows desktop runtime, the NSIS installer and the
website release metadata. For local development see
[development.md](development.md); for server deployment see
[deployment.md](deployment.md).

## 1. Build model

The desktop installer contains:

- the Tauri shell and compiled React frontend;
- a bundled Node.js runtime;
- the browser and mobile workers;
- the data and desktop Python sidecars;
- the optional OCR sidecar;
- the Windows script sandbox;
- the unattended service and agent.

The Tauri configuration includes `runtime/**/*` as bundled resources. The
runtime directory is generated and is not committed.

## 2. Requirements

- Windows 10/11 x64 build machine
- Node.js 20.11+ and pnpm 10
- Python 3.12 with `.venv` dependencies installed
- PyInstaller available in `.venv`
- Rust stable with the MSVC toolchain (recommended for release builds)
- NSIS, normally installed automatically by Tauri
- An OV/EV code-signing certificate for public distribution

Install the Python dependencies:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python -m pip install -r workers/desktop-worker/requirements.txt `
  -r workers/data-worker/requirements.txt -r workers/ocr-worker/requirements.txt
.\.venv\Scripts\python -m pip install pyinstaller
```

## 3. Prepare the runtime

From the repository root:

```powershell
.\scripts\prepare-pilot-runtime.ps1 -IncludeOcr
```

Use `-IncludeOcr` for the full OCR bundle. Without it the installer is smaller,
but OCR nodes will not work. Use `-SkipBuild` if `pnpm build` already ran.

The script:

1. runs `pnpm build` unless `-SkipBuild` is set;
2. copies `node.exe` into `apps/desktop/src-tauri/runtime/node/`;
3. deploys the browser and mobile workers into `runtime/workers/`;
4. builds the data and desktop Python sidecars;
5. optionally builds the OCR sidecar;
6. builds the script sandbox and unattended service;
7. writes `runtime/manifest.json`.

Verify the generated files:

```powershell
Get-ChildItem apps/desktop/src-tauri/runtime -Recurse -File |
  Select-Object FullName, Length
```

## 4. Build the installer

From the repository root:

```powershell
.\scripts\build-installer.ps1
```

This runs:

```powershell
pnpm exec tauri build --bundles nsis --ci
```

If the NSIS toolchain cannot be downloaded, the script falls back to the cached
NSIS installation. The output is:

```text
apps/desktop/src-tauri/target/release/bundle/nsis/DingBanTongShi_<version>_x64-setup.exe
```

The installer uses the current-user install mode, so it does not require
administrator rights. The version comes from
`apps/desktop/src-tauri/tauri.conf.json`.

## 5. Sign the installer

Public releases must be signed with an OV/EV certificate:

```powershell
signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /a `
  "apps/desktop/src-tauri/target/release/bundle/nsis/DingBanTongShi_<version>_x64-setup.exe"

signtool verify /pa `
  "apps/desktop/src-tauri/target/release/bundle/nsis/DingBanTongShi_<version>_x64-setup.exe"
```

`scripts/sign-dev.ps1` creates a self-signed development certificate. Never
publish an installer signed with it. `scripts/package-pilot.ps1` creates a
private pilot certificate and documentation for internal testing; it is not a
public release path.

## 6. Prepare release metadata and the website

After signing:

```powershell
.\scripts\release.ps1 -SkipBuild
```

The script:

1. finds the newest NSIS installer;
2. computes SHA256 and size;
3. copies it to `apps/website/static/downloads/DingBanTongShi-setup.exe`;
4. writes `apps/website/release.json`;
5. rebuilds the static website with the version, date, size and hash.

Do not use `-Sign` for a production release. Sign with the OV/EV certificate
first, then run `release.ps1 -SkipBuild`. The generated installer and release
metadata are release artifacts; publish them through GitHub Releases or your
download host, not as source files.

Publish a GitHub Release with the exact asset name used by the README download
link:

```powershell
gh release create v1.0.0-rc.1 `
  "apps/website/static/downloads/DingBanTongShi-setup.exe#DingBanTongShi-setup.exe" `
  --title "DingBanTongShi v1.0.0-rc.1" `
  --notes-file RELEASE_NOTES.md
```

The README and website link to `/releases/latest/download/DingBanTongShi-setup.exe`
and `/downloads/DingBanTongShi-setup.exe` respectively. Keep both asset names in
sync, and publish SHA256 alongside the installer.

## 7. Verify on a clean machine

Use a clean Windows 10/11 VM or Windows Sandbox:

```powershell
.\scripts\clean-vm-test.ps1 `
  -Installer .\dist\pilot\DingBanTongShi_<version>_x64-setup.exe `
  -TrustCertificate .\dist\pilot\DingBanTongShi-Pilot.cer `
  -ReportPath .\dist\pilot\clean-vm-report.json
```

Verify install, first start, activation, one browser workflow, one desktop
workflow, upgrade, rollback and uninstall. See
[clean-vm-test.md](clean-vm-test.md) and
[rollback-plan.md](rollback-plan.md).

## 8. Auto-update configuration

`apps/desktop/src-tauri/tauri.conf.json` currently points the updater at a local
development feed and disables updater artifacts:

```json
{
  "createUpdaterArtifacts": false,
  "plugins": {
    "updater": {
      "endpoints": ["http://127.0.0.1:8787/latest.json"],
      "dangerousInsecureTransportProtocol": true
    }
  }
}
```

Before a production release:

1. Set `createUpdaterArtifacts` to `true`.
2. Replace the endpoint with an HTTPS feed.
3. Set `dangerousInsecureTransportProtocol` to `false`.
4. Configure the Tauri updater signing key and publish the public key.
5. Sign `latest.json` and the installer, then verify the update on a clean VM.

See [ADR-0008](adr/0008-installer-signing-and-update.md) and
[update-feed.ps1](../scripts/update-feed.ps1).

## 9. Release checklist

- [ ] `.venv` has all Python dependencies and PyInstaller
- [ ] `prepare-pilot-runtime.ps1` completed without errors
- [ ] `pnpm typecheck`, `pnpm test`, `pnpm build` pass
- [ ] Browser E2E passes
- [ ] `pnpm audit --audit-level high` is clean
- [ ] `secretlint` passes
- [ ] Installer signed with OV/EV and `signtool verify /pa` passes
- [ ] SHA256 and size recorded
- [ ] Clean-VM install, upgrade, rollback and uninstall pass
- [ ] `release.json` and website download page show the same hash
- [ ] No signing key, `.env`, `.data` or test certificate is in the bundle
- [ ] Updater endpoint and key are production values

## 10. Troubleshooting

| Symptom | Fix |
|---|---|
| `pyinstaller.exe` not found | Activate `.venv` and install PyInstaller |
| `runtime/manifest.json` missing | Run `prepare-pilot-runtime.ps1` before Tauri build |
| Installer does not include workers | Confirm `apps/desktop/src-tauri/runtime/` exists before building |
| Tauri cannot download NSIS | Run `build-installer.ps1`; it uses the cached NSIS toolchain |
| Installer is unsigned | Sign with the OV/EV certificate; do not use the pilot certificate |
| Console/download page has old hash | Re-run `release.ps1 -SkipBuild` after signing |
| SmartScreen warns | Expected for unsigned or newly issued certificates; use a trusted OV/EV certificate and build reputation |
