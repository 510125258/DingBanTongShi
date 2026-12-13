use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertResult {
    ok: bool,
    status: u16,
    message: String,
}

#[tauri::command]
pub async fn send_failure_alert(
    url: String,
    provider: String,
    title: String,
    message: String,
    details: Option<Value>,
) -> Result<AlertResult, String> {
    let url = url.trim().to_string();
    if url.len() > 2_000 {
        return Err("告警地址过长。".to_string());
    }
    let parsed = reqwest::Url::parse(&url).map_err(|error| format!("告警地址无效：{error}"))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("告警地址必须以 http:// 或 https:// 开头。".to_string());
    }
    let title = title.chars().take(200).collect::<String>();
    let message = message.chars().take(4_000).collect::<String>();
    let body = match provider.as_str() {
        "wecom" | "dingtalk" => json!({
            "msgtype": "text",
            "text": { "content": message },
        }),
        "feishu" => json!({
            "msg_type": "text",
            "content": { "text": message },
        }),
        _ => json!({
            "event": "dingbantongshi.task.failed",
            "level": "error",
            "title": title,
            "message": message,
            "details": details.unwrap_or(Value::Null),
            "sentAt": chrono::Utc::now().to_rfc3339(),
        }),
    };

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|error| format!("无法创建告警客户端：{error}"))?;
    let response = client
        .post(parsed)
        .json(&body)
        .send()
        .await
        .map_err(|error| format!("发送告警失败：{error}"))?;
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "告警服务返回 {}：{}",
            status.as_u16(),
            text.chars().take(500).collect::<String>()
        ));
    }
    Ok(AlertResult {
        ok: true,
        status: status.as_u16(),
        message: text.chars().take(500).collect::<String>(),
    })
}
