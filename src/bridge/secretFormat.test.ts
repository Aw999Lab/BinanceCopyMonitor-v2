import { describe, expect, it } from 'vitest';
import { formatSecretStatusLabel, summarizeUndecryptableKeys } from './secretFormat';

describe('formatSecretStatusLabel', () => {
  it('renders empty and decrypt failure states explicitly', () => {
    expect(formatSecretStatusLabel(undefined)).toBe('未配置');
    expect(formatSecretStatusLabel(null)).toBe('未配置');
    expect(formatSecretStatusLabel('<empty>')).toBe('未配置');
    expect(formatSecretStatusLabel('<decrypt_failed>')).toBe('密钥解密失败，请重新保存');
    expect(formatSecretStatusLabel('pp_l****cdef')).toBe('pp_l****cdef');
  });

  it('summarizes undecryptable_keys by settings panel without dropping unknown keys (#390)', () => {
    const summary = summarizeUndecryptableKeys([
      'custom_proxy_url',
      'feishu_webhook',
      'binance_readonly_api_key',
      'binance_testnet_api_secret',
      'future_custom_secret',
    ]);
    expect(summary.hasAny).toBe(true);
    expect(summary.hasOnlyCustomProxy).toBe(false);
    expect(summary.networkLabels).toEqual(['自定义代理地址']);
    expect(summary.notifyLabels).toEqual(['飞书 Webhook']);
    expect(summary.readonlyLabels).toEqual(['币安只读 API Key']);
    expect(summary.strategyLabels).toEqual(['Testnet API Secret']);
    expect(summary.unknownLabels).toEqual(['future_custom_secret']);
    expect(summarizeUndecryptableKeys(['custom_proxy_url']).hasOnlyCustomProxy).toBe(true);
  });
});
