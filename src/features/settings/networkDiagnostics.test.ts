import { describe, expect, it } from 'vitest';
import {
  analyzeNetworkHealth,
  getProxyModeDetailLabel,
  getProxyModeShortLabel,
  hasRedactedProxyPlaceholder,
} from './networkDiagnostics';

describe('networkDiagnostics (#159 #190)', () => {
  it('maps ProxyMode variants to concise footer labels', () => {
    expect(getProxyModeShortLabel({ kind: 'direct_first_auto' })).toBe('免梯直连优先');
    expect(getProxyModeShortLabel({ kind: 'system_proxy' })).toBe('跟随系统代理');
    expect(getProxyModeShortLabel({ kind: 'custom_proxy', url: 'http://127.0.0.1:7890' })).toBe(
      '自定义代理',
    );
  });

  it('reports successful fallback and region-switch advice when fapi returns HTTP 451 under system_proxy', () => {
    const res = analyzeNetworkHealth(
      [
        { base_url: 'https://www.binance.com', latency_ms: 305, healthy: true, via_proxy: true, last_error: null },
        { base_url: 'https://www.binance.info', latency_ms: 316, healthy: true, via_proxy: true, last_error: null },
        { base_url: 'https://fapi.binance.com', latency_ms: null, healthy: false, via_proxy: true, last_error: 'HTTP 451' },
      ],
      { kind: 'system_proxy' },
    );
    expect(res.status).toBe('fallback');
    expect(res.healthyCount).toBe(2);
    expect(res.unhealthyCount).toBe(1);
    expect(res.bestHealthy?.base_url).toBe('https://www.binance.com');
    expect(res.headline).toContain('主备链路已自动回落成功');
    expect(res.headline).toContain('实时行情与数据不受影响');
    expect(res.guidance).toContain('新加坡/日本/香港');
    expect(res.quickActions.map((a) => a.kind)).toEqual(['switch_direct']);
  });

  it('detects missing OS system proxy and suggests one-click strategy switches when all nodes fail', () => {
    const res = analyzeNetworkHealth(
      [
        { base_url: 'https://www.binance.com', latency_ms: null, healthy: false, via_proxy: false, last_error: 'timeout' },
        { base_url: 'https://fapi.binance.com', latency_ms: null, healthy: false, via_proxy: false, last_error: 'timeout' },
      ],
      { kind: 'system_proxy' },
    );
    expect(res.status).toBe('down');
    expect(res.systemProxyMissing).toBe(true);
    expect(res.guidance).toContain('未检测到已开启的系统代理');
    expect(res.quickActions.map((a) => a.kind)).toEqual(['switch_direct', 'open_custom']);
  });

  it('suggests system proxy and direct fallback when custom_proxy fails completely', () => {
    const res = analyzeNetworkHealth(
      [
        { base_url: 'https://www.binance.com', latency_ms: null, healthy: false, via_proxy: true, last_error: 'timeout' },
      ],
      { kind: 'custom_proxy', url: 'http://127.0.0.1:7890' },
    );
    expect(res.status).toBe('down');
    expect(res.guidance).toContain('http://127.0.0.1:7890');
    expect(res.quickActions.map((a) => a.kind)).toEqual(['switch_direct', 'switch_system']);
  });

  it('treats unprobed startup endpoints (latency_ms === null, no last_error) as idle and honors probing=true even when endpoints exist', () => {
    const startupEndpoints = [
      { base_url: 'https://fapi.binance.com', latency_ms: null, healthy: true, via_proxy: false, last_error: null },
      { base_url: 'https://www.binance.com', latency_ms: null, healthy: true, via_proxy: false, last_error: null },
    ];
    const idleRes = analyzeNetworkHealth(startupEndpoints, { kind: 'direct_first_auto' });
    expect(idleRes.status).toBe('idle');
    expect(idleRes.headline).toContain('后台节点测速初始化中');
    expect(idleRes.headline).not.toContain('主备链路正常');

    const probingRes = analyzeNetworkHealth(startupEndpoints, { kind: 'direct_first_auto' }, { probing: true });
    expect(probingRes.status).toBe('probing');
  });

  it('redacts embedded userinfo credentials from custom_proxy display labels and guidance (#271)', () => {
    const mode = { kind: 'custom_proxy' as const, url: 'https://alice:s3cr3t@proxy.example.com:8443' };
    const detail = getProxyModeDetailLabel(mode);
    expect(detail).not.toContain('alice');
    expect(detail).not.toContain('s3cr3t');
    expect(detail).toContain('proxy.example.com:8443');

    const res = analyzeNetworkHealth(
      [{ base_url: 'https://www.binance.com', latency_ms: null, healthy: false, via_proxy: true, last_error: 'timeout' }],
      mode,
    );
    expect(res.guidance).not.toContain('alice');
    expect(res.guidance).not.toContain('s3cr3t');
    expect(res.proxyModeDetail).not.toContain('s3cr3t');

    expect(hasRedactedProxyPlaceholder('https://***@proxy.example.com:8443')).toBe(true);
    expect(hasRedactedProxyPlaceholder('https://***:***@proxy.example.com:8443')).toBe(true);
    expect(hasRedactedProxyPlaceholder('https://alice:s3cr3t@proxy.example.com:8443')).toBe(false);
  });
});
