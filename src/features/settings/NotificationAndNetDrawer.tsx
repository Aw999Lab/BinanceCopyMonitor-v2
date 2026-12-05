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
  onClose: () => void;
  settings: AppSettings;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  bridge: BcmBridge;
}

export function NotificationAndNetDrawer({
  open,
  onClose,
  settings,
  onSaveSettings,
  bridge,
}: DrawerProps) {
  const [activeTab, setActiveTab] = useState<'notify' | 'network'>('notify');
  const [secretStatus, setSecretStatus] = useState<SecretStatus | null>(null);

  const [pushplusInput, setPushplusInput] = useState('');
  const [feishuInput, setFeishuInput] = useState('');
  const [miaotixingInput, setMiaotixingInput] = useState('');
  const [wxAppTokenInput, setWxAppTokenInput] = useState('');
  const [wxUidInput, setWxUidInput] = useState('');
  const [coinglassKeyInput, setCoinglassKeyInput] = useState('');
  const [customProxyUrl, setCustomProxyUrl] = useState(
    settings.proxy_mode.kind === 'custom_proxy' ? settings.proxy_mode.url : 'http://127.0.0.1:7890',
  );

  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [endpoints, setEndpoints] = useState<EndpointHealth[]>([]);
  const [probing, setProbing] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void bridge.getSecretStatus().then((st) => {
      if (!cancelled) setSecretStatus(st);
    });
    return () => {
      cancelled = true;
    };
  }, [open, bridge]);

  if (!open) return null;

  const refreshSecrets = async () => {
    const st = await bridge.getSecretStatus();
    setSecretStatus(st);
  };

  const handleSavePushPlus = async () => {
    await bridge.saveSecret('pushplus_token', pushplusInput);
    setPushplusInput('');
    await refreshSecrets();
    setFeedbackMsg('PushPlus 密钥已通过本机 DPAPI 加密保存');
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
    await refreshSecrets();
    setFeedbackMsg('CoinGlass Open API Key 已通过 DPAPI 加密保存');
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
        aria-label="通知与网络配置抽屉"
        onClick={(e) => e.stopPropagation()}
      >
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
            通知与电话直呼
          </button>
          <button
            type="button"
            className={`bn-line-tab ${activeTab === 'network' ? 'active' : ''}`}
            onClick={() => setActiveTab('network')}
          >
            免梯多域名网络
          </button>
          <button
            type="button"
            className="bn-tiny-btn"
            style={{ marginLeft: 'auto' }}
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

        {activeTab === 'notify' ? (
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
        ) : (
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
                        点击上方“网络测速诊断”并发测量全部主备节点延迟
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
