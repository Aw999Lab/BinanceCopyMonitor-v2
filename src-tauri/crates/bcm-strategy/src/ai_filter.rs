use crate::risk::{AiFilterConfig, EventCatalystBias, EventCatalystConfig, StrategyPreset};
use crate::strategies::StrategySignal;
use bcm_binance::SharedProxyHttpClient;
use bcm_core::ProxyMode;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;
#[cfg(feature = "ts-export")]
use ts_rs::TS;

static AI_HTTP_POOL: SharedProxyHttpClient = SharedProxyHttpClient::new();

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub enum AiDecision {
    Allow,
    ReduceHalf,
    Reject,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct AiVerdict {
    pub decision: AiDecision,
    pub confidence: f64,
    pub reason: String,
    pub used_fallback: bool,
}

/// Optional OpenAI-compatible AI signal filter. Never increases risk or bypasses RiskGuard.
pub async fn evaluate_with_ai(
    cfg: &AiFilterConfig,
    api_key: Option<&str>,
    symbol: &str,
    preset: StrategyPreset,
    signal: &StrategySignal,
    last_close: f64,
) -> AiVerdict {
    evaluate_with_ai_context(cfg, api_key, symbol, preset, signal, last_close, None).await
}

/// Optional AI signal filter with Aoying event-catalyst context.
pub async fn evaluate_with_ai_context(
    cfg: &AiFilterConfig,
    api_key: Option<&str>,
    symbol: &str,
    preset: StrategyPreset,
    signal: &StrategySignal,
    last_close: f64,
    event_cfg: Option<&EventCatalystConfig>,
) -> AiVerdict {
    evaluate_with_ai_context_with_proxy(
        cfg,
        api_key,
        symbol,
        preset,
        signal,
        last_close,
        event_cfg,
        &ProxyMode::DirectFirstAuto,
    )
    .await
}

/// Optional AI signal filter respecting the active `ProxyMode` and reusing the shared connection pool.
#[allow(clippy::too_many_arguments)]
pub async fn evaluate_with_ai_context_with_proxy(
    cfg: &AiFilterConfig,
    api_key: Option<&str>,
    symbol: &str,
    preset: StrategyPreset,
    signal: &StrategySignal,
    last_close: f64,
    event_cfg: Option<&EventCatalystConfig>,
    proxy_mode: &ProxyMode,
) -> AiVerdict {
    if !cfg.enabled {
        return AiVerdict {
            decision: AiDecision::Allow,
            confidence: 1.0,
            reason: "AI 过滤未开启，按量化规则执行".into(),
            used_fallback: false,
        };
    }

    let Some(key) = api_key.map(str::trim).filter(|s| !s.is_empty()) else {
        return AiVerdict {
            decision: AiDecision::Allow,
            confidence: 0.0,
            reason: "未配置 AI API Key，安全降级为量化规则放行".into(),
            used_fallback: true,
        };
    };

    let endpoint_url = match crate::risk::validate_ai_endpoint_url(&cfg.endpoint_url) {
        Ok(u) => u,
        Err(err) => {
            return AiVerdict {
                decision: AiDecision::Allow,
                confidence: 0.0,
                reason: format!("AI 接口地址未通过 HTTPS 安全校验，已拦截请求并降级放行: {err}"),
                used_fallback: true,
            };
        }
    };

    let clients = match AI_HTTP_POOL
        .get_or_build_async(
            proxy_mode,
            Duration::from_secs(cfg.timeout_secs.clamp(2, 15)),
            None,
        )
        .await
    {
        Ok(c) => c,
        Err(reason) => {
            return AiVerdict {
                decision: AiDecision::Allow,
                confidence: 0.0,
                reason: format!("{reason}，降级放行"),
                used_fallback: true,
            }
        }
    };

    let event_note = event_cfg
        .filter(|e| !e.catalyst_note.trim().is_empty())
        .map(|e| {
            let bias_tag = match e.bias {
                EventCatalystBias::Bullish => "Bullish",
                EventCatalystBias::Bearish => "Bearish",
                EventCatalystBias::Neutral => "Neutral",
            };
            format!(" EventCatalyst({bias_tag}): {}", e.catalyst_note.trim())
        })
        .unwrap_or_default();

    let prompt = format!(
        "You are a conservative crypto futures risk filter. Respond ONLY with strict JSON {{\"decision\":\"Allow|ReduceHalf|Reject\",\"confidence\":0.0-1.0,\"reason\":\"short Chinese reason\"}}. \
        Symbol={symbol}, Preset={}, Regime={:?}, Action={:?}, Price={last_close}, Stop={:?}, Target={:?}, Trigger={}{event_note}",
        preset.label_zh(),
        signal.regime,
        signal.action,
        signal.stop_price,
        signal.take_profit_price,
        signal.reason
    );

    let payload = json!({
        "model": cfg.model,
        "temperature": 0.1,
        "max_tokens": 120,
        "messages": [
            { "role": "system", "content": "Return strict JSON only." },
            { "role": "user", "content": prompt }
        ]
    });

    let resp = match clients
        .send_non_idempotent_with_connect_fallback(&endpoint_url, |c| {
            c.post(&endpoint_url).bearer_auth(key).json(&payload)
        })
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return AiVerdict {
                decision: AiDecision::Allow,
                confidence: 0.0,
                reason: format!(
                    "AI 接口超时或网络失败，降级按风控放行: {}",
                    e.without_url()
                ),
                used_fallback: true,
            }
        }
    };

    if !resp.status().is_success() {
        let code = resp.status();
        return AiVerdict {
            decision: AiDecision::Allow,
            confidence: 0.0,
            reason: format!("AI 接口返回 HTTP {code}，降级放行"),
            used_fallback: true,
        };
    }

    let Ok(root) = resp.json::<Value>().await else {
        return AiVerdict {
            decision: AiDecision::Allow,
            confidence: 0.0,
            reason: "AI 返回非 JSON，降级放行".into(),
            used_fallback: true,
        };
    };

    parse_ai_completion_json(&root)
}

fn extract_ai_json_value(content: &str) -> Option<Value> {
    let trimmed = content.trim();
    if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
        return Some(v);
    }

    // Extract from Markdown fenced code block (` ```json ... ``` ` or ` ``` ... ``` `, any case)
    if let Some(fence_start) = trimmed.find("```") {
        let after_fence = &trimmed[fence_start + 3..];
        let body_start = after_fence
            .find('\n')
            .map(|nl| nl + 1)
            .unwrap_or(0);
        let rest = &after_fence[body_start..];
        if let Some(fence_end) = rest.find("```") {
            let block = rest[..fence_end].trim();
            if let Ok(v) = serde_json::from_str::<Value>(block) {
                return Some(v);
            }
        }
    }

    // Fallback: extract outermost JSON object `{ ... }` when wrapped in prose
    if let (Some(open_idx), Some(close_idx)) = (trimmed.find('{'), trimmed.rfind('}')) {
        if close_idx > open_idx {
            if let Ok(v) = serde_json::from_str::<Value>(&trimmed[open_idx..=close_idx]) {
                return Some(v);
            }
        }
    }
    None
}

pub fn parse_ai_completion_json(root: &Value) -> AiVerdict {
    let content = root
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|v| v.as_str())
        .unwrap_or("");

    if let Some(parsed) = extract_ai_json_value(content) {
        let raw_decision = parsed
            .get("decision")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        let (decision, used_fallback, fallback_note) = match raw_decision.to_ascii_lowercase().as_str() {
            "reject" | "block" | "deny" | "refuse" => (AiDecision::Reject, false, None),
            "reducehalf" | "reduce_half" | "reduce-half" | "reduce half" => {
                (AiDecision::ReduceHalf, false, None)
            }
            "allow" | "approve" | "pass" => (AiDecision::Allow, false, None),
            other => (
                AiDecision::ReduceHalf,
                true,
                Some(if other.is_empty() {
                    "AI 响应缺少 decision 字段，保守降级减半仓位".to_string()
                } else {
                    format!("AI 判决无法识别 ({raw_decision})，保守降级减半仓位")
                }),
            ),
        };
        let confidence = parsed
            .get("confidence")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.5)
            .clamp(0.0, 1.0);
        let base_reason = parsed
            .get("reason")
            .and_then(|v| v.as_str())
            .unwrap_or("AI 过滤评估完成")
            .trim()
            .to_string();
        let reason = match fallback_note {
            Some(note) if base_reason.is_empty() || base_reason == "AI 过滤评估完成" => note,
            Some(note) => format!("{note}：{base_reason}"),
            None => base_reason,
        };
        return AiVerdict {
            decision,
            confidence,
            reason,
            used_fallback,
        };
    }

    AiVerdict {
        decision: AiDecision::Allow,
        confidence: 0.0,
        reason: "AI 输出无法解析，降级放行".into(),
        used_fallback: true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::strategies::{MarketRegime, SignalAction};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[tokio::test]
    async fn test_ai_filter_parses_verdict_and_falls_back_safely() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = [0u8; 4096];
                let _ = s.read(&mut buf).await;
                let body = r#"{"choices":[{"message":{"content":"{\"decision\":\"ReduceHalf\",\"confidence\":0.72,\"reason\":\"波动偏大建议减半\"}"}}]}"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });

        let cfg = AiFilterConfig {
            enabled: true,
            endpoint_url: format!("http://{addr}/v1/chat/completions"),
            model: "test-model".into(),
            timeout_secs: 3,
        };
        let sig = StrategySignal {
            action: SignalAction::OpenLong,
            stop_price: Some(95.0),
            take_profit_price: Some(110.0),
            regime: MarketRegime::Trending,
            reason: "breakout".into(),
            sub_mode: Some(StrategyPreset::TrendBreakout),
        };
        let verdict = evaluate_with_ai(&cfg, Some("sk-test"), "BTCUSDT", StrategyPreset::RegimeAdaptive, &sig, 100.0).await;
        assert_eq!(verdict.decision, AiDecision::ReduceHalf);
        assert!(!verdict.used_fallback);

        // Missing API key degrades safely instead of failing
        let fallback = evaluate_with_ai(&cfg, None, "BTCUSDT", StrategyPreset::RegimeAdaptive, &sig, 100.0).await;
        assert_eq!(fallback.decision, AiDecision::Allow);
        assert!(fallback.used_fallback);
    }

    #[tokio::test]
    async fn test_ai_filter_strips_url_on_http_error_and_blocks_insecure_remote_endpoint() {
        let sig = StrategySignal {
            action: SignalAction::OpenLong,
            stop_price: Some(95.0),
            take_profit_price: Some(110.0),
            regime: MarketRegime::Trending,
            reason: "breakout".into(),
            sub_mode: Some(StrategyPreset::TrendBreakout),
        };

        // 1. Non-loopback plaintext HTTP endpoint must be blocked before sending bearer token
        let remote_http_cfg = AiFilterConfig {
            enabled: true,
            endpoint_url: "http://remote-llm.example.com/v1/chat/completions?token=leak".into(),
            model: "test-model".into(),
            timeout_secs: 2,
        };
        let blocked = evaluate_with_ai(
            &remote_http_cfg,
            Some("sk-live-secret"),
            "BTCUSDT",
            StrategyPreset::RegimeAdaptive,
            &sig,
            100.0,
        )
        .await;
        assert!(blocked.used_fallback);
        assert!(
            blocked.reason.contains("HTTPS") || blocked.reason.contains("安全校验"),
            "expected insecure remote URL to be rejected by validation, got: {}",
            blocked.reason
        );

        // 2. Transport failure on valid loopback endpoint must strip query/URL
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            while let Ok((socket, _)) = listener.accept().await {
                drop(socket);
            }
        });
        let local_cfg = AiFilterConfig {
            enabled: true,
            endpoint_url: format!("http://{addr}/v1/chat/completions?api_key=ai_secret_query_777"),
            model: "test-model".into(),
            timeout_secs: 2,
        };
        let failed = evaluate_with_ai(
            &local_cfg,
            Some("sk-test"),
            "BTCUSDT",
            StrategyPreset::RegimeAdaptive,
            &sig,
            100.0,
        )
        .await;
        assert!(failed.used_fallback);
        assert!(
            !failed.reason.contains("ai_secret_query_777") && !failed.reason.contains(&addr.to_string()),
            "AI filter error must strip URL & query params, got: {}",
            failed.reason
        );

        // 3. CustomProxy routes AI filter HTTP call through configured proxy
        let proxy_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind proxy");
        let proxy_addr = proxy_listener.local_addr().expect("proxy addr");
        tokio::spawn(async move {
            use tokio::io::{AsyncReadExt, AsyncWriteExt};
            if let Ok((mut s, _)) = proxy_listener.accept().await {
                let mut buf = [0u8; 4096];
                let _ = s.read(&mut buf).await;
                let body = r#"{"choices":[{"message":{"content":"{\"decision\":\"Reject\",\"confidence\":0.92,\"reason\":\"代理链路验证拦截\"}"}}]}"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        let dead_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind dead");
        let dead_addr = dead_listener.local_addr().expect("dead addr");
        drop(dead_listener);

        let proxied_cfg = AiFilterConfig {
            enabled: true,
            endpoint_url: format!("http://{dead_addr}/v1/chat/completions"),
            model: "gpt-4o-mini".into(),
            timeout_secs: 3,
        };
        let verdict = evaluate_with_ai_context_with_proxy(
            &proxied_cfg,
            Some("sk-test"),
            "BTCUSDT",
            StrategyPreset::RegimeAdaptive,
            &sig,
            100.0,
            None,
            &ProxyMode::CustomProxy {
                url: format!("http://{proxy_addr}"),
            },
        )
        .await;
        assert_eq!(verdict.decision, AiDecision::Reject);
        assert!(!verdict.used_fallback);
        assert_eq!(verdict.reason, "代理链路验证拦截");
    }

    #[test]
    fn test_parse_ai_completion_json_fenced_markdown_case_variants_and_unknown_fallback() {
        let fenced_reject = serde_json::json!({
            "choices": [{
                "message": {
                    "content": "分析如下：\n```JSON\n{\"decision\":\"REJECT\",\"confidence\":0.88,\"reason\":\"反向假突破\"}\n```\n请谨慎。"
                }
            }]
        });
        let v1 = parse_ai_completion_json(&fenced_reject);
        assert_eq!(v1.decision, AiDecision::Reject);
        assert!(!v1.used_fallback);

        let block_variant = serde_json::json!({
            "choices": [{
                "message": {
                    "content": "{\"decision\":\"Block\",\"confidence\":0.8,\"reason\":\"波动剧烈\"}"
                }
            }]
        });
        let v2 = parse_ai_completion_json(&block_variant);
        assert_eq!(v2.decision, AiDecision::Reject);
        assert!(!v2.used_fallback);

        let half_variant = serde_json::json!({
            "choices": [{
                "message": {
                    "content": "{\"decision\":\"reduce_half\",\"confidence\":0.6,\"reason\":\"减半\"}"
                }
            }]
        });
        let v3 = parse_ai_completion_json(&half_variant);
        assert_eq!(v3.decision, AiDecision::ReduceHalf);
        assert!(!v3.used_fallback);

        let unknown_verdict = serde_json::json!({
            "choices": [{
                "message": {
                    "content": "{\"decision\":\"Maybe\",\"confidence\":0.4,\"reason\":\"观望\"}"
                }
            }]
        });
        let v4 = parse_ai_completion_json(&unknown_verdict);
        assert!(v4.used_fallback, "unrecognized decision must flag used_fallback=true");
        assert_ne!(v4.decision, AiDecision::Allow, "unrecognized decision must not fail-open as Allow");
    }
}
