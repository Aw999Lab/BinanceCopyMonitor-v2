use crate::commands::{present_alert_on_host, AppCoreState};
use bcm_binance::{SquareFeedQuery, SquareFeedTab, SquarePost};
use bcm_core::{AlertCategory, AlertEvent, AlertSeverity};
use bcm_storage::WatchedSquareCreatorRecord;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Default)]
pub struct SquarePollDiff {
    pub seen_updates: Vec<(String, String, i64)>,
    pub new_post_alerts: Vec<(AlertEvent, SquarePost)>,
}

pub fn matches_watched_creator(post: &SquarePost, creator: &WatchedSquareCreatorRecord) -> bool {
    let cid = creator.author_id.trim();
    if !cid.is_empty()
        && (post.author_id.eq_ignore_ascii_case(cid)
            || post.username.eq_ignore_ascii_case(cid)
            || post.author_name.eq_ignore_ascii_case(cid))
    {
        return true;
    }
    let c_uname = creator.username.trim();
    if !c_uname.is_empty() && post.username.eq_ignore_ascii_case(c_uname) {
        return true;
    }
    let c_name = creator.author_name.trim();
    if !c_name.is_empty() && post.author_name.eq_ignore_ascii_case(c_name) {
        return true;
    }
    false
}

fn summarize_post_for_alert(post: &SquarePost) -> String {
    let raw = post
        .title
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&post.body);
    let compact: String = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let clipped: String = compact.chars().take(90).collect();
    if compact.chars().count() > 90 {
        format!("{clipped}…")
    } else if clipped.is_empty() {
        "点击查看广场新动态全文与评论".to_string()
    } else {
        clipped
    }
}

pub fn detect_new_square_posts(
    creators: &[WatchedSquareCreatorRecord],
    posts: &[SquarePost],
    now_ms: i64,
) -> SquarePollDiff {
    let mut diff = SquarePollDiff::default();

    for creator in creators {
        let mut matching: Vec<&SquarePost> = posts
            .iter()
            .filter(|p| matches_watched_creator(p, creator))
            .collect();
        if matching.is_empty() {
            continue;
        }
        matching.sort_by(|a, b| {
            b.published_at_sec
                .cmp(&a.published_at_sec)
                .then_with(|| b.id.cmp(&a.id))
        });

        let newest = matching[0];
        match creator.last_seen_post_ts {
            None => {
                // Silent baseline hydration on first sight: never fire stale alerts for historical posts.
                diff.seen_updates.push((
                    creator.author_id.clone(),
                    newest.id.clone(),
                    newest.published_at_sec,
                ));
            }
            Some(prev_ts) => {
                let mut newer: Vec<&SquarePost> = matching
                    .into_iter()
                    .filter(|p| {
                        p.published_at_sec > prev_ts
                            && creator.last_seen_post_id.as_deref() != Some(p.id.as_str())
                    })
                    .collect();
                if newer.is_empty() {
                    continue;
                }
                diff.seen_updates.push((
                    creator.author_id.clone(),
                    newest.id.clone(),
                    newest.published_at_sec,
                ));
                if !creator.alerts_enabled {
                    continue;
                }
                newer.truncate(2);
                for post in newer {
                    let severity = if creator.phone_call_enabled {
                        AlertSeverity::CriticalPhone
                    } else {
                        AlertSeverity::Important
                    };
                    let ts_ms = if post.published_at_sec > 0 {
                        post.published_at_sec * 1_000
                    } else {
                        now_ms
                    };
                    let ev = AlertEvent {
                        id: format!("sq-{}-{}", creator.author_id, post.id),
                        category: AlertCategory::SquarePost,
                        severity,
                        cooldown_key: format!("square:{}:{}", creator.author_id, post.id),
                        title: format!("[币安广场] {} 发布新动态", post.author_name),
                        summary: summarize_post_for_alert(post),
                        symbol: post.coin_tags.first().map(|c| c.futures_symbol.clone()),
                        timestamp_ms: ts_ms,
                    };
                    diff.new_post_alerts.push((ev, post.clone()));
                }
            }
        }
    }

    diff
}

fn current_epoch_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn spawn_square_monitor_poller(app: AppHandle, state: Arc<AppCoreState>) {
    tauri::async_runtime::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(30));

        loop {
            tokio::select! {
                _ = state.shutdown.cancelled() => break,
                _ = ticker.tick() => {}
            }

            let Ok(creators) = state.storage.list_watched_square_creators() else {
                continue;
            };
            if creators.is_empty() {
                continue;
            }

            let client = state.square_client().await;
            let (p1, p2, news) = tokio::join!(
                client.fetch_feed(&SquareFeedQuery {
                    tab: SquareFeedTab::Discover,
                    page_index: 1,
                    page_size: 20,
                    coin: None,
                }),
                client.fetch_feed(&SquareFeedQuery {
                    tab: SquareFeedTab::Discover,
                    page_index: 2,
                    page_size: 20,
                    coin: None,
                }),
                client.fetch_feed(&SquareFeedQuery {
                    tab: SquareFeedTab::News,
                    page_index: 1,
                    page_size: 20,
                    coin: None,
                }),
            );

            let mut dedup: HashMap<String, SquarePost> = HashMap::new();
            for page in [p1, p2, news].into_iter().flatten() {
                for post in page.posts {
                    dedup.entry(post.id.clone()).or_insert(post);
                }
            }
            if dedup.is_empty() {
                continue;
            }
            let combined: Vec<SquarePost> = dedup.into_values().collect();

            let watched_ids: HashSet<String> = creators.iter().map(|c| c.author_id.clone()).collect();
            let to_cache: Vec<(String, String, i64, String)> = combined
                .iter()
                .filter(|p| {
                    watched_ids.contains(&p.author_id)
                        || creators.iter().any(|c| matches_watched_creator(p, c))
                })
                .filter_map(|p| {
                    serde_json::to_string(p)
                        .ok()
                        .map(|raw| (p.id.clone(), p.author_id.clone(), p.published_at_sec, raw))
                })
                .collect();
            if !to_cache.is_empty() {
                let _ = state.storage.upsert_square_cached_posts(&to_cache);
            }

            let diff = detect_new_square_posts(&creators, &combined, current_epoch_ms());
            for (author_id, post_id, post_ts) in diff.seen_updates {
                let _ = state
                    .storage
                    .update_watched_square_creator_seen(&author_id, &post_id, post_ts);
            }

            for (ev, post) in diff.new_post_alerts {
                let _ = app.emit("square-new-post", &post);
                present_alert_on_host(&app, &state, &ev, true);
                let _ = state.dispatch_and_record_alert(&ev).await;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use bcm_binance::SquareCoinTag;

    fn sample_post(id: &str, author_id: &str, ts: i64) -> SquarePost {
        SquarePost {
            id: id.into(),
            card_type: "BUZZ_SHORT".into(),
            is_long_article: false,
            title: None,
            body: format!("突破 $BTCUSDT 关键阻力位 {id}"),
            author_id: author_id.into(),
            username: "ChiefTrader".into(),
            author_name: "首席操盘手".into(),
            author_avatar: None,
            author_verified: true,
            author_verification_type: 2,
            published_at_sec: ts,
            images: vec![],
            coin_tags: vec![SquareCoinTag {
                code: "BTC".into(),
                futures_symbol: "BTCUSDT".into(),
                price: Some("96420.5".into()),
                price_change_pct: Some(3.41),
                logo_url: None,
            }],
            hashtags: vec![],
            futures_share: None,
            quote_post: None,
            like_count: 10,
            comment_count: 2,
            quote_count: 0,
            share_count: 0,
            view_count: 500,
            web_link: None,
        }
    }

    #[test]
    fn test_square_poller_hydrates_silently_then_alerts_only_strictly_newer_posts() {
        let mut creator = WatchedSquareCreatorRecord {
            author_id: "UID_CHIEF".into(),
            username: "ChiefTrader".into(),
            author_name: "首席操盘手".into(),
            avatar_url: None,
            alerts_enabled: true,
            phone_call_enabled: false,
            last_seen_post_id: None,
            last_seen_post_ts: None,
            added_at_ms: 1000,
        };

        let old_post = sample_post("post-100", "UID_CHIEF", 1_796_000_100);
        let first_diff = detect_new_square_posts(
            std::slice::from_ref(&creator),
            std::slice::from_ref(&old_post),
            1_796_000_200_000,
        );
        assert!(
            first_diff.new_post_alerts.is_empty(),
            "Initial hydration must record baseline silently without firing stale alerts"
        );
        assert_eq!(
            first_diff.seen_updates,
            vec![("UID_CHIEF".into(), "post-100".into(), 1_796_000_100)]
        );

        // Apply baseline
        creator.last_seen_post_id = Some("post-100".into());
        creator.last_seen_post_ts = Some(1_796_000_100);

        // Re-seeing old_post emits 0 alerts
        let same_diff = detect_new_square_posts(&[creator.clone()], &[old_post], 1_796_000_300_000);
        assert!(same_diff.new_post_alerts.is_empty());

        // New post strictly newer than baseline triggers SquarePost alert with BTCUSDT symbol
        let new_post = sample_post("post-200", "UID_CHIEF", 1_796_000_500);
        let next_diff = detect_new_square_posts(&[creator], &[new_post], 1_796_000_600_000);
        assert_eq!(next_diff.new_post_alerts.len(), 1);
        let (ev, _) = &next_diff.new_post_alerts[0];
        assert_eq!(ev.category, AlertCategory::SquarePost);
        assert_eq!(ev.severity, AlertSeverity::Important);
        assert_eq!(ev.symbol.as_deref(), Some("BTCUSDT"));
        assert!(ev.title.contains("首席操盘手"));
    }
}
