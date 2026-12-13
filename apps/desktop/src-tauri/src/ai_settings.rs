use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::process::Stdio;

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const DEFAULT_TEMPERATURE: f64 = 0.2;
const DEFAULT_MAX_TOKENS: u32 = 2048;
const DEFAULT_TIMEOUT_SECONDS: u32 = 60;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct AiSettingsFile {
    #[serde(default)]
    enabled: bool,
    #[serde(default)]
    base_url: String,
    #[serde(default)]
    model: String,
    #[serde(default = "default_temperature")]
    temperature: f64,
    #[serde(default = "default_max_tokens")]
    max_tokens: u32,
    #[serde(default = "default_timeout_seconds")]
    timeout_seconds: u32,
    #[serde(default)]
    api_key: Option<String>,
    #[serde(default)]
    fallback_base_url: String,
    #[serde(default)]
    fallback_model: String,
    #[serde(default)]
    fallback_api_key: Option<String>,
    #[serde(default = "default_true")]
    privacy_redaction: bool,
    #[serde(default)]
    auto_repair: bool,
    #[serde(default)]
    input_price_per_1k: f64,
    #[serde(default)]
    output_price_per_1k: f64,
    #[serde(default)]
    daily_request_limit: u32,
}

fn default_temperature() -> f64 {
    DEFAULT_TEMPERATURE
}

fn default_max_tokens() -> u32 {
    DEFAULT_MAX_TOKENS
}

fn default_timeout_seconds() -> u32 {
    DEFAULT_TIMEOUT_SECONDS
}

impl Default for AiSettingsFile {
    fn default() -> Self {
        Self {
            enabled: false,
            base_url: String::new(),
            model: String::new(),
            temperature: DEFAULT_TEMPERATURE,
            max_tokens: DEFAULT_MAX_TOKENS,
            timeout_seconds: DEFAULT_TIMEOUT_SECONDS,
            api_key: None,
            fallback_base_url: String::new(),
            fallback_model: String::new(),
            fallback_api_key: None,
            privacy_redaction: true,
            auto_repair: false,
            input_price_per_1k: 0.0,
            output_price_per_1k: 0.0,
            daily_request_limit: 0,
        }
    }
}

fn default_true() -> bool {
    true
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSettingsInput {
    enabled: bool,
    base_url: String,
    model: String,
    temperature: Option<f64>,
    max_tokens: Option<u32>,
    timeout_seconds: Option<u32>,
    api_key: Option<String>,
    clear_api_key: Option<bool>,
    fallback_base_url: Option<String>,
    fallback_model: Option<String>,
    fallback_api_key: Option<String>,
    clear_fallback_api_key: Option<bool>,
    privacy_redaction: Option<bool>,
    auto_repair: Option<bool>,
    input_price_per_1k: Option<f64>,
    output_price_per_1k: Option<f64>,
    daily_request_limit: Option<u32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSettingsView {
    enabled: bool,
    base_url: String,
    model: String,
    temperature: f64,
    max_tokens: u32,
    timeout_seconds: u32,
    has_api_key: bool,
    fallback_base_url: String,
    fallback_model: String,
    has_fallback_api_key: bool,
    privacy_redaction: bool,
    auto_repair: bool,
    input_price_per_1k: f64,
    output_price_per_1k: f64,
    daily_request_limit: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProbeResult {
    ok: bool,
    text: Option<String>,
    model: Option<String>,
    latency_ms: Option<u64>,
    error: Option<String>,
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;
    fs::create_dir_all(&dir).map_err(|error| format!("failed to create app data dir: {error}"))?;
    Ok(dir.join("ai.json"))
}

fn load(app: &AppHandle) -> Result<AiSettingsFile, String> {
    let path = settings_path(app)?;
    if !path.exists() {
        return Ok(AiSettingsFile::default());
    }
    let text = fs::read_to_string(&path).map_err(|error| format!("无法读取 AI 配置：{error}"))?;
    serde_json::from_str(&text).map_err(|error| format!("AI 配置格式有误：{error}"))
}

fn save(app: &AppHandle, settings: &AiSettingsFile) -> Result<(), String> {
    let path = settings_path(app)?;
    let text = serde_json::to_string_pretty(settings)
        .map_err(|error| format!("无法序列化 AI 配置：{error}"))?;
    fs::write(&path, text).map_err(|error| format!("无法写入 AI 配置：{error}"))
}

fn view(settings: &AiSettingsFile) -> AiSettingsView {
    AiSettingsView {
        enabled: settings.enabled,
        base_url: settings.base_url.clone(),
        model: settings.model.clone(),
        temperature: settings.temperature,
        max_tokens: settings.max_tokens,
        timeout_seconds: settings.timeout_seconds,
        has_api_key: settings.api_key.is_some(),
        fallback_base_url: settings.fallback_base_url.clone(),
        fallback_model: settings.fallback_model.clone(),
        has_fallback_api_key: settings.fallback_api_key.is_some(),
        privacy_redaction: settings.privacy_redaction,
        auto_repair: settings.auto_repair,
        input_price_per_1k: settings.input_price_per_1k,
        output_price_per_1k: settings.output_price_per_1k,
        daily_request_limit: settings.daily_request_limit,
    }
}

fn decrypt_key(settings: &AiSettingsFile) -> Result<Option<String>, String> {
    let Some(encoded) = settings.api_key.as_deref() else {
        return Ok(None);
    };
    let encrypted = STANDARD
        .decode(encoded)
        .map_err(|error| format!("AI 密钥数据无效：{error}"))?;
    let plain = crate::dpapi_unprotect(&encrypted)?;
    String::from_utf8(plain)
        .map(Some)
        .map_err(|error| format!("AI 密钥不是有效文本：{error}"))
}

fn decrypt_fallback_key(settings: &AiSettingsFile) -> Result<Option<String>, String> {
    let Some(encoded) = settings.fallback_api_key.as_deref() else {
        return Ok(None);
    };
    let encrypted = STANDARD
        .decode(encoded)
        .map_err(|error| format!("AI 备用密钥数据无效：{error}"))?;
    let plain = crate::dpapi_unprotect(&encrypted)?;
    String::from_utf8(plain)
        .map(Some)
        .map_err(|error| format!("AI 备用密钥不是有效文本：{error}"))
}

/// Returns the runtime AI configuration including the decrypted API key.
pub(crate) fn runtime_config(app: &AppHandle) -> Result<Option<serde_json::Value>, String> {
    let settings = load(app)?;
    if !settings.enabled || settings.base_url.trim().is_empty() || settings.model.trim().is_empty()
    {
        return Ok(None);
    }
    let api_key = decrypt_key(&settings)?.unwrap_or_default();
    let fallback_api_key = decrypt_fallback_key(&settings)?.unwrap_or_default();
    let fallback = if settings.fallback_base_url.trim().is_empty()
        || settings.fallback_model.trim().is_empty()
    {
        serde_json::Value::Null
    } else {
        serde_json::json!({
            "baseUrl": settings.fallback_base_url.trim(),
            "model": settings.fallback_model.trim(),
            "apiKey": fallback_api_key,
        })
    };
    Ok(Some(serde_json::json!({
        "enabled": true,
        "baseUrl": settings.base_url.trim(),
        "model": settings.model.trim(),
        "apiKey": api_key,
        "temperature": settings.temperature,
        "maxTokens": settings.max_tokens,
        "timeoutSeconds": settings.timeout_seconds,
        "privacyRedaction": settings.privacy_redaction,
        "autoRepair": settings.auto_repair,
        "pricing": {
            "inputPer1k": settings.input_price_per_1k,
            "outputPer1k": settings.output_price_per_1k,
        },
        "dailyRequestLimit": settings.daily_request_limit,
        "fallback": fallback,
    })))
}

#[tauri::command]
pub fn get_ai_settings(app: AppHandle) -> Result<AiSettingsView, String> {
    Ok(view(&load(&app)?))
}

#[tauri::command]
pub fn save_ai_settings(
    app: AppHandle,
    settings: AiSettingsInput,
) -> Result<AiSettingsView, String> {
    let mut next = load(&app)?;
    next.enabled = settings.enabled;
    next.base_url = settings.base_url.trim().to_string();
    next.model = settings.model.trim().to_string();
    next.temperature = settings
        .temperature
        .unwrap_or(DEFAULT_TEMPERATURE)
        .clamp(0.0, 2.0);
    next.max_tokens = settings
        .max_tokens
        .unwrap_or(DEFAULT_MAX_TOKENS)
        .clamp(1, 32_000);
    next.timeout_seconds = settings
        .timeout_seconds
        .unwrap_or(DEFAULT_TIMEOUT_SECONDS)
        .clamp(5, 600);
    next.auto_repair = settings.auto_repair.unwrap_or(next.auto_repair);
    next.fallback_base_url = settings
        .fallback_base_url
        .unwrap_or(next.fallback_base_url)
        .trim()
        .to_string();
    next.fallback_model = settings
        .fallback_model
        .unwrap_or(next.fallback_model)
        .trim()
        .to_string();
    next.privacy_redaction = settings.privacy_redaction.unwrap_or(next.privacy_redaction);
    next.input_price_per_1k = settings
        .input_price_per_1k
        .unwrap_or(next.input_price_per_1k)
        .clamp(0.0, 10_000.0);
    next.output_price_per_1k = settings
        .output_price_per_1k
        .unwrap_or(next.output_price_per_1k)
        .clamp(0.0, 10_000.0);
    next.daily_request_limit = settings
        .daily_request_limit
        .unwrap_or(next.daily_request_limit)
        .min(100_000);

    if next.enabled {
        if next.base_url.is_empty() {
            return Err("启用 AI 前请填写服务地址，例如 https://api.deepseek.com/v1".to_string());
        }
        if !next.base_url.starts_with("http://") && !next.base_url.starts_with("https://") {
            return Err("AI 服务地址必须以 http:// 或 https:// 开头。".to_string());
        }
        if next.model.is_empty() {
            return Err("启用 AI 前请填写模型名称。".to_string());
        }
    }

    if settings.clear_api_key.unwrap_or(false) {
        next.api_key = None;
    } else if let Some(key) = settings.api_key.filter(|value| !value.trim().is_empty()) {
        let encrypted = crate::dpapi_protect(key.trim().as_bytes())?;
        next.api_key = Some(STANDARD.encode(encrypted));
    }
    if settings.clear_fallback_api_key.unwrap_or(false) {
        next.fallback_api_key = None;
    } else if let Some(key) = settings
        .fallback_api_key
        .filter(|value| !value.trim().is_empty())
    {
        let encrypted = crate::dpapi_protect(key.trim().as_bytes())?;
        next.fallback_api_key = Some(STANDARD.encode(encrypted));
    }

    save(&app, &next)?;
    Ok(view(&next))
}

#[tauri::command]
pub async fn test_ai_settings(app: AppHandle) -> Result<AiProbeResult, String> {
    tauri::async_runtime::spawn_blocking(move || probe(&app))
        .await
        .map_err(|error| format!("AI 测试任务失败：{error}"))?
}

fn probe(app: &AppHandle) -> Result<AiProbeResult, String> {
    let Some(config) = runtime_config(app)? else {
        return Err("请先启用 AI 并填写服务地址和模型。".to_string());
    };
    let runtime_root = crate::browser_runtime_root(app)?;
    let script = runtime_root
        .join("workers")
        .join("browser-worker")
        .join("bin")
        .join("ai-probe.mjs");
    if !script.exists() {
        return Err(format!("AI 测试脚本不存在：{}", script.display()));
    }
    let node = crate::browser_worker_node(&runtime_root);
    let output = crate::quiet_command(node)
        .arg(&script)
        .env(
            "DINGBANTONGSHI_AI_CONFIG",
            serde_json::to_string(&config)
                .map_err(|error| format!("无法序列化 AI 配置：{error}"))?,
        )
        .output()
        .map_err(|error| format!("无法启动 AI 测试：{error}"))?;

    let text = String::from_utf8_lossy(&output.stdout);
    let line = text
        .lines()
        .rev()
        .find(|line| line.trim_start().starts_with('{'));
    let Some(line) = line else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("AI 测试没有返回结果：{}", stderr.trim()));
    };
    let value: serde_json::Value =
        serde_json::from_str(line).map_err(|error| format!("AI 测试结果无效：{error}"))?;
    Ok(AiProbeResult {
        ok: value
            .get("ok")
            .and_then(|item| item.as_bool())
            .unwrap_or(false),
        text: value
            .get("text")
            .and_then(|item| item.as_str())
            .map(str::to_string),
        model: value
            .get("model")
            .and_then(|item| item.as_str())
            .map(str::to_string),
        latency_ms: value.get("latencyMs").and_then(|item| item.as_u64()),
        error: value
            .get("error")
            .and_then(|item| item.as_str())
            .map(str::to_string),
    })
}

#[tauri::command]
pub async fn explain_run_failure(
    app: AppHandle,
    payload_json: String,
) -> Result<serde_json::Value, String> {
    if payload_json.len() > 200_000 {
        return Err("诊断信息过大。".to_string());
    }
    let payload: serde_json::Value = serde_json::from_str(&payload_json)
        .map_err(|error| format!("诊断信息不是有效 JSON：{error}"))?;
    if !payload.is_object() {
        return Err("诊断信息必须是 JSON 对象。".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || explain_blocking(app, payload_json))
        .await
        .map_err(|error| format!("AI 诊断任务失败：{error}"))?
}

fn explain_blocking(app: AppHandle, payload_json: String) -> Result<serde_json::Value, String> {
    let Some(config) = runtime_config(&app)? else {
        return Err("请先在设置 → AI 能力中启用 AI 服务。".to_string());
    };
    let runtime_root = crate::browser_runtime_root(&app)?;
    let script = runtime_root
        .join("workers")
        .join("browser-worker")
        .join("bin")
        .join("ai-explain.mjs");
    if !script.exists() {
        return Err(format!("AI 诊断脚本不存在：{}", script.display()));
    }
    let node = crate::browser_worker_node(&runtime_root);
    let mut child = crate::quiet_command(node)
        .arg(&script)
        .env(
            "DINGBANTONGSHI_AI_CONFIG",
            serde_json::to_string(&config)
                .map_err(|error| format!("无法序列化 AI 配置：{error}"))?,
        )
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("无法启动 AI 诊断：{error}"))?;
    if let Some(stdin) = child.stdin.as_mut() {
        stdin
            .write_all(payload_json.as_bytes())
            .map_err(|error| format!("无法发送诊断信息：{error}"))?;
    }
    drop(child.stdin.take());
    let output = child
        .wait_with_output()
        .map_err(|error| format!("等待 AI 诊断失败：{error}"))?;
    let text = String::from_utf8_lossy(&output.stdout);
    let line = text
        .lines()
        .rev()
        .find(|line| line.trim_start().starts_with('{'));
    let Some(line) = line else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("AI 诊断没有返回结果：{}", stderr.trim()));
    };
    let value: serde_json::Value =
        serde_json::from_str(line).map_err(|error| format!("AI 诊断结果无效：{error}"))?;
    if value.get("ok").and_then(|item| item.as_bool()) != Some(true) {
        return Err(value
            .get("error")
            .and_then(|item| item.as_str())
            .unwrap_or("AI 诊断失败。")
            .to_string());
    }
    value
        .get("explanation")
        .cloned()
        .ok_or_else(|| "AI 诊断结果缺少 explanation。".to_string())
}

#[tauri::command]
pub async fn generate_workflow_steps(
    app: AppHandle,
    description: String,
) -> Result<serde_json::Value, String> {
    let text = description.trim().to_string();
    if text.is_empty() {
        return Err("请先描述要生成的流程。".to_string());
    }
    if text.len() > 20_000 {
        return Err("流程描述过长，请精简到 20000 字以内。".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || generate_blocking(app, text))
        .await
        .map_err(|error| format!("AI 生成任务失败：{error}"))?
}

fn generate_blocking(app: AppHandle, description: String) -> Result<serde_json::Value, String> {
    let Some(config) = runtime_config(&app)? else {
        return Err("请先在设置 → AI 能力中启用 AI 服务。".to_string());
    };
    let runtime_root = crate::browser_runtime_root(&app)?;
    let script = runtime_root
        .join("workers")
        .join("browser-worker")
        .join("bin")
        .join("ai-generate.mjs");
    if !script.exists() {
        return Err(format!("AI 生成脚本不存在：{}", script.display()));
    }
    let node = crate::browser_worker_node(&runtime_root);
    let mut child = crate::quiet_command(node)
        .arg(&script)
        .env(
            "DINGBANTONGSHI_AI_CONFIG",
            serde_json::to_string(&config)
                .map_err(|error| format!("无法序列化 AI 配置：{error}"))?,
        )
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("无法启动 AI 生成：{error}"))?;
    if let Some(stdin) = child.stdin.as_mut() {
        stdin
            .write_all(description.as_bytes())
            .map_err(|error| format!("无法发送流程描述：{error}"))?;
    }
    drop(child.stdin.take());
    let output = child
        .wait_with_output()
        .map_err(|error| format!("等待 AI 生成失败：{error}"))?;
    let text = String::from_utf8_lossy(&output.stdout);
    let line = text
        .lines()
        .rev()
        .find(|line| line.trim_start().starts_with('{'));
    let Some(line) = line else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("AI 生成没有返回结果：{}", stderr.trim()));
    };
    let value: serde_json::Value =
        serde_json::from_str(line).map_err(|error| format!("AI 生成结果无效：{error}"))?;
    if value.get("ok").and_then(|item| item.as_bool()) != Some(true) {
        return Err(value
            .get("error")
            .and_then(|item| item.as_str())
            .unwrap_or("AI 生成失败。")
            .to_string());
    }
    Ok(serde_json::json!({
        "steps": value.get("steps").cloned().unwrap_or_else(|| serde_json::json!([])),
        "warnings": value.get("warnings").cloned().unwrap_or_else(|| serde_json::json!([])),
    }))
}

#[tauri::command]
pub async fn generate_workflow_with_ai(
    app: AppHandle,
    description: String,
) -> Result<serde_json::Value, String> {
    let text = description.trim().to_string();
    if text.is_empty() {
        return Err("请先描述要生成的流程。".to_string());
    }
    if text.len() > 20_000 {
        return Err("流程描述过长，请精简到 20000 字以内。".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || generate_workflow_blocking(app, text))
        .await
        .map_err(|error| format!("AI 流程生成任务失败：{error}"))?
}

fn generate_workflow_blocking(
    app: AppHandle,
    description: String,
) -> Result<serde_json::Value, String> {
    let Some(config) = runtime_config(&app)? else {
        return Err("请先在设置 → AI 能力中启用 AI 服务。".to_string());
    };
    let runtime_root = crate::browser_runtime_root(&app)?;
    let script = runtime_root
        .join("workers")
        .join("browser-worker")
        .join("bin")
        .join("ai-generate-workflow.mjs");
    if !script.exists() {
        return Err(format!("AI 流程生成脚本不存在：{}", script.display()));
    }
    let node = crate::browser_worker_node(&runtime_root);
    let mut child = crate::quiet_command(node)
        .arg(&script)
        .env(
            "DINGBANTONGSHI_AI_CONFIG",
            serde_json::to_string(&config)
                .map_err(|error| format!("无法序列化 AI 配置：{error}"))?,
        )
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("无法启动 AI 流程生成：{error}"))?;
    if let Some(stdin) = child.stdin.as_mut() {
        stdin
            .write_all(description.as_bytes())
            .map_err(|error| format!("无法发送流程描述：{error}"))?;
    }
    drop(child.stdin.take());
    let output = child
        .wait_with_output()
        .map_err(|error| format!("等待 AI 流程生成失败：{error}"))?;
    let text = String::from_utf8_lossy(&output.stdout);
    let line = text
        .lines()
        .rev()
        .find(|line| line.trim_start().starts_with('{'));
    let Some(line) = line else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("AI 流程生成没有返回结果：{}", stderr.trim()));
    };
    let value: serde_json::Value =
        serde_json::from_str(line).map_err(|error| format!("AI 流程生成结果无效：{error}"))?;
    if value.get("ok").and_then(|item| item.as_bool()) != Some(true) {
        return Err(value
            .get("error")
            .and_then(|item| item.as_str())
            .unwrap_or("AI 流程生成失败。")
            .to_string());
    }
    Ok(serde_json::json!({
        "workflow": value.get("workflow").cloned().unwrap_or(serde_json::Value::Null),
        "warnings": value.get("warnings").cloned().unwrap_or_else(|| serde_json::json!([])),
    }))
}
