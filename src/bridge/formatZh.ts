import type { ProxyMode } from './types';

const CHANNEL_LABEL_ZH: Record<string, string> = {
  FeishuWebhook: '飞书卡片',
  WechatPushPlus: 'PushPlus 微信',
  WechatWxPusher: 'WxPusher 微信',
  VoicePhonePushPlus: 'PushPlus 语音电话',
  VoicePhoneMiaotixing: '喵提醒语音电话',
  Popup: '本机置顶弹窗',
  TTS: '语音播报',
};

const FIELD_LABEL_ZH: Record<string, string> = {
  feishu_webhook_url: '飞书 Webhook 地址',
  pushplus_token: 'PushPlus Token',
  wxpusher_app_token: 'WxPusher AppToken',
  wxpusher_uid: 'WxPusher UID',
  miaotixing_id: '喵提醒 ID',
};

/** Maps internal Rust `ChannelKind` / legacy channel identifiers into readable Chinese names. */
export function formatChannelLabelZh(channel: string): string {
  const trimmed = channel.trim();
  return CHANNEL_LABEL_ZH[trimmed] ?? trimmed;
}

/** Formats stored alert delivery channels, distinguishing disabled-popup local logs from active popup delivery. */
export function formatDeliveredChannelsZh(channels: string[], popupEnabled: boolean): string {
  if (!channels || channels.length === 0) {
    return popupEnabled ? '本机置顶弹窗' : '仅本地记录（弹窗已关闭）';
  }
  return channels.map(formatChannelLabelZh).join('、');
}

function replaceChannelAndFieldTokens(text: string): string {
  let out = text;
  for (const [key, label] of Object.entries(CHANNEL_LABEL_ZH)) {
    if (out.includes(key)) {
      out = out.replaceAll(key, label);
    }
  }
  for (const [key, label] of Object.entries(FIELD_LABEL_ZH)) {
    if (out.includes(key)) {
      out = out.replaceAll(key, label);
    }
  }
  return out;
}

/**
 * Translates raw English transport/endpoint/notification/updater errors into actionable
 * Simplified Chinese guidance while preserving already-localized Chinese messages.
 */
export function formatUserErrorZh(
  err: unknown,
  options?: { proxyMode?: ProxyMode },
): string {
  const raw = (err instanceof Error ? err.message : String(err ?? ''))
    .replace(/^Error:\s*/i, '')
    .trim();
  if (!raw) {
    return '操作失败，请稍后重试';
  }

  const normalized = replaceChannelAndFieldTokens(raw);
  const lower = normalized.toLowerCase();
  const usingProxy =
    options?.proxyMode?.kind === 'system_proxy' ||
    options?.proxyMode?.kind === 'custom_proxy';

  if (lower.includes('all endpoints failed') || normalized.includes('全部币安节点均不可用')) {
    const hasRegionRestriction =
      /\b(?:451|403)\b|地区|防火墙|region or firewall blocked/i.test(normalized);
    if (usingProxy) {
      return hasRegionRestriction
        ? '当前代理下全部币安节点均不可用（含地区限制 HTTP 451/403），请更换新加坡/日本/香港等非受限地区节点、检查代理端口，或切回「免梯直连优先」重试'
        : '当前代理下全部币安节点均不可用，请更换非受限地区节点、检查代理端口，或切回「免梯直连优先」重试';
    }
    return hasRegionRestriction
      ? '全部币安节点均不可用（含地区或防火墙限制 HTTP 451/403），请在「免梯网络」开启系统/自定义代理（建议新加坡/日本/香港等非受限节点）或稍后重试'
      : '全部币安节点均不可用，请在「免梯网络」开启系统/自定义代理或稍后重试';
  }

  const regionMatch =
    normalized.match(/region or firewall blocked:\s*HTTP\s*(\d+)/i) ??
    normalized.match(/当前节点受地区或防火墙限制（HTTP\s*(\d+)）/) ??
    normalized.match(/^HTTP\s*(451|403)\b/i);
  if (regionMatch) {
    const code = regionMatch[1];
    if (usingProxy) {
      return `当前代理出口地区受币安合约限制（HTTP ${code}），请更换新加坡/日本/香港等非受限地区节点，或切回「免梯直连优先」重试`;
    }
    return `当前节点受地区或防火墙限制（HTTP ${code}）：出口所在地区受限，系统将自动切换备用域名，或可在「免梯网络」开启系统/自定义代理（建议新加坡/日本/香港等非受限节点）`;
  }

  if (lower.includes('ip banned') || /http\s*418\b/i.test(normalized)) {
    if (
      normalized.includes('冷却封禁') ||
      normalized.includes('临时冷却') ||
      normalized.includes('冷却中')
    ) {
      return normalized;
    }
    return '当前出口 IP 触发币安冷却封禁（HTTP 418），请等待冷却结束或切换代理节点';
  }

  if (lower.includes('rate limited') || /\bhttp\s*429\b/i.test(normalized) || normalized.includes('90801003')) {
    if (normalized.includes('请求过于频繁') || normalized.includes('触发限流')) {
      return normalized;
    }
    return '币安接口请求过于频繁，系统将自动退避重试';
  }

  if (lower.includes('binance business busy') || normalized.includes('11012005')) {
    if (normalized.includes('服务繁忙')) {
      return normalized;
    }
    return '币安服务繁忙，系统将自动重试';
  }

  if (lower.includes('binance api auth or permission error')) {
    return '币安 API 鉴权或权限失败，请核对只读 API Key/Secret 及合约读取权限或 IP 白名单';
  }

  if (lower.includes('custom proxy url must not be empty')) {
    return '自定义代理地址不能为空，请填写 http://、https:// 或 socks5:// 开头的代理地址';
  }

  if (lower.includes('custom proxy url must start with')) {
    return '自定义代理地址必须以 http://、https:// 或 socks5:// 开头';
  }

  if (lower.includes('invalid custom proxy url')) {
    return '自定义代理地址格式无效，请核对端口与协议格式';
  }

  if (lower.includes('empty response body from notification provider')) {
    return '通知服务返回空响应，请稍后重试或核对密钥是否有效';
  }

  if (lower.includes('provider response missing expected status code field')) {
    return '通知服务响应缺少状态码字段，请核对接口地址或密钥配置';
  }

  const mustNotBeEmptyMatch = normalized.match(/^(.+?)\s+must not be empty$/i);
  if (mustNotBeEmptyMatch) {
    return `${mustNotBeEmptyMatch[1].trim()} 不能为空，请先填写并保存配置`;
  }

  const mustStartWithMatch = normalized.match(/^(.+?)\s+must start with\s+(.+)$/i);
  if (mustStartWithMatch) {
    return `${mustStartWithMatch[1].trim()} 格式无效，请以 ${mustStartWithMatch[2].trim()} 开头`;
  }

  if (lower.includes('sqlite operation failed')) {
    return '本地数据库读写失败，请检查磁盘权限或重启客户端后重试';
  }

  if (lower.includes('json serialization failed')) {
    return '本地配置数据格式序列化失败，请重试';
  }

  if (
    lower.includes('failed to encrypt secret') ||
    lower.includes('failed to decrypt stored secret')
  ) {
    return '本机密钥加密或解密失败，请重新输入并保存对应密钥';
  }

  if (lower.includes('unsupported secret key')) {
    return '不支持的密钥配置项，请更新客户端后重试';
  }

  if (lower.includes('aborted direct pass after proxy became preferred')) {
    return '直连通道响应过慢，已切换至代理通道';
  }

  if (normalized.startsWith('Testnet 连通失败:')) {
    const inner = normalized.slice('Testnet 连通失败:'.length).trim();
    if (inner.toLowerCase().includes('error sending request') || inner.toLowerCase().includes('timeout')) {
      return 'Testnet 连通失败：无法连接到币安测试网，请检查网络或代理设置';
    }
    if (/testnet http \d+/i.test(inner)) {
      return `Testnet 连通失败（${inner}），请核对测试网 API Key/Secret 与权限配置`;
    }
    return `Testnet 连通失败：${formatUserErrorZh(inner)}`;
  }

  if (lower.includes('network transport error')) {
    return '网络传输异常，请检查本机网络或开启代理后重试';
  }

  if (
    lower === 'timeout' ||
    lower === 'timed out' ||
    lower === 'offline' ||
    lower.includes('connection refused') ||
    lower.includes('error sending request for url') ||
    lower.includes('could not fetch a valid release json')
  ) {
    if (lower.includes('release json')) {
      return '无法获取有效的版本更新清单，可在「免梯网络」配置代理后重试';
    }
    if (lower.includes('timeout') || lower.includes('timed out')) {
      return '网络请求超时，请检查本机网络或切换代理节点';
    }
    if (lower === 'offline') {
      return '当前网络离线，请检查网络连接或开启代理后重试';
    }
    return '无法建立网络连接，请检查代理或防火墙设置后重试';
  }

  return normalized;
}
