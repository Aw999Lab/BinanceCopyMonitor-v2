use crate::{ChannelKind, ChannelSecrets, NotifyEndpointOverrides, NotifyError};
use bcm_core::{AlertEvent, AlertSeverity};
use serde_json::json;

fn require_non_blank<'a>(val: Option<&'a String>, name: &str) -> Result<&'a str, NotifyError> {
    let trimmed = val.map(|s| s.trim()).unwrap_or("");
    if trimmed.is_empty() {
        return Err(NotifyError::InvalidConfig(format!("{name} must not be empty")));
    }
    Ok(trimmed)
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    s.chars().take(max_chars).collect()
}

fn map_reqwest_err(e: reqwest::Error) -> NotifyError {
    NotifyError::HttpFailed(e.without_url().to_string())
}

/// Validates a Feishu webhook URL, requiring `https://` for non-loopback hosts.
pub fn validate_feishu_webhook_url(raw: &str) -> Result<String, NotifyError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(NotifyError::InvalidConfig(
            "feishu_webhook_url must not be empty".into(),
        ));
    }
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|e| NotifyError::InvalidConfig(format!("feishu_webhook_url 格式无效: {e}")))?;
    bcm_core::validate_https_or_loopback_parts(
        parsed.scheme(),
        parsed.host_str(),
        !parsed.username().is_empty() || parsed.password().is_some(),
        "feishu_webhook_url",
    )
    .map_err(NotifyError::InvalidConfig)?;
    Ok(trimmed.to_string())
}

pub fn validate_channel_credentials(
    kind: ChannelKind,
    secrets: &ChannelSecrets,
) -> Result<(), NotifyError> {
    match kind {
        ChannelKind::FeishuWebhook => {
            let url = require_non_blank(secrets.feishu_webhook_url.as_ref(), "feishu_webhook_url")?;
            validate_feishu_webhook_url(url)?;
            Ok(())
        }
        ChannelKind::WechatPushPlus | ChannelKind::VoicePhonePushPlus => {
            require_non_blank(secrets.pushplus_token.as_ref(), "pushplus_token")?;
            Ok(())
        }
        ChannelKind::WechatWxPusher => {
            require_non_blank(secrets.wxpusher_app_token.as_ref(), "wxpusher_app_token")?;
            require_non_blank(secrets.wxpusher_uid.as_ref(), "wxpusher_uid")?;
            Ok(())
        }
        ChannelKind::VoicePhoneMiaotixing => {
            require_non_blank(secrets.miaotixing_id.as_ref(), "miaotixing_id")?;
            Ok(())
        }
    }
}

pub async fn send_channel_payload(
    http: &reqwest::Client,
    endpoints: &NotifyEndpointOverrides,
    kind: ChannelKind,
    event: &AlertEvent,
    secrets: &ChannelSecrets,
) -> Result<(), NotifyError> {
    validate_channel_credentials(kind, secrets)?;

    match kind {
        ChannelKind::FeishuWebhook => {
            let url = secrets.feishu_webhook_url.as_deref().unwrap_or("").trim();
            let template_color = match event.severity {
                AlertSeverity::CriticalPhone => "red",
                AlertSeverity::Important => "orange",
                AlertSeverity::Info => "wathet",
            };
            let symbol_badge = event.symbol.as_deref().unwrap_or("SYSTEM");
            let body = json!({
                "msg_type": "interactive",
                "card": {
                    "header": {
                        "template": template_color,
                        "title": {
                            "tag": "plain_text",
                            "content": format!("[{}] {}", symbol_badge, event.title)
                        }
                    },
                    "elements": [
                        {
                            "tag": "div",
                            "text": {
                                "tag": "lark_md",
                                "content": format!("**详情**：{}\n**级别**：`{:?}`", event.summary, event.severity)
                            }
                        }
                    ]
                }
            });
            let resp = http
                .post(url)
                .json(&body)
                .send()
                .await
                .map_err(map_reqwest_err)?;
            verify_provider_response(resp, &["code", "StatusCode"], &[0]).await
        }
        ChannelKind::WechatPushPlus => {
            let token = secrets.pushplus_token.as_deref().unwrap_or("").trim();
            let body = json!({
                "token": token,
                "title": event.title,
                "content": format!("### {}\n\n- **摘要**：{}\n- **标的**：{}", event.title, event.summary, event.symbol.as_deref().unwrap_or("-")),
                "template": "markdown",
                "channel": "wechat"
            });
            let resp = http
                .post(&endpoints.pushplus_wechat_url)
                .json(&body)
                .send()
                .await
                .map_err(map_reqwest_err)?;
            verify_provider_response(resp, &["code"], &[200]).await
        }
        ChannelKind::WechatWxPusher => {
            let app_token = secrets.wxpusher_app_token.as_deref().unwrap_or("").trim();
            let uid = secrets.wxpusher_uid.as_deref().unwrap_or("").trim();
            let body = json!({
                "appToken": app_token,
                "summary": event.title,
                "content": format!("### {}\n\n{}", event.title, event.summary),
                "contentType": 3,
                "uids": [uid]
            });
            let resp = http
                .post(&endpoints.wxpusher_url)
                .json(&body)
                .send()
                .await
                .map_err(map_reqwest_err)?;
            verify_provider_response(resp, &["code"], &[1000]).await
        }
        ChannelKind::VoicePhonePushPlus => {
            let token = secrets.pushplus_token.as_deref().unwrap_or("").trim();
            // PushPlus voice call reads `title` aloud on pickup; include concise summary in `title`.
            let spoken = truncate_chars(
                &format!("币安紧急提醒：{}，{}", event.title, event.summary),
                160,
            );
            let body = json!({
                "token": token,
                "title": spoken,
                "content": spoken,
                "template": "txt",
                "channel": "voice"
            });
            let resp = http
                .post(&endpoints.pushplus_voice_url)
                .json(&body)
                .send()
                .await
                .map_err(map_reqwest_err)?;
            verify_provider_response(resp, &["code"], &[200]).await
        }
        ChannelKind::VoicePhoneMiaotixing => {
            let id = secrets.miaotixing_id.as_deref().unwrap_or("").trim();
            let spoken = truncate_chars(&format!("{} {}", event.title, event.summary), 160);
            let resp = http
                .post(&endpoints.miaotixing_url)
                .form(&[("id", id), ("text", spoken.as_str()), ("type", "json")])
                .send()
                .await
                .map_err(map_reqwest_err)?;
            verify_provider_response(resp, &["code"], &[0, 200]).await
        }
    }
}

fn extract_code_as_i64(val: &serde_json::Value) -> Option<i64> {
    if let Some(n) = val.as_i64() {
        return Some(n);
    }
    val.as_str().and_then(|s| s.trim().parse::<i64>().ok())
}

async fn verify_provider_response(
    resp: reqwest::Response,
    code_fields: &[&str],
    accepted_codes: &[i64],
) -> Result<(), NotifyError> {
    let status = resp.status();
    if !status.is_success() {
        return Err(NotifyError::HttpFailed(format!("HTTP {}", status.as_u16())));
    }

    let text = resp
        .text()
        .await
        .map_err(map_reqwest_err)?;
    if text.trim().is_empty() {
        return Err(NotifyError::HttpFailed(
            "empty response body from notification provider".into(),
        ));
    }

    let json: serde_json::Value = serde_json::from_str(&text)
        .map_err(|e| NotifyError::HttpFailed(format!("invalid JSON response: {e}")))?;

    for field in code_fields {
        if let Some(raw_val) = json.get(*field) {
            let Some(code_num) = extract_code_as_i64(raw_val) else {
                return Err(NotifyError::HttpFailed(format!(
                    "non-numeric status field '{field}'"
                )));
            };
            if accepted_codes.contains(&code_num) {
                return Ok(());
            }
            let msg = json
                .get("msg")
                .or_else(|| json.get("message"))
                .and_then(|v| v.as_str())
                .unwrap_or("provider rejected request");
            return Err(NotifyError::HttpFailed(format!("code {code_num}: {msg}")));
        }
    }

    Err(NotifyError::HttpFailed(
        "provider response missing expected status code field".into(),
    ))
}
