import { describe, expect, it } from 'vitest';
import {
  formatChannelLabelZh,
  formatDeliveredChannelsZh,
  formatUserErrorZh,
} from './formatZh';

describe('formatZh localization helpers (#145)', () => {
  it('maps ChannelKind and legacy channel names to Simplified Chinese', () => {
    expect(formatChannelLabelZh('FeishuWebhook')).toBe('飞书卡片');
    expect(formatChannelLabelZh('WechatPushPlus')).toBe('PushPlus 微信');
    expect(formatChannelLabelZh('WechatWxPusher')).toBe('WxPusher 微信');
    expect(formatChannelLabelZh('VoicePhonePushPlus')).toBe('PushPlus 语音电话');
    expect(formatChannelLabelZh('VoicePhoneMiaotixing')).toBe('喵提醒语音电话');
    expect(formatChannelLabelZh('Popup')).toBe('本机置顶弹窗');
    expect(formatChannelLabelZh('TTS')).toBe('语音播报');
  });

  it('distinguishes empty delivered_channels based on popupEnabled', () => {
    expect(formatDeliveredChannelsZh([], false)).toBe('仅本地记录（弹窗已关闭）');
    expect(formatDeliveredChannelsZh([], true)).toBe('本机置顶弹窗');
    expect(formatDeliveredChannelsZh(['FeishuWebhook', 'VoicePhonePushPlus'], false)).toBe(
      '飞书卡片、PushPlus 语音电话',
    );
  });

  it('translates typical raw English network, proxy, notification, and updater errors into Chinese guidance', () => {
    expect(formatUserErrorZh('region or firewall blocked: HTTP 451')).toContain(
      '当前节点受地区或防火墙限制（HTTP 451）',
    );
    expect(formatUserErrorZh('custom proxy url must start with http://, https://, or socks5://')).toBe(
      '自定义代理地址必须以 http://、https:// 或 socks5:// 开头',
    );
    expect(formatUserErrorZh('feishu_webhook_url must not be empty')).toBe(
      '飞书 Webhook 地址 不能为空，请先填写并保存配置',
    );
    expect(formatUserErrorZh('empty response body from notification provider')).toContain(
      '通知服务返回空响应',
    );
    expect(formatUserErrorZh('All endpoints failed: timeout')).toContain(
      '全部币安节点均不可用',
    );
    expect(formatUserErrorZh('binance api auth or permission error: -2015')).toContain(
      '只读 API Key/Secret',
    );
    expect(formatUserErrorZh('Could not fetch a valid release JSON from the remote')).toContain(
      '无法获取有效的版本更新清单',
    );
    expect(formatUserErrorZh('当前出口 IP 冷却中（HTTP 418，剩余 42 秒）')).toBe(
      '当前出口 IP 冷却中（HTTP 418，剩余 42 秒）',
    );
    expect(formatUserErrorZh('sqlite operation failed: database is locked')).toContain(
      '本地数据库读写失败',
    );
    expect(formatUserErrorZh('failed to decrypt stored secret: bad key')).toContain(
      '本机密钥加密或解密失败',
    );
    expect(formatUserErrorZh('Testnet 连通失败: Testnet HTTP 401: Invalid API-key')).toContain(
      '请核对测试网 API Key/Secret',
    );
    expect(formatUserErrorZh('Lobby offline')).toBe('Lobby offline');
  });
});
