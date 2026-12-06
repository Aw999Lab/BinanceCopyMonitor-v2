import { useEffect, useState } from 'react';
import type {
  AppSettings,
  BcmBridge,
  ChannelKind,
  EndpointHealth,
  ProxyMode,
  SecretStatus,
  VoicePhoneProvider,
} from '../../bridge/types';

interface DrawerProps {
  open: boolean;
  initialTab?: 'notify' | 'network' | 'api';
  onClose: () => void;
  settings: AppSettings;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  bridge: BcmBridge;
}

export function NotificationAndNetDrawer({
  open,
  initialTab = 'notify',
  onClose,
  settings,
  onSaveSettings,
  bridge,
}: DrawerProps) {
  const [activeTab, setActiveTab] = useState<'notify' | 'network' | 'api'>(initialTab);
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

  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [endpoints, setEndpoints] = useState<EndpointHealth[]>([]);
  const [probing, setProbing] = useState(false);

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
    await bridge.saveSecret('feishu_webhook', feishuInput);
    setFeishuInput('');
    await refreshSecrets();
    setFeedbackMsg('飞书机器人 Webhook 已加密保存');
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
    await applySettingsSafely({ ...settings, personal_readonly_api_enabled: false });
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
    setProbing(true);
    try {
      const report = await bridge.probeEndpoints();
      setEndpoints(report);
    } finally {
      setProbing(false);
    }
  };

  const applySettingsSafely = async (next: AppSettings) => {
    try {
      await onSaveSettings(next);
      setFeedbackMsg(null);
    } catch (err) {
      setFeedbackMsg(`保存配置失败：${String(err)}`);
    }
  };

  const updateProxyMode = async (kind: 'direct_first_auto' | 'system_proxy' | 'custom_proxy') => {
    const nextProxy: ProxyMode =
      kind === 'custom_proxy' ? { kind: 'custom_proxy', url: customProxyUrl } : { kind };
    await applySettingsSafely({ ...settings, proxy_mode: nextProxy });
  };

  const activeVoiceKind: ChannelKind =
    settings.voice_phone_provider === 'Miaotixing'
      ? 'VoicePhoneMiaotixing'
      : 'VoicePhonePushPlus';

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

        <div className="bn-line-tabs">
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
            className="bn-tiny-btn"
            style={{ marginLeft: 'auto', flexShrink: 0 }}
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
                    void onSaveSettings({ ...settings, voice_phone_enabled: e.target.checked })
                  }
                  style={{ accentColor: '#FCD535' }}
                />
              </label>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <span style={{ color: 'var(--color-SecondaryText)' }}>运营商通道</span>
                <select
                  value={settings.voice_phone_provider}
                  onChange={(e) =>
                    void onSaveSettings({
                      ...settings,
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
                  type="number"
                  min={60}
                  step={30}
                  value={settings.phone_cooldown_secs}
                  onChange={(e) =>
                    void onSaveSettings({
                      ...settings,
                      phone_cooldown_secs: Math.max(60, Number(e.target.value) || 300),
                    })
                  }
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
                  PushPlus Token（微信推送 + 语音电话共用 · 当前：{secretStatus?.pushplus_token_masked ?? '<empty>'}）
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
                  喵提醒双保险 ID（当前：{secretStatus?.miaotixing_id_masked ?? '<empty>'}）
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
                  className="bn-btn-yellow"
                  style={{ flex: 1 }}
                  onClick={() => void handleTestChannel(activeVoiceKind)}
                >
                  拨打测试电话
                </button>
                <button
                  type="button"
                  className="bn-btn-gray"
                  onClick={() => void handleTestChannel('WechatPushPlus')}
                >
                  发送微信测试
                </button>
              </div>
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
                <span>独立置顶无边框信号卡</span>
                <input
                  type="checkbox"
                  checked={settings.popup_enabled}
                  onChange={(e) =>
                    void onSaveSettings({ ...settings, popup_enabled: e.target.checked })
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
                    void onSaveSettings({ ...settings, tts_enabled: e.target.checked })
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
                    void onSaveSettings({ ...settings, wechat_pushplus_enabled: e.target.checked })
                  }
                  style={{ accentColor: '#FCD535' }}
                />
              </label>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>飞书机器人富文本卡片（当前：{secretStatus?.feishu_webhook_masked ?? '<empty>'}）</span>
                <input
                  type="checkbox"
                  checked={settings.feishu_enabled}
                  onChange={(e) =>
                    void onSaveSettings({ ...settings, feishu_enabled: e.target.checked })
                  }
                  style={{ accentColor: '#FCD535' }}
                />
              </label>

              <div style={{ display: 'flex', gap: 8 }}>
                <div className="bn-field" style={{ flex: 1, height: 34 }}>
                  <input
                    type="password"
                    placeholder="输入飞书机器人 Webhook 地址"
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
                  onClick={() => void handleTestChannel('FeishuWebhook')}
                >
                  测飞书
                </button>
              </div>

              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>WxPusher 微信通道（UID：{secretStatus?.wxpusher_uid_masked ?? '<empty>'}）</span>
                <input
                  type="checkbox"
                  checked={settings.wxpusher_enabled}
                  onChange={(e) =>
                    void onSaveSettings({ ...settings, wxpusher_enabled: e.target.checked })
                  }
                  style={{ accentColor: '#FCD535' }}
                />
              </label>
              <div style={{ display: 'flex', gap: 6 }}>
                <div className="bn-field" style={{ flex: 1, height: 32 }}>
                  <input
                    type="password"
                    placeholder="WxPusher AppToken"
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
                  可选 CoinGlass Open API Key（爆仓增强 · 当前：{secretStatus?.coinglass_api_key_masked ?? '<empty>'}）
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <div className="bn-field" style={{ flex: 1, height: 32 }}>
                    <input
                      type="password"
                      placeholder="选填 CoinGlass API Key（不填默认使用币安官方流）"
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
                        ...settings,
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
                <button type="button" className="bn-btn-yellow" onClick={() => void handleProbe()}>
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
                      ...settings,
                      personal_readonly_api_enabled: e.target.checked,
                    })
                  }
                  style={{ accentColor: '#FCD535' }}
                />
              </label>

              <div>
                <div style={{ color: 'var(--color-TertiaryText)', marginBottom: 4 }}>
                  Binance 只读 API Key（当前：{secretStatus?.binance_readonly_api_key_masked ?? '<empty>'}）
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
                  Binance 只读 API Secret（当前：{secretStatus?.binance_readonly_api_secret_masked ?? '<empty>'}）
                </div>
                <div className="bn-field" style={{ height: 34 }}>
                  <input
                    type="password"
                    placeholder="输入 Binance API Secret（本机加密存储，永不明文落盘）"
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
      </aside>
    </div>
  );
}
