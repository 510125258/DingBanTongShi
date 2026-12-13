use std::fs;
use std::path::PathBuf;
use std::ptr;

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use serde::Serialize;
use tauri::AppHandle;

use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, ERROR_CANCELLED, ERROR_SERVICE_DOES_NOT_EXIST,
};
use windows_sys::Win32::System::Services::{
    CloseServiceHandle, OpenSCManagerW, OpenServiceW, QueryServiceStatus, SC_MANAGER_CONNECT,
    SERVICE_PAUSED, SERVICE_PAUSE_PENDING, SERVICE_QUERY_STATUS, SERVICE_RUNNING,
    SERVICE_START_PENDING, SERVICE_STATUS, SERVICE_STATUS_CURRENT_STATE, SERVICE_STOPPED,
    SERVICE_STOP_PENDING,
};
use windows_sys::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject};
use windows_sys::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
use windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE;

const SERVICE_NAME: &str = "DingBanTongShiUnattended";
const SERVICE_EXE: &str = "dingbantongshi-unattended-service.exe";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnattendedServiceStatus {
    installed: bool,
    running: bool,
    state: String,
    service_path: String,
    config_path: String,
    session_path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnattendedServicePaths {
    config_path: String,
    session_path: String,
    runs_path: String,
}

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

fn path_text(path: &std::path::Path) -> String {
    let text = path.to_string_lossy().to_string();
    text.strip_prefix("\\\\?\\").unwrap_or(&text).to_string()
}

fn config_dir() -> Result<PathBuf, String> {
    let base = std::env::var_os("LOCALAPPDATA")
        .or_else(|| std::env::var_os("APPDATA"))
        .ok_or_else(|| "无法定位当前用户的应用数据目录。".to_string())?;
    Ok(PathBuf::from(base).join("DingBanTongShi").join("unattended"))
}

fn ensure_config_dir() -> Result<PathBuf, String> {
    let dir = config_dir()?;
    fs::create_dir_all(&dir).map_err(|error| format!("无法创建服务配置目录：{error}"))?;
    Ok(dir)
}

fn service_exe_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(crate::browser_runtime_root(app)?
        .join("service")
        .join(SERVICE_EXE))
}

fn state_name(state: SERVICE_STATUS_CURRENT_STATE) -> &'static str {
    if state == SERVICE_RUNNING {
        "running"
    } else if state == SERVICE_STOPPED {
        "stopped"
    } else if state == SERVICE_START_PENDING {
        "startPending"
    } else if state == SERVICE_STOP_PENDING {
        "stopPending"
    } else if state == SERVICE_PAUSE_PENDING {
        "pausePending"
    } else if state == SERVICE_PAUSED {
        "paused"
    } else {
        "unknown"
    }
}

#[tauri::command]
pub fn unattended_service_status(app: AppHandle) -> Result<UnattendedServiceStatus, String> {
    let service_path = service_exe_path(&app)?;
    let dir = config_dir()?;
    let name = wide(SERVICE_NAME);
    let mut installed = false;
    let mut running = false;
    let mut state = "notInstalled".to_string();

    unsafe {
        let manager = OpenSCManagerW(ptr::null(), ptr::null(), SC_MANAGER_CONNECT);
        if !manager.is_null() {
            let service = OpenServiceW(manager, name.as_ptr(), SERVICE_QUERY_STATUS);
            if !service.is_null() {
                installed = true;
                let mut status: SERVICE_STATUS = std::mem::zeroed();
                if QueryServiceStatus(service, &mut status) != 0 {
                    state = state_name(status.dwCurrentState).to_string();
                    running = status.dwCurrentState == SERVICE_RUNNING;
                }
                CloseServiceHandle(service);
            } else if GetLastError() != ERROR_SERVICE_DOES_NOT_EXIST {
                // Treat unexpected query errors as not installed; the UI reports paths.
            }
            CloseServiceHandle(manager);
        }
    }

    Ok(UnattendedServiceStatus {
        installed,
        running,
        state,
        service_path: path_text(&service_path),
        config_path: path_text(&dir.join("config.json")),
        session_path: path_text(&dir.join("session.json")),
    })
}

#[tauri::command]
pub fn unattended_service_write_config(
    app: AppHandle,
    config_json: String,
    session_json: String,
) -> Result<UnattendedServicePaths, String> {
    let mut config: serde_json::Value = serde_json::from_str(&config_json)
        .map_err(|error| format!("服务配置不是有效 JSON：{error}"))?;
    if let Some(ai) = crate::ai_settings::runtime_config(&app)? {
        if let Some(object) = config.as_object_mut() {
            object.insert("ai".to_string(), ai);
        }
    }
    let session: serde_json::Value = serde_json::from_str(&session_json)
        .map_err(|error| format!("云端会话不是有效 JSON：{error}"))?;
    let dir = ensure_config_dir()?;
    let config_path = dir.join("config.json");
    let session_path = dir.join("session.json");
    write_json(&config_path, &config)?;
    write_json(&session_path, &session)?;
    Ok(UnattendedServicePaths {
        config_path: path_text(&config_path),
        session_path: path_text(&session_path),
        runs_path: path_text(&dir.join("runs.jsonl")),
    })
}

fn write_json(path: &PathBuf, value: &serde_json::Value) -> Result<(), String> {
    let text =
        serde_json::to_string_pretty(value).map_err(|error| format!("无法序列化配置：{error}"))?;
    let temporary = path.with_extension("json.tmp");
    fs::write(&temporary, text).map_err(|error| format!("无法写入配置：{error}"))?;
    fs::rename(&temporary, path).map_err(|error| format!("无法替换配置：{error}"))
}

#[tauri::command]
pub fn unattended_service_agent_status() -> Result<Option<serde_json::Value>, String> {
    let path = config_dir()?.join("status.json");
    if !path.exists() {
        return Ok(None);
    }
    let text = fs::read_to_string(&path).map_err(|error| format!("无法读取服务状态：{error}"))?;
    let value: serde_json::Value =
        serde_json::from_str(&text).map_err(|error| format!("服务状态不是有效 JSON：{error}"))?;
    Ok(Some(value))
}

#[tauri::command]
pub fn unattended_service_runs(limit: Option<usize>) -> Result<Vec<serde_json::Value>, String> {
    let path = config_dir()?.join("runs.jsonl");
    if !path.exists() {
        return Ok(Vec::new());
    }
    let text =
        fs::read_to_string(&path).map_err(|error| format!("无法读取服务运行记录：{error}"))?;
    let count = limit.unwrap_or(20).clamp(1, 100);
    let mut runs = text
        .lines()
        .filter(|line| !line.trim().is_empty())
        .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
        .collect::<Vec<_>>();
    if runs.len() > count {
        runs = runs.split_off(runs.len() - count);
    }
    runs.reverse();
    Ok(runs)
}

fn run_elevated(app: &AppHandle, parameters: &str) -> Result<(), String> {
    let exe = service_exe_path(app)?;
    if !exe.exists() {
        return Err(format!(
            "未找到无人值守服务组件：{}。请重新构建运行时。",
            exe.display()
        ));
    }
    let verb = wide("runas");
    let file = wide(&path_text(&exe));
    let params = wide(parameters);
    let directory = wide(&exe.parent().map(path_text).unwrap_or_default());
    let mut info: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
    info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
    info.fMask = SEE_MASK_NOCLOSEPROCESS;
    info.lpVerb = verb.as_ptr();
    info.lpFile = file.as_ptr();
    info.lpParameters = params.as_ptr();
    info.lpDirectory = directory.as_ptr();
    info.nShow = SW_HIDE;

    let launched = unsafe { ShellExecuteExW(&mut info) };
    if launched == 0 {
        let code = unsafe { GetLastError() };
        if code == ERROR_CANCELLED {
            return Err("已取消管理员授权，服务未变更。".to_string());
        }
        return Err(format!("无法启动服务安装程序（错误 {code}）。"));
    }
    if info.hProcess.is_null() {
        return Ok(());
    }
    unsafe {
        WaitForSingleObject(info.hProcess, u32::MAX);
        let mut exit_code = 1u32;
        GetExitCodeProcess(info.hProcess, &mut exit_code);
        CloseHandle(info.hProcess);
        if exit_code != 0 {
            return Err(format!(
                "服务操作失败（退出码 {exit_code}）。请确认已允许管理员授权，并查看 ProgramData\\DingBanTongShi\\unattended\\service.log。"
            ));
        }
    }
    Ok(())
}

#[tauri::command]
pub fn unattended_service_install(app: AppHandle) -> Result<(), String> {
    run_elevated(&app, "--install")
}

#[tauri::command]
pub fn unattended_service_uninstall(app: AppHandle) -> Result<(), String> {
    run_elevated(&app, "--uninstall")
}

#[tauri::command]
pub fn unattended_service_cancel_run(
    item_id: Option<String>,
    run_id: Option<String>,
) -> Result<(), String> {
    if item_id.is_none() && run_id.is_none() {
        return Err("缺少要停止的队列项或运行 ID。".to_string());
    }
    let dir = ensure_config_dir()?;
    let path = dir.join("cancel.json");
    let temporary = dir.join("cancel.json.tmp");
    let payload = serde_json::json!({
        "itemId": item_id,
        "runId": run_id,
        "requestedAt": chrono::Utc::now().to_rfc3339(),
    });
    fs::write(
        &temporary,
        serde_json::to_string(&payload).map_err(|error| error.to_string())?,
    )
    .map_err(|error| format!("无法写入服务停止请求：{error}"))?;
    let _ = fs::remove_file(&path);
    fs::rename(&temporary, &path).map_err(|error| {
        let _ = fs::remove_file(&temporary);
        format!("无法提交服务停止请求：{error}")
    })
}

fn validate_remote_point(x: Option<f64>, y: Option<f64>) -> Result<(), String> {
    match (x, y) {
        (Some(x), Some(y))
            if x.is_finite()
                && y.is_finite()
                && (0.0..=100_000.0).contains(&x)
                && (0.0..=100_000.0).contains(&y) =>
        {
            Ok(())
        }
        _ => Err("远程操作缺少有效坐标。".to_string()),
    }
}

fn validate_remote_input(
    action: &str,
    x: Option<f64>,
    y: Option<f64>,
    x2: Option<f64>,
    y2: Option<f64>,
    delta: Option<i64>,
    keys: Option<&str>,
    text: Option<&str>,
) -> Result<(), String> {
    match action {
        "click" | "doubleClick" | "rightClick" => validate_remote_point(x, y),
        "scroll" => {
            validate_remote_point(x, y)?;
            match delta {
                Some(value) if value != 0 && (-20..=20).contains(&value) => Ok(()),
                _ => Err("远程滚动幅度无效。".to_string()),
            }
        }
        "drag" => {
            validate_remote_point(x, y)?;
            validate_remote_point(x2, y2)
        }
        "keys" => {
            if keys.unwrap_or("").trim().is_empty() {
                Err("远程按键内容为空。".to_string())
            } else {
                Ok(())
            }
        }
        "clipboardSet" => match text {
            Some(value) if !value.is_empty() && value.len() <= 1_000_000 => Ok(()),
            _ => Err("远程剪贴板内容为空或过大。".to_string()),
        },
        "clipboardGet" => Ok(()),
        _ => Err("不支持的远程输入动作。".to_string()),
    }
}

#[tauri::command]
pub fn unattended_service_send_input(
    action: String,
    x: Option<f64>,
    y: Option<f64>,
    x2: Option<f64>,
    y2: Option<f64>,
    delta: Option<i64>,
    keys: Option<String>,
    text: Option<String>,
) -> Result<(), String> {
    let action = action.trim();
    validate_remote_input(
        action,
        x,
        y,
        x2,
        y2,
        delta,
        keys.as_deref(),
        text.as_deref(),
    )?;
    let dir = ensure_config_dir()?;
    let path = dir.join("control.json");
    let temporary = dir.join("control.json.tmp");
    let payload = serde_json::json!({
        "action": action,
        "x": x,
        "y": y,
        "x2": x2,
        "y2": y2,
        "delta": delta,
        "keys": keys,
        "text": text,
        "requestedAt": chrono::Utc::now().to_rfc3339(),
    });
    fs::write(
        &temporary,
        serde_json::to_string(&payload).map_err(|error| error.to_string())?,
    )
    .map_err(|error| format!("无法写入远程输入请求：{error}"))?;
    let _ = fs::remove_file(&path);
    fs::rename(&temporary, &path).map_err(|error| {
        let _ = fs::remove_file(&temporary);
        format!("无法提交远程输入请求：{error}")
    })
}

#[tauri::command]
pub fn unattended_service_read_clipboard() -> Result<Option<serde_json::Value>, String> {
    let path = config_dir()?.join("clipboard.json");
    if !path.exists() {
        return Ok(None);
    }
    let metadata = fs::metadata(&path).map_err(|error| format!("无法读取远端剪贴板：{error}"))?;
    if metadata.len() > 2 * 1024 * 1024 {
        return Err("远端剪贴板内容超过 2MB。".to_string());
    }
    let text = fs::read_to_string(&path).map_err(|error| format!("无法读取远端剪贴板：{error}"))?;
    let value: serde_json::Value =
        serde_json::from_str(&text).map_err(|error| format!("远端剪贴板不是有效 JSON：{error}"))?;
    Ok(Some(value))
}

#[tauri::command]
pub fn unattended_service_live_screenshot() -> Result<Option<String>, String> {
    let path = config_dir()?.join("live.png");
    if !path.exists() {
        return Ok(None);
    }
    let bytes = fs::read(&path).map_err(|error| format!("无法读取服务实时画面：{error}"))?;
    if bytes.len() > 15 * 1024 * 1024 {
        return Err("服务实时画面超过 15MB。".to_string());
    }
    Ok(Some(format!(
        "data:image/png;base64,{}",
        BASE64_STANDARD.encode(bytes)
    )))
}

#[tauri::command]
pub fn unattended_service_schedule_state() -> Result<serde_json::Value, String> {
    let path = config_dir()?.join("schedules.json");
    if !path.exists() {
        return Ok(serde_json::json!({}));
    }
    let text =
        fs::read_to_string(&path).map_err(|error| format!("无法读取服务运行计划状态：{error}"))?;
    serde_json::from_str(&text).map_err(|error| format!("服务运行计划状态不是有效 JSON：{error}"))
}

#[tauri::command]
pub fn unattended_service_logs(
    kind: Option<String>,
    limit: Option<usize>,
) -> Result<String, String> {
    let path = match kind.as_deref().unwrap_or("agent") {
        "service" => {
            let base = std::env::var_os("ProgramData")
                .map(std::path::PathBuf::from)
                .unwrap_or_else(|| std::path::PathBuf::from(r"C:\ProgramData"));
            base.join("DingBanTongShi")
                .join("unattended")
                .join("service.log")
        }
        _ => config_dir()?.join("agent.log"),
    };
    let rotated = std::path::PathBuf::from(format!("{}.1", path.display()));
    let count = limit.unwrap_or(200).clamp(20, 2000);
    let mut lines: Vec<String> = Vec::new();
    for candidate in [rotated, path] {
        if !candidate.exists() {
            continue;
        }
        let text = fs::read_to_string(&candidate)
            .map_err(|error| format!("无法读取日志 {}：{error}", candidate.display()))?;
        lines.extend(text.lines().map(str::to_string));
    }
    let start = lines.len().saturating_sub(count);
    Ok(lines[start..].join("\n"))
}

#[tauri::command]
pub fn unattended_service_screenshot(path: String) -> Result<String, String> {
    let directory = config_dir()?.join("screenshots");
    let directory =
        fs::canonicalize(&directory).map_err(|error| format!("无法读取服务截图目录：{error}"))?;
    let file = fs::canonicalize(&path).map_err(|error| format!("无法读取服务截图：{error}"))?;
    if !file.starts_with(&directory) {
        return Err("服务截图路径不在运行目录内。".to_string());
    }
    let bytes = fs::read(&file).map_err(|error| format!("无法读取服务截图：{error}"))?;
    if bytes.len() > 15 * 1024 * 1024 {
        return Err("服务截图超过 15MB。".to_string());
    }
    Ok(format!(
        "data:image/png;base64,{}",
        BASE64_STANDARD.encode(bytes)
    ))
}

#[cfg(test)]
mod tests {
    use super::validate_remote_input;

    #[test]
    fn validates_remote_input_actions() {
        assert!(validate_remote_input(
            "click",
            Some(10.0),
            Some(20.0),
            None,
            None,
            None,
            None,
            None
        )
        .is_ok());
        assert!(
            validate_remote_input("keys", None, None, None, None, None, Some("ctrl+s"), None)
                .is_ok()
        );
        assert!(validate_remote_input(
            "scroll",
            Some(10.0),
            Some(20.0),
            None,
            None,
            Some(-3),
            None,
            None
        )
        .is_ok());
        assert!(validate_remote_input(
            "drag",
            Some(10.0),
            Some(20.0),
            Some(30.0),
            Some(40.0),
            None,
            None,
            None
        )
        .is_ok());
        assert!(validate_remote_input(
            "clipboardSet",
            None,
            None,
            None,
            None,
            None,
            None,
            Some("hello")
        )
        .is_ok());
        assert!(
            validate_remote_input("clipboardGet", None, None, None, None, None, None, None).is_ok()
        );
    }

    #[test]
    fn rejects_invalid_remote_input() {
        assert!(
            validate_remote_input("unknown", None, None, None, None, None, None, None).is_err()
        );
        assert!(validate_remote_input(
            "click",
            Some(f64::NAN),
            Some(20.0),
            None,
            None,
            None,
            None,
            None
        )
        .is_err());
        assert!(validate_remote_input(
            "scroll",
            Some(10.0),
            Some(20.0),
            None,
            None,
            Some(0),
            None,
            None
        )
        .is_err());
        assert!(validate_remote_input(
            "scroll",
            Some(10.0),
            Some(20.0),
            None,
            None,
            Some(21),
            None,
            None
        )
        .is_err());
        assert!(validate_remote_input(
            "drag",
            Some(10.0),
            Some(20.0),
            None,
            None,
            None,
            None,
            None
        )
        .is_err());
        assert!(
            validate_remote_input("keys", None, None, None, None, None, Some("  "), None).is_err()
        );
        assert!(
            validate_remote_input("clipboardSet", None, None, None, None, None, None, None)
                .is_err()
        );
        assert!(validate_remote_input(
            "clipboardSet",
            None,
            None,
            None,
            None,
            None,
            None,
            Some("")
        )
        .is_err());
    }
}
