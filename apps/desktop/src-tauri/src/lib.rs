use std::backtrace::Backtrace;
use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::ptr;
use std::str::FromStr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};

use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine as _;
use ring::signature::{UnparsedPublicKey, ED25519};
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager};
use tauri_plugin_log::{RotationStrategy, Target, TargetKind};
use tauri_plugin_updater::UpdaterExt;

mod ai_settings;
mod failure_alert;
mod unattended_service;

#[repr(C)]
struct DataBlob {
    cb_data: u32,
    pb_data: *mut u8,
}

#[link(name = "crypt32")]
extern "system" {
    fn CryptProtectData(
        data_in: *const DataBlob,
        data_descr: *const u16,
        optional_entropy: *const DataBlob,
        reserved: *mut c_void,
        prompt_struct: *mut c_void,
        flags: u32,
        data_out: *mut DataBlob,
    ) -> i32;

    fn CryptUnprotectData(
        data_in: *const DataBlob,
        data_descr: *mut *mut u16,
        optional_entropy: *const DataBlob,
        reserved: *mut c_void,
        prompt_struct: *mut c_void,
        flags: u32,
        data_out: *mut DataBlob,
    ) -> i32;
}

#[link(name = "kernel32")]
extern "system" {
    fn LocalFree(mem: *mut c_void) -> *mut c_void;
}

const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

/// Console programs (node, python, workers) must not open a terminal window
/// when DingBanTongShi itself runs as a GUI application.
pub(crate) fn quiet_command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

pub(crate) fn dpapi_protect(plain: &[u8]) -> Result<Vec<u8>, String> {
    if plain.is_empty() {
        return Err("credential must not be empty".to_string());
    }
    let mut input = plain.to_vec();
    let input_blob = DataBlob {
        cb_data: input.len() as u32,
        pb_data: input.as_mut_ptr(),
    };
    let mut output = DataBlob {
        cb_data: 0,
        pb_data: ptr::null_mut(),
    };

    let ok = unsafe {
        CryptProtectData(
            &input_blob,
            ptr::null(),
            ptr::null(),
            ptr::null_mut(),
            ptr::null_mut(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
    };
    if ok == 0 {
        return Err(format!(
            "Windows DPAPI encryption failed: {}",
            std::io::Error::last_os_error()
        ));
    }

    let encrypted =
        unsafe { std::slice::from_raw_parts(output.pb_data, output.cb_data as usize) }.to_vec();
    unsafe {
        LocalFree(output.pb_data as *mut c_void);
    }
    Ok(encrypted)
}

pub(crate) fn dpapi_unprotect(encrypted: &[u8]) -> Result<Vec<u8>, String> {
    if encrypted.is_empty() {
        return Err("encrypted credential is empty".to_string());
    }
    let mut input = encrypted.to_vec();
    let input_blob = DataBlob {
        cb_data: input.len() as u32,
        pb_data: input.as_mut_ptr(),
    };
    let mut output = DataBlob {
        cb_data: 0,
        pb_data: ptr::null_mut(),
    };

    let ok = unsafe {
        CryptUnprotectData(
            &input_blob,
            ptr::null_mut(),
            ptr::null(),
            ptr::null_mut(),
            ptr::null_mut(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
    };
    if ok == 0 {
        return Err(format!(
            "Windows DPAPI decryption failed: {}",
            std::io::Error::last_os_error()
        ));
    }

    let plain =
        unsafe { std::slice::from_raw_parts(output.pb_data, output.cb_data as usize) }.to_vec();
    unsafe {
        LocalFree(output.pb_data as *mut c_void);
    }
    Ok(plain)
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct VaultEntry {
    name: String,
    ciphertext: String,
    updated_at: String,
    #[serde(default)]
    expires_at: Option<String>,
}

#[derive(Serialize, Deserialize, Default)]
struct VaultFile {
    credentials: Vec<VaultEntry>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HumanConfirmationSummary {
    id: String,
    #[serde(default)]
    kind: String,
    prompt: String,
    node_id: String,
    created_at: String,
    #[serde(default)]
    timeout_ms: u64,
    #[serde(default)]
    default_value: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    screenshot_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SelectorStat {
    target: String,
    strategy: String,
    success: u64,
    failure: u64,
    last_success: u64,
    success_rate: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SelectorHealth {
    file: String,
    exists: bool,
    entries: Vec<SelectorStat>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BrowserProfileHealth {
    name: String,
    file: String,
    exists: bool,
    size_bytes: u64,
    last_modified: Option<u64>,
    cookies: u64,
    expired_cookies: u64,
    origins: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CredentialSummary {
    name: String,
    updated_at: String,
    expires_at: Option<String>,
}

fn vault_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;
    fs::create_dir_all(&dir).map_err(|error| format!("failed to create app data dir: {error}"))?;
    Ok(dir.join("vault.json"))
}

fn load_vault(app: &tauri::AppHandle) -> Result<VaultFile, String> {
    let path = vault_path(app)?;
    if !path.exists() {
        return Ok(VaultFile::default());
    }
    let text =
        fs::read_to_string(&path).map_err(|error| format!("failed to read vault: {error}"))?;
    serde_json::from_str(&text).map_err(|error| format!("vault file is invalid: {error}"))
}

fn save_vault(app: &tauri::AppHandle, vault: &VaultFile) -> Result<(), String> {
    let path = vault_path(app)?;
    let text = serde_json::to_string_pretty(vault)
        .map_err(|error| format!("failed to serialize vault: {error}"))?;
    fs::write(&path, text).map_err(|error| format!("failed to write vault: {error}"))
}

#[tauri::command]
fn list_credentials(app: tauri::AppHandle) -> Result<Vec<CredentialSummary>, String> {
    let vault = load_vault(&app)?;
    Ok(vault
        .credentials
        .into_iter()
        .map(|entry| CredentialSummary {
            name: entry.name,
            updated_at: entry.updated_at,
            expires_at: entry.expires_at,
        })
        .collect())
}

#[tauri::command]
fn save_credential(
    app: tauri::AppHandle,
    name: String,
    secret: String,
    expires_at: Option<String>,
) -> Result<(), String> {
    let name = name.trim().to_string();
    if name.is_empty() || name.len() > 100 {
        return Err("credential name must be 1-100 characters".to_string());
    }
    if secret.is_empty() {
        return Err("credential secret must not be empty".to_string());
    }
    let expires_at = expires_at
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    if let Some(value) = expires_at.as_deref() {
        if !value.chars().all(|character| character.is_ascii_digit() || character == '-')
            || value.len() != 10
        {
            return Err("credential expiry must use YYYY-MM-DD".to_string());
        }
    }

    let encrypted = dpapi_protect(secret.as_bytes())?;
    let mut vault = load_vault(&app)?;
    let entry = VaultEntry {
        name: name.clone(),
        ciphertext: STANDARD.encode(encrypted),
        updated_at: chrono::Utc::now().to_rfc3339(),
        expires_at,
    };
    if let Some(existing) = vault.credentials.iter_mut().find(|item| item.name == name) {
        *existing = entry;
    } else {
        vault.credentials.push(entry);
    }
    save_vault(&app, &vault)?;
    log::info!("credential saved: {name}");
    Ok(())
}

#[tauri::command]
fn delete_credential(app: tauri::AppHandle, name: String) -> Result<(), String> {
    let mut vault = load_vault(&app)?;
    vault.credentials.retain(|entry| entry.name != name);
    save_vault(&app, &vault)?;
    log::info!("credential deleted: {name}");
    Ok(())
}

#[tauri::command]
fn test_credential(app: tauri::AppHandle, name: String) -> Result<String, String> {
    let vault = load_vault(&app)?;
    let entry = vault
        .credentials
        .iter()
        .find(|item| item.name == name)
        .ok_or_else(|| format!("credential not found: {name}"))?;
    let encrypted = STANDARD
        .decode(&entry.ciphertext)
        .map_err(|error| format!("credential data is invalid: {error}"))?;
    let plain = dpapi_unprotect(&encrypted)?;
    Ok(format!("解密成功（{} 字节），可以用于登录。", plain.len()))
}

static APP_VERSION: OnceLock<String> = OnceLock::new();
static CRASH_DIR: OnceLock<PathBuf> = OnceLock::new();

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    name: String,
    version: String,
    log_dir: String,
    crash_dir: String,
}

fn crash_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?
        .join("crashes");
    fs::create_dir_all(&dir).map_err(|error| format!("failed to create crash dir: {error}"))?;
    Ok(dir)
}

#[derive(Serialize)]
struct CrashReportSummary {
    id: String,
    source: String,
    version: String,
    occurred_at: String,
    error_code: Option<String>,
}

fn crash_summary(id: String, value: &serde_json::Value) -> CrashReportSummary {
    let source = value
        .get("source")
        .and_then(|item| item.as_str())
        .or_else(|| value.get("type").and_then(|item| item.as_str()))
        .unwrap_or("unknown")
        .to_string();
    let version = value
        .get("version")
        .and_then(|item| item.as_str())
        .unwrap_or("unknown")
        .to_string();
    let occurred_at = value
        .get("timestamp")
        .and_then(|item| item.as_str())
        .unwrap_or("")
        .to_string();
    let error_code = value
        .get("errorCode")
        .or_else(|| value.get("error_code"))
        .and_then(|item| item.as_str())
        .map(|item| item.to_string());

    CrashReportSummary {
        id,
        source,
        version,
        occurred_at,
        error_code,
    }
}

#[tauri::command]
fn list_crash_reports(app: tauri::AppHandle) -> Result<Vec<CrashReportSummary>, String> {
    let dir = crash_dir(&app)?;
    let entries =
        fs::read_dir(&dir).map_err(|error| format!("failed to read crash dir: {error}"))?;
    let mut reports = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("json") {
            continue;
        }
        let Ok(text) = fs::read_to_string(&path) else {
            continue;
        };
        let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
            continue;
        };
        let id = path
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("crash")
            .to_string();
        reports.push(crash_summary(id, &value));
    }

    reports.sort_by(|left, right| right.occurred_at.cmp(&left.occurred_at));
    reports.truncate(100);
    Ok(reports)
}

#[tauri::command]
fn get_app_info(app: tauri::AppHandle) -> Result<AppInfo, String> {
    let log_dir = app
        .path()
        .app_log_dir()
        .map_err(|error| format!("failed to resolve log dir: {error}"))?;
    let crash_dir = crash_dir(&app)?;

    Ok(AppInfo {
        name: "DingBanTongShi".to_string(),
        version: app.package_info().version.to_string(),
        log_dir: log_dir.display().to_string(),
        crash_dir: crash_dir.display().to_string(),
    })
}

#[tauri::command]
fn write_crash_report(
    app: tauri::AppHandle,
    source: String,
    message: String,
    stack: Option<String>,
) -> Result<String, String> {
    let dir = crash_dir(&app)?;
    let report = serde_json::json!({
        "type": "frontend",
        "source": source,
        "message": &message,
        "stack": stack,
        "version": APP_VERSION.get().cloned().unwrap_or_default(),
        "timestamp": chrono::Utc::now().to_rfc3339(),
    });

    let filename = format!(
        "crash-{}.json",
        chrono::Utc::now().format("%Y%m%d-%H%M%S-%3f")
    );
    let path = dir.join(filename);
    fs::write(
        &path,
        serde_json::to_string_pretty(&report).map_err(|error| error.to_string())?,
    )
    .map_err(|error| format!("failed to write crash report: {error}"))?;

    log::error!("frontend crash report written: {}", path.display());
    Ok(path.display().to_string())
}

#[tauri::command]
fn open_directory(app: tauri::AppHandle, kind: String) -> Result<(), String> {
    let dir = match kind.as_str() {
        "logs" => app
            .path()
            .app_log_dir()
            .map_err(|error| format!("failed to resolve log dir: {error}"))?,
        "crashes" => crash_dir(&app)?,
        _ => return Err(format!("unknown directory kind: {kind}")),
    };

    fs::create_dir_all(&dir).map_err(|error| format!("failed to create directory: {error}"))?;

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|error| format!("failed to open directory: {error}"))?;
    }

    #[cfg(not(target_os = "windows"))]
    {
        return Err("open_directory is only supported on Windows in v1".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        Ok(())
    }
}

#[tauri::command]
fn open_screenshot(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let directory = screenshot_dir(&app)?;
    let file = screenshot_file_path(&directory, &path)?;
    let file = file
        .to_str()
        .ok_or_else(|| "screenshot path is not valid UTF-8".to_string())?;

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", file])
            .spawn()
            .map_err(|error| format!("failed to open screenshot: {error}"))?;
    }

    #[cfg(not(target_os = "windows"))]
    {
        return Err("open_screenshot is only supported on Windows in v1".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        Ok(())
    }
}

#[tauri::command]
fn read_screenshot(app: tauri::AppHandle, path: String) -> Result<String, String> {
    let directory = screenshot_dir(&app)?;
    let file = screenshot_file_path(&directory, &path)?;
    let bytes = fs::read(&file).map_err(|error| format!("failed to read screenshot: {error}"))?;
    Ok(format!("data:image/png;base64,{}", STANDARD.encode(bytes)))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ScreenCapture {
    data_url: String,
    width: i32,
    height: i32,
    origin_x: i32,
    origin_y: i32,
}

#[tauri::command]
fn capture_screen() -> Result<ScreenCapture, String> {
    capture_screen_inner()
}

fn adb_executable() -> PathBuf {
    if let Ok(value) = std::env::var("DINGBANTONGSHI_ADB_PATH") {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        let candidate = PathBuf::from(local)
            .join("Android")
            .join("Sdk")
            .join("platform-tools")
            .join("adb.exe");
        if candidate.exists() {
            return candidate;
        }
    }
    PathBuf::from("adb")
}

fn adb_output(args: &[&str]) -> Result<Vec<u8>, String> {
    adb_output_for(None, args)
}

fn adb_output_for(device: Option<&str>, args: &[&str]) -> Result<Vec<u8>, String> {
    let mut command = quiet_command(adb_executable());
    if let Some(serial) = device.map(str::trim).filter(|value| !value.is_empty()) {
        command.arg("-s").arg(serial);
    }
    let output = command
        .args(args)
        .output()
        .map_err(|error| format!("failed to run adb: {error}"))?;
    if !output.status.success() {
        return Err(format!(
            "adb failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(output.stdout)
}

#[tauri::command]
fn mobile_list_devices() -> Result<serde_json::Value, String> {
    let output = adb_output(&["devices", "-l"])?;
    let text = String::from_utf8_lossy(&output);
    let mut devices = Vec::new();
    for line in text.lines().skip(1) {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let Some(serial) = parts.next() else { continue };
        let Some(state) = parts.next() else { continue };
        let mut model = None;
        let mut product = None;
        let mut device = None;
        for token in parts {
            let Some((key, value)) = token.split_once(':') else {
                continue;
            };
            match key {
                "model" => model = Some(value.to_string()),
                "product" => product = Some(value.to_string()),
                "device" => device = Some(value.to_string()),
                _ => {}
            }
        }
        devices.push(serde_json::json!({
            "serial": serial,
            "state": state,
            "model": model,
            "product": product,
            "device": device,
        }));
    }
    Ok(serde_json::Value::Array(devices))
}

#[tauri::command]
fn mobile_connect_device(address: String) -> Result<String, String> {
    let target = address.trim();
    if target.is_empty() {
        return Err("device address must not be empty".to_string());
    }
    let output = adb_output(&["connect", target])?;
    Ok(String::from_utf8_lossy(&output).trim().to_string())
}

#[tauri::command]
fn mobile_disconnect_device(address: Option<String>) -> Result<String, String> {
    let target = address.as_deref().map(str::trim).unwrap_or("");
    let args: Vec<&str> = if target.is_empty() {
        vec!["disconnect"]
    } else {
        vec!["disconnect", target]
    };
    let output = adb_output(&args)?;
    Ok(String::from_utf8_lossy(&output).trim().to_string())
}

#[tauri::command]
fn mobile_pick_apk() -> Result<Option<String>, String> {
    let dialog = rfd::FileDialog::new().add_filter("Android APK", &["apk"]);
    Ok(dialog.pick_file().map(|path| path.display().to_string()))
}

#[tauri::command]
fn mobile_install_apk(serials: Vec<String>, path: String) -> Result<serde_json::Value, String> {
    let file = Path::new(&path);
    if !file.is_file() {
        return Err(format!("APK not found: {path}"));
    }
    if file
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| !value.eq_ignore_ascii_case("apk"))
        .unwrap_or(true)
    {
        return Err("selected file is not an APK".to_string());
    }
    let devices: Vec<String> = serials
        .into_iter()
        .map(|serial| serial.trim().to_string())
        .filter(|serial| !serial.is_empty())
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .take(64)
        .collect();
    if devices.is_empty() {
        return Err("select at least one device".to_string());
    }
    let results = std::thread::scope(|scope| {
        let handles: Vec<_> = devices
            .iter()
            .map(|serial| {
                let serial = serial.clone();
                let path = path.clone();
                scope.spawn(move || {
                    match adb_output_for(Some(&serial), &["install", "-r", &path]) {
                        Ok(output) => serde_json::json!({
                            "serial": serial,
                            "ok": true,
                            "message": String::from_utf8_lossy(&output).trim().to_string(),
                        }),
                        Err(error) => serde_json::json!({
                            "serial": serial,
                            "ok": false,
                            "message": error,
                        }),
                    }
                })
            })
            .collect();
        handles
            .into_iter()
            .map(|handle| {
                handle.join().unwrap_or_else(|_| {
                    serde_json::json!({
                        "serial": "",
                        "ok": false,
                        "message": "install worker panicked",
                    })
                })
            })
            .collect::<Vec<_>>()
    });
    Ok(serde_json::Value::Array(results))
}

fn adb_text_for(serial: &str, args: &[&str]) -> Option<String> {
    adb_output_for(Some(serial), args)
        .ok()
        .map(|output| String::from_utf8_lossy(&output).trim().to_string())
        .filter(|value| !value.is_empty())
}

fn axis_max(line: &str, code: &str) -> Option<i64> {
    let index = line.find(code)?;
    let rest = line[index + code.len()..].trim_start();
    let rest = rest.strip_prefix(':')?;
    rest.split("max")
        .nth(1)?
        .split(',')
        .next()?
        .trim()
        .parse::<i64>()
        .ok()
}

fn parse_touch_device(props: &str) -> Option<String> {
    let mut current: Option<String> = None;
    for line in props.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("add device") {
            if let Some((_index, path)) = rest.split_once(':') {
                current = Some(path.trim().to_string());
            }
            continue;
        }
        if axis_max(trimmed, "0035")
            .map(|max| max > 0)
            .unwrap_or(false)
        {
            return current.clone();
        }
    }
    None
}

#[tauri::command]
fn mobile_device_health(serials: Vec<String>) -> Result<serde_json::Value, String> {
    let devices: Vec<String> = serials
        .into_iter()
        .map(|serial| serial.trim().to_string())
        .filter(|serial| !serial.is_empty())
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .take(64)
        .collect();
    if devices.is_empty() {
        return Err("select at least one device".to_string());
    }
    let results = std::thread::scope(|scope| {
        let handles: Vec<_> = devices
            .iter()
            .map(|serial| {
                let serial = serial.clone();
                scope.spawn(move || {
                    let model = adb_text_for(&serial, &["shell", "getprop", "ro.product.model"]);
                    let android =
                        adb_text_for(&serial, &["shell", "getprop", "ro.build.version.release"]);
                    let battery_text = adb_text_for(&serial, &["shell", "dumpsys", "battery"]);
                    let battery = battery_text.as_deref().and_then(|text| {
                        text.lines()
                            .find_map(|line| line.trim().strip_prefix("level:"))
                            .and_then(|value| value.trim().parse::<u32>().ok())
                    });
                    let storage = adb_text_for(&serial, &["shell", "df", "/data"])
                        .and_then(|text| text.lines().last().map(|line| line.trim().to_string()));
                    let packages = adb_text_for(&serial, &["shell", "pm", "list", "packages"])
                        .unwrap_or_default();
                    let adb_keyboard = packages.contains("com.android.adbkeyboard");
                    let adb_keyboard_active = adb_text_for(
                        &serial,
                        &["shell", "settings", "get", "secure", "default_input_method"],
                    )
                    .map(|value| value.contains("com.android.adbkeyboard"))
                    .unwrap_or(false);
                    let clipboard_helper = packages.contains("com.dingbantongshi.appcatalog");
                    let window_text =
                        adb_text_for(&serial, &["shell", "dumpsys", "window"]).unwrap_or_default();
                    let screen_locked = [
                        "mDreamingLockscreen=true",
                        "mShowingLockscreen=true",
                        "isKeyguardShowing=true",
                    ]
                    .iter()
                    .any(|flag| window_text.contains(flag));
                    let touch_injection = adb_text_for(&serial, &["shell", "getevent", "-p"])
                        .and_then(|text| parse_touch_device(&text))
                        .map(|device| {
                            adb_text_for(
                                &serial,
                                &["shell", &format!("test -w {device} && echo yes || echo no")],
                            )
                            .map(|value| value.trim() == "yes")
                            .unwrap_or(false)
                        })
                        .unwrap_or(false);
                    let ok = model.is_some() || android.is_some();
                    serde_json::json!({
                        "serial": serial,
                        "ok": ok,
                        "model": model,
                        "androidVersion": android,
                        "battery": battery,
                        "storage": storage,
                        "adbKeyboard": adb_keyboard,
                        "adbKeyboardActive": adb_keyboard_active,
                        "touchInjection": touch_injection,
                        "screenLocked": screen_locked,
                        "clipboardHelper": clipboard_helper,
                    })
                })
            })
            .collect();
        handles
            .into_iter()
            .map(|handle| {
                handle.join().unwrap_or_else(|_| {
                    serde_json::json!({
                        "serial": "",
                        "ok": false,
                        "error": "health worker panicked",
                    })
                })
            })
            .collect::<Vec<_>>()
    });
    Ok(serde_json::Value::Array(results))
}

fn resolve_mobile_serial(device: Option<&str>) -> Result<Option<String>, String> {
    if let Some(serial) = device.map(str::trim).filter(|value| !value.is_empty()) {
        return Ok(Some(serial.to_string()));
    }
    let output = adb_output_for(None, &["devices"])?;
    let serials: Vec<String> = String::from_utf8_lossy(&output)
        .lines()
        .skip(1)
        .filter_map(|line| {
            let mut parts = line.split_whitespace();
            let serial = parts.next()?;
            let state = parts.next()?;
            (state == "device").then(|| serial.to_string())
        })
        .collect();
    match serials.len() {
        0 => Ok(None),
        1 => Ok(Some(serials[0].clone())),
        _ => Err("multiple devices are connected; select a device first".to_string()),
    }
}

#[tauri::command]
fn mobile_list_apps(device: Option<String>) -> Result<serde_json::Value, String> {
    let resolved_device = resolve_mobile_serial(device.as_deref())?;
    let serial = resolved_device.as_deref();
    let mut packages: Vec<(String, String)> = Vec::new();
    let mut seen = HashSet::new();
    let query = adb_output_for(
        serial,
        &[
            "shell",
            "cmd",
            "package",
            "query-activities",
            "--brief",
            "-a",
            "android.intent.action.MAIN",
            "-c",
            "android.intent.category.LAUNCHER",
        ],
    )?;
    for line in String::from_utf8_lossy(&query).lines() {
        let trimmed = line.trim();
        let Some((package, activity)) = trimmed.split_once('/') else {
            continue;
        };
        if package.is_empty() || activity.is_empty() {
            continue;
        }
        if seen.insert(package.to_string()) {
            packages.push((package.to_string(), activity.to_string()));
        }
    }
    if packages.is_empty() {
        let fallback = adb_output_for(serial, &["shell", "pm", "list", "packages", "-3"])?;
        for line in String::from_utf8_lossy(&fallback).lines() {
            if let Some(package) = line.trim().strip_prefix("package:") {
                if !package.is_empty() && seen.insert(package.to_string()) {
                    packages.push((package.to_string(), String::new()));
                }
            }
        }
    }
    packages.sort_by(|left, right| left.0.cmp(&right.0));
    Ok(serde_json::Value::Array(
        packages
            .into_iter()
            .map(|(package, activity)| {
                serde_json::json!({ "package": package, "activity": activity })
            })
            .collect(),
    ))
}

#[tauri::command]
fn mobile_app_catalog(
    app: tauri::AppHandle,
    device: Option<String>,
) -> Result<serde_json::Value, String> {
    let serial = resolve_mobile_serial(device.as_deref())?;
    let serial_ref = serial.as_deref();
    let mut installed = adb_output_for(
        serial_ref,
        &[
            "shell",
            "pm",
            "list",
            "packages",
            "com.dingbantongshi.appcatalog",
        ],
    )
    .map(|output| String::from_utf8_lossy(&output).contains("com.dingbantongshi.appcatalog"))
    .unwrap_or(false);

    if !installed {
        let apk = browser_runtime_root(&app)?
            .join("workers")
            .join("mobile-worker")
            .join("assets")
            .join("dingbantongshi-appcatalog.apk");
        if apk.exists() {
            let apk_path = apk.to_string_lossy().to_string();
            let _ = adb_output_for(serial_ref, &["install", "-r", apk_path.as_str()]);
            installed = adb_output_for(
                serial_ref,
                &[
                    "shell",
                    "pm",
                    "list",
                    "packages",
                    "com.dingbantongshi.appcatalog",
                ],
            )
            .map(|output| String::from_utf8_lossy(&output).contains("com.dingbantongshi.appcatalog"))
            .unwrap_or(false);
        }
    }

    if installed {
        let catalog_path = "/sdcard/Android/data/com.dingbantongshi.appcatalog/files/apps.json";
        let _ = adb_output_for(serial_ref, &["shell", "rm", "-f", catalog_path]);
        let _ = adb_output_for(
            serial_ref,
            &[
                "shell",
                "am",
                "start",
                "-W",
                "-n",
                "com.dingbantongshi.appcatalog/.ExportActivity",
            ],
        );
        for _ in 0..50 {
            if let Ok(bytes) = adb_output_for(serial_ref, &["exec-out", "cat", catalog_path]) {
                if let Ok(value) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                    let mut apps: Vec<serde_json::Value> = Vec::new();
                    for entry in value["apps"].as_array().into_iter().flatten() {
                        let package = entry["package"].as_str().unwrap_or("").to_string();
                        if package.is_empty() {
                            continue;
                        }
                        let label = entry["label"]
                            .as_str()
                            .map(str::trim)
                            .filter(|label| !label.is_empty())
                            .unwrap_or(&package)
                            .to_string();
                        let icon = entry["icon"].as_str().unwrap_or("");
                        let icon = if icon.is_empty() {
                            String::new()
                        } else {
                            format!("data:image/png;base64,{icon}")
                        };
                        apps.push(serde_json::json!({
                            "package": package,
                            "label": label,
                            "icon": icon,
                        }));
                    }
                    if !apps.is_empty() {
                        apps.sort_by(|left, right| {
                            let left = left["label"].as_str().unwrap_or("").to_lowercase();
                            let right = right["label"].as_str().unwrap_or("").to_lowercase();
                            left.cmp(&right)
                        });
                        return Ok(serde_json::json!({
                            "source": "catalog",
                            "apps": apps,
                        }));
                    }
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(120));
        }
    }

    let fallback = mobile_list_apps(device)?;
    let mut apps: Vec<serde_json::Value> = fallback
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|entry| {
            let package = entry["package"].as_str()?.to_string();
            Some(serde_json::json!({
                "package": package,
                "label": package,
                "icon": "",
            }))
        })
        .collect();
    apps.sort_by(|left, right| {
        left["label"]
            .as_str()
            .unwrap_or("")
            .cmp(right["label"].as_str().unwrap_or(""))
    });
    Ok(serde_json::json!({
        "source": "packages",
        "apps": apps,
    }))
}

#[tauri::command]
fn desktop_app_icons(paths: Vec<String>) -> Result<serde_json::Value, String> {
    if paths.is_empty() {
        return Ok(serde_json::json!({}));
    }
    let directory = std::env::temp_dir().join("dingbantongshi-app-icons");
    fs::create_dir_all(&directory)
        .map_err(|error| format!("failed to create icon directory: {error}"))?;
    let input = directory.join(format!("paths-{}.json", std::process::id()));
    fs::write(
        &input,
        serde_json::to_vec(&paths)
            .map_err(|error| format!("failed to serialize paths: {error}"))?,
    )
    .map_err(|error| format!("failed to write icon paths: {error}"))?;
    let script_path = directory.join(format!("icons-{}.ps1", std::process::id()));
    fs::write(
        &script_path,
        r#"[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class ShellIcon {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Auto)]
  public struct SHFILEINFO {
    public IntPtr hIcon;
    public int iIcon;
    public uint dwAttributes;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=260)] public string szDisplayName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=80)] public string szTypeName;
  }
  [DllImport("shell32.dll", CharSet=CharSet.Auto)]
  public static extern IntPtr SHGetFileInfo(string pszPath, uint dwFileAttributes, ref SHFILEINFO psfi, uint cbFileInfo, uint uFlags);
  [DllImport("user32.dll", SetLastError=true)]
  public static extern bool DestroyIcon(IntPtr hIcon);
}
"@
function Save-IconData([System.Drawing.Icon]$icon) {
  $bitmap = $icon.ToBitmap()
  $stream = New-Object System.IO.MemoryStream
  $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
  $data = 'data:image/png;base64,' + [Convert]::ToBase64String($stream.ToArray())
  $stream.Dispose()
  $bitmap.Dispose()
  return $data
}
$shell = New-Object -ComObject WScript.Shell
$items = Get-Content -Raw -Encoding UTF8 -LiteralPath $env:DINGBANTONGSHI_ICON_INPUT | ConvertFrom-Json
$result = @{}
foreach ($item in $items) {
  try {
    $info = [ShellIcon+SHFILEINFO]::new()
    [void][ShellIcon]::SHGetFileInfo($item, 0, [ref]$info, [System.Runtime.InteropServices.Marshal]::SizeOf($info), 0x100)
    if ($info.hIcon -ne [IntPtr]::Zero) {
      $icon = [System.Drawing.Icon]::FromHandle($info.hIcon)
      $result[$item] = Save-IconData $icon
      $icon.Dispose()
      [ShellIcon]::DestroyIcon($info.hIcon) | Out-Null
      continue
    }
    $target = [string]$item
    if ($target.ToLower().EndsWith('.lnk')) { $target = $shell.CreateShortcut($target).TargetPath }
    if ([string]::IsNullOrWhiteSpace($target)) { continue }
    $target = [Environment]::ExpandEnvironmentVariables($target)
    if (-not (Test-Path -LiteralPath $target)) { continue }
    $icon = [System.Drawing.Icon]::ExtractAssociatedIcon($target)
    if ($null -eq $icon) { continue }
    $result[$item] = Save-IconData $icon
    $icon.Dispose()
  } catch {}
}
$result | ConvertTo-Json -Compress
"#,
    )
    .map_err(|error| format!("failed to write icon script: {error}"))?;
    let output = quiet_command("powershell")
        .args([
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            script_path.to_string_lossy().as_ref(),
        ])
        .env("DINGBANTONGSHI_ICON_INPUT", input.as_os_str())
        .output()
        .map_err(|error| format!("failed to extract icons: {error}"))?;
    let _ = fs::remove_file(&input);
    let _ = fs::remove_file(&script_path);
    if !output.status.success() {
        return Err(format!(
            "failed to extract icons: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let value = serde_json::from_str::<serde_json::Value>(text.trim()).map_err(|error| {
        format!(
            "failed to parse icon output: {error}; stdout={}; stderr={}",
            text.chars().take(300).collect::<String>(),
            String::from_utf8_lossy(&output.stderr)
                .chars()
                .take(300)
                .collect::<String>()
        )
    })?;
    Ok(value)
}

#[tauri::command]
fn desktop_list_apps() -> Result<serde_json::Value, String> {
    fn collect(directory: &Path, output: &mut Vec<PathBuf>) {
        if output.len() >= 1000 {
            return;
        }
        let Ok(entries) = fs::read_dir(directory) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                collect(&path, output);
                continue;
            }
            if path
                .extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(|extension| extension.eq_ignore_ascii_case("lnk"))
            {
                output.push(path);
            }
        }
    }

    let mut shortcuts = Vec::new();
    for root in [
        std::env::var("ProgramData").ok().map(|value| {
            PathBuf::from(value)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs")
        }),
        std::env::var("APPDATA").ok().map(|value| {
            PathBuf::from(value)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs")
        }),
    ]
    .into_iter()
    .flatten()
    {
        collect(&root, &mut shortcuts);
    }

    let ignored = [
        "uninstall",
        "卸载",
        "readme",
        "帮助",
        "help",
        "website",
        "官网",
    ];
    let mut apps: Vec<(String, String)> = Vec::new();
    let mut seen = HashSet::new();
    for path in shortcuts {
        let Some(name) = path.file_stem().and_then(|stem| stem.to_str()) else {
            continue;
        };
        let name = name.trim();
        if name.is_empty() {
            continue;
        }
        let lower = name.to_lowercase();
        if ignored.iter().any(|keyword| lower.contains(keyword)) {
            continue;
        }
        let key = format!("{name}\u{0}{}", path.display());
        if !seen.insert(key) {
            continue;
        }
        apps.push((name.to_string(), path.display().to_string()));
    }
    apps.sort_by(|left, right| left.0.to_lowercase().cmp(&right.0.to_lowercase()));
    Ok(serde_json::Value::Array(
        apps.into_iter()
            .map(|(name, path)| serde_json::json!({ "name": name, "path": path }))
            .collect(),
    ))
}

struct MobileRecordProcess {
    child: Child,
    status: PathBuf,
    stop: PathBuf,
}

fn mobile_record_process() -> &'static Mutex<Option<MobileRecordProcess>> {
    static PROCESS: OnceLock<Mutex<Option<MobileRecordProcess>>> = OnceLock::new();
    PROCESS.get_or_init(|| Mutex::new(None))
}

#[tauri::command]
fn mobile_record_start(app: tauri::AppHandle, device: Option<String>) -> Result<(), String> {
    let mut guard = mobile_record_process()
        .lock()
        .map_err(|_| "mobile recorder is unavailable".to_string())?;
    if let Some(mut previous) = guard.take() {
        let _ = previous.child.kill();
        let _ = previous.child.wait();
    }
    let runtime_root = browser_runtime_root(&app)?;
    let script = runtime_root
        .join("workers")
        .join("mobile-worker")
        .join("bin")
        .join("mobile-record.mjs");
    if !script.exists() {
        return Err(format!(
            "mobile recorder script not found: {}",
            script.display()
        ));
    }
    let directory = std::env::temp_dir().join("dingbantongshi-mobile-record");
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建录制目录：{error}"))?;
    let status = directory.join("status.json");
    let stop = directory.join("stop");
    let _ = fs::remove_file(&status);
    let _ = fs::remove_file(&stop);
    let mut recorder_command = quiet_command(browser_worker_node(&runtime_root));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // DETACHED_PROCESS (0x8) + CREATE_NO_WINDOW (0x08000000) also avoids the
        // Windows Terminal hand-off on Windows 11.
        recorder_command.creation_flags(0x08000008);
    }
    if let Some(serial) = device
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        recorder_command.env("DINGBANTONGSHI_MOBILE_DEVICE", serial);
    }
    let child = recorder_command
        .arg(&script)
        .arg("--status")
        .arg(&status)
        .arg("--stop")
        .arg(&stop)
        .env("DINGBANTONGSHI_ADB_PATH", adb_executable())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("无法启动移动录制：{error}"))?;
    *guard = Some(MobileRecordProcess {
        child,
        status,
        stop,
    });
    Ok(())
}

fn read_mobile_record_status(path: &Path) -> serde_json::Value {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_else(|| serde_json::json!({ "running": false, "steps": [] }))
}

#[tauri::command]
fn mobile_record_status() -> Result<serde_json::Value, String> {
    let guard = mobile_record_process()
        .lock()
        .map_err(|_| "mobile recorder is unavailable".to_string())?;
    let Some(process) = guard.as_ref() else {
        // Omit steps so a late poll cannot clear the dialog after stop().
        return Ok(serde_json::json!({ "running": false }));
    };
    if !process.status.exists() {
        return Ok(serde_json::json!({ "running": true, "steps": [] }));
    }
    Ok(read_mobile_record_status(&process.status))
}

#[tauri::command]
fn mobile_record_stop() -> Result<serde_json::Value, String> {
    let mut guard = mobile_record_process()
        .lock()
        .map_err(|_| "mobile recorder is unavailable".to_string())?;
    let Some(mut process) = guard.take() else {
        return Ok(serde_json::json!({ "running": false }));
    };
    // Ask the recorder to flush a still-pending tap before exiting. Windows
    // TerminateProcess would skip the Node shutdown handlers.
    let _ = fs::write(&process.stop, b"stop");
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(5000);
    loop {
        match process.child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if std::time::Instant::now() < deadline => {
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            _ => {
                let _ = process.child.kill();
                let _ = process.child.wait();
                break;
            }
        }
    }
    let _ = fs::remove_file(&process.stop);
    let mut value = read_mobile_record_status(&process.status);
    if let Some(object) = value.as_object_mut() {
        object.insert("running".to_string(), serde_json::Value::Bool(false));
    }
    Ok(value)
}

#[tauri::command]
fn desktop_launch_app(path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("desktop app path must not be empty".to_string());
    }
    let target = std::path::Path::new(trimmed);
    if !target.exists() {
        return Err(format!("desktop app not found: {trimmed}"));
    }
    let mut command = if trimmed.to_ascii_lowercase().ends_with(".lnk") {
        let mut command = quiet_command("explorer");
        command.arg(trimmed);
        command
    } else {
        quiet_command(trimmed)
    };
    command
        .spawn()
        .map_err(|error| format!("failed to launch desktop app: {error}"))?;
    Ok(())
}

#[tauri::command]
fn mobile_capture_nodes(device: Option<String>) -> Result<String, String> {
    let serial = resolve_mobile_serial(device.as_deref())?;
    adb_output_for(
        serial.as_deref(),
        &[
            "shell",
            "uiautomator",
            "dump",
            "/sdcard/dingbantongshi-window.xml",
        ],
    )?;
    let xml = adb_output_for(
        serial.as_deref(),
        &["exec-out", "cat", "/sdcard/dingbantongshi-window.xml"],
    )?;
    String::from_utf8(xml).map_err(|error| format!("mobile UI hierarchy is not UTF-8: {error}"))
}

#[tauri::command]
fn mobile_capture_screenshot(device: Option<String>) -> Result<String, String> {
    let serial = resolve_mobile_serial(device.as_deref())?;
    let data = adb_output_for(serial.as_deref(), &["exec-out", "screencap", "-p"])?;
    if data.len() > 5 * 1024 * 1024 {
        return Err("mobile screenshot exceeds 5MB".to_string());
    }
    Ok(format!("data:image/png;base64,{}", STANDARD.encode(data)))
}

#[tauri::command]
fn mobile_launch_app(device: Option<String>, package: String) -> Result<(), String> {
    let package = package.trim().to_string();
    if package.is_empty() {
        return Err("mobile package name must not be empty".to_string());
    }
    let serial = resolve_mobile_serial(device.as_deref())?;
    adb_output_for(
        serial.as_deref(),
        &[
            "shell",
            "monkey",
            "-p",
            &package,
            "-c",
            "android.intent.category.LAUNCHER",
            "1",
        ],
    )?;
    Ok(())
}

#[cfg(target_os = "windows")]
fn capture_screen_inner() -> Result<ScreenCapture, String> {
    use windows_sys::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
        GetDIBits, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
        SRCCOPY,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
        SM_YVIRTUALSCREEN,
    };

    unsafe {
        let origin_x = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let origin_y = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let width = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let height = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        if width <= 0 || height <= 0 {
            return Err("screen has no drawable area".to_string());
        }

        let screen = GetDC(ptr::null_mut());
        if screen.is_null() {
            return Err("failed to get screen device context".to_string());
        }
        let memory = CreateCompatibleDC(screen);
        if memory.is_null() {
            ReleaseDC(ptr::null_mut(), screen);
            return Err("failed to create screen capture context".to_string());
        }
        let bitmap = CreateCompatibleBitmap(screen, width, height);
        if bitmap.is_null() {
            DeleteDC(memory);
            ReleaseDC(ptr::null_mut(), screen);
            return Err("failed to create screen bitmap".to_string());
        }
        let previous = SelectObject(memory, bitmap as _);
        let result = (|| -> Result<ScreenCapture, String> {
            if BitBlt(
                memory, 0, 0, width, height, screen, origin_x, origin_y, SRCCOPY,
            ) == 0
            {
                return Err("failed to copy screen pixels".to_string());
            }
            let mut info: BITMAPINFO = std::mem::zeroed();
            info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
            info.bmiHeader.biWidth = width;
            info.bmiHeader.biHeight = -height;
            info.bmiHeader.biPlanes = 1;
            info.bmiHeader.biBitCount = 32;
            info.bmiHeader.biCompression = BI_RGB;
            let mut pixels = vec![0u8; width as usize * height as usize * 4];
            let lines = GetDIBits(
                memory,
                bitmap,
                0,
                height as u32,
                pixels.as_mut_ptr() as *mut c_void,
                &mut info,
                DIB_RGB_COLORS,
            );
            if lines == 0 {
                return Err("failed to read screen pixels".to_string());
            }
            for pixel in pixels.chunks_exact_mut(4) {
                pixel.swap(0, 2);
                pixel[3] = 255;
            }
            let mut encoded = Vec::new();
            {
                let mut encoder = png::Encoder::new(&mut encoded, width as u32, height as u32);
                encoder.set_color(png::ColorType::Rgba);
                encoder.set_depth(png::BitDepth::Eight);
                let mut writer = encoder
                    .write_header()
                    .map_err(|error| format!("failed to encode screen image: {error}"))?;
                writer
                    .write_image_data(&pixels)
                    .map_err(|error| format!("failed to write screen image: {error}"))?;
            }
            Ok(ScreenCapture {
                data_url: format!("data:image/png;base64,{}", STANDARD.encode(encoded)),
                width,
                height,
                origin_x,
                origin_y,
            })
        })();
        SelectObject(memory, previous);
        DeleteObject(bitmap as _);
        DeleteDC(memory);
        ReleaseDC(ptr::null_mut(), screen);
        result
    }
}

#[cfg(not(target_os = "windows"))]
fn capture_screen_inner() -> Result<ScreenCapture, String> {
    Err("screen capture is only supported on Windows".to_string())
}

#[tauri::command]
fn save_flow_image(
    app: tauri::AppHandle,
    file_name: String,
    png_base64: String,
) -> Result<String, String> {
    let encoded = png_base64
        .strip_prefix("data:image/png;base64,")
        .unwrap_or(&png_base64);
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|error| format!("flow image is not valid base64: {error}"))?;
    if bytes.len() > 40 * 1024 * 1024 {
        return Err("flow image is too large".to_string());
    }
    let directory = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|error| format!("failed to resolve export dir: {error}"))?
        .join("DingBanTongShi");
    fs::create_dir_all(&directory)
        .map_err(|error| format!("failed to create export dir: {error}"))?;
    let path = directory.join(format!(
        "{}-{}.png",
        safe_export_stem(&file_name),
        chrono::Utc::now().format("%Y%m%d-%H%M%S-%3f")
    ));
    fs::write(&path, bytes).map_err(|error| format!("failed to write flow image: {error}"))?;
    Ok(path.display().to_string())
}

fn safe_export_stem(file_name: &str) -> String {
    let stem: String = file_name
        .chars()
        .filter(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_'))
        .take(80)
        .collect();
    if stem.is_empty() {
        "dingbantongshi-flow".to_string()
    } else {
        stem
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JsonFileContent {
    path: String,
    text: String,
}

#[tauri::command]
async fn open_json_file(title: Option<String>) -> Result<Option<JsonFileContent>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new().add_filter("JSON", &["json"]);
        if let Some(title) = title {
            dialog = dialog.set_title(title);
        }
        let Some(path) = dialog.pick_file() else {
            return Ok(None);
        };
        let metadata =
            fs::metadata(&path).map_err(|error| format!("failed to read file info: {error}"))?;
        if metadata.len() > 20 * 1024 * 1024 {
            return Err("文件超过 20MB，无法导入。".to_string());
        }
        let text =
            fs::read_to_string(&path).map_err(|error| format!("failed to read file: {error}"))?;
        Ok(Some(JsonFileContent {
            path: path.display().to_string(),
            text,
        }))
    })
    .await
    .map_err(|error| format!("file picker task failed: {error}"))?
}

#[tauri::command]
async fn save_json_file(
    default_name: String,
    text: String,
    title: Option<String>,
) -> Result<Option<String>, String> {
    if text.len() > 20 * 1024 * 1024 {
        return Err("文件超过 20MB，无法导出。".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new()
            .add_filter("JSON", &["json"])
            .set_file_name(&default_name);
        if let Some(title) = title {
            dialog = dialog.set_title(title);
        }
        let Some(mut path) = dialog.save_file() else {
            return Ok(None);
        };
        if path.extension().is_none() {
            path.set_extension("json");
        }
        fs::write(&path, text).map_err(|error| format!("failed to write file: {error}"))?;
        Ok(Some(path.display().to_string()))
    })
    .await
    .map_err(|error| format!("file save task failed: {error}"))?
}

#[tauri::command]
async fn save_csv_file(
    default_name: String,
    text: String,
    title: Option<String>,
) -> Result<Option<String>, String> {
    if text.len() > 20 * 1024 * 1024 {
        return Err("文件超过 20MB，无法导出。".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new()
            .add_filter("CSV", &["csv"])
            .set_file_name(&default_name);
        if let Some(title) = title {
            dialog = dialog.set_title(title);
        }
        let Some(mut path) = dialog.save_file() else {
            return Ok(None);
        };
        if path.extension().is_none() {
            path.set_extension("csv");
        }
        fs::write(&path, text).map_err(|error| format!("failed to write file: {error}"))?;
        Ok(Some(path.display().to_string()))
    })
    .await
    .map_err(|error| format!("file save task failed: {error}"))?
}

#[tauri::command]
async fn save_base64_file(
    default_name: String,
    data_base64: String,
    title: Option<String>,
) -> Result<Option<String>, String> {
    if data_base64.len() > 28 * 1024 * 1024 {
        return Err("文件超过 20MB，无法保存。".to_string());
    }
    let bytes = STANDARD
        .decode(data_base64.as_bytes())
        .map_err(|error| format!("无法解码文件：{error}"))?;
    if bytes.len() > 20 * 1024 * 1024 {
        return Err("文件超过 20MB，无法保存。".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let extension = Path::new(&default_name)
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("bin")
            .to_string();
        let mut dialog = rfd::FileDialog::new()
            .add_filter("File", &[extension.as_str()])
            .set_file_name(&default_name);
        if let Some(title) = title {
            dialog = dialog.set_title(title);
        }
        let Some(path) = dialog.save_file() else {
            return Ok(None);
        };
        fs::write(&path, bytes).map_err(|error| format!("无法写入文件：{error}"))?;
        Ok(Some(path.display().to_string()))
    })
    .await
    .map_err(|error| format!("文件保存任务失败：{error}"))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CleanupResult {
    files: usize,
    bytes: u64,
    paths: Vec<String>,
}

fn cleanup_older_than(
    directory: &Path,
    cutoff: SystemTime,
    prefix: Option<&str>,
    result: &mut CleanupResult,
) {
    let Ok(entries) = fs::read_dir(directory) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        let path = entry.path();
        if file_type.is_dir() {
            cleanup_older_than(&path, cutoff, prefix, result);
            continue;
        }
        if let Some(prefix) = prefix {
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.starts_with(prefix) {
                continue;
            }
        }
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        let Ok(modified) = metadata.modified() else {
            continue;
        };
        if modified >= cutoff {
            continue;
        }
        if fs::remove_file(&path).is_ok() {
            result.files += 1;
            result.bytes = result.bytes.saturating_add(metadata.len());
        }
    }
}

#[tauri::command]
fn cleanup_local_artifacts(app: tauri::AppHandle, days: u32) -> Result<CleanupResult, String> {
    let days = days.clamp(1, 3650);
    let cutoff = SystemTime::now()
        .checked_sub(Duration::from_secs(u64::from(days) * 86_400))
        .unwrap_or(SystemTime::UNIX_EPOCH);
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;
    let mut result = CleanupResult {
        files: 0,
        bytes: 0,
        paths: Vec::new(),
    };
    let targets = [
        (app_data.join("screenshots"), None),
        (app_data.join("diagnostics"), None),
        (app_data.join("drafts"), Some("run-")),
    ];
    for (directory, prefix) in targets {
        if directory.exists() {
            result.paths.push(directory.display().to_string());
            cleanup_older_than(&directory, cutoff, prefix, &mut result);
        }
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let service_screenshots = PathBuf::from(local)
            .join("DingBanTongShi")
            .join("unattended")
            .join("screenshots");
        if service_screenshots.exists() {
            result.paths.push(service_screenshots.display().to_string());
            cleanup_older_than(&service_screenshots, cutoff, None, &mut result);
        }
    }
    Ok(result)
}

#[tauri::command]
fn verify_license(token: String, public_key_raw: String) -> Result<bool, String> {
    let (payload, signature) = token
        .split_once('.')
        .ok_or_else(|| "license token is malformed".to_string())?;
    let signature_bytes = URL_SAFE_NO_PAD
        .decode(signature)
        .map_err(|error| format!("license signature encoding is invalid: {error}"))?;
    let key_bytes = STANDARD
        .decode(public_key_raw)
        .map_err(|error| format!("license public key is invalid: {error}"))?;
    if key_bytes.len() != 32 {
        return Err("license public key must be 32 bytes".to_string());
    }

    let verifier = UnparsedPublicKey::new(&ED25519, &key_bytes);
    Ok(verifier
        .verify(payload.as_bytes(), &signature_bytes)
        .is_ok())
}

#[tauri::command]
fn write_diagnostic(app: tauri::AppHandle, payload: String) -> Result<String, String> {
    let value: serde_json::Value = serde_json::from_str(&payload)
        .map_err(|error| format!("diagnostic payload is invalid JSON: {error}"))?;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?
        .join("diagnostics");
    fs::create_dir_all(&dir)
        .map_err(|error| format!("failed to create diagnostics dir: {error}"))?;

    let path = dir.join(format!(
        "diagnostic-{}.json",
        chrono::Utc::now().format("%Y%m%d-%H%M%S-%3f")
    ));
    fs::write(
        &path,
        serde_json::to_string_pretty(&value).map_err(|error| error.to_string())?,
    )
    .map_err(|error| format!("failed to write diagnostic: {error}"))?;

    log::warn!("diagnostic package written: {}", path.display());
    Ok(path.display().to_string())
}

#[tauri::command]
fn log_message(level: String, message: String) {
    match level.as_str() {
        "debug" => log::debug!("{message}"),
        "warn" => log::warn!("{message}"),
        "error" => log::error!("{message}"),
        _ => log::info!("{message}"),
    }
}

#[tauri::command]
fn run_browser_smoke() -> Result<String, String> {
    if cfg!(not(debug_assertions)) {
        return Err("browser smoke is only available in development builds".to_string());
    }

    let worker_dir =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../workers/browser-worker");
    let script = worker_dir.join("bin").join("smoke.mjs");

    if !script.exists() {
        return Err(format!(
            "browser worker smoke script not found: {}",
            script.display()
        ));
    }

    let output = quiet_command("node")
        .arg(&script)
        .current_dir(&worker_dir)
        .output()
        .map_err(|error| format!("failed to start node sidecar: {error}"))?;

    if !output.status.success() {
        return Err(format!(
            "browser smoke failed: {}\n{}",
            String::from_utf8_lossy(&output.stderr).trim(),
            String::from_utf8_lossy(&output.stdout).trim()
        ));
    }

    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn run_desktop_smoke_blocking() -> Result<String, String> {
    if cfg!(not(debug_assertions)) {
        return Err("desktop smoke is only available in development builds".to_string());
    }

    let repo_root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let worker_dir = repo_root.join("workers").join("desktop-worker");
    let script = worker_dir.join("bin").join("smoke.py");
    let venv_python = repo_root.join(".venv").join("Scripts").join("python.exe");

    if !script.exists() {
        return Err(format!(
            "desktop worker smoke script not found: {}",
            script.display()
        ));
    }

    let python = if venv_python.exists() {
        venv_python
    } else {
        PathBuf::from("python")
    };

    let output = quiet_command(python)
        .arg(&script)
        .current_dir(&worker_dir)
        .output()
        .map_err(|error| format!("failed to start python sidecar: {error}"))?;

    if !output.status.success() {
        return Err(format!(
            "desktop smoke failed: {}\n{}",
            String::from_utf8_lossy(&output.stderr).trim(),
            String::from_utf8_lossy(&output.stdout).trim()
        ));
    }

    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

#[tauri::command]
async fn run_desktop_smoke() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(run_desktop_smoke_blocking)
        .await
        .map_err(|error| format!("desktop smoke task failed: {error}"))?
}

async fn check_update_inner(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let updater = app
        .updater()
        .map_err(|error| format!("failed to create updater: {error}"))?;
    let update = updater
        .check()
        .await
        .map_err(|error| format!("update check failed: {error}"))?;
    Ok(update.map(|update| update.version))
}

#[tauri::command]
async fn check_update(app: tauri::AppHandle) -> Result<Option<String>, String> {
    check_update_inner(app).await
}

fn run_workflow_demo_blocking(app: tauri::AppHandle) -> Result<String, String> {
    if cfg!(not(debug_assertions)) {
        return Err("workflow demo is only available in development builds".to_string());
    }

    let repo_root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let worker_dir = repo_root.join("workers").join("browser-worker");
    let script = worker_dir.join("bin").join("run-workflow.mjs");
    let workflow = worker_dir.join("examples").join("demo-workflow.json");
    let db_path = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?
        .join("runs.db");

    if !script.exists() {
        return Err(format!("workflow runner not found: {}", script.display()));
    }
    if !workflow.exists() {
        return Err(format!("demo workflow not found: {}", workflow.display()));
    }

    let output = quiet_command("node")
        .arg(&script)
        .arg(&workflow)
        .arg("--db")
        .arg(&db_path)
        .current_dir(&worker_dir)
        .output()
        .map_err(|error| format!("failed to start workflow sidecar: {error}"))?;

    if !output.status.success() {
        return Err(format!(
            "workflow demo failed: {}\n{}",
            String::from_utf8_lossy(&output.stderr).trim(),
            String::from_utf8_lossy(&output.stdout).trim()
        ));
    }

    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

#[tauri::command]
async fn run_workflow_demo(app: tauri::AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || run_workflow_demo_blocking(app))
        .await
        .map_err(|error| format!("workflow demo task failed: {error}"))?
}

fn decrypt_vault_secret(app: &tauri::AppHandle, name: &str) -> Result<String, String> {
    let vault = load_vault(app)?;
    let entry = vault
        .credentials
        .iter()
        .find(|item| item.name == name)
        .ok_or_else(|| format!("credential not found: {name}"))?;
    let encrypted = STANDARD
        .decode(&entry.ciphertext)
        .map_err(|error| format!("credential data is invalid: {error}"))?;
    let plain = dpapi_unprotect(&encrypted)?;
    String::from_utf8(plain).map_err(|error| format!("credential is not valid UTF-8: {error}"))
}

#[derive(Default)]
struct GlobalHotkeyState(Mutex<HashMap<u32, String>>);

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileWatchSpec {
    path: String,
    event: String,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WebhookSpec {
    port: u16,
    path: String,
    method: String,
    secret: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FileTriggerPayload {
    path: String,
    event: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WebhookTriggerPayload {
    port: u16,
    path: String,
    method: String,
}

#[derive(Clone, Default)]
struct FileWatchState {
    watches: Arc<Mutex<Vec<FileWatchSpec>>>,
}

struct WebhookHandle {
    stop: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl WebhookHandle {
    fn stop(mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

#[derive(Default)]
struct WebhookState(Mutex<HashMap<u16, WebhookHandle>>);

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EmailWatchSpec {
    id: String,
    host: String,
    port: u16,
    username: String,
    password: Option<String>,
    secret_name: Option<String>,
    mailbox: String,
    from_contains: Option<String>,
    subject_contains: Option<String>,
    attachment_contains: Option<String>,
    attachment_extension: Option<String>,
    attachment_dir: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct EmailAttachmentPayload {
    name: String,
    mime_type: String,
    size: u64,
    path: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct EmailTriggerPayload {
    watch_id: String,
    from: String,
    subject: String,
    message_id: String,
    attachments: Vec<EmailAttachmentPayload>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct EmailErrorPayload {
    watch_id: String,
    message: String,
}

#[derive(Clone, Default)]
struct EmailWatchState {
    watches: Arc<Mutex<Vec<EmailWatchSpec>>>,
}

#[derive(Clone, PartialEq, Eq)]
struct FileSnapshot {
    exists: bool,
    is_dir: bool,
    len: u64,
    modified: Option<SystemTime>,
    entries: Vec<(String, u64, Option<SystemTime>)>,
}

#[derive(Default)]
struct BrowserRecordingState(Mutex<Option<RecordingSession>>);

#[derive(Default)]
struct DesktopRecordingState(Mutex<Option<RecordingSession>>);

struct RecordingSession {
    child: Option<Child>,
    stdin: Option<ChildStdin>,
}

impl Drop for RecordingSession {
    fn drop(&mut self) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

pub(crate) fn browser_runtime_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if cfg!(debug_assertions) {
        Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.."))
    } else {
        Ok(app
            .path()
            .resource_dir()
            .map_err(|error| format!("failed to resolve resource dir: {error}"))?
            .join("runtime"))
    }
}

pub(crate) fn browser_worker_node(runtime_root: &std::path::Path) -> PathBuf {
    let packaged_node = runtime_root.join("node").join("node.exe");
    if packaged_node.exists() {
        packaged_node
    } else {
        PathBuf::from("node")
    }
}

fn recorder_ready_path(label: &str) -> PathBuf {
    std::env::temp_dir().join(format!(
        "dingbantongshi-{label}-{}-{}.ready",
        std::process::id(),
        chrono::Utc::now().timestamp_millis()
    ))
}

fn wait_for_recorder_ready(
    ready_file: &Path,
    child: &mut Child,
    timeout: Duration,
) -> Result<(), String> {
    let deadline = Instant::now() + timeout;
    loop {
        if ready_file.exists() {
            let _ = fs::remove_file(ready_file);
            return Ok(());
        }
        if let Some(status) = child
            .try_wait()
            .map_err(|error| format!("failed to check recorder state: {error}"))?
        {
            let mut detail = String::new();
            if let Some(mut stderr) = child.stderr.take() {
                let _ = stderr.read_to_string(&mut detail);
            }
            return Err(format!(
                "recorder exited before it was ready ({status}): {}",
                detail.trim()
            ));
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            let mut detail = String::new();
            if let Some(mut stderr) = child.stderr.take() {
                let _ = stderr.read_to_string(&mut detail);
            }
            return Err(format!(
                "recorder did not become ready in time: {}",
                detail.trim()
            ));
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[tauri::command]
fn start_browser_recording(
    app: tauri::AppHandle,
    state: tauri::State<'_, BrowserRecordingState>,
    url: String,
) -> Result<(), String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) || url.len() > 2_000 {
        return Err("请输入以 http:// 或 https:// 开头的网址".to_string());
    }

    let mut current = state
        .0
        .lock()
        .map_err(|error| format!("recording state lock failed: {error}"))?;
    if current.is_some() {
        return Err("已有录制正在进行".to_string());
    }

    let runtime_root = browser_runtime_root(&app)?;
    let worker_dir = runtime_root.join("workers").join("browser-worker");
    let script = worker_dir.join("bin").join("record.mjs");
    if !script.exists() {
        return Err(format!("browser recorder not found: {}", script.display()));
    }

    let ready_file = recorder_ready_path("browser-recorder");
    let mut command = quiet_command(browser_worker_node(&runtime_root));
    command
        .arg(&script)
        .arg(&url)
        .arg("--ready-file")
        .arg(&ready_file)
        .current_dir(&worker_dir)
        .env("DINGBANTONGSHI_BROWSER_CHANNEL", "msedge")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = command
        .spawn()
        .map_err(|error| format!("failed to start browser recorder: {error}"))?;
    if let Err(error) = wait_for_recorder_ready(&ready_file, &mut child, Duration::from_secs(30)) {
        let _ = fs::remove_file(&ready_file);
        return Err(error);
    }
    let stdin = child.stdin.take();
    if stdin.is_none() {
        let _ = child.kill();
        let _ = child.wait();
        return Err("failed to open browser recorder input".to_string());
    }
    *current = Some(RecordingSession {
        child: Some(child),
        stdin,
    });
    Ok(())
}

#[tauri::command]
async fn stop_browser_recording(
    state: tauri::State<'_, BrowserRecordingState>,
) -> Result<String, String> {
    let session = state
        .0
        .lock()
        .map_err(|error| format!("recording state lock failed: {error}"))?
        .take();
    let Some(session) = session else {
        return Err("没有正在进行的录制".to_string());
    };

    tauri::async_runtime::spawn_blocking(move || {
        let mut session = session;
        if let Some(mut stdin) = session.stdin.take() {
            let _ = stdin.write_all(b"\n");
        }
        let Some(child) = session.child.take() else {
            return Err("browser recorder process is missing".to_string());
        };
        let output = child
            .wait_with_output()
            .map_err(|error| format!("failed to finish browser recorder: {error}"))?;
        if !output.status.success() {
            return Err(format!(
                "browser recorder failed: {}\n{}",
                String::from_utf8_lossy(&output.stderr).trim(),
                String::from_utf8_lossy(&output.stdout).trim()
            ));
        }
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    })
    .await
    .map_err(|error| format!("browser recorder task failed: {error}"))?
}

#[tauri::command]
fn cancel_browser_recording(state: tauri::State<'_, BrowserRecordingState>) -> Result<(), String> {
    let session = state
        .0
        .lock()
        .map_err(|error| format!("recording state lock failed: {error}"))?
        .take();
    if let Some(mut session) = session {
        if let Some(mut stdin) = session.stdin.take() {
            let _ = stdin.write_all(b"\n");
        }
        if let Some(mut child) = session.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    Ok(())
}

fn desktop_recorder_command(app: &tauri::AppHandle, ready_file: &Path) -> Result<Command, String> {
    if cfg!(debug_assertions) {
        let repo_root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..");
        let worker_dir = repo_root.join("workers").join("desktop-worker");
        let script = worker_dir.join("bin").join("server.py");
        if !script.exists() {
            return Err(format!("desktop recorder not found: {}", script.display()));
        }
        let venv_python = repo_root.join(".venv").join("Scripts").join("python.exe");
        let python = if venv_python.exists() {
            venv_python
        } else {
            PathBuf::from("python")
        };
        let mut command = quiet_command(python);
        command
            .arg(&script)
            .arg("--record")
            .arg("--ready-file")
            .arg(ready_file)
            .current_dir(&worker_dir)
            .env("PYTHONIOENCODING", "utf-8");
        Ok(command)
    } else {
        let runtime_root = browser_runtime_root(app)?;
        let worker_dir = runtime_root.join("workers").join("desktop-worker");
        let executable = worker_dir.join("dingbantongshi-desktop-worker.exe");
        if !executable.exists() {
            return Err(format!(
                "desktop recorder not found: {}",
                executable.display()
            ));
        }
        let mut command = quiet_command(executable);
        command
            .arg("--record")
            .arg("--ready-file")
            .arg(ready_file)
            .current_dir(&worker_dir);
        Ok(command)
    }
}

#[tauri::command]
fn start_desktop_recording(
    app: tauri::AppHandle,
    state: tauri::State<'_, DesktopRecordingState>,
) -> Result<(), String> {
    let mut current = state
        .0
        .lock()
        .map_err(|error| format!("recording state lock failed: {error}"))?;
    if current.is_some() {
        return Err("已有桌面录制正在进行".to_string());
    }

    let ready_file = recorder_ready_path("desktop-recorder");
    let mut command = desktop_recorder_command(&app, &ready_file)?;
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|error| format!("failed to start desktop recorder: {error}"))?;
    if let Err(error) = wait_for_recorder_ready(&ready_file, &mut child, Duration::from_secs(30)) {
        let _ = fs::remove_file(&ready_file);
        return Err(error);
    }
    let stdin = child.stdin.take();
    if stdin.is_none() {
        let _ = child.kill();
        let _ = child.wait();
        return Err("failed to open desktop recorder input".to_string());
    }
    *current = Some(RecordingSession {
        child: Some(child),
        stdin,
    });
    Ok(())
}

#[tauri::command]
async fn stop_desktop_recording(
    state: tauri::State<'_, DesktopRecordingState>,
) -> Result<String, String> {
    let session = state
        .0
        .lock()
        .map_err(|error| format!("recording state lock failed: {error}"))?
        .take();
    let Some(session) = session else {
        return Err("没有正在进行的桌面录制".to_string());
    };

    tauri::async_runtime::spawn_blocking(move || {
        let mut session = session;
        if let Some(mut stdin) = session.stdin.take() {
            let _ = stdin.write_all(b"\n");
        }
        let Some(child) = session.child.take() else {
            return Err("desktop recorder process is missing".to_string());
        };
        let output = child
            .wait_with_output()
            .map_err(|error| format!("failed to finish desktop recorder: {error}"))?;
        if !output.status.success() {
            return Err(format!(
                "desktop recorder failed: {}\n{}",
                String::from_utf8_lossy(&output.stderr).trim(),
                String::from_utf8_lossy(&output.stdout).trim()
            ));
        }
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    })
    .await
    .map_err(|error| format!("desktop recorder task failed: {error}"))?
}

#[tauri::command]
fn cancel_desktop_recording(state: tauri::State<'_, DesktopRecordingState>) -> Result<(), String> {
    let session = state
        .0
        .lock()
        .map_err(|error| format!("recording state lock failed: {error}"))?
        .take();
    if let Some(mut session) = session {
        if let Some(mut stdin) = session.stdin.take() {
            let _ = stdin.write_all(b"\n");
        }
        if let Some(mut child) = session.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    Ok(())
}

#[derive(Default)]
struct ActiveRunRegistry {
    pids: Mutex<HashMap<String, u32>>,
}

static ACTIVE_RUNS: OnceLock<ActiveRunRegistry> = OnceLock::new();

fn active_runs() -> &'static ActiveRunRegistry {
    ACTIVE_RUNS.get_or_init(ActiveRunRegistry::default)
}

struct ActiveRunGuard {
    run_id: Option<String>,
}

impl ActiveRunGuard {
    fn register(run_id: Option<String>, pid: u32) -> Self {
        if let Some(key) = &run_id {
            if let Ok(mut pids) = active_runs().pids.lock() {
                pids.insert(key.clone(), pid);
            }
        }
        Self { run_id }
    }
}

impl Drop for ActiveRunGuard {
    fn drop(&mut self) {
        if let Some(key) = self.run_id.take() {
            if let Ok(mut pids) = active_runs().pids.lock() {
                pids.remove(&key);
            }
        }
    }
}

fn data_worker_command(app: &tauri::AppHandle) -> Result<Command, String> {
    let runtime_root = browser_runtime_root(app)?;
    let worker_dir = runtime_root.join("workers").join("data-worker");
    if cfg!(debug_assertions) {
        let script = worker_dir.join("bin").join("server.py");
        if !script.exists() {
            return Err(format!("data worker not found: {}", script.display()));
        }
        let venv_python = runtime_root
            .join(".venv")
            .join("Scripts")
            .join("python.exe");
        let python = if venv_python.exists() {
            venv_python
        } else {
            PathBuf::from("python")
        };
        let mut command = quiet_command(python);
        command
            .arg(&script)
            .current_dir(&worker_dir)
            .env("PYTHONIOENCODING", "utf-8");
        Ok(command)
    } else {
        let executable = worker_dir.join("dingbantongshi-data-worker.exe");
        if !executable.exists() {
            return Err(format!(
                "data worker not found: {}",
                executable.display()
            ));
        }
        let mut command = quiet_command(executable);
        command
            .current_dir(&worker_dir)
            .env("PYTHONIOENCODING", "utf-8");
        Ok(command)
    }
}

fn inspect_excel_blocking(app: &tauri::AppHandle, path: &str) -> Result<String, String> {
    let mut command = data_worker_command(app)?;
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = command
        .spawn()
        .map_err(|error| format!("failed to start data worker: {error}"))?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "failed to open data worker stdin".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "failed to open data worker stdout".to_string())?;
    let request = serde_json::json!({
        "id": 1,
        "action": "excel.inspect",
        "params": { "path": path }
    });
    writeln!(stdin, "{request}").map_err(|error| format!("failed to query data worker: {error}"))?;
    stdin
        .flush()
        .map_err(|error| format!("failed to flush data worker request: {error}"))?;

    let (sender, receiver) = std::sync::mpsc::channel::<String>();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if sender.send(line).is_err() {
                break;
            }
        }
    });

    let deadline = Instant::now() + Duration::from_secs(15);
    let mut result: Option<serde_json::Value> = None;
    let mut worker_error: Option<String> = None;
    while let Some(remaining) = deadline.checked_duration_since(Instant::now()) {
        let line = match receiver.recv_timeout(remaining) {
            Ok(line) => line,
            Err(_) => break,
        };
        let value: serde_json::Value = match serde_json::from_str(&line) {
            Ok(value) => value,
            Err(_) => continue,
        };
        if value.get("type").and_then(|item| item.as_str()) == Some("ready") {
            continue;
        }
        if value.get("id").and_then(|item| item.as_i64()) != Some(1) {
            continue;
        }
        if let Some(message) = value
            .get("error")
            .and_then(|item| item.get("message"))
            .and_then(|item| item.as_str())
        {
            worker_error = Some(message.to_string());
        } else {
            result = value.get("result").cloned();
        }
        break;
    }

    let _ = writeln!(stdin, "{{\"id\":2,\"action\":\"close\"}}");
    let _ = child.kill();
    let _ = child.wait();

    if let Some(message) = worker_error {
        return Err(message);
    }
    result
        .map(|value| value.to_string())
        .ok_or_else(|| "Excel inspection did not return a result".to_string())
}

#[tauri::command]
async fn inspect_excel(app: tauri::AppHandle, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || inspect_excel_blocking(&app, &path))
        .await
        .map_err(|error| format!("excel inspection task failed: {error}"))?
}

fn run_workflow_json_blocking(
    app: tauri::AppHandle,
    workflow_json: String,
    workflow_library_json: Option<String>,
    initial_variables_json: Option<String>,
    pause_on_breakpoints: Option<bool>,
    debug_step_mode: Option<bool>,
    keep_browser_open: Option<bool>,
    client_run_id: Option<String>,
    browser_profile: Option<String>,
    browser_profile_config: Option<String>,
    mobile_device: Option<String>,
) -> Result<String, String> {
    let workflow_value: serde_json::Value = serde_json::from_str(&workflow_json)
        .map_err(|error| format!("workflow JSON is invalid: {error}"))?;
    if let Some(variables) = &initial_variables_json {
        let value: serde_json::Value = serde_json::from_str(variables)
            .map_err(|error| format!("initial variables JSON is invalid: {error}"))?;
        if !value.is_object() {
            return Err("initial variables must be a JSON object".to_string());
        }
    }

    let mut secrets = serde_json::Map::new();
    if let Some(variables) = workflow_value
        .get("variables")
        .and_then(|value| value.as_object())
    {
        for (_name, definition) in variables {
            if definition.get("type").and_then(|value| value.as_str()) == Some("secretRef") {
                if let Some(secret_name) = definition.get("value").and_then(|value| value.as_str())
                {
                    let secret = decrypt_vault_secret(&app, secret_name)?;
                    secrets.insert(secret_name.to_string(), serde_json::Value::String(secret));
                }
            }
        }
    }

    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;
    let screenshots_dir = screenshot_dir(&app)?;
    let drafts_dir = app_data.join("drafts");
    fs::create_dir_all(&drafts_dir)
        .map_err(|error| format!("failed to create drafts dir: {error}"))?;

    let run_id = chrono::Utc::now().format("%Y%m%d-%H%M%S-%3f");
    let workflow_path = drafts_dir.join(format!("run-{run_id}.json"));
    fs::write(&workflow_path, workflow_json)
        .map_err(|error| format!("failed to write workflow: {error}"))?;
    let library_path = if let Some(library_json) = workflow_library_json {
        serde_json::from_str::<serde_json::Value>(&library_json)
            .map_err(|error| format!("workflow library JSON is invalid: {error}"))?;
        let path = drafts_dir.join(format!("run-{run_id}-library.json"));
        fs::write(&path, library_json)
            .map_err(|error| format!("failed to write workflow library: {error}"))?;
        Some(path)
    } else {
        None
    };

    let runtime_root = browser_runtime_root(&app)?;
    let worker_dir = runtime_root.join("workers").join("browser-worker");
    let script = worker_dir.join("bin").join("run-workflow.mjs");
    let db_path = app_data.join("runs.db");

    if !script.exists() {
        let _ = fs::remove_file(&workflow_path);
        if let Some(path) = &library_path {
            let _ = fs::remove_file(path);
        }
        return Err(format!("workflow runner not found: {}", script.display()));
    }

    let node = browser_worker_node(&runtime_root);
    let mut command = quiet_command(node);
    command
        .arg(&script)
        .arg(&workflow_path)
        .arg("--db")
        .arg(&db_path)
        .current_dir(&worker_dir)
        .env("DINGBANTONGSHI_HUMAN_DIR", human_confirmation_dir(&app)?)
        .env("DINGBANTONGSHI_SCREENSHOT_DIR", &screenshots_dir)
        .env("DINGBANTONGSHI_PROGRESS", "1")
        .env(
            "DINGBANTONGSHI_PLUGIN_REGISTRY",
            app_data.join("plugins").join("registry.json"),
        );
    let connectors_dir = app_data.join("connectors");
    fs::create_dir_all(&connectors_dir)
        .map_err(|error| format!("failed to create connectors dir: {error}"))?;
    command.env("DINGBANTONGSHI_CONNECTOR_DIRS", &connectors_dir);
    if let Some(device) = mobile_device
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        command.env("DINGBANTONGSHI_MOBILE_DEVICE", device);
        command.env("DINGBANTONGSHI_MOBILE_DEVICE_FORCE", "1");
    }
    if let Some(path) = &library_path {
        command.env("DINGBANTONGSHI_WORKFLOW_LIBRARY", path);
    }
    if let Some(variables) = &initial_variables_json {
        command.env("DINGBANTONGSHI_INITIAL_VARIABLES", variables);
    }
    if pause_on_breakpoints.unwrap_or(false) {
        command.env("DINGBANTONGSHI_PAUSE_BREAKPOINTS", "1");
    }
    if debug_step_mode.unwrap_or(false) {
        command.env("DINGBANTONGSHI_DEBUG_STEP", "1");
    }
    let keep_browser_open_enabled = keep_browser_open.unwrap_or(false);
    if keep_browser_open_enabled {
        command.env("DINGBANTONGSHI_KEEP_BROWSER", "1");
    }
    if let Some(profile) = browser_profile
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let digest = ring::digest::digest(&ring::digest::SHA256, profile.as_bytes());
        let name = digest
            .as_ref()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        let profile_dir = app_data.join("browser-profiles");
        fs::create_dir_all(&profile_dir)
            .map_err(|error| format!("failed to create browser profile dir: {error}"))?;
        command.env(
            "DINGBANTONGSHI_BROWSER_PROFILE",
            profile_dir.join(format!("{name}.json")),
        );
    }
    if let Some(config_json) = browser_profile_config
        .as_deref()
        .filter(|value| !value.trim().is_empty())
    {
        let config: serde_json::Value = serde_json::from_str(config_json)
            .map_err(|error| format!("browser profile config is invalid JSON: {error}"))?;
        if let Some(proxy) = config.get("proxy").and_then(|value| value.as_object()) {
            let server = proxy
                .get("server")
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .trim();
            if !server.is_empty() {
                let lower = server.to_ascii_lowercase();
                if !(lower.starts_with("http://")
                    || lower.starts_with("https://")
                    || lower.starts_with("socks4://")
                    || lower.starts_with("socks5://"))
                {
                    return Err("browser proxy server must start with http://, https://, socks4:// or socks5://".to_string());
                }
                let username = proxy
                    .get("username")
                    .and_then(|value| value.as_str())
                    .filter(|value| !value.trim().is_empty());
                let password = proxy
                    .get("passwordSecret")
                    .and_then(|value| value.as_str())
                    .filter(|value| !value.trim().is_empty())
                    .map(|name| decrypt_vault_secret(&app, name))
                    .transpose()?;
                if password.is_some() && username.is_none() {
                    return Err("browser proxy password requires a username".to_string());
                }
                let mut payload = serde_json::Map::new();
                payload.insert(
                    "server".to_string(),
                    serde_json::Value::String(server.to_string()),
                );
                if let Some(bypass) = proxy
                    .get("bypass")
                    .and_then(|value| value.as_str())
                    .filter(|value| !value.trim().is_empty())
                {
                    payload.insert(
                        "bypass".to_string(),
                        serde_json::Value::String(bypass.to_string()),
                    );
                }
                if let Some(username) = username {
                    payload.insert(
                        "username".to_string(),
                        serde_json::Value::String(username.to_string()),
                    );
                }
                if let Some(password) = password {
                    payload.insert("password".to_string(), serde_json::Value::String(password));
                }
                command.env(
                    "DINGBANTONGSHI_BROWSER_PROXY",
                    serde_json::Value::Object(payload).to_string(),
                );
            }
        }
        if let Some(fingerprint) = config.get("fingerprint").filter(|value| value.is_object()) {
            command.env("DINGBANTONGSHI_BROWSER_FINGERPRINT", fingerprint.to_string());
        }
    }

    if cfg!(not(debug_assertions)) {
        command.env("DINGBANTONGSHI_BROWSER_CHANNEL", "msedge");
    }
    for (env_name, relative) in [
        (
            "DINGBANTONGSHI_DATA_WORKER_EXE",
            "workers/data-worker/dingbantongshi-data-worker.exe",
        ),
        (
            "DINGBANTONGSHI_DESKTOP_WORKER_EXE",
            "workers/desktop-worker/dingbantongshi-desktop-worker.exe",
        ),
        (
            "DINGBANTONGSHI_OCR_WORKER_EXE",
            "workers/ocr-worker/dingbantongshi-ocr-worker.exe",
        ),
    ] {
        let executable = runtime_root.join(relative);
        if executable.exists() {
            command.env(env_name, executable);
        }
    }

    if !secrets.is_empty() {
        let secrets_json = serde_json::to_string(&secrets)
            .map_err(|error| format!("failed to encode workflow secrets: {error}"))?;
        command.env("DINGBANTONGSHI_SECRETS_JSON", secrets_json);
    }
    if let Some(ai) = ai_settings::runtime_config(&app)? {
        let ai_json = serde_json::to_string(&ai)
            .map_err(|error| format!("failed to encode AI settings: {error}"))?;
        command.env("DINGBANTONGSHI_AI_CONFIG", ai_json);
    }

    let mut child = command
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("failed to start workflow sidecar: {error}"))?;
    let progress_run_id = client_run_id.clone();
    let _active_run = ActiveRunGuard::register(client_run_id, child.id());
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "failed to capture workflow stdout".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "failed to capture workflow stderr".to_string())?;

    let progress_app = app.clone();
    let stderr_reader = std::thread::spawn(move || {
        let mut collected = String::new();
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            if let Some(mut event) = parse_progress_line(&line) {
                if let (Some(run_id), Some(object)) = (&progress_run_id, event.as_object_mut()) {
                    object.insert(
                        "runId".to_string(),
                        serde_json::Value::String(run_id.clone()),
                    );
                }
                let _ = progress_app.emit("dingbantongshi-run-progress", event);
            } else {
                collected.push_str(&line);
                collected.push('\n');
            }
        }
        collected
    });

    let mut stdout_text = String::new();
    let mut kept_browser_open = false;
    let stdout_error = if keep_browser_open_enabled {
        let mut read_error = None;
        for line in BufReader::new(stdout).lines() {
            match line {
                Ok(line) => {
                    if line.trim() == "DINGBANTONGSHI_KEEP_BROWSER_OPEN" {
                        kept_browser_open = true;
                        break;
                    }
                    stdout_text.push_str(&line);
                    stdout_text.push('\n');
                }
                Err(error) => {
                    read_error = Some(error);
                    break;
                }
            }
        }
        read_error
    } else {
        BufReader::new(stdout)
            .read_to_string(&mut stdout_text)
            .err()
    };

    if kept_browser_open {
        let _ = fs::remove_file(&workflow_path);
        if let Some(path) = &library_path {
            let _ = fs::remove_file(path);
        }
        if let Some(error) = stdout_error {
            return Err(format!("failed to read workflow output: {error}"));
        }
        // The runner stays alive so the visible browser window can remain open.
        return Ok(stdout_text.trim().to_string());
    }

    let status = child
        .wait()
        .map_err(|error| format!("failed to wait for workflow sidecar: {error}"))?;
    let stderr_text = stderr_reader.join().unwrap_or_default();

    let _ = fs::remove_file(&workflow_path);
    if let Some(path) = &library_path {
        let _ = fs::remove_file(path);
    }

    if let Some(error) = stdout_error {
        return Err(format!("failed to read workflow output: {error}"));
    }
    if !status.success() {
        // The runner exits non-zero when a workflow fails, but still writes a
        // complete JSON result to stdout. Preserve that result so the UI can
        // show steps, variables and screenshots for failed runs.
        let stdout_trimmed = stdout_text.trim();
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(stdout_trimmed) {
            if value.get("status").and_then(|item| item.as_str()).is_some() {
                return Ok(stdout_trimmed.to_string());
            }
        }
        return Err(format!(
            "workflow trial failed: {}\n{}",
            stderr_text.trim(),
            stdout_trimmed
        ));
    }

    Ok(stdout_text.trim().to_string())
}

fn parse_progress_line(line: &str) -> Option<serde_json::Value> {
    let payload = line.strip_prefix("DINGBANTONGSHI_PROGRESS ")?;
    serde_json::from_str(payload).ok()
}

fn desktop_worker_command(app: &tauri::AppHandle) -> Result<(Command, PathBuf), String> {
    let runtime_root = browser_runtime_root(app)?;
    let worker_dir = runtime_root.join("workers").join("desktop-worker");
    if cfg!(debug_assertions) {
        // Development runs use the Python sidecar sources instead of the
        // packaged executable produced by the release build.
        let script = worker_dir.join("bin").join("server.py");
        if !script.exists() {
            return Err(format!("desktop worker not found: {}", script.display()));
        }
        let venv_python = runtime_root
            .join(".venv")
            .join("Scripts")
            .join("python.exe");
        let python = if venv_python.exists() {
            venv_python
        } else {
            PathBuf::from("python")
        };
        let mut command = quiet_command(python);
        command
            .arg(&script)
            .current_dir(&worker_dir)
            .env("PYTHONIOENCODING", "utf-8");
        Ok((command, worker_dir))
    } else {
        let executable = worker_dir.join("dingbantongshi-desktop-worker.exe");
        if !executable.exists() {
            return Err(format!(
                "desktop worker not found: {}",
                executable.display()
            ));
        }
        Ok((quiet_command(executable), worker_dir))
    }
}

fn query_desktop_worker(
    app: &tauri::AppHandle,
    action: &str,
    params: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let (mut command, _worker_dir) = desktop_worker_command(app)?;
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("failed to start desktop worker: {error}"))?;
    {
        let stdin = child
            .stdin
            .as_mut()
            .ok_or_else(|| "failed to open desktop worker stdin".to_string())?;
        let command = serde_json::json!({ "id": 1, "action": action, "params": params });
        writeln!(stdin, "{command}")
            .map_err(|error| format!("failed to send desktop worker command: {error}"))?;
    }
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "failed to capture desktop worker output".to_string())?;
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut result = None;
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let Ok(value) = serde_json::from_str::<serde_json::Value>(&line) else {
                continue;
            };
            if value.get("type").and_then(|item| item.as_str()) == Some("ready") {
                continue;
            }
            if value.get("id").and_then(|item| item.as_i64()) == Some(1) {
                result = Some(value);
                break;
            }
        }
        let _ = sender.send(result);
    });

    let response = match receiver.recv_timeout(Duration::from_secs(20)) {
        Ok(Some(value)) => value,
        Ok(None) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err("desktop worker exited without a response".to_string());
        }
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err("desktop worker timed out".to_string());
        }
    };
    let _ = child.wait();
    if response.get("ok").and_then(|item| item.as_bool()) == Some(true) {
        Ok(response
            .get("result")
            .cloned()
            .unwrap_or(serde_json::Value::Null))
    } else {
        Err(response
            .get("error")
            .and_then(|item| item.get("message"))
            .and_then(|item| item.as_str())
            .unwrap_or("desktop worker query failed")
            .to_string())
    }
}

#[tauri::command]
async fn list_desktop_windows(app: tauri::AppHandle) -> Result<Vec<serde_json::Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let result = query_desktop_worker(&app, "list_windows", serde_json::json!({}))?;
        result
            .as_array()
            .cloned()
            .ok_or_else(|| "desktop worker returned an invalid window list".to_string())
    })
    .await
    .map_err(|error| format!("desktop window query failed: {error}"))?
}

#[tauri::command]
async fn list_desktop_controls(
    app: tauri::AppHandle,
    window: String,
    max_items: Option<u32>,
) -> Result<Vec<serde_json::Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let result = query_desktop_worker(
            &app,
            "list_controls",
            serde_json::json!({
                "window": window,
                "maxItems": max_items.unwrap_or(200),
            }),
        )?;
        result
            .as_array()
            .cloned()
            .ok_or_else(|| "desktop worker returned an invalid control list".to_string())
    })
    .await
    .map_err(|error| format!("desktop control query failed: {error}"))?
}

#[tauri::command]
async fn capture_desktop_control(
    app: tauri::AppHandle,
    window: String,
    target: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = std::env::temp_dir().join(format!(
            "dingbantongshi-control-{}.png",
            chrono::Utc::now().format("%Y%m%d-%H%M%S-%3f")
        ));
        let result = query_desktop_worker(
            &app,
            "screenshot",
            serde_json::json!({
                "path": path.display().to_string(),
                "window": window,
                "target": target,
                "allScreens": false,
            }),
        );
        let captured = result?;
        let file = captured
            .as_str()
            .map(std::path::PathBuf::from)
            .unwrap_or(path);
        let bytes =
            fs::read(&file).map_err(|error| format!("failed to read control image: {error}"))?;
        let _ = fs::remove_file(&file);
        if bytes.len() > 150 * 1024 {
            return Err("控件截图超过 150KB，已跳过缩略图。".to_string());
        }
        Ok(format!("data:image/png;base64,{}", STANDARD.encode(bytes)))
    })
    .await
    .map_err(|error| format!("desktop control capture failed: {error}"))?
}

#[tauri::command]
async fn pick_desktop_control(
    app: tauri::AppHandle,
    window: Option<String>,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (mut command, worker_dir) = desktop_worker_command(&app)?;
        command.arg("--pick").arg("--timeout").arg("60");
        if let Some(title) = window
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            command.arg("--window").arg(title);
        }
        let output = command
            .current_dir(&worker_dir)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output()
            .map_err(|error| format!("failed to start desktop control picker: {error}"))?;
        let stdout = String::from_utf8_lossy(&output.stdout);
        for line in stdout.lines().rev() {
            let trimmed = line.trim();
            if !trimmed.starts_with('{') {
                continue;
            }
            if let Ok(value) = serde_json::from_str::<serde_json::Value>(trimmed) {
                if value.get("ok").is_some() {
                    return Ok(value);
                }
            }
        }
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(format!(
            "desktop control picker returned no result: {}{}",
            stdout.trim(),
            if stderr.is_empty() {
                String::new()
            } else {
                format!(" ({stderr})")
            }
        ))
    })
    .await
    .map_err(|error| format!("desktop control picker task failed: {error}"))?
}

#[tauri::command]
async fn pick_browser_element(app: tauri::AppHandle, url: String) -> Result<String, String> {
    let url = url.trim().to_string();
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("网页地址必须以 http:// 或 https:// 开头".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let runtime_root = browser_runtime_root(&app)?;
        let worker_dir = runtime_root.join("workers").join("browser-worker");
        let script = worker_dir.join("bin").join("pick-element.mjs");
        if !script.exists() {
            return Err(format!("element picker not found: {}", script.display()));
        }
        let node = browser_worker_node(&runtime_root);
        let output = quiet_command(node)
            .arg(&script)
            .arg(&url)
            .current_dir(&worker_dir)
            .env(
                "DINGBANTONGSHI_BROWSER_CHANNEL",
                if cfg!(debug_assertions) {
                    "chromium"
                } else {
                    "msedge"
                },
            )
            .output()
            .map_err(|error| format!("failed to start element picker: {error}"))?;
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        if !output.status.success() {
            return Err(format!("元素选择未完成：{stdout}\n{stderr}"));
        }
        Ok(stdout)
    })
    .await
    .map_err(|error| format!("element picker task failed: {error}"))?
}

fn plugin_manager_paths(
    app: &tauri::AppHandle,
) -> Result<(PathBuf, PathBuf, PathBuf, PathBuf), String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;
    let registry = app_data.join("plugins").join("registry.json");
    let root = app_data.join("plugins");
    let runtime_root = browser_runtime_root(app)?;
    let script = runtime_root
        .join("workers")
        .join("browser-worker")
        .join("bin")
        .join("plugin-manager.mjs");
    let node = browser_worker_node(&runtime_root);
    Ok((node, script, registry, root))
}

fn run_plugin_manager_blocking(
    app: tauri::AppHandle,
    args: Vec<String>,
) -> Result<serde_json::Value, String> {
    if args.is_empty() {
        return Err("plugin manager command is required".to_string());
    }
    let (node, script, registry, root) = plugin_manager_paths(&app)?;
    if !script.exists() {
        return Err(format!("plugin manager not found: {}", script.display()));
    }
    fs::create_dir_all(&root).map_err(|error| format!("failed to create plugin dir: {error}"))?;
    let output = quiet_command(node)
        .arg(&script)
        .args(&args)
        .arg("--registry")
        .arg(&registry)
        .arg("--root")
        .arg(&root)
        .output()
        .map_err(|error| format!("failed to run plugin manager: {error}"))?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if detail.is_empty() {
            "plugin manager failed".to_string()
        } else {
            detail
        });
    }
    let text = String::from_utf8_lossy(&output.stdout);
    serde_json::from_str(text.trim())
        .map_err(|error| format!("invalid plugin manager output: {error}: {text}"))
}

#[tauri::command]
async fn pick_folder(title: Option<String>) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new();
        if let Some(title) = title {
            dialog = dialog.set_title(title);
        }
        Ok(dialog.pick_folder().map(|path| path.display().to_string()))
    })
    .await
    .map_err(|error| format!("folder picker task failed: {error}"))?
}

#[tauri::command]
async fn read_file_base64(path: String, max_bytes: Option<usize>) -> Result<String, String> {
    let limit = max_bytes.unwrap_or(10 * 1024 * 1024);
    let metadata = fs::metadata(&path).map_err(|error| format!("failed to read file: {error}"))?;
    if metadata.len() > limit as u64 {
        return Err(format!(
            "file is too large ({} bytes, limit {limit})",
            metadata.len()
        ));
    }
    let bytes = fs::read(&path).map_err(|error| format!("failed to read file: {error}"))?;
    Ok(STANDARD.encode(bytes))
}

#[tauri::command]
async fn pick_file(title: Option<String>) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new();
        if let Some(title) = title {
            dialog = dialog.set_title(title);
        }
        Ok(dialog.pick_file().map(|path| path.display().to_string()))
    })
    .await
    .map_err(|error| format!("file picker task failed: {error}"))?
}

#[tauri::command]
async fn pick_files(title: Option<String>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new();
        if let Some(title) = title {
            dialog = dialog.set_title(title);
        }
        Ok(dialog
            .pick_files()
            .unwrap_or_default()
            .into_iter()
            .map(|path| path.display().to_string())
            .collect())
    })
    .await
    .map_err(|error| format!("file picker task failed: {error}"))?
}

#[tauri::command]
async fn pick_save_path(
    default_name: Option<String>,
    title: Option<String>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new();
        if let Some(name) = default_name.filter(|name| !name.trim().is_empty()) {
            dialog = dialog.set_file_name(name);
        }
        if let Some(title) = title {
            dialog = dialog.set_title(title);
        }
        Ok(dialog.save_file().map(|path| path.display().to_string()))
    })
    .await
    .map_err(|error| format!("file save picker task failed: {error}"))?
}

#[tauri::command]
async fn plugin_list(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        run_plugin_manager_blocking(app, vec!["list".to_string()])
    })
    .await
    .map_err(|error| format!("plugin list task failed: {error}"))?
}

#[tauri::command]
async fn plugin_trust_key(
    app: tauri::AppHandle,
    key_id: String,
    public_key: String,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        run_plugin_manager_blocking(app, vec!["trust".to_string(), key_id, public_key])
    })
    .await
    .map_err(|error| format!("plugin trust task failed: {error}"))?
}

#[tauri::command]
async fn plugin_install(
    app: tauri::AppHandle,
    directory: String,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        run_plugin_manager_blocking(app, vec!["install".to_string(), directory])
    })
    .await
    .map_err(|error| format!("plugin install task failed: {error}"))?
}

fn find_plugin_package_dir(root: &Path) -> Option<PathBuf> {
    if root.join("plugin.manifest.json").is_file() {
        return Some(root.to_path_buf());
    }
    for entry in fs::read_dir(root).ok()? {
        let entry = entry.ok()?;
        let path = entry.path();
        if path.is_dir() && path.join("plugin.manifest.json").is_file() {
            return Some(path);
        }
    }
    None
}

#[tauri::command]
async fn plugin_install_from_marketplace(
    app: tauri::AppHandle,
    url: String,
    sha256: String,
    upgrade: Option<bool>,
    allow_permissions: Option<bool>,
) -> Result<serde_json::Value, String> {
    let parsed = reqwest::Url::parse(url.trim()).map_err(|error| format!("invalid plugin URL: {error}"))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("plugin URL must start with http:// or https://".to_string());
    }
    let expected_sha = sha256.trim();
    if expected_sha.len() != 64 || !expected_sha.chars().all(|character| character.is_ascii_hexdigit())
    {
        return Err("plugin package SHA-256 is invalid".to_string());
    }
    let response = reqwest::Client::new()
        .get(parsed)
        .timeout(Duration::from_secs(60))
        .send()
        .await
        .map_err(|error| format!("plugin download failed: {error}"))?;
    if !response.status().is_success() {
        return Err(format!("plugin download failed: HTTP {}", response.status()));
    }
    if response.content_length().unwrap_or(0) > 50 * 1024 * 1024 {
        return Err("plugin package is larger than 50MB".to_string());
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("failed to read plugin package: {error}"))?;
    if bytes.len() > 50 * 1024 * 1024 {
        return Err("plugin package is larger than 50MB".to_string());
    }
    let digest = ring::digest::digest(&ring::digest::SHA256, &bytes);
    let actual = digest
        .as_ref()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    if !actual.eq_ignore_ascii_case(sha256.trim()) {
        return Err(format!(
            "plugin package checksum mismatch: expected {}, got {actual}",
            sha256.trim()
        ));
    }

    let suffix = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let extract_root = std::env::temp_dir().join(format!("dingbantongshi-plugin-{suffix}"));
    fs::create_dir_all(&extract_root)
        .map_err(|error| format!("failed to create plugin temp dir: {error}"))?;
    let extract_result = (|| -> Result<PathBuf, String> {
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes.as_ref()))
            .map_err(|error| format!("plugin package is not a valid ZIP: {error}"))?;
        for index in 0..archive.len() {
            let mut entry = archive
                .by_index(index)
                .map_err(|error| format!("failed to read plugin package entry: {error}"))?;
            let Some(relative) = entry.enclosed_name() else {
                continue;
            };
            let target = extract_root.join(relative);
            if entry.is_dir() {
                fs::create_dir_all(&target)
                    .map_err(|error| format!("failed to create plugin folder: {error}"))?;
                continue;
            }
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)
                    .map_err(|error| format!("failed to create plugin folder: {error}"))?;
            }
            let mut output = fs::File::create(&target)
                .map_err(|error| format!("failed to write plugin file: {error}"))?;
            std::io::copy(&mut entry, &mut output)
                .map_err(|error| format!("failed to extract plugin file: {error}"))?;
        }
        find_plugin_package_dir(&extract_root)
            .ok_or_else(|| "plugin package does not contain plugin.manifest.json".to_string())
    })();
    let directory = match extract_result {
        Ok(directory) => directory,
        Err(error) => {
            let _ = fs::remove_dir_all(&extract_root);
            return Err(error);
        }
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        run_plugin_manager_blocking(
            app,
            vec![
                if upgrade.unwrap_or(false) {
                    "upgrade".to_string()
                } else {
                    "install".to_string()
                },
                directory.to_string_lossy().to_string(),
                if allow_permissions.unwrap_or(false) {
                    "true".to_string()
                } else {
                    "false".to_string()
                },
            ],
        )
    })
    .await
    .map_err(|error| format!("plugin install task failed: {error}"));
    let _ = fs::remove_dir_all(&extract_root);
    result?
}

#[tauri::command]
async fn plugin_upgrade(
    app: tauri::AppHandle,
    directory: String,
    allow_permissions: Option<bool>,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        run_plugin_manager_blocking(
            app,
            vec![
                "upgrade".to_string(),
                directory,
                if allow_permissions.unwrap_or(false) {
                    "true"
                } else {
                    "false"
                }
                .to_string(),
            ],
        )
    })
    .await
    .map_err(|error| format!("plugin upgrade task failed: {error}"))?
}

#[tauri::command]
async fn plugin_set_enabled(
    app: tauri::AppHandle,
    plugin_id: String,
    enabled: bool,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        run_plugin_manager_blocking(
            app,
            vec![
                "enable".to_string(),
                plugin_id,
                if enabled { "true" } else { "false" }.to_string(),
            ],
        )
    })
    .await
    .map_err(|error| format!("plugin enable task failed: {error}"))?
}

#[tauri::command]
async fn plugin_uninstall(
    app: tauri::AppHandle,
    plugin_id: String,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        run_plugin_manager_blocking(app, vec!["uninstall".to_string(), plugin_id])
    })
    .await
    .map_err(|error| format!("plugin uninstall task failed: {error}"))?
}

#[tauri::command]
async fn plugin_apply_revocations(
    app: tauri::AppHandle,
    revocations_json: String,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        run_plugin_manager_blocking(app, vec!["apply-revocations".to_string(), revocations_json])
    })
    .await
    .map_err(|error| format!("plugin revocation task failed: {error}"))?
}

#[tauri::command]
async fn plugin_actions(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        run_plugin_manager_blocking(app, vec!["actions".to_string()])
    })
    .await
    .map_err(|error| format!("plugin actions task failed: {error}"))?
}

#[tauri::command]
async fn connector_catalog(app: tauri::AppHandle) -> Result<Vec<serde_json::Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let app_data = app
            .path()
            .app_data_dir()
            .map_err(|error| format!("failed to resolve app data dir: {error}"))?;
        let connectors_dir = app_data.join("connectors");
        let mut catalog = Vec::new();
        let Ok(entries) = fs::read_dir(&connectors_dir) else {
            return Ok(catalog);
        };
        for entry in entries.flatten() {
            let manifest_path = entry.path().join("connector.manifest.json");
            let Ok(text) = fs::read_to_string(&manifest_path) else {
                continue;
            };
            let Ok(manifest) = serde_json::from_str::<serde_json::Value>(&text) else {
                continue;
            };
            let id = manifest.get("id").and_then(|value| value.as_str()).unwrap_or("");
            if id.is_empty() {
                continue;
            }
            let name = manifest
                .get("name")
                .and_then(|value| value.as_str())
                .unwrap_or(id);
            let operations = manifest
                .get("operations")
                .and_then(|value| value.as_array())
                .map(|operations| {
                    operations
                        .iter()
                        .filter(|operation| operation.get("deprecated").is_none())
                        .filter_map(|operation| {
                            let operation_id =
                                operation.get("id").and_then(|value| value.as_str())?;
                            Some(serde_json::json!({
                                "id": operation_id,
                                "method": operation
                                    .get("method")
                                    .and_then(|value| value.as_str())
                                    .unwrap_or(""),
                                "path": operation
                                    .get("path")
                                    .and_then(|value| value.as_str())
                                    .unwrap_or(""),
                            }))
                        })
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            catalog.push(serde_json::json!({
                "id": id,
                "name": name,
                "version": manifest
                    .get("version")
                    .and_then(|value| value.as_str())
                    .unwrap_or(""),
                "operations": operations,
            }));
        }
        catalog.sort_by(|left, right| {
            left.get("name")
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .cmp(
                    right
                        .get("name")
                        .and_then(|value| value.as_str())
                        .unwrap_or(""),
                )
        });
        Ok(catalog)
    })
    .await
    .map_err(|error| format!("connector catalog task failed: {error}"))?
}

#[tauri::command]
async fn connector_install(
    app: tauri::AppHandle,
    connector_json: String,
) -> Result<serde_json::Value, String> {
    let value: serde_json::Value = serde_json::from_str(&connector_json)
        .map_err(|error| format!("invalid connector JSON: {error}"))?;
    let manifest = value.get("manifest").unwrap_or(&value);
    if !manifest.is_object() {
        return Err("connector manifest must be an object".to_string());
    }
    let id = manifest
        .get("id")
        .and_then(|item| item.as_str())
        .unwrap_or("");
    if !id
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '-'))
        || id.is_empty()
        || id.len() > 80
    {
        return Err("connector id is invalid".to_string());
    }
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;
    let directory = app_data.join("connectors").join(id);
    fs::create_dir_all(&directory)
        .map_err(|error| format!("failed to create connector dir: {error}"))?;
    fs::write(
        directory.join("connector.manifest.json"),
        format!(
            "{}\n",
            serde_json::to_string_pretty(manifest)
                .map_err(|error| format!("failed to encode connector manifest: {error}"))?
        ),
    )
    .map_err(|error| format!("failed to write connector manifest: {error}"))?;
    if let Some(publisher) = value.get("publisher") {
        fs::write(
            directory.join("connector.publisher.json"),
            format!(
                "{}\n",
                serde_json::to_string_pretty(publisher)
                    .map_err(|error| format!("failed to encode connector signature: {error}"))?
            ),
        )
        .map_err(|error| format!("failed to write connector signature: {error}"))?;
    }
    Ok(serde_json::json!({ "id": id, "directory": directory }))
}

#[tauri::command]
fn connector_uninstall(app: tauri::AppHandle, connector_id: String) -> Result<serde_json::Value, String> {
    let id = connector_id.trim();
    if id.is_empty()
        || id.len() > 80
        || !id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '-'))
    {
        return Err("connector id is invalid".to_string());
    }
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;
    let directory = app_data.join("connectors").join(id);
    if directory.is_dir() {
        fs::remove_dir_all(&directory)
            .map_err(|error| format!("failed to remove connector: {error}"))?;
    }
    Ok(serde_json::json!({ "id": id, "uninstalled": true }))
}

#[tauri::command]
async fn run_workflow(
    app: tauri::AppHandle,
    workflow_json: String,
    workflow_library_json: Option<String>,
    initial_variables_json: Option<String>,
    pause_on_breakpoints: Option<bool>,
    debug_step_mode: Option<bool>,
    keep_browser_open: Option<bool>,
    client_run_id: Option<String>,
    browser_profile: Option<String>,
    browser_profile_config: Option<String>,
    mobile_device: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        run_workflow_json_blocking(
            app,
            workflow_json,
            workflow_library_json,
            initial_variables_json,
            pause_on_breakpoints,
            debug_step_mode,
            keep_browser_open,
            client_run_id,
            browser_profile,
            browser_profile_config,
            mobile_device,
        )
    })
    .await
    .map_err(|error| format!("workflow trial task failed: {error}"))?
}

#[tauri::command]
fn cancel_run(client_run_id: String) -> Result<bool, String> {
    let pid = active_runs()
        .pids
        .lock()
        .map_err(|_| "无法读取运行中的任务。".to_string())?
        .get(&client_run_id)
        .copied();
    let Some(pid) = pid else {
        return Ok(false);
    };
    let status = Command::new("taskkill")
        .args(["/PID", &pid.to_string(), "/T", "/F"])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|error| format!("无法停止任务进程：{error}"))?;
    if !status.success() {
        return Err(format!(
            "停止任务进程失败（退出码 {}）。",
            status.code().unwrap_or(-1)
        ));
    }
    Ok(true)
}

async fn download_update_inner(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let updater = app
        .updater()
        .map_err(|error| format!("failed to create updater: {error}"))?;
    let update = updater
        .check()
        .await
        .map_err(|error| format!("update check failed: {error}"))?;

    let Some(update) = update else {
        return Ok(None);
    };

    let version = update.version.clone();
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|error| format!("update download failed: {error}"))?;

    Ok(Some(format!("version={version} bytes={}", bytes.len())))
}

#[tauri::command]
async fn download_update(app: tauri::AppHandle) -> Result<Option<String>, String> {
    download_update_inner(app).await
}

#[tauri::command]
async fn download_and_install_update(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let updater = app
        .updater()
        .map_err(|error| format!("failed to create updater: {error}"))?;
    let Some(update) = updater
        .check()
        .await
        .map_err(|error| format!("update check failed: {error}"))?
    else {
        return Ok(None);
    };
    let version = update.version.clone();
    let progress_app = app.clone();
    let bytes = update
        .download(
            move |downloaded, total| {
                let _ = progress_app.emit(
                    "dingbantongshi-update-progress",
                    serde_json::json!({
                        "downloaded": downloaded,
                        "total": total,
                    }),
                );
            },
            || {},
        )
        .await
        .map_err(|error| format!("update download failed: {error}"))?;
    update
        .install(&bytes)
        .map_err(|error| format!("update install failed: {error}"))?;
    Ok(Some(version))
}

#[tauri::command]
fn simulate_panic() {
    if cfg!(debug_assertions) {
        panic!("simulated panic for M0-T07");
    }
}

fn install_panic_hook() {
    let previous = std::panic::take_hook();

    std::panic::set_hook(Box::new(move |info| {
        let message = info.to_string();
        let backtrace = Backtrace::force_capture().to_string();
        let report = serde_json::json!({
            "type": "rust-panic",
            "message": &message,
            "backtrace": &backtrace,
            "version": APP_VERSION.get().cloned().unwrap_or_default(),
            "timestamp": chrono::Utc::now().to_rfc3339(),
        });

        if let Some(dir) = CRASH_DIR.get() {
            let _ = fs::create_dir_all(dir);
            let filename = format!(
                "crash-{}.json",
                chrono::Utc::now().format("%Y%m%d-%H%M%S-%3f")
            );
            let path = dir.join(filename);
            let _ = fs::write(
                &path,
                serde_json::to_string_pretty(&report).unwrap_or_default(),
            );
            log::error!("rust panic report written: {}", path.display());
        }

        log::error!("rust panic: {message}");
        previous(info);
    }));
}

fn apply_global_hotkeys(
    app: &tauri::AppHandle,
    state: &GlobalHotkeyState,
    hotkeys: Vec<String>,
) -> Result<(), String> {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

    let manager = app.global_shortcut();
    manager
        .unregister_all()
        .map_err(|error| format!("failed to unregister previous hotkeys: {error}"))?;

    let mut registered = HashMap::new();
    let mut errors = Vec::new();
    for accelerator in hotkeys {
        let value = accelerator.trim();
        if value.is_empty() {
            continue;
        }
        match Shortcut::from_str(value) {
            Ok(shortcut) => match manager.register(shortcut) {
                Ok(()) => {
                    registered.insert(shortcut.id(), value.to_string());
                }
                Err(error) => errors.push(format!("{value}: {error}")),
            },
            Err(error) => errors.push(format!("{value}: {error}")),
        }
    }

    let mut current = state
        .0
        .lock()
        .map_err(|error| format!("hotkey state lock failed: {error}"))?;
    *current = registered;
    drop(current);

    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors.join("; "))
    }
}

#[tauri::command]
fn set_global_hotkeys(
    app: tauri::AppHandle,
    state: tauri::State<'_, GlobalHotkeyState>,
    hotkeys: Vec<String>,
) -> Result<(), String> {
    apply_global_hotkeys(&app, state.inner(), hotkeys)
}

fn human_confirmation_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?
        .join("human-confirmations");
    fs::create_dir_all(&directory)
        .map_err(|error| format!("failed to create human confirmation dir: {error}"))?;
    Ok(directory)
}

fn screenshot_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?
        .join("screenshots");
    fs::create_dir_all(&directory)
        .map_err(|error| format!("failed to create screenshot dir: {error}"))?;
    Ok(directory)
}

fn screenshot_file_path(directory: &Path, path: &str) -> Result<PathBuf, String> {
    let root = fs::canonicalize(directory)
        .map_err(|error| format!("failed to resolve screenshot dir: {error}"))?;
    let file =
        fs::canonicalize(path).map_err(|error| format!("failed to resolve screenshot: {error}"))?;
    if file.parent() != Some(root.as_path()) {
        return Err("screenshot path is outside the screenshot directory".to_string());
    }
    let is_png = file
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("png"));
    if !is_png {
        return Err("only PNG screenshots can be opened".to_string());
    }
    Ok(file)
}

fn valid_confirmation_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 200
        && id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_'))
}

#[tauri::command]
fn list_human_confirmations(
    app: tauri::AppHandle,
) -> Result<Vec<HumanConfirmationSummary>, String> {
    let directory = human_confirmation_dir(&app)?;
    let mut confirmations = Vec::new();
    let entries = fs::read_dir(&directory)
        .map_err(|error| format!("failed to read human confirmation dir: {error}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.ends_with(".request.json") {
            continue;
        }
        let Ok(text) = fs::read_to_string(&path) else {
            continue;
        };
        if let Ok(summary) = serde_json::from_str::<HumanConfirmationSummary>(&text) {
            if valid_confirmation_id(&summary.id) {
                confirmations.push(summary);
            }
        }
    }
    confirmations.sort_by(|left, right| left.created_at.cmp(&right.created_at));
    Ok(confirmations)
}

#[tauri::command]
fn answer_human_confirmation(
    app: tauri::AppHandle,
    id: String,
    approved: bool,
    value: Option<String>,
) -> Result<(), String> {
    if !valid_confirmation_id(&id) {
        return Err("invalid confirmation id".to_string());
    }
    let directory = human_confirmation_dir(&app)?;
    let request_path = directory.join(format!("{id}.request.json"));
    if !request_path.exists() {
        return Err("确认请求已过期，请重新运行任务。".to_string());
    }
    let mut response = serde_json::json!({
        "id": id,
        "approved": approved,
        "answeredAt": chrono::Utc::now().to_rfc3339(),
    });
    if let Some(value) = value {
        response["value"] = serde_json::Value::String(value);
    }
    fs::write(
        directory.join(format!("{id}.response.json")),
        serde_json::to_string_pretty(&response)
            .map_err(|error| format!("failed to encode confirmation: {error}"))?,
    )
    .map_err(|error| format!("failed to write confirmation: {error}"))?;
    log::info!("human confirmation answered: {id} approved={approved}");
    Ok(())
}

#[tauri::command]
fn human_confirmation_screenshot(
    app: tauri::AppHandle,
    id: String,
) -> Result<Option<String>, String> {
    if !valid_confirmation_id(&id) {
        return Err("invalid confirmation id".to_string());
    }
    let directory = human_confirmation_dir(&app)?;
    let request_path = directory.join(format!("{id}.request.json"));
    let text = fs::read_to_string(&request_path)
        .map_err(|error| format!("failed to read confirmation: {error}"))?;
    let summary: HumanConfirmationSummary = serde_json::from_str(&text)
        .map_err(|error| format!("failed to parse confirmation: {error}"))?;
    let Some(path) = summary.screenshot_path else {
        return Ok(None);
    };
    let path = PathBuf::from(path);
    if !path.is_file() {
        return Ok(None);
    }
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("png")
        .to_ascii_lowercase();
    let media = match extension.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        _ => "image/png",
    };
    let bytes = fs::read(&path).map_err(|error| format!("failed to read screenshot: {error}"))?;
    Ok(Some(format!(
        "data:{media};base64,{}",
        STANDARD.encode(bytes)
    )))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JavaAccessStatus {
    enabled: bool,
    properties_file: String,
    jab_switch: Option<String>,
    bridge_dll: Option<String>,
    java_home: Option<String>,
}

fn find_java_tool(name: &str) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(home) = std::env::var("JAVA_HOME") {
        candidates.push(PathBuf::from(home).join("bin").join(name));
    }
    for root in [
        r"C:\Program Files\Microsoft",
        r"C:\Program Files\Java",
        r"C:\Program Files\Eclipse Adoptium",
        r"C:\Program Files\Zulu",
    ] {
        let Ok(entries) = fs::read_dir(root) else {
            continue;
        };
        for entry in entries.flatten() {
            candidates.push(entry.path().join("bin").join(name));
        }
    }
    candidates.into_iter().find(|path| path.is_file())
}

fn java_access_status() -> JavaAccessStatus {
    let properties_file = std::env::var("USERPROFILE")
        .map(|home| PathBuf::from(home).join(".accessibility.properties"))
        .unwrap_or_else(|_| PathBuf::from(".accessibility.properties"));
    let enabled = fs::read_to_string(&properties_file)
        .map(|text| text.contains("assistive_technologies=com.sun.java.accessibility.AccessBridge"))
        .unwrap_or(false);
    let jab_switch = find_java_tool("jabswitch.exe");
    let bridge_dll = find_java_tool("windowsaccessbridge-64.dll");
    JavaAccessStatus {
        enabled,
        properties_file: properties_file.to_string_lossy().to_string(),
        jab_switch: jab_switch.map(|path| path.to_string_lossy().to_string()),
        bridge_dll: bridge_dll.map(|path| path.to_string_lossy().to_string()),
        java_home: std::env::var("JAVA_HOME").ok(),
    }
}

#[tauri::command]
fn get_java_access_status() -> JavaAccessStatus {
    java_access_status()
}

#[tauri::command]
fn enable_java_access_bridge() -> Result<JavaAccessStatus, String> {
    let jab_switch = find_java_tool("jabswitch.exe")
        .ok_or_else(|| "jabswitch.exe was not found; install a JDK with Java Access Bridge".to_string())?;
    let output = Command::new(&jab_switch)
        .arg("-enable")
        .output()
        .map_err(|error| format!("failed to run jabswitch: {error}"))?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if detail.is_empty() {
            "jabswitch failed".to_string()
        } else {
            detail
        });
    }
    Ok(java_access_status())
}

#[derive(Deserialize)]
struct AiUsageEntryFile {
    #[serde(default)]
    at: String,
    #[serde(default)]
    total_tokens: u64,
    #[serde(default)]
    cost: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AiUsageSummary {
    file: String,
    requests_today: u64,
    tokens_today: u64,
    cost_today: f64,
    requests_total: u64,
    tokens_total: u64,
    cost_total: f64,
}

#[tauri::command]
fn get_ai_usage() -> Result<AiUsageSummary, String> {
    let file = std::env::var("DINGBANTONGSHI_AI_USAGE_FILE")
        .ok()
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var("LOCALAPPDATA")
                .ok()
                .map(|base| PathBuf::from(base).join("DingBanTongShi").join("ai-usage.json"))
        })
        .unwrap_or_else(|| PathBuf::from("ai-usage.json"));
    let mut summary = AiUsageSummary {
        file: file.to_string_lossy().to_string(),
        requests_today: 0,
        tokens_today: 0,
        cost_today: 0.0,
        requests_total: 0,
        tokens_total: 0,
        cost_total: 0.0,
    };
    if !file.is_file() {
        return Ok(summary);
    }
    let text = fs::read_to_string(&file)
        .map_err(|error| format!("failed to read AI usage: {error}"))?;
    let entries: Vec<AiUsageEntryFile> =
        serde_json::from_str(&text).unwrap_or_else(|_| Vec::new());
    let today = chrono::Local::now().date_naive();
    for entry in entries {
        summary.requests_total += 1;
        summary.tokens_total += entry.total_tokens;
        summary.cost_total += entry.cost;
        let local_date = chrono::DateTime::parse_from_rfc3339(&entry.at)
            .ok()
            .map(|at| at.with_timezone(&chrono::Local).date_naive());
        if local_date == Some(today) {
            summary.requests_today += 1;
            summary.tokens_today += entry.total_tokens;
            summary.cost_today += entry.cost;
        }
    }
    summary.cost_today = (summary.cost_today * 1_000_000.0).round() / 1_000_000.0;
    summary.cost_total = (summary.cost_total * 1_000_000.0).round() / 1_000_000.0;
    Ok(summary)
}

#[tauri::command]
fn get_selector_health() -> Result<SelectorHealth, String> {
    let file = std::env::var("DINGBANTONGSHI_SELECTOR_STATS")
        .ok()
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var("LOCALAPPDATA")
                .ok()
                .map(|base| PathBuf::from(base).join("DingBanTongShi").join("selector-stats.json"))
        })
        .unwrap_or_else(|| PathBuf::from("selector-stats.json"));
    if !file.is_file() {
        return Ok(SelectorHealth {
            file: file.to_string_lossy().to_string(),
            exists: false,
            entries: Vec::new(),
        });
    }
    let text = fs::read_to_string(&file)
        .map_err(|error| format!("failed to read selector stats: {error}"))?;
    let value: serde_json::Value = serde_json::from_str(&text)
        .map_err(|error| format!("failed to parse selector stats: {error}"))?;
    let mut entries = Vec::new();
    if let Some(object) = value.as_object() {
        for (key, entry) in object {
            let Some((target, strategy)) = key.split_once('\u{0}') else {
                continue;
            };
            let success = entry.get("success").and_then(|item| item.as_u64()).unwrap_or(0);
            let failure = entry.get("failure").and_then(|item| item.as_u64()).unwrap_or(0);
            let last_success = entry
                .get("lastSuccess")
                .and_then(|item| item.as_u64())
                .unwrap_or(0);
            let attempts = success + failure;
            entries.push(SelectorStat {
                target: target.to_string(),
                strategy: strategy.to_string(),
                success,
                failure,
                last_success,
                success_rate: if attempts == 0 {
                    0.0
                } else {
                    success as f64 / attempts as f64
                },
            });
        }
    }
    entries.sort_by(|left, right| {
        right
            .failure
            .cmp(&left.failure)
            .then_with(|| left.success_rate.total_cmp(&right.success_rate))
    });
    Ok(SelectorHealth {
        file: file.to_string_lossy().to_string(),
        exists: true,
        entries,
    })
}

fn browser_profile_health_from_text(
    name: &str,
    file: PathBuf,
    text: &str,
) -> BrowserProfileHealth {
    let value: serde_json::Value = serde_json::from_str(text).unwrap_or(serde_json::Value::Null);
    let now = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|duration| duration.as_secs_f64())
        .unwrap_or(0.0);
    let cookies = value.get("cookies").and_then(|item| item.as_array());
    let cookie_count = cookies.map(|items| items.len() as u64).unwrap_or(0);
    let expired_count = cookies
        .map(|items| {
            items
                .iter()
                .filter(|cookie| {
                    cookie
                        .get("expires")
                        .and_then(|item| item.as_f64())
                        .map(|expires| expires > 0.0 && expires < now)
                        .unwrap_or(false)
                })
                .count() as u64
        })
        .unwrap_or(0);
    let origins = value
        .get("origins")
        .and_then(|item| item.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|origin| {
                    origin
                        .get("origin")
                        .and_then(|item| item.as_str())
                        .map(str::to_string)
                })
                .take(20)
                .collect()
        })
        .unwrap_or_default();
    let metadata = fs::metadata(&file).ok();
    BrowserProfileHealth {
        name: name.to_string(),
        file: file.to_string_lossy().to_string(),
        exists: true,
        size_bytes: metadata.as_ref().map(|item| item.len()).unwrap_or(0),
        last_modified: metadata
            .and_then(|item| item.modified().ok())
            .and_then(|time| time.duration_since(SystemTime::UNIX_EPOCH).ok())
            .map(|duration| duration.as_millis() as u64),
        cookies: cookie_count,
        expired_cookies: expired_count,
        origins,
    }
}

#[tauri::command]
fn browser_profile_health(
    app: tauri::AppHandle,
    profile: String,
) -> Result<BrowserProfileHealth, String> {
    let name = profile.trim();
    if name.is_empty() {
        return Err("browser profile name is required".to_string());
    }
    let digest = ring::digest::digest(&ring::digest::SHA256, name.as_bytes());
    let file_name = digest
        .as_ref()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?
        .join("browser-profiles");
    let file = directory.join(format!("{file_name}.json"));
    if !file.is_file() {
        return Ok(BrowserProfileHealth {
            name: name.to_string(),
            file: file.to_string_lossy().to_string(),
            exists: false,
            size_bytes: 0,
            last_modified: None,
            cookies: 0,
            expired_cookies: 0,
            origins: Vec::new(),
        });
    }
    let text = fs::read_to_string(&file)
        .map_err(|error| format!("failed to read browser profile: {error}"))?;
    Ok(browser_profile_health_from_text(name, file, &text))
}

#[tauri::command]
fn get_autostart(app: tauri::AppHandle) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;

    app.autolaunch()
        .is_enabled()
        .map_err(|error| format!("读取登录自启动状态失败：{error}"))
}

#[tauri::command]
fn set_autostart(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;

    let manager = app.autolaunch();
    if enabled {
        manager
            .enable()
            .map_err(|error| format!("开启登录自启动失败：{error}"))
    } else {
        manager
            .disable()
            .map_err(|error| format!("关闭登录自启动失败：{error}"))
    }
}

fn parse_mail_headers(raw: &[u8]) -> HashMap<String, String> {
    let Ok((parsed, _)) = mailparse::parse_headers(raw) else {
        return HashMap::new();
    };
    parsed
        .into_iter()
        .map(|header| (header.get_key().to_lowercase(), header.get_value()))
        .collect()
}

fn email_headers_match(headers: &HashMap<String, String>, spec: &EmailWatchSpec) -> bool {
    if let Some(expected) = spec.from_contains.as_deref() {
        let from = headers.get("from").map(String::as_str).unwrap_or("");
        if !from.to_lowercase().contains(&expected.to_lowercase()) {
            return false;
        }
    }
    if let Some(expected) = spec.subject_contains.as_deref() {
        let subject = headers.get("subject").map(String::as_str).unwrap_or("");
        if !subject.to_lowercase().contains(&expected.to_lowercase()) {
            return false;
        }
    }
    true
}

fn safe_attachment_name(value: &str) -> String {
    let name = value
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(value)
        .trim()
        .trim_start_matches('.');
    let cleaned: String = name
        .chars()
        .filter(|character| {
            !character.is_control()
                && !matches!(character, ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
        .take(120)
        .collect();
    if cleaned == "." || cleaned == ".." {
        String::new()
    } else {
        cleaned
    }
}

fn attachment_name_matches(name: &str, spec: &EmailWatchSpec) -> bool {
    if let Some(expected) = spec.attachment_contains.as_deref() {
        if !name.to_lowercase().contains(&expected.to_lowercase()) {
            return false;
        }
    }
    if let Some(expected) = spec.attachment_extension.as_deref() {
        let extension = expected.trim().trim_start_matches('.').to_lowercase();
        if !extension.is_empty() && !name.to_lowercase().ends_with(&format!(".{extension}")) {
            return false;
        }
    }
    true
}

fn email_has_attachment_filter(spec: &EmailWatchSpec) -> bool {
    [&spec.attachment_contains, &spec.attachment_extension]
        .into_iter()
        .any(|value| value.as_deref().is_some_and(|item| !item.trim().is_empty()))
}

fn collect_email_attachments(
    part: &mailparse::ParsedMail<'_>,
    spec: &EmailWatchSpec,
    uid: u32,
    output: &mut Vec<EmailAttachmentPayload>,
) {
    let disposition = part.get_content_disposition();
    let filename = disposition
        .params
        .get("filename")
        .or_else(|| part.ctype.params.get("name"))
        .map(String::as_str)
        .unwrap_or("")
        .trim();
    if !filename.is_empty() {
        let name = safe_attachment_name(filename);
        if !name.is_empty() && attachment_name_matches(&name, spec) {
            let data = part.get_body_raw().unwrap_or_default();
            let path = spec
                .attachment_dir
                .as_deref()
                .map(str::trim)
                .filter(|directory| !directory.is_empty())
                .and_then(|directory| {
                    let directory = PathBuf::from(directory);
                    fs::create_dir_all(&directory).ok()?;
                    let target = directory.join(format!("{uid}-{name}"));
                    fs::write(&target, &data).ok()?;
                    Some(target.to_string_lossy().to_string())
                });
            output.push(EmailAttachmentPayload {
                name,
                mime_type: part.ctype.mimetype.clone(),
                size: data.len() as u64,
                path,
            });
        }
    }
    for child in &part.subparts {
        collect_email_attachments(child, spec, uid, output);
    }
}

fn fetch_email_updates(
    app: &tauri::AppHandle,
    spec: &EmailWatchSpec,
    baseline: Option<u32>,
) -> Result<(u32, Vec<EmailTriggerPayload>), String> {
    let tls = native_tls::TlsConnector::builder()
        .build()
        .map_err(|error| format!("IMAP TLS setup failed: {error}"))?;
    let client = imap::connect((spec.host.as_str(), spec.port), spec.host.as_str(), &tls)
        .map_err(|error| format!("IMAP connect failed: {error}"))?;

    let password = match spec.secret_name.as_deref() {
        Some(name) if !name.trim().is_empty() => decrypt_vault_secret(app, name.trim())?,
        _ => spec.password.clone().unwrap_or_default(),
    };
    let mut session = client
        .login(&spec.username, &password)
        .map_err(|error| format!("IMAP login failed: {}", error.0))?;
    let result = (|| {
        session
            .select(&spec.mailbox)
            .map_err(|error| format!("IMAP select failed: {error}"))?;
        let uids = session
            .uid_search("ALL")
            .map_err(|error| format!("IMAP search failed: {error}"))?;
        let max_uid = uids.iter().copied().max().unwrap_or(0);
        let Some(last_uid) = baseline else {
            return Ok((max_uid, Vec::new()));
        };

        let mut emails = Vec::new();
        let requires_attachment = email_has_attachment_filter(spec);
        for uid in uids.into_iter().filter(|uid| *uid > last_uid) {
            let messages = session
                .uid_fetch(uid.to_string(), "(RFC822)")
                .map_err(|error| format!("IMAP fetch failed: {error}"))?;
            for message in messages.iter() {
                let Ok(parsed) = mailparse::parse_mail(message.body().unwrap_or(&[])) else {
                    continue;
                };
                let headers: HashMap<String, String> = parsed
                    .headers
                    .iter()
                    .map(|header| (header.get_key().to_lowercase(), header.get_value()))
                    .collect();
                if !email_headers_match(&headers, spec) {
                    continue;
                }
                let mut attachments = Vec::new();
                collect_email_attachments(&parsed, spec, uid, &mut attachments);
                if requires_attachment && attachments.is_empty() {
                    continue;
                }
                emails.push(EmailTriggerPayload {
                    watch_id: spec.id.clone(),
                    from: headers.get("from").cloned().unwrap_or_default(),
                    subject: headers.get("subject").cloned().unwrap_or_default(),
                    message_id: headers.get("message-id").cloned().unwrap_or_default(),
                    attachments,
                });
            }
        }
        Ok((max_uid, emails))
    })();
    let _ = session.logout();
    result
}

fn watch_emails(app: tauri::AppHandle, watches: Arc<Mutex<Vec<EmailWatchSpec>>>) {
    let mut baselines: HashMap<String, u32> = HashMap::new();
    let mut last_poll: HashMap<String, Instant> = HashMap::new();
    let mut reported_errors: HashSet<String> = HashSet::new();

    loop {
        let specs = watches
            .lock()
            .map(|items| items.clone())
            .unwrap_or_default();
        let active: HashSet<String> = specs.iter().map(|spec| spec.id.clone()).collect();
        baselines.retain(|id, _| active.contains(id));
        last_poll.retain(|id, _| active.contains(id));

        for spec in specs {
            let now = Instant::now();
            if last_poll
                .get(&spec.id)
                .is_some_and(|last| now.duration_since(*last) < Duration::from_secs(30))
            {
                continue;
            }
            last_poll.insert(spec.id.clone(), now);
            match fetch_email_updates(&app, &spec, baselines.get(&spec.id).copied()) {
                Ok((max_uid, emails)) => {
                    reported_errors.remove(&spec.id);
                    baselines.insert(spec.id.clone(), max_uid);
                    for payload in emails {
                        log::info!("email trigger: {} / {}", payload.from, payload.subject);
                        let _ = app.emit("dingbantongshi-email", payload);
                    }
                }
                Err(error) => {
                    log::warn!("email watch failed for {}: {error}", spec.username);
                    if reported_errors.insert(spec.id.clone()) {
                        let _ = app.emit(
                            "dingbantongshi-email-error",
                            EmailErrorPayload {
                                watch_id: spec.id.clone(),
                                message: error,
                            },
                        );
                    }
                }
            }
        }
        std::thread::sleep(Duration::from_secs(5));
    }
}

#[tauri::command]
fn set_email_watches(
    state: tauri::State<'_, EmailWatchState>,
    watches: Vec<EmailWatchSpec>,
) -> Result<(), String> {
    let mut current = state
        .watches
        .lock()
        .map_err(|error| format!("email watch state lock failed: {error}"))?;
    *current = watches;
    Ok(())
}

fn file_snapshot(path: &str) -> FileSnapshot {
    match fs::metadata(path) {
        Ok(metadata) => {
            let is_dir = metadata.is_dir();
            let mut entries = Vec::new();
            if is_dir {
                if let Ok(read_dir) = fs::read_dir(path) {
                    for entry in read_dir.flatten() {
                        if let Ok(entry_metadata) = entry.metadata() {
                            entries.push((
                                entry.file_name().to_string_lossy().to_string(),
                                entry_metadata.len(),
                                entry_metadata.modified().ok(),
                            ));
                        }
                    }
                }
                entries.sort_by(|left, right| left.0.cmp(&right.0));
            }
            FileSnapshot {
                exists: true,
                is_dir,
                len: metadata.len(),
                modified: metadata.modified().ok(),
                entries,
            }
        }
        Err(_) => FileSnapshot {
            exists: false,
            is_dir: false,
            len: 0,
            modified: None,
            entries: Vec::new(),
        },
    }
}

fn file_changes(old: &FileSnapshot, new: &FileSnapshot) -> Vec<&'static str> {
    if !old.exists && new.exists {
        return vec!["appeared"];
    }
    if old.exists && !new.exists {
        return vec!["deleted"];
    }
    if !old.exists || !new.exists {
        return Vec::new();
    }

    let mut changes = Vec::new();
    if old.is_dir && new.is_dir {
        let old_names = old
            .entries
            .iter()
            .map(|entry| &entry.0)
            .collect::<HashSet<_>>();
        let new_names = new
            .entries
            .iter()
            .map(|entry| &entry.0)
            .collect::<HashSet<_>>();
        if new_names.difference(&old_names).next().is_some() {
            changes.push("appeared");
        }
        if old_names.difference(&new_names).next().is_some() {
            changes.push("deleted");
        }
        if changes.is_empty() && old.entries != new.entries {
            changes.push("changed");
        }
    } else if old.len != new.len || old.modified != new.modified {
        changes.push("changed");
    }
    changes
}

fn watch_files(app: tauri::AppHandle, watches: Arc<Mutex<Vec<FileWatchSpec>>>) {
    let mut snapshots: HashMap<String, FileSnapshot> = HashMap::new();
    loop {
        let specs = watches
            .lock()
            .map(|items| items.clone())
            .unwrap_or_default();
        let mut by_path: HashMap<String, Vec<FileWatchSpec>> = HashMap::new();
        for spec in specs {
            if spec.path.trim().is_empty() {
                continue;
            }
            by_path.entry(spec.path.clone()).or_default().push(spec);
        }

        let mut seen = HashSet::new();
        for (path, path_specs) in &by_path {
            let key = path.to_lowercase();
            seen.insert(key.clone());
            let snapshot = file_snapshot(path);
            if let Some(previous) = snapshots.get(&key) {
                for event in file_changes(previous, &snapshot) {
                    if !path_specs.iter().any(|spec| spec.event == event) {
                        continue;
                    }
                    log::info!("file trigger: {event} {path}");
                    let _ = app.emit(
                        "dingbantongshi-file",
                        FileTriggerPayload {
                            path: path.clone(),
                            event: event.to_string(),
                        },
                    );
                }
            }
            snapshots.insert(key, snapshot);
        }
        snapshots.retain(|key, _| seen.contains(key));
        std::thread::sleep(Duration::from_millis(750));
    }
}

#[tauri::command]
fn set_file_watches(
    state: tauri::State<'_, FileWatchState>,
    watches: Vec<FileWatchSpec>,
) -> Result<(), String> {
    let mut current = state
        .watches
        .lock()
        .map_err(|error| format!("file watch state lock failed: {error}"))?;
    *current = watches;
    Ok(())
}

fn webhook_matches(spec: &WebhookSpec, method: &str, path: &str, token: Option<&str>) -> bool {
    if !spec.method.eq_ignore_ascii_case(method) || spec.path != path {
        return false;
    }
    match spec.secret.as_deref() {
        None => true,
        Some(secret) => token == Some(secret),
    }
}

fn handle_webhook_request(
    app: tauri::AppHandle,
    request: tiny_http::Request,
    specs: &[WebhookSpec],
    port: u16,
) {
    use tiny_http::{Response, StatusCode};

    let url = request.url().to_string();
    let path = url.split('?').next().unwrap_or("/").to_string();
    let method = request.method().as_str().to_uppercase();
    let token = request
        .headers()
        .iter()
        .find(|header| header.field.equiv("X-DingBanTongShi-Token"))
        .map(|header| header.value.as_str().to_string());

    let path_specs = specs.iter().filter(|spec| spec.path == path).count();
    if path_specs == 0 {
        let _ =
            request.respond(Response::from_string("not found").with_status_code(StatusCode(404)));
        return;
    }
    let method_specs = specs
        .iter()
        .filter(|spec| spec.path == path && spec.method.eq_ignore_ascii_case(&method))
        .count();
    if method_specs == 0 {
        let _ = request
            .respond(Response::from_string("method not allowed").with_status_code(StatusCode(405)));
        return;
    }
    let authorized = specs
        .iter()
        .any(|spec| webhook_matches(spec, &method, &path, token.as_deref()));
    if !authorized {
        let _ = request
            .respond(Response::from_string("unauthorized").with_status_code(StatusCode(401)));
        return;
    }

    log::info!("webhook trigger: {method} {path} on port {port}");
    let _ = app.emit(
        "dingbantongshi-webhook",
        WebhookTriggerPayload { port, path, method },
    );
    let _ =
        request.respond(Response::from_string("{\"ok\":true}").with_status_code(StatusCode(202)));
}

fn start_webhook_server(
    app: tauri::AppHandle,
    port: u16,
    specs: Vec<WebhookSpec>,
) -> Result<WebhookHandle, String> {
    let server = tiny_http::Server::http(format!("127.0.0.1:{port}"))
        .map_err(|error| format!("failed to listen on 127.0.0.1:{port}: {error}"))?;
    let server = Arc::new(server);
    let stop = Arc::new(AtomicBool::new(false));
    let thread_stop = stop.clone();
    let thread_server = server.clone();
    let thread_app = app.clone();
    let specs = Arc::new(specs);
    let thread = std::thread::spawn(move || {
        while !thread_stop.load(Ordering::Relaxed) {
            match thread_server.recv_timeout(Duration::from_millis(500)) {
                Ok(Some(request)) => {
                    handle_webhook_request(thread_app.clone(), request, &specs, port)
                }
                Ok(None) => {}
                Err(error) => {
                    log::warn!("webhook server error on port {port}: {error}");
                    break;
                }
            }
        }
    });
    Ok(WebhookHandle {
        stop,
        thread: Some(thread),
    })
}

fn apply_webhooks(
    app: &tauri::AppHandle,
    state: &WebhookState,
    webhooks: Vec<WebhookSpec>,
) -> Result<(), String> {
    let old = {
        let mut current = state
            .0
            .lock()
            .map_err(|error| format!("webhook state lock failed: {error}"))?;
        std::mem::take(&mut *current)
    };
    for (_, handle) in old {
        handle.stop();
    }

    let mut by_port: HashMap<u16, Vec<WebhookSpec>> = HashMap::new();
    for spec in webhooks {
        if spec.port == 0 {
            continue;
        }
        by_port.entry(spec.port).or_default().push(spec);
    }

    let mut started: HashMap<u16, WebhookHandle> = HashMap::new();
    for (port, specs) in by_port {
        match start_webhook_server(app.clone(), port, specs) {
            Ok(handle) => {
                started.insert(port, handle);
            }
            Err(error) => {
                for (_, handle) in started {
                    handle.stop();
                }
                return Err(error);
            }
        }
    }

    let mut current = state
        .0
        .lock()
        .map_err(|error| format!("webhook state lock failed: {error}"))?;
    *current = started;
    Ok(())
}

#[tauri::command]
fn set_webhooks(
    app: tauri::AppHandle,
    state: tauri::State<'_, WebhookState>,
    webhooks: Vec<WebhookSpec>,
) -> Result<(), String> {
    apply_webhooks(&app, state.inner(), webhooks)
}

pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets([
                    Target::new(TargetKind::Stdout),
                    Target::new(TargetKind::LogDir {
                        file_name: Some("dingbantongshi".to_string()),
                    }),
                ])
                .max_file_size(5 * 1024 * 1024)
                .rotation_strategy(RotationStrategy::KeepOne)
                .level(log::LevelFilter::Info)
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state != tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        return;
                    }
                    let accelerator = app.try_state::<GlobalHotkeyState>().and_then(|state| {
                        state
                            .0
                            .lock()
                            .ok()
                            .and_then(|items| items.get(&shortcut.id()).cloned())
                    });
                    if let Some(accelerator) = accelerator {
                        log::info!("global hotkey pressed: {accelerator}");
                        let _ = app.emit("dingbantongshi-hotkey", accelerator);
                    }
                })
                .build(),
        )
        .manage(GlobalHotkeyState::default())
        .manage(FileWatchState::default())
        .manage(WebhookState::default())
        .manage(EmailWatchState::default())
        .manage(BrowserRecordingState::default())
        .manage(DesktopRecordingState::default())
        .setup(|app| {
            let version = app.package_info().version.to_string();
            let _ = APP_VERSION.set(version);

            let dir = app.path().app_data_dir()?.join("crashes");
            fs::create_dir_all(&dir)?;
            let _ = CRASH_DIR.set(dir);

            install_panic_hook();
            log::info!("DingBanTongShi Desktop started");

            let watches = app.state::<FileWatchState>().watches.clone();
            let watch_app = app.handle().clone();
            std::thread::spawn(move || watch_files(watch_app, watches));

            let email_watches = app.state::<EmailWatchState>().watches.clone();
            let email_app = app.handle().clone();
            std::thread::spawn(move || watch_emails(email_app, email_watches));

            if let Ok(directory) = human_confirmation_dir(app.handle()) {
                if let Ok(entries) = fs::read_dir(&directory) {
                    for entry in entries.flatten() {
                        let name = entry.file_name().to_string_lossy().to_string();
                        if name.ends_with(".request.json") || name.ends_with(".response.json") {
                            let _ = fs::remove_file(entry.path());
                        }
                    }
                }
            }

            #[cfg(debug_assertions)]
            if std::env::var("DINGBANTONGSHI_M0_PANIC").is_ok_and(|value| value == "1") {
                panic!("simulated panic for M0-T07");
            }

            #[cfg(debug_assertions)]
            if std::env::var("DINGBANTONGSHI_M0_BROWSER_SMOKE").is_ok_and(|value| value == "1") {
                match run_browser_smoke() {
                    Ok(result) => log::info!("browser smoke ok: {result}"),
                    Err(error) => log::error!("browser smoke failed: {error}"),
                }
            }

            #[cfg(debug_assertions)]
            if std::env::var("DINGBANTONGSHI_M0_DESKTOP_SMOKE").is_ok_and(|value| value == "1") {
                std::thread::spawn(|| match run_desktop_smoke_blocking() {
                    Ok(result) => log::info!("desktop smoke ok: {result}"),
                    Err(error) => log::error!("desktop smoke failed: {error}"),
                });
            }

            #[cfg(debug_assertions)]
            if std::env::var("DINGBANTONGSHI_M0_UPDATE_CHECK").is_ok_and(|value| value == "1") {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    match check_update(handle).await {
                        Ok(Some(version)) => log::info!("update available: {version}"),
                        Ok(None) => log::info!("no update available"),
                        Err(error) => log::error!("update check failed: {error}"),
                    }
                });
            }

            #[cfg(debug_assertions)]
            if std::env::var("DINGBANTONGSHI_M0_UPDATE_DOWNLOAD").is_ok_and(|value| value == "1") {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    match download_update(handle).await {
                        Ok(Some(result)) => log::info!("update download ok: {result}"),
                        Ok(None) => log::info!("no update to download"),
                        Err(error) => log::error!("update download failed: {error}"),
                    }
                });
            }

            #[cfg(debug_assertions)]
            if std::env::var("DINGBANTONGSHI_M1_HOTKEY_SMOKE").is_ok_and(|value| value == "1") {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(12));
                    let state = handle.state::<GlobalHotkeyState>();
                    match apply_global_hotkeys(
                        &handle,
                        state.inner(),
                        vec!["Ctrl+Alt+F12".to_string()],
                    ) {
                        Ok(()) => log::info!("global hotkey smoke registered: Ctrl+Alt+F12"),
                        Err(error) => {
                            log::error!("global hotkey smoke registration failed: {error}")
                        }
                    }
                });
            }

            #[cfg(debug_assertions)]
            if std::env::var("DINGBANTONGSHI_M1_TRIGGER_SMOKE").is_ok_and(|value| value == "1") {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(12));
                    let path = std::env::temp_dir().join("dingbantongshi-trigger-smoke.txt");
                    let _ = fs::remove_file(&path);
                    if let Ok(mut watches) = handle.state::<FileWatchState>().watches.lock() {
                        *watches = vec![FileWatchSpec {
                            path: path.to_string_lossy().to_string(),
                            event: "appeared".to_string(),
                        }];
                    }
                    let webhook_result = apply_webhooks(
                        &handle,
                        handle.state::<WebhookState>().inner(),
                        vec![WebhookSpec {
                            port: 8799,
                            path: "/dingbantongshi".to_string(),
                            method: "POST".to_string(),
                            secret: None,
                        }],
                    );
                    log::info!(
                        "trigger smoke ready: file={} webhook={webhook_result:?}",
                        path.display()
                    );
                });
            }

            #[cfg(debug_assertions)]
            if std::env::var("DINGBANTONGSHI_M1_RUN_DEMO").is_ok_and(|value| value == "1") {
                let handle = app.handle().clone();
                std::thread::spawn(move || match run_workflow_demo_blocking(handle) {
                    Ok(result) => log::info!("workflow demo ok: {result}"),
                    Err(error) => log::error!("workflow demo failed: {error}"),
                });
            }

            if std::env::var("DINGBANTONGSHI_M7_RUN_DEMO").is_ok_and(|value| value == "1") {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    let result = handle
                        .path()
                        .resource_dir()
                        .map_err(|error| format!("resource dir: {error}"))
                        .and_then(|dir| {
                            let path = dir
                                .join("runtime")
                                .join("workers")
                                .join("browser-worker")
                                .join("examples")
                                .join("demo-workflow.json");
                            fs::read_to_string(&path)
                                .map_err(|error| format!("read {}: {error}", path.display()))
                        })
                        .and_then(|text| {
                            run_workflow_json_blocking(
                                handle, text, None, None, None, None, None, None, None, None, None,
                            )
                        });
                    match result {
                        Ok(result) => log::info!("M7 packaged workflow demo ok: {result}"),
                        Err(error) => log::error!("M7 packaged workflow demo failed: {error}"),
                    }
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            write_crash_report,
            list_crash_reports,
            start_browser_recording,
            stop_browser_recording,
            cancel_browser_recording,
            start_desktop_recording,
            stop_desktop_recording,
            cancel_desktop_recording,
            verify_license,
            open_json_file,
            save_json_file,
            save_csv_file,
            save_base64_file,
            write_diagnostic,
            cleanup_local_artifacts,
            open_directory,
            open_screenshot,
            read_screenshot,
            save_flow_image,
            capture_screen,
            mobile_record_start,
            mobile_record_status,
            mobile_record_stop,
            mobile_list_devices,
            mobile_list_apps,
            mobile_app_catalog,
            desktop_list_apps,
            desktop_app_icons,
            mobile_connect_device,
            mobile_disconnect_device,
            mobile_pick_apk,
            mobile_install_apk,
            mobile_device_health,
            mobile_capture_nodes,
            mobile_capture_screenshot,
            mobile_launch_app,
            desktop_launch_app,
            list_desktop_windows,
            list_desktop_controls,
            capture_desktop_control,
            pick_desktop_control,
            pick_browser_element,
            log_message,
            list_credentials,
            save_credential,
            delete_credential,
            test_credential,
            run_browser_smoke,
            run_desktop_smoke,
            run_workflow_demo,
            inspect_excel,
            run_workflow,
            pick_folder,
            pick_file,
            read_file_base64,
            pick_files,
            pick_save_path,
            plugin_list,
            plugin_trust_key,
            plugin_install,
            plugin_install_from_marketplace,
            plugin_upgrade,
            plugin_set_enabled,
            plugin_uninstall,
            plugin_apply_revocations,
            plugin_actions,
            connector_catalog,
            connector_install,
            connector_uninstall,
            cancel_run,
            set_global_hotkeys,
            set_file_watches,
            set_webhooks,
            set_email_watches,
            get_autostart,
            set_autostart,
            list_human_confirmations,
            human_confirmation_screenshot,
            get_selector_health,
            get_ai_usage,
            get_java_access_status,
            enable_java_access_bridge,
            browser_profile_health,
            answer_human_confirmation,
            check_update,
            download_update,
            download_and_install_update,
            simulate_panic,
            ai_settings::get_ai_settings,
            ai_settings::save_ai_settings,
            ai_settings::test_ai_settings,
            ai_settings::explain_run_failure,
            ai_settings::generate_workflow_steps,
            ai_settings::generate_workflow_with_ai,
            failure_alert::send_failure_alert,
            unattended_service::unattended_service_status,
            unattended_service::unattended_service_write_config,
            unattended_service::unattended_service_agent_status,
            unattended_service::unattended_service_cancel_run,
            unattended_service::unattended_service_live_screenshot,
            unattended_service::unattended_service_send_input,
            unattended_service::unattended_service_read_clipboard,
            unattended_service::unattended_service_schedule_state,
            unattended_service::unattended_service_runs,
            unattended_service::unattended_service_logs,
            unattended_service::unattended_service_screenshot,
            unattended_service::unattended_service_install,
            unattended_service::unattended_service_uninstall
        ])
        .run(tauri::generate_context!())
        .expect("error while running DingBanTongShi");
}

#[cfg(test)]
mod tests {
    use super::{
        attachment_name_matches, browser_profile_health_from_text, collect_email_attachments,
        crash_summary, dpapi_protect, dpapi_unprotect, email_headers_match, file_changes,
        file_snapshot, find_plugin_package_dir, parse_mail_headers, parse_progress_line,
        parse_touch_device, safe_attachment_name, safe_export_stem, screenshot_file_path,
        valid_confirmation_id, verify_license, webhook_matches, EmailWatchSpec, WebhookSpec,
    };
    use std::fs;
    use std::str::FromStr;
    use std::time::{SystemTime, UNIX_EPOCH};
    use tauri_plugin_global_shortcut::Shortcut;

    #[test]
    fn parses_touch_device_from_getevent() {
        let props = concat!(
            "add device 1: /dev/input/event1\n",
            "  name: \"keyboard\"\n",
            "add device 3: /dev/input/event5\n",
            "  name: \"touch\"\n",
            "    ABS (0003): 0035  : value 0, min 0, max 65535, fuzz 0, flat 0\n",
            "                0036  : value 0, min 0, max 65535, fuzz 0, flat 0\n",
        );

        assert_eq!(
            parse_touch_device(props).as_deref(),
            Some("/dev/input/event5")
        );
        assert_eq!(parse_touch_device("no devices"), None);
    }

    #[test]
    fn validates_failure_screenshot_paths() {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let directory = std::env::temp_dir().join(format!("dingbantongshi-screenshots-{suffix}"));
        let outside = std::env::temp_dir().join(format!("dingbantongshi-outside-{suffix}.png"));
        fs::create_dir_all(&directory).expect("create screenshot dir");
        let screenshot = directory.join("step-n1.png");
        let text = directory.join("step-n1.txt");
        fs::write(&screenshot, b"png").expect("write screenshot");
        fs::write(&text, b"text").expect("write text");
        fs::write(&outside, b"png").expect("write outside file");

        assert_eq!(
            screenshot_file_path(&directory, screenshot.to_string_lossy().as_ref())
                .expect("valid screenshot"),
            fs::canonicalize(&screenshot).expect("canonical screenshot")
        );
        assert!(screenshot_file_path(&directory, text.to_string_lossy().as_ref()).is_err());
        assert!(screenshot_file_path(&directory, outside.to_string_lossy().as_ref()).is_err());

        let _ = fs::remove_dir_all(&directory);
        let _ = fs::remove_file(&outside);
    }

    #[test]
    fn detects_file_watch_events() {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let directory = std::env::temp_dir().join(format!("dingbantongshi-file-watch-{suffix}"));
        let file = directory.join("order.txt");
        fs::create_dir_all(&directory).expect("create temp dir");

        let missing = file_snapshot(file.to_string_lossy().as_ref());
        fs::write(&file, "first").expect("write file");
        let appeared = file_snapshot(file.to_string_lossy().as_ref());
        assert!(file_changes(&missing, &appeared).contains(&"appeared"));

        fs::write(&file, "second-value").expect("rewrite file");
        let changed = file_snapshot(file.to_string_lossy().as_ref());
        assert!(file_changes(&appeared, &changed).contains(&"changed"));

        fs::remove_file(&file).expect("remove file");
        let deleted = file_snapshot(file.to_string_lossy().as_ref());
        assert!(file_changes(&changed, &deleted).contains(&"deleted"));

        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn matches_webhook_path_method_and_token() {
        let spec = WebhookSpec {
            port: 8789,
            path: "/dingbantongshi/orders".to_string(),
            method: "POST".to_string(),
            secret: Some("token".to_string()),
        };

        assert!(webhook_matches(
            &spec,
            "post",
            "/dingbantongshi/orders",
            Some("token")
        ));
        assert!(!webhook_matches(
            &spec,
            "POST",
            "/dingbantongshi/orders",
            Some("wrong")
        ));
        assert!(!webhook_matches(
            &spec,
            "GET",
            "/dingbantongshi/orders",
            Some("token")
        ));
        assert!(!webhook_matches(&spec, "POST", "/other", Some("token")));
    }

    #[test]
    fn parses_and_filters_email_headers() {
        let raw = b"From: Orders <orders@example.com>\r\nSubject: =?UTF-8?B?5paw6K6i5Y2V?=\r\nX-Test: 1\r\n\r\nbody";
        let headers = parse_mail_headers(raw);
        assert_eq!(
            headers.get("from").map(String::as_str),
            Some("Orders <orders@example.com>")
        );
        assert_eq!(headers.get("subject").map(String::as_str), Some("新订单"));

        let spec = EmailWatchSpec {
            id: "watch".to_string(),
            host: "imap.example.com".to_string(),
            port: 993,
            username: "ops@example.com".to_string(),
            password: Some("secret".to_string()),
            secret_name: None,
            mailbox: "INBOX".to_string(),
            from_contains: Some("orders@".to_string()),
            subject_contains: Some("新订单".to_string()),
            attachment_contains: None,
            attachment_extension: None,
            attachment_dir: None,
        };
        assert!(email_headers_match(&headers, &spec));

        let mut rejected = spec.clone();
        rejected.subject_contains = Some("invoice".to_string());
        assert!(!email_headers_match(&headers, &rejected));
    }

    #[test]
    fn extracts_and_filters_email_attachments() {
        assert_eq!(safe_attachment_name("..\\..\\orders.xlsx"), "orders.xlsx");
        assert_eq!(safe_attachment_name(".hidden"), "hidden");
        assert_eq!(safe_attachment_name("bad:name?.pdf"), "badname.pdf");

        let spec = EmailWatchSpec {
            id: "watch".to_string(),
            host: "imap.example.com".to_string(),
            port: 993,
            username: "ops@example.com".to_string(),
            password: None,
            secret_name: None,
            mailbox: "INBOX".to_string(),
            from_contains: None,
            subject_contains: None,
            attachment_contains: Some("orders".to_string()),
            attachment_extension: Some(".xlsx".to_string()),
            attachment_dir: None,
        };
        assert!(attachment_name_matches("orders-2026.XLSX", &spec));
        assert!(!attachment_name_matches("invoice-2026.xlsx", &spec));
        assert!(!attachment_name_matches("orders-2026.pdf", &spec));

        let raw = concat!(
            "From: Orders <orders@example.com>\r\n",
            "Subject: 新订单附件\r\n",
            "Content-Type: multipart/mixed; boundary=\"b\"\r\n",
            "\r\n",
            "--b\r\n",
            "Content-Type: text/plain\r\n",
            "\r\n",
            "hello\r\n",
            "--b\r\n",
            "Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet; name=\"orders.xlsx\"\r\n",
            "Content-Disposition: attachment; filename=\"orders.xlsx\"\r\n",
            "Content-Transfer-Encoding: base64\r\n",
            "\r\n",
            "UEsDBAoAAAAAAA==\r\n",
            "--b--\r\n",
        );
        let parsed = mailparse::parse_mail(raw.as_bytes()).expect("parse mail");
        let mut attachments = Vec::new();
        collect_email_attachments(&parsed, &spec, 42, &mut attachments);
        assert_eq!(attachments.len(), 1);
        assert_eq!(attachments[0].name, "orders.xlsx");
        assert_eq!(attachments[0].mime_type, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        assert!(attachments[0].size > 0);
        assert!(attachments[0].path.is_none());
    }

    #[test]
    fn validates_human_confirmation_ids() {
        assert!(valid_confirmation_id("run-123-1"));
        assert!(valid_confirmation_id("abc_DEF-9"));
        assert!(!valid_confirmation_id(""));
        assert!(!valid_confirmation_id("../escape"));
        assert!(!valid_confirmation_id("bad/id"));
        assert!(!valid_confirmation_id("bad id"));
    }

    #[test]
    fn parses_global_hotkey_accelerators() {
        assert!(Shortcut::from_str("Ctrl+Alt+F1").is_ok());
        assert!(Shortcut::from_str("Ctrl+Shift+A").is_ok());
        assert!(Shortcut::from_str("Alt+PageUp").is_ok());
        assert!(Shortcut::from_str("F1").is_ok());
        assert!(Shortcut::from_str("Ctrl+Alt+NotAKey").is_err());
    }

    #[test]
    fn verifies_node_ed25519_license_token() {
        let public_key = "4Ii7rj8dBy2fplBFQ85+ovd/J41g5jTQD3qIdsPZ8Ig=";
        let token = "eyJsaWNlbnNlSWQiOiJ0ZXN0IiwidGVuYW50SWQiOiJ0MSJ9.0Kiq0dGZnlKjXLZa8vQALh2MmV6_pKujY0Kd_WWWKOwQp2aCdsIrWm18pyNs5__P4VG-WLfbc_3Mnh9S0rifBw";

        assert_eq!(
            verify_license(token.to_string(), public_key.to_string()),
            Ok(true)
        );

        let (payload, signature) = token.split_once('.').expect("token parts");
        let tampered = format!("{payload}.A{}", &signature[1..]);
        assert_eq!(verify_license(tampered, public_key.to_string()), Ok(false));
    }

    #[test]
    fn rejects_malformed_license_tokens() {
        assert!(verify_license("not-a-token".to_string(), "bad".to_string()).is_err());
    }

    #[test]
    fn summarizes_crash_reports_without_business_payload() {
        let frontend = serde_json::json!({
            "type": "frontend",
            "source": "react-error-boundary",
            "message": "private business text",
            "stack": "private stack",
            "version": "1.0.0-rc.1",
            "timestamp": "2026-12-07T10:00:00Z",
            "errorCode": "WEBVIEW_ERROR"
        });
        let summary = crash_summary("crash-1".to_string(), &frontend);
        assert_eq!(summary.id, "crash-1");
        assert_eq!(summary.source, "react-error-boundary");
        assert_eq!(summary.version, "1.0.0-rc.1");
        assert_eq!(summary.error_code.as_deref(), Some("WEBVIEW_ERROR"));

        let panic = serde_json::json!({
            "type": "rust-panic",
            "message": "private panic text",
            "version": "1.0.0-rc.1",
            "timestamp": "2026-12-07T11:00:00Z"
        });
        let summary = crash_summary("crash-2".to_string(), &panic);
        assert_eq!(summary.source, "rust-panic");
        assert_eq!(summary.error_code, None);
    }

    #[test]
    fn dpapi_round_trip_keeps_secret() {
        let secret = b"dingbantongshi-test-secret";
        let encrypted = dpapi_protect(secret).expect("encrypt");
        let decrypted = dpapi_unprotect(&encrypted).expect("decrypt");
        assert_eq!(decrypted, secret);
    }

    #[test]
    fn dpapi_rejects_tampered_ciphertext() {
        let mut encrypted = dpapi_protect(b"dingbantongshi-test-secret").expect("encrypt");
        let last = encrypted.len() - 1;
        encrypted[last] ^= 0xFF;
        assert!(dpapi_unprotect(&encrypted).is_err());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn captures_the_screen_as_png() {
        let capture = super::capture_screen_inner().expect("capture screen");
        assert!(capture.width > 0);
        assert!(capture.height > 0);
        assert!(capture.data_url.starts_with("data:image/png;base64,"));
        assert!(capture.data_url.len() > 1000);
    }

    #[test]
    fn parses_workflow_progress_lines() {
        let event = parse_progress_line(
            r#"DINGBANTONGSHI_PROGRESS {"type":"step-start","workflowId":"wf","nodeId":"n1","status":"running"}"#,
        )
        .expect("progress event");
        assert_eq!(event["type"], "step-start");
        assert_eq!(event["nodeId"], "n1");
        assert!(parse_progress_line(r#"{"level":"info"}"#).is_none());
        assert!(parse_progress_line("DINGBANTONGSHI_PROGRESS not-json").is_none());
    }

    #[test]
    fn finds_plugin_package_root_inside_zip_layout() {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let root = std::env::temp_dir().join(format!("dingbantongshi-plugin-layout-{suffix}"));
        let nested = root.join("sample-plugin");
        fs::create_dir_all(&nested).expect("create plugin dir");
        fs::write(nested.join("plugin.manifest.json"), b"{}").expect("write manifest");

        assert_eq!(find_plugin_package_dir(&root).as_deref(), Some(nested.as_path()));
        fs::write(root.join("plugin.manifest.json"), b"{}").expect("write root manifest");
        assert_eq!(find_plugin_package_dir(&root).as_deref(), Some(root.as_path()));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn sanitizes_flow_export_file_names() {
        assert_eq!(safe_export_stem("orders-flow_2026"), "orders-flow_2026");
        assert_eq!(safe_export_stem("../../evil-flow"), "evil-flow");
        assert_eq!(safe_export_stem("流程"), "dingbantongshi-flow");
        assert!(!safe_export_stem("a/b\\c:d").contains(['/', '\\', ':']));
    }

    #[test]
    fn inspects_browser_profile_session_health() {
        let text = r#"{
            "cookies": [
                {"name": "expired", "expires": 1},
                {"name": "session", "expires": -1},
                {"name": "valid", "expires": 4102444800}
            ],
            "origins": [
                {"origin": "https://shop.example.com", "localStorage": []},
                {"origin": "https://work.example.com", "localStorage": []}
            ]
        }"#;
        let health = browser_profile_health_from_text(
            "店铺 A",
            std::path::PathBuf::from("profile.json"),
            text,
        );
        assert_eq!(health.name, "店铺 A");
        assert_eq!(health.cookies, 3);
        assert_eq!(health.expired_cookies, 1);
        assert_eq!(
            health.origins,
            vec![
                "https://shop.example.com".to_string(),
                "https://work.example.com".to_string()
            ]
        );
        assert!(!health.exists || health.size_bytes == 0);
    }
}
