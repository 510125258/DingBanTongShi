# DingBanTongShi app catalog

Small Android helper that exports launchable apps with their display label and icon.
DingBanTongShi installs it on demand so the mobile app picker can show a searchable
icon grid instead of raw package names.

- Exported activity: `com.dingbantongshi.appcatalog/.ExportActivity`
- Output: `/sdcard/Android/data/com.dingbantongshi.appcatalog/files/apps.json`
- Mock location service: `com.dingbantongshi.appcatalog/.MockLocationService`
  - Started with `--ef latitude`, `--ef longitude` and `--ef accuracy`.
  - Runs as a location foreground service and keeps GPS/network test providers alive.
  - The host grants `android:mock_location` with `appops` before starting it.
- Runtime permissions: fine location and notifications are requested only for mock location; no network access.

Build (requires JDK 17 and the Android SDK build-tools):

```powershell
$env:DINGBANTONGSHI_JAVA_HOME = 'C:\path\to\jdk-17'
powershell -ExecutionPolicy Bypass -File workers/mobile-worker/appcatalog/build.ps1
```

The signed APK is written to `workers/mobile-worker/assets/dingbantongshi-appcatalog.apk`
and copied into the desktop runtime by `scripts/prepare-pilot-runtime.ps1`.
