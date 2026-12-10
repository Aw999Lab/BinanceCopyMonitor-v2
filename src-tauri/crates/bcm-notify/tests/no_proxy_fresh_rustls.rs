use bcm_core::ProxyMode;
use bcm_notify::{ChannelKind, ChannelSecrets, NotificationBus, NotifyEndpointOverrides};

#[tokio::test]
async fn test_new_with_endpoints_no_proxy_initializes_rustls_from_fresh_process_and_custom_proxy_fails_closed() {
    // In an isolated integration test binary, no unit test has installed a global rustls provider yet.
    assert!(
        rustls::crypto::CryptoProvider::get_default().is_none(),
        "expected fresh process without default rustls CryptoProvider before bus initialization"
    );

    let bus = NotificationBus::new_with_endpoints_no_proxy(NotifyEndpointOverrides::default());
    assert!(
        rustls::crypto::CryptoProvider::get_default().is_some(),
        "new_with_endpoints_no_proxy must install rustls CryptoProvider before building reqwest client"
    );

    // Invalid config returns a clean error without panicking.
    let blank_err = bus
        .send_test(ChannelKind::FeishuWebhook, &ChannelSecrets::default())
        .await
        .expect_err("blank webhook must return InvalidConfig");
    assert!(blank_err.to_string().contains("不能为空"), "got: {blank_err}");

    // Invalid CustomProxy fails closed without panicking or bypassing onto direct/no_proxy.
    let bad_proxy_bus = NotificationBus::new_with_proxy(
        ProxyMode::CustomProxy {
            url: "socks://127.0.0.1:1080".into(),
        },
        None,
    );
    let proxy_err = bad_proxy_bus
        .send_test(
            ChannelKind::FeishuWebhook,
            &ChannelSecrets {
                feishu_webhook_url: Some("https://open.feishu.cn/open-apis/bot/v2/hook/test".to_string().into()),
                ..ChannelSecrets::default()
            },
        )
        .await
        .expect_err("invalid CustomProxy must fail closed");
    assert!(
        proxy_err.to_string().contains("自定义代理配置无效"),
        "expected fail-closed CustomProxy error, got: {proxy_err}"
    );
}
