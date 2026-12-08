import { memo, useEffect, useRef, useState } from 'react';
import { formatSecretStatusLabel } from '../../bridge/secretFormat';
import type {
  AppSettings,
  AppUpdateInfo,
  AppUpdateProgress,
  BcmBridge,
  ChannelKind,
  EndpointHealth,
  ProxyMode,
  SecretStatus,
  VoicePhoneProvider,
} from '../../bridge/types';

export type DrawerTabKind = 'notify' | 'network' | 'api' | 'update';

interface DrawerProps {
  open: boolean;
  initialTab?: DrawerTabKind;
  onClose: () => void;
  settings: AppSettings;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  bridge: BcmBridge;
  updateInfo?: AppUpdateInfo | null;
  checkingUpdate?: boolean;
  installingUpdate?: boolean;
  updateProgress?: AppUpdateProgress | null;
  updateError?: string | null;
  onCheckUpdate?: () => Promise<void>;
  onInstallUpdate?: () => Promise<void>;
}

function formatBytesMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const NotificationAndNetDrawer = memo(function NotificationAndNetDrawer({
  open,
  initialTab = 'notify',
  onClose,
  settings,
  onSaveSettings,
  bridge,
  updateInfo = null,
  checkingUpdate = false,
  installingUpdate = false,
  updateProgress = null,
  updateError = null,
  onCheckUpdate,
  onInstallUpdate,
}: DrawerProps) {
  const [activeTab, setActiveTab] = useState<DrawerTabKind>(initialTab);
  const [secretStatus, setSecretStatus] = useState<SecretStatus | null>(null);

  const [pushplusInput, setPushplusInput] = useState('');
  const [feishuInput, setFeishuInput] = useState('');
  const [miaotixingInput, setMiaotixingInput] = useState('');
  const [wxAppTokenInput, setWxAppTokenInput] = useState('');
  const [wxUidInput, setWxUidInput] = useState('');
  const [coinglassKeyInput, setCoinglassKeyInput] = useState('');
  const [bnReadOnlyKeyInput, setBnReadOnlyKeyInput] = useState('');
  const [bnReadOnlySecretInput, setBnReadOnlySecretInput] = useState('');
  const [testingPersonalApi, setTestingPersonalApi] = useState(false);
  const [customProxyUrl, setCustomProxyUrl] = useState(
    settings.proxy_mode.kind === 'custom_proxy' ? settings.proxy_mode.url : 'http://127.0.0.1:7890',
  );
  const [cooldownText, setCooldownText] = useState(String(settings.phone_cooldown_secs));

  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [endpoints, setEndpoints] = useState<EndpointHealth[]>([]);
  const [probing, setProbing] = useState(false);
  const latestSettingsRef = useRef(settings);

  useEffect(() => {
    latestSettingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    setCooldownText(String(settings.phone_cooldown_secs));
  }, [settings.phone_cooldown_secs]);

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void bridge.getSecretStatus().then((st) => {
      if (!cancelled) setSecretStatus(st);
    });
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, bridge, onClose]);

  if (!open) return null;

  const refreshSecrets = async (): Promise<SecretStatus> => {
    const st = await bridge.getSecretStatus();
    setSecretStatus(st);
    return st;
  };

  const handleSavePushPlus = async () => {
    await bridge.saveSecret('pushplus_token', pushplusInput);
    setPushplusInput('');
    const st = await refreshSecrets();
    setFeedbackMsg(`PushPlus 密钥已通过 ${st.secret_storage_backend || '系统加密存储'} 保存`);
  };

  const handleSaveFeishu = async () => {
    try {
      await bridge.saveSecret('feishu_webhook', feishuInput);
      setFeishuInput('');
      await refreshSecrets();
      setFeedbackMsg('飞书机器人 Webhook 已加密保存');
    } catch (err) {
      setFeedbackMsg(`保存飞书 Webhook 失败：${String(err)}`);
    }
  };

  const handleSaveMiaotixing = async () => {
    await bridge.saveSecret('miaotixing_id', miaotixingInput);
    setMiaotixingInput('');
    await refreshSecrets();
    setFeedbackMsg('喵提醒 ID 已加密保存');
  };

  const handleSaveWxPusher = async () => {
    if (wxAppTokenInput.trim()) {
      await bridge.saveSecret('wxpusher_app_token', wxAppTokenInput);
      setWxAppTokenInput('');
    }
    if (wxUidInput.trim()) {
      await bridge.saveSecret('wxpusher_uid', wxUidInput);
      setWxUidInput('');
    }
    await refreshSecrets();
    setFeedbackMsg('WxPusher 配置已加密保存');
  };

  const handleSaveCoinGlass = async () => {
    await bridge.saveSecret('coinglass_api_key', coinglassKeyInput);
    setCoinglassKeyInput('');
    const st = await refreshSecrets();
    setFeedbackMsg(`CoinGlass Open API Key 已通过 ${st.secret_storage_backend || '系统加密存储'} 保存`);
  };

  const handleSavePersonalReadOnlyApi = async () => {
    if (!bnReadOnlyKeyInput.trim() && !bnReadOnlySecretInput.trim()) {
      setFeedbackMsg('请输入只读 Binance API Key 或 Secret 后再保存');
      return;
    }
    if (bnReadOnlyKeyInput.trim()) {
      await bridge.saveSecret('binance_readonly_api_key', bnReadOnlyKeyInput);
      setBnReadOnlyKeyInput('');
    }
    if (bnReadOnlySecretInput.trim()) {
      await bridge.saveSecret('binance_readonly_api_secret', bnReadOnlySecretInput);
      setBnReadOnlySecretInput('');
    }
    const st = await refreshSecrets();
    setFeedbackMsg(
      `个人只读 Binance API 密钥已通过 ${st.secret_storage_backend || '系统加密存储'} 加密保存`,
    );
  };

  const handleClearPersonalReadOnlyApi = async () => {
    await bridge.saveSecret('binance_readonly_api_key', '');
    await bridge.saveSecret('binance_readonly_api_secret', '');
    await applySettingsSafely({ personal_readonly_api_enabled: false });
    await refreshSecrets();
    setFeedbackMsg('已清除个人只读 API 密钥并关闭仓位对照开关');
  };

  const handleTestPersonalReadOnlyApi = async () => {
    setTestingPersonalApi(true);
    try {
      const snap = await bridge.getPersonalAccountSnapshot();
      setFeedbackMsg(
        `只读连接成功：账户保证金余额 $${snap.margin_balance_usdt.toLocaleString('en-US', { maximumFractionDigits: 2 })}，当前活跃仓位 ${snap.positions.length} 个`,
      );
    } catch (err) {
      setFeedbackMsg(`只读 API 连接检查失败：${String(err)}`);
    } finally {
      setTestingPersonalApi(false);
    }
  };

  const handleTestChannel = async (kind: ChannelKind) => {
    setFeedbackMsg('正在请求通道测试...');
    const res = await bridge.testChannel(kind);
    setFeedbackMsg(res.message);
  };

  const handleProbe = async () => {
    if (probing) return;
    setProbing(true);
    try {
      const report = await bridge.probeEndpoints();
      setEndpoints(report);
      setFeedbackMsg(null);
    } catch (err) {
      setFeedbackMsg(`节点测速失败：${String(err)}`);
    } finally {
      setProbing(false);
    }
  };

  const applySettingsSafely = async (patch: Partial<AppSettings>) => {
    const prev = latestSettingsRef.current;
    const next: AppSettings = { ...prev, ...patch };
    latestSettingsRef.current = next;
    try {
      await onSaveSettings(next);
      setFeedbackMsg(null);
    } catch (err) {
      latestSettingsRef.current = prev;
      setFeedbackMsg(`保存配置失败：${String(err)}`);
    }
  };

  const updateProxyMode = async (kind: 'direct_first_auto' | 'system_proxy' | 'custom_proxy') => {
    const nextProxy: ProxyMode =
      kind === 'custom_proxy' ? { kind: 'custom_proxy', url: customProxyUrl } : { kind };
    await applySettingsSafely({ proxy_mode: nextProxy });
  };

  const activeVoiceKind: ChannelKind =
    settings.voice_phone_provider === 'Miaotixing'
      ? 'VoicePhoneMiaotixing'
      : 'VoicePhonePushPlus';

  const voiceSecretConfigured =
    settings.voice_phone_provider === 'Miaotixing'
      ? Boolean(secretStatus?.has_miaotixing_id)
      : Boolean(secretStatus?.has_pushplus_token);
  const voiceReady = settings.voice_phone_enabled && voiceSecretConfigured;
  const pushplusConfigured = Boolean(secretStatus?.has_pushplus_token);
  const feishuConfigured = Boolean(secretStatus?.has_feishu_webhook);

  return (
    <div className="bn-drawer-backdrop" onClick={onClose}>
      <aside
        className="bn-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="通知与网络配置抽屉"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bn-drawer-handle" aria-hidden="true" />
        <div
          style={{
            height: 54,
            padding: '0 18px',
            borderBottom: '1px solid var(--color-LineSubtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <span style={{ fontSize: 16, fontWeight: 700 }}>通知电话与免梯网络中枢</span>
          <button type="button" className="bn-tiny-btn" onClick={onClose}>
            关闭
          </button>
        </div>

        <div className="bn-line-tabs" style={{ gap: 14, overflowX: 'auto' }}>
          <button
            type="button"
            className={`bn-line-tab ${activeTab === 'notify' ? 'active' : ''}`}
            onClick={() => setActiveTab('notify')}
          >
            通知与电话
          </button>
          <button
            type="button"
            className={`bn-line-tab ${activeTab === 'network' ? 'active' : ''}`}
            onClick={() => setActiveTab('network')}
          >
            免梯网络
          </button>
          <button
            type="button"
            className={`bn-line-tab ${activeTab === 'api' ? 'active' : ''}`}
            onClick={() => setActiveTab('api')}
          >
            只读 API 对照
          </button>
          <button
            type="button"
            className={`bn-line-tab ${activeTab === 'update' ? 'active' : ''}`}
            onClick={() => setActiveTab('update')}
          >
            版本更新
          </button>
          <button
            type="button"
            className="bn-tiny-btn"
            style={{ marginLeft: 'auto', flexShrink: 0 }}
            disabled={probing}
            onClick={() => {
              setActiveTab('network');
              void handleProbe();
            }}
          >
            网络测速诊断
          </button>
        </div>

        {feedbackMsg && (
          <div
            style={{
              margin: '12px 18px 0',
              padding: '8px 12px',
              borderRadius: 6,
              background: 'var(--color-CardBg)',
              border: '1px solid var(--color-PrimaryYellow)',
              color: 'var(--color-PrimaryYellow)',
              fontSize: 12,
            }}
          >
            {feedbackMsg}
          </div>
        )}

        {activeTab === 'notify' && (
          <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div
              style={{
                background: 'var(--color-CardBg)',
                borderRadius: 8,
                padding: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 13 }}>1. 国内免折腾语音电话直呼 (防骚扰冷却锁)</div>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>启用紧急语音电话呼叫</span>
                <input
                  type="checkbox"
                  checked={settings.voice_phone_enabled}
                  onChange={(e) =>
                    void applySettingsSafely({ voice_phone_enabled: e.target.checked })
                  }
                  style={{ accentColor: '#FCD535' }}
                />
              </label>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <span style={{ color: 'var(--color-SecondaryText)' }}>运营商通道</span>
                <select
                  value={settings.voice_phone_provider}
                  onChange={(e) =>
                    void applySettingsSafely({
                      voice_phone_provider: e.target.value as VoicePhoneProvider,
                    })
                  }
                  style={{
                    height: 32,
                    background: 'var(--color-Input)',
                    color: 'var(--color-PrimaryText)',
                    border: '1px solid var(--color-Line)',
                    borderRadius: 6,
                    padding: '0 10px',
                  }}
                >
                  <option value="PushPlusVoice">PushPlus 语音电话</option>
                  <option value="Miaotixing">喵提醒语音直呼</option>
                </select>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <span style={{ color: 'var(--color-SecondaryText)' }}>同标的防轰炸冷却秒数</span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="同标的防轰炸冷却秒数"
                  value={cooldownText}
                  onChange={(e) => setCooldownText(e.target.value)}
                  onBlur={() => {
                    const parsed = Number(cooldownText.trim());
                    const nextSecs =
                      Number.isFinite(parsed) && cooldownText.trim() !== ''
                        ? Math.max(60, Math.round(parsed))
                        : 300;
                    setCooldownText(String(nextSecs));
                    if (nextSecs !== settings.phone_cooldown_secs) {
                      void applySettingsSafely({ phone_cooldown_secs: nextSecs });
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.currentTarget.blur();
                    }
                  }}
                  className="num"
                  style={{
                    width: 96,
                    height: 30,
                    background: 'var(--color-Input)',
                    color: 'var(--color-PrimaryText)',
                    border: '1px solid var(--color-Line)',
                    borderRadius: 4,
                    padding: '0 8px',
                    textAlign: 'right',
                  }}
                />
              </div>

              <div style={{ marginTop: 4 }}>
                <div style={{ color: 'var(--color-TertiaryText)', marginBottom: 4 }}>
                  PushPlus Token（微信推送 + 语音电话共用 · 当前：{formatSecretStatusLabel(secretStatus?.pushplus_token_masked)}）
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <div className="bn-field" style={{ flex: 1, height: 34 }}>
                    <input
                      type="password"
                      placeholder="输入 PushPlus Token"
                      value={pushplusInput}
                      onChange={(e) => setPushplusInput(e.target.value)}
                    />
                  </div>
                  <button type="button" className="bn-btn-gray" onClick={() => void handleSavePushPlus()}>
                    保存 PushPlus 密钥
                  </button>
                </div>
              </div>

              <div>
                <div style={{ color: 'var(--color-TertiaryText)', marginBottom: 4 }}>
                  喵提醒双保险 ID（当前：{formatSecretStatusLabel(secretStatus?.miaotixing_id_masked)}）
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <div className="bn-field" style={{ flex: 1, height: 34 }}>
                    <input
                      type="password"
                      placeholder="输入喵提醒码 ID"
                      value={miaotixingInput}
                      onChange={(e) => setMiaotixingInput(e.target.value)}
                    />
                  </div>
                  <button type="button" className="bn-btn-gray" onClick={() => void handleSaveMiaotixing()}>
                    保存喵提醒密钥
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <button
                  type="button"
                  className={voiceReady ? 'bn-btn-yellow' : 'bn-btn-gray'}
                  disabled={!voiceSecretConfigured}
                  title={!voiceSecretConfigured ? '请先在上方保存语音通道密钥' : undefined}
                  style={{
                    flex: 1,
                    opacity: voiceSecretConfigured ? 1 : 0.55,
                    cursor: voiceSecretConfigured ? 'pointer' : 'not-allowed',
                  }}
                  onClick={() => void handleTestChannel(activeVoiceKind)}
                >
                  拨打测试电话
                </button>
                <button
                  type="button"
                  className="bn-btn-gray"
                  disabled={!pushplusConfigured}
                  title={!pushplusConfigured ? '请先在上方保存 PushPlus Token' : undefined}
                  style={{
                    opacity: pushplusConfigured ? 1 : 0.55,
                    cursor: pushplusConfigured ? 'pointer' : 'not-allowed',
                  }}
                  onClick={() => void handleTestChannel('WechatPushPlus')}
                >
                  发送微信测试
                </button>
              </div>
              {!voiceReady && (
                <div style={{ fontSize: 11, color: 'var(--color-TertiaryText)', lineHeight: '16px' }}>
                  {!voiceSecretConfigured
                    ? `前置提示：请先在上方保存 ${settings.voice_phone_provider === 'Miaotixing' ? '喵提醒双保险 ID' : 'PushPlus Token'}，开启开关后即可拨打测试电话。`
                    : '前置提示：密钥已保存，开启上方「启用紧急语音电话呼叫」开关后即可真实拨号。'}
                </div>
              )}
            </div>

            <div
              style={{
                background: 'var(--color-CardBg)',
                borderRadius: 8,
                padding: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 13 }}>2. 飞书卡片 / WxPusher / 置顶语音念单</div>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>开启桌面信号弹窗（默认关闭，仅右下角单处弹出）</span>
                <input
                  type="checkbox"
                  checked={settings.popup_enabled}
                  onChange={(e) =>
                    void applySettingsSafely({ popup_enabled: e.target.checked })
                  }
                  style={{ accentColor: '#FCD535' }}
                />
              </label>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>自然语音 TTS 实时念单</span>
                <input
                  type="checkbox"
                  checked={settings.tts_enabled}
                  onChange={(e) =>
                    void applySettingsSafely({ tts_enabled: e.target.checked })
                  }
                  style={{ accentColor: '#FCD535' }}
                />
              </label>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>个人微信推送 (PushPlus)</span>
                <input
                  type="checkbox"
                  checked={settings.wechat_pushplus_enabled}
                  onChange={(e) =>
                    void applySettingsSafely({ wechat_pushplus_enabled: e.target.checked })
                  }
                  style={{ accentColor: '#FCD535' }}
                />
              </label>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>飞书机器人富文本卡片（当前：{formatSecretStatusLabel(secretStatus?.feishu_webhook_masked)}）</span>
                <input
                  type="checkbox"
                  checked={settings.feishu_enabled}
                  onChange={(e) =>
                    void applySettingsSafely({ feishu_enabled: e.target.checked })
                  }
                  style={{ accentColor: '#FCD535' }}
                />
              </label>

              <div style={{ display: 'flex', gap: 8 }}>
                <div className="bn-field" style={{ flex: 1, height: 34 }}>
                  <input
                    type="password"
                    placeholder="飞书 Webhook 地址"
                    value={feishuInput}
                    onChange={(e) => setFeishuInput(e.target.value)}
                  />
                </div>
                <button type="button" className="bn-btn-gray" onClick={() => void handleSaveFeishu()}>
                  保存飞书
                </button>
                <button
                  type="button"
                  className="bn-btn-gray"
                  disabled={!feishuConfigured}
                  title={!feishuConfigured ? '请先保存飞书 Webhook 地址' : undefined}
                  style={{
                    opacity: feishuConfigured ? 1 : 0.55,
                    cursor: feishuConfigured ? 'pointer' : 'not-allowed',
                  }}
                  onClick={() => void handleTestChannel('FeishuWebhook')}
                >
                  测飞书
                </button>
              </div>

              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>WxPusher 微信通道（UID：{formatSecretStatusLabel(secretStatus?.wxpusher_uid_masked)}）</span>
                <input
                  type="checkbox"
                  checked={settings.wxpusher_enabled}
                  onChange={(e) =>
                    void applySettingsSafely({ wxpusher_enabled: e.target.checked })
                  }
                  style={{ accentColor: '#FCD535' }}
                />
              </label>
              <div style={{ display: 'flex', gap: 6 }}>
                <div className="bn-field" style={{ flex: 1, height: 32 }}>
                  <input
                    type="password"
                    placeholder="AppToken"
                    value={wxAppTokenInput}
                    onChange={(e) => setWxAppTokenInput(e.target.value)}
                  />
                </div>
                <div className="bn-field" style={{ flex: 1, height: 32 }}>
                  <input
                    placeholder="WxPusher UID"
                    value={wxUidInput}
                    onChange={(e) => setWxUidInput(e.target.value)}
                  />
                </div>
                <button type="button" className="bn-btn-gray" onClick={() => void handleSaveWxPusher()}>
                  保存
                </button>
              </div>

              <div style={{ marginTop: 4 }}>
                <div style={{ color: 'var(--color-TertiaryText)', marginBottom: 4 }}>
                  可选 CoinGlass Open API Key（爆仓增强 · 当前：{formatSecretStatusLabel(secretStatus?.coinglass_api_key_masked)}）
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <div className="bn-field" style={{ flex: 1, height: 32 }}>
                    <input
                      type="password"
                      placeholder="选填 CoinGlass API Key"
                      value={coinglassKeyInput}
                      onChange={(e) => setCoinglassKeyInput(e.target.value)}
                    />
                  </div>
                  <button type="button" className="bn-btn-gray" onClick={() => void handleSaveCoinGlass()}>
                    保存 CG Key
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'network' && (
          <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div
              style={{
                background: 'var(--color-CardBg)',
                borderRadius: 8,
                padding: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 13 }}>币安免梯子智能多域名连接策略</div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="radio"
                  name="proxy_mode"
                  checked={settings.proxy_mode.kind === 'direct_first_auto'}
                  onChange={() => void updateProxyMode('direct_first_auto')}
                  style={{ accentColor: '#FCD535' }}
                />
                <span>免梯子官方多域名并发测速直连优先（阻断自动故障转移）</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="radio"
                  name="proxy_mode"
                  checked={settings.proxy_mode.kind === 'system_proxy'}
                  onChange={() => void updateProxyMode('system_proxy')}
                  style={{ accentColor: '#FCD535' }}
                />
                <span>跟随本机系统代理</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="radio"
                  name="proxy_mode"
                  checked={settings.proxy_mode.kind === 'custom_proxy'}
                  onChange={() => void updateProxyMode('custom_proxy')}
                  style={{ accentColor: '#FCD535' }}
                />
                <span>固定自定义代理地址</span>
              </label>
              {settings.proxy_mode.kind === 'custom_proxy' && (
                <div style={{ display: 'flex', gap: 8 }}>
                  <div className="bn-field" style={{ flex: 1, height: 34 }}>
                    <input
                      value={customProxyUrl}
                      onChange={(e) => setCustomProxyUrl(e.target.value)}
                      placeholder="http://127.0.0.1:7890"
                    />
                  </div>
                  <button
                    type="button"
                    className="bn-btn-gray"
                    onClick={() =>
                      void applySettingsSafely({
                        proxy_mode: { kind: 'custom_proxy', url: customProxyUrl },
                      })
                    }
                  >
                    应用
                  </button>
                </div>
              )}
            </div>

            <div style={{ background: 'var(--color-CardBg)', borderRadius: 8, padding: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontWeight: 700 }}>节点健康度与实时延迟</span>
                <button
                  type="button"
                  className="bn-btn-yellow"
                  disabled={probing}
                  onClick={() => void handleProbe()}
                >
                  {probing ? '测速中...' : '立即并发重测'}
                </button>
              </div>
              <table className="bn-tbl num">
                <thead>
                  <tr>
                    <th>节点域名</th>
                    <th>状态</th>
                    <th>延迟</th>
                  </tr>
                </thead>
                <tbody>
                  {endpoints.map((ep) => (
                    <tr key={ep.base_url}>
                      <td>{ep.base_url}</td>
                      <td style={{ color: ep.healthy ? 'var(--color-Buy)' : 'var(--color-Sell)' }}>
                        {ep.healthy
                          ? ep.via_proxy
                            ? '代理连通'
                            : '免梯直连'
                          : ep.last_error ?? '不可达'}
                      </td>
                      <td>{ep.latency_ms !== null ? `${ep.latency_ms} ms` : '--'}</td>
                    </tr>
                  ))}
                  {endpoints.length === 0 && (
                    <tr>
                      <td colSpan={3} style={{ color: 'var(--color-TertiaryText)' }}>
                        点击上方“测速”并发测量全部主备节点延迟
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'api' && (
          <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div
              style={{
                background: 'var(--color-CardBg)',
                borderRadius: 8,
                padding: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 13 }}>
                可选个人只读 Binance API 持仓对照（默认关闭）
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: 'var(--color-SecondaryText)',
                  lineHeight: '18px',
                  padding: '8px 10px',
                  borderRadius: 6,
                  background: 'var(--color-BasicBg)',
                  border: '1px solid var(--color-Line)',
                }}
              >
                安全声明：仅在用户主动启用时调用只读 GET 查询接口（账户余额与持仓风险），程序内无任何下单或划转指令。当前系统加密后端：
                <b style={{ color: 'var(--color-PrimaryYellow)' }}>
                  {' '}
                  {secretStatus?.secret_storage_backend || '本机密钥保护'}
                </b>
              </div>

              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>启用个人只读 API 仓位对照</span>
                <input
                  type="checkbox"
                  aria-label="启用个人只读 API 仓位对照"
                  checked={settings.personal_readonly_api_enabled}
                  onChange={(e) =>
                    void applySettingsSafely({
                      personal_readonly_api_enabled: e.target.checked,
                    })
                  }
                  style={{ accentColor: '#FCD535' }}
                />
              </label>

              <div>
                <div style={{ color: 'var(--color-TertiaryText)', marginBottom: 4 }}>
                  Binance 只读 API Key（当前：{formatSecretStatusLabel(secretStatus?.binance_readonly_api_key_masked)}）
                </div>
                <div className="bn-field" style={{ height: 34 }}>
                  <input
                    type="password"
                    placeholder="输入仅含读取权限的 Binance API Key"
                    value={bnReadOnlyKeyInput}
                    onChange={(e) => setBnReadOnlyKeyInput(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <div style={{ color: 'var(--color-TertiaryText)', marginBottom: 4 }}>
                  Binance 只读 API Secret（当前：{formatSecretStatusLabel(secretStatus?.binance_readonly_api_secret_masked)}）
                </div>
                <div className="bn-field" style={{ height: 34 }}>
                  <input
                    type="password"
                    placeholder="输入 Binance API Secret（本机加密存储）"
                    value={bnReadOnlySecretInput}
                    onChange={(e) => setBnReadOnlySecretInput(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                <button
                  type="button"
                  className="bn-btn-yellow"
                  style={{ flex: 1, minWidth: 140 }}
                  onClick={() => void handleSavePersonalReadOnlyApi()}
                >
                  保存只读 API 密钥
                </button>
                <button
                  type="button"
                  className="bn-btn-gray"
                  disabled={!settings.personal_readonly_api_enabled || testingPersonalApi}
                  onClick={() => void handleTestPersonalReadOnlyApi()}
                >
                  {testingPersonalApi ? '连接中...' : '测试只读连接'}
                </button>
                <button
                  type="button"
                  className="bn-btn-gray"
                  onClick={() => void handleClearPersonalReadOnlyApi()}
                >
                  清除个人 API 密钥
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'update' && (
          <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div
              className="num"
              style={{
                background: 'var(--color-CardBg)',
                border: '1px solid var(--color-Line)',
                borderRadius: 10,
                padding: 16,
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>应用内安全签名在线更新</div>
                <span
                  style={{
                    background: 'rgba(46, 189, 133, 0.14)',
                    color: 'var(--color-Buy)',
                    padding: '2px 8px',
                    borderRadius: 4,
                    fontSize: 11,
                    fontWeight: 600,
                  }}
                >
                  当前版本 v{updateInfo?.current_version ?? '0.1.0'}
                </span>
              </div>

              <div
                style={{
                  background: 'var(--color-Input)',
                  border: '1px solid var(--color-LineSubtle)',
                  borderRadius: 8,
                  padding: '10px 12px',
                  fontSize: 12,
                  lineHeight: 1.6,
                  color: 'var(--color-SecondaryText)',
                }}
              >
                <div style={{ color: 'var(--color-Buy)', fontWeight: 600, marginBottom: 2 }}>
                  升级仅替换程序本体，本地配置与数据库完整保留
                </div>
                所有语音电话/飞书密钥（DPAPI 加密）、VIP 跟单列表、异动阈值与点位闹钟均独立存于本机应用数据目录，在线升级或覆盖安装都不会丢失。
              </div>

              {updateInfo?.update_available && updateInfo.latest_version ? (
                <div
                  style={{
                    background: 'var(--color-Input)',
                    border: '1px solid var(--color-PrimaryYellow)',
                    borderRadius: 8,
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ fontWeight: 700, color: 'var(--color-PrimaryYellow)', fontSize: 13 }}>
                    发现新版本 v{updateInfo.latest_version}
                  </div>
                  {updateInfo.release_notes && (
                    <div
                      style={{
                        color: 'var(--color-SecondaryText)',
                        fontSize: 12,
                        whiteSpace: 'pre-wrap',
                        lineHeight: 1.5,
                      }}
                    >
                      {updateInfo.release_notes}
                    </div>
                  )}
                </div>
              ) : (
                <div style={{ color: 'var(--color-TertiaryText)', fontSize: 12, lineHeight: 1.5 }}>
                  {updateInfo && !updateInfo.supported
                    ? '当前运行在浏览器预览或移动端环境，支持直接从 GitHub Releases 下载安装包/APK 覆盖升级，本地配置同样完整保留。'
                    : checkingUpdate
                      ? '正在校验 GitHub Releases 最新签名清单...'
                      : '当前已是最新版本（支持开机自动检查与上方“检查更新”手动触发，会复用你配置的自定义代理）。'}
                </div>
              )}

              {installingUpdate && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                    <span style={{ color: 'var(--color-SecondaryText)' }}>正在下载并校验更新包签名...</span>
                    <span style={{ color: 'var(--color-PrimaryYellow)', fontWeight: 600 }}>
                      {updateProgress?.percent != null ? `${updateProgress.percent}%` : '准备中'}
                      {updateProgress?.total_bytes
                        ? ` · ${formatBytesMb(updateProgress.downloaded_bytes)} / ${formatBytesMb(updateProgress.total_bytes)}`
                        : ''}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={updateProgress?.percent ?? 0}
                    style={{
                      height: 8,
                      borderRadius: 4,
                      background: 'var(--color-Input)',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${updateProgress?.percent ?? 12}%`,
                        height: '100%',
                        background: 'var(--color-BtnBg)',
                        transition: 'width 150ms linear',
                      }}
                    />
                  </div>
                </div>
              )}

              {updateError && (
                <div
                  style={{
                    background: 'rgba(246, 70, 93, 0.12)',
                    border: '1px solid var(--color-Sell)',
                    borderRadius: 8,
                    padding: '8px 12px',
                    color: 'var(--color-Sell)',
                    fontSize: 12,
                    lineHeight: 1.5,
                  }}
                >
                  <div>{updateError}</div>
                  <div style={{ color: 'var(--color-TertiaryText)', marginTop: 4 }}>
                    兜底方案：若网络无法直连 GitHub，可在“免梯网络”配置自定义代理后重试，或直接前往 GitHub Releases 页面下载安装包覆盖安装。
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
                <button
                  type="button"
                  className="bn-btn-gray"
                  disabled={checkingUpdate || installingUpdate}
                  onClick={() => void onCheckUpdate?.()}
                >
                  {checkingUpdate ? '检查中...' : '检查更新'}
                </button>
                {updateInfo?.update_available && (
                  <button
                    type="button"
                    className="bn-btn-yellow"
                    style={{ flex: 1, minWidth: 160 }}
                    disabled={installingUpdate}
                    onClick={() => void onInstallUpdate?.()}
                  >
                    {installingUpdate ? '正在下载并安装...' : '立即在线更新并重启'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
});
