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
      '自定义代理地址必须以 http://、https://、socks5:// 或 socks5h:// 开头',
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
    expect(formatUserErrorZh('Lobby offline')).toContain('离线');
  });

  it('adapts HTTP 451 / 403 and AllEndpointsFailed guidance to active proxyMode (#190)', () => {
    const rustRegion451 =
      '当前节点受地区或防火墙限制（HTTP 451），系统将自动切换备用域名，或可在「免梯网络」开启系统/自定义代理';

    // Under direct_first_auto: preserves base phrase + explains region restriction & recommended proxy regions
    const directMsg = formatUserErrorZh(rustRegion451, {
      proxyMode: { kind: 'direct_first_auto' },
    });
    expect(directMsg).toContain('当前节点受地区或防火墙限制（HTTP 451）');
    expect(directMsg).toContain('新加坡/日本/香港');

    // Under system_proxy or custom_proxy: never tells user to "open proxy in 免梯网络", explains exit region & switching
    for (const proxyMode of [
      { kind: 'system_proxy' } as const,
      { kind: 'custom_proxy', url: 'http://127.0.0.1:7890' } as const,
    ]) {
      for (const raw of ['region or firewall blocked: HTTP 451', rustRegion451, 'HTTP 451']) {
        const msg = formatUserErrorZh(raw, { proxyMode });
        expect(msg).toContain('HTTP 451');
        expect(msg).toContain('代理出口地区受币安合约限制');
        expect(msg).toContain('新加坡/日本/香港');
        expect(msg).toContain('免梯直连优先');
        expect(msg).not.toContain('可在「免梯网络」开启系统/自定义代理');
      }

      const allFailedMsg = formatUserErrorZh('All endpoints failed: timeout', { proxyMode });
      expect(allFailedMsg).toContain('当前代理下全部币安节点均不可用');
      expect(allFailedMsg).not.toContain('可在「免梯网络」开启');

      const allFailedWith451 = formatUserErrorZh(
        '全部币安节点均不可用，请在「免梯网络」开启系统/自定义代理或稍后重试（详情：当前节点受地区或防火墙限制（HTTP 451），系统将自动切换备用域名，或可在「免梯网络」开启系统/自定义代理）',
        { proxyMode },
      );
      expect(allFailedWith451).toContain('当前代理下全部币安节点均不可用');
      expect(allFailedWith451).toContain('HTTP 451/403');
      expect(allFailedWith451).not.toContain('系统将自动切换备用域名');
      expect(allFailedWith451).not.toContain('可在「免梯网络」开启');
    }

    const directAllFailedWith451 = formatUserErrorZh(
      '全部币安节点均不可用，请在「免梯网络」开启系统/自定义代理或稍后重试（详情：当前节点受地区或防火墙限制（HTTP 451），系统将自动切换备用域名，或可在「免梯网络」开启系统/自定义代理）',
      { proxyMode: { kind: 'direct_first_auto' } },
    );
    expect(directAllFailedWith451).toContain('全部币安节点均不可用');
    expect(directAllFailedWith451).toContain('HTTP 451/403');
    expect(directAllFailedWith451).not.toContain('系统将自动切换备用域名');
  });

  it('translates -1021 timestamp skew, InvalidPayload, Chinese Transport, and Testnet timeouts (#300)', () => {
    expect(
      formatUserErrorZh(
        '本机系统时间与币安服务器偏差过大（错误码 -1021: Timestamp for this request is outside of the recvWindow.），请在系统设置中同步网络时间后重试',
      ),
    ).toContain('同步');

    expect(
      formatUserErrorZh('接口返回数据异常：HTTP 400（错误码 -1121）：Invalid symbol.'),
    ).toContain('合约交易对无效');

    const wrappedInvalidSym = formatUserErrorZh(
      '全部币安节点均不可用，请在「免梯网络」开启系统/自定义代理或稍后重试（详情：https://fapi.binance.com -> 接口返回数据异常：HTTP 400（错误码 -1121）：Invalid symbol.; https://www.binance.com -> 当前节点受地区或防火墙限制（HTTP 451））',
      { proxyMode: { kind: 'direct_first_auto' }, symbol: 'NOTACOIN' },
    );
    expect(wrappedInvalidSym).toContain('未找到合约 NOTACOIN');
    expect(wrappedInvalidSym).toContain('补全 USDT 或 1000 前缀');
    expect(wrappedInvalidSym).not.toContain('451');
    expect(wrappedInvalidSym).not.toContain('节点均不可用');

    expect(
      formatUserErrorZh('接口返回数据异常：invalid portfolio_id: abc'),
    ).toContain('Portfolio ID 格式无效');

    expect(
      formatUserErrorZh('接口返回数据异常：响应格式不是合法 JSON：expected value at line 1 column 1'),
    ).toContain('非预期数据格式');

    expect(
      formatUserErrorZh('网络传输异常：dns error: failed to lookup address information'),
    ).toContain('无法解析或连接到币安服务器');

    expect(
      formatUserErrorZh('Testnet 请求失败: operation timed out'),
    ).toContain('网络请求超时');

    expect(
      formatUserErrorZh('Testnet 请求失败: HTTP 400 (-1121): Invalid symbol.'),
    ).toContain('Testnet 合约交易对无效');

    expect(
      formatUserErrorZh('请先配置只读 Binance API Key 与 Secret'),
    ).toBe('请先配置只读 Binance API Key 与 Secret');

    // #328: avoid contradictory "可在「免梯网络」开启系统/自定义代理" in network drawer or when already via proxy fallback
    const strippedDrawer = formatUserErrorZh(
      '当前节点受地区或防火墙限制（HTTP 451），系统将自动切换备用域名，或可在「免梯网络」开启系统/自定义代理',
      { proxyMode: { kind: 'direct_first_auto' }, inNetworkDrawer: true },
    );
    expect(strippedDrawer).not.toContain('可在「免梯网络」开启');

    const proxyFallback451 = formatUserErrorZh(
      '当前节点受地区或防火墙限制（HTTP 451），系统将自动切换备用域名，或可在「免梯网络」开启系统/自定义代理',
      { proxyMode: { kind: 'direct_first_auto' }, viaProxyFallback: true },
    );
    expect(proxyFallback451).toContain('当前借用的系统代理出口同样受币安合约限制');
    expect(proxyFallback451).not.toContain('可在「免梯网络」开启');
  });

  it('translates timeouts, DNS, SOCKS/proxy, socket reset, TLS, and 5xx with proxyMode hints (#312)', () => {
    const proxyMode = { kind: 'custom_proxy', url: 'http://127.0.0.1:7897' } as const;
    const directMode = { kind: 'direct_first_auto' } as const;

    expect(formatUserErrorZh('request timeout', { proxyMode })).toContain('代理端口');
    expect(formatUserErrorZh('deadline has elapsed', { proxyMode: directMode })).toContain('免梯网络');
    expect(formatUserErrorZh('HTTP 504 Gateway Timeout', { proxyMode })).toContain('网络请求超时');
    expect(formatUserErrorZh('failed to lookup address information: no such host', { proxyMode: directMode })).toContain('域名解析失败');
    expect(formatUserErrorZh('ws proxy connect timed out', { proxyMode })).toContain('代理连接或握手失败');
    expect(formatUserErrorZh('socks5 tunnel error HTTP 407', { proxyMode })).toContain('代理连接或握手失败');
    expect(formatUserErrorZh('connection reset by peer', { proxyMode: directMode })).toContain('网络连接意外中断');
    expect(formatUserErrorZh('tls handshake eof', { proxyMode })).toContain('TLS');
    expect(formatUserErrorZh('HTTP 502 Bad Gateway', { proxyMode })).toContain('HTTP 5xx');
  });

  it('redacts local user paths and embedded proxy credentials in http 400 and fallback errors (#411)', () => {
    const winDir = 'Users';
    const unixDir = 'home';
    const raw400 = `接口返回数据异常：HTTP 400 C:\\${winDir}\\alice\\AppData\\temp.json https://bob:s3cr3t@proxy.example.com:8443`;
    const formatted400 = formatUserErrorZh(raw400);
    expect(formatted400).not.toContain('alice');
    expect(formatted400).not.toContain('bob');
    expect(formatted400).not.toContain('s3cr3t');
    expect(formatted400).not.toContain(winDir);
    expect(formatted400).toContain('https://***@proxy.example.com:8443');

    const rawFallback = `unexpected error at /${unixDir}/alice/.config/bcm.json via https://bob:pw@proxy.example.com:8443`;
    const formattedFallback = formatUserErrorZh(rawFallback);
    expect(formattedFallback).not.toContain('alice');
    expect(formattedFallback).not.toContain('bob');
    expect(formattedFallback).not.toContain('pw');
    expect(formattedFallback).not.toContain(unixDir);
    expect(formattedFallback).toContain('https://***@proxy.example.com:8443');

    const cnPrefixed = `测试未通过：C:\\${winDir}\\alice\\db.sqlite3 读取失败：/${unixDir}/alice/.config file://C:/${winDir}/alice/x.json`;
    const formattedCn = formatUserErrorZh(cnPrefixed);
    expect(formattedCn).not.toContain('alice');
    expect(formattedCn).not.toContain(winDir);
    expect(formattedCn).not.toContain(unixDir);
    expect(formattedCn).toContain('测试未通过：[本地路径已脱敏]');
  });

  it('translates InvalidPayload, Testnet HTTP, CoinGlass, notify/onchain, and secret key names cleanly (#451)', () => {
    expect(
      formatUserErrorZh('接口返回数据异常：lead-portfolio/detail failed (400001): Portfolio not found'),
    ).toBe('未找到该带单员项目详情或项目已下线，请核对带单 ID 是否正确');

    expect(
      formatUserErrorZh('接口返回数据异常：missing portfolio detail data for 5108371059752839168'),
    ).toBe('未找到该带单员项目详情或项目已下线，请核对带单 ID 是否正确');

    expect(
      formatUserErrorZh('接口返回数据异常：unsupported kline interval: 3m'),
    ).toContain('不支持的 K 线时间周期');

    expect(
      formatUserErrorZh('接口返回数据异常：invalid contract symbol: BTC/USDT'),
    ).toContain('合约交易对格式无效');

    expect(
      formatUserErrorZh('接口返回数据异常：no valid klines returned for BTCUSDT 15m'),
    ).toContain('未获取到有效 K 线行情数据');

    expect(
      formatUserErrorZh('接口返回数据异常：empty order book returned for BTCUSDT'),
    ).toContain('当前盘口深度返回为空');

    expect(
      formatUserErrorZh('接口返回数据异常：invalid square post_id: bad!'),
    ).toContain('广场帖子 ID 格式无效');

    expect(
      formatUserErrorZh('接口返回数据异常：square community feed missing data.contents'),
    ).toContain('币安接口返回数据结构异常');

    expect(
      formatUserErrorZh('接口返回数据异常：square comment list failed (999): internal pgc failed'),
    ).toContain('币安接口返回业务异常');

    const testnetAuth = formatUserErrorZh(
      'Testnet 连通失败: Testnet HTTP 401 Unauthorized (code=-2015): Invalid API-key, IP, or permissions for action.',
    );
    expect(testnetAuth).toContain('HTTP 401');
    expect(testnetAuth).toContain('-2015');
    expect(testnetAuth).toContain('请核对测试网 API Key/Secret');
    expect(testnetAuth).not.toContain('Unauthorized');
    expect(testnetAuth).not.toContain('Invalid API-key');

    const cgErr = formatUserErrorZh('CoinGlass 接口返回 HTTP 401 Unauthorized');
    expect(cgErr).toContain('CoinGlass');
    expect(cgErr).toContain('401');
    expect(cgErr).not.toContain('Unauthorized');

    const cgDecode = formatUserErrorZh('CoinGlass 响应解析失败: expected value at line 1 column 1');
    expect(cgDecode).toContain('CoinGlass');
    expect(cgDecode).not.toContain('expected value at line');

    const tnDecode = formatUserErrorZh('Testnet 响应读取失败 (502): error decoding response body');
    expect(tnDecode).toContain('响应读取或解析失败');
    expect(tnDecode).not.toContain('error decoding response body');
  });

  it('translates Winsock, proxy, WS, and inner 网络传输异常 errors without leaking English (#459)', () => {
    const proxyMode = { kind: 'custom_proxy', url: 'http://127.0.0.1:7897' } as const;
    const directMode = { kind: 'direct_first_auto' } as const;

    expect(
      formatUserErrorZh('网络传输异常：tls handshake eof', { proxyMode }),
    ).toContain('TLS');
    expect(
      formatUserErrorZh(
        'An existing connection was forcibly closed by the remote host. (os error 10054)',
        { proxyMode },
      ),
    ).toContain('网络连接意外中断');
    expect(
      formatUserErrorZh(
        'No connection could be made because the target machine actively refused it. (os error 10061)',
        { proxyMode: directMode },
      ),
    ).toContain('无法建立网络连接');
    expect(
      formatUserErrorZh(
        'A connection attempt failed because the connected party did not properly respond after a period of time (os error 10060)',
        { proxyMode: directMode },
      ),
    ).toContain('网络请求超时');
    expect(formatUserErrorZh('error sending request', { proxyMode: directMode })).toContain(
      '无法建立网络连接',
    );
    expect(formatUserErrorZh('ws connect failed', { proxyMode })).toContain('无法建立网络连接');
    expect(formatUserErrorZh('network is unreachable', { proxyMode: directMode })).toContain(
      '无法建立网络连接',
    );
    expect(formatUserErrorZh('error connecting to proxy', { proxyMode })).toContain(
      '代理连接或握手失败',
    );
    // Mid-string "network transport error" must never trigger unbounded recursion
    expect(
      formatUserErrorZh('https://fapi.binance.com -> network transport error: timeout', {
        proxyMode,
      }),
    ).toContain('网络请求超时');
    expect(
      formatUserErrorZh('检查更新失败: network transport error', {
        proxyMode: directMode,
      }),
    ).toContain('网络传输异常');
  });

  it('translates offline substrings, WebView/Node error codes, chunk failures, bare 418/429, mid-string 403, and source-aware 429 (#577)', () => {
    const directMode = { kind: 'direct_first_auto' } as const;

    expect(formatUserErrorZh('offline')).toContain('离线');
    expect(formatUserErrorZh('Lobby offline')).toContain('离线');
    expect(formatUserErrorZh('ERR_INTERNET_DISCONNECTED')).toContain('离线');
    expect(formatUserErrorZh('net::ERR_NETWORK_CHANGED')).toContain('网络');
    expect(formatUserErrorZh('ECONNREFUSED 127.0.0.1:7890', { proxyMode: directMode })).toContain('无法建立网络连接');
    expect(formatUserErrorZh('read ECONNRESET')).toContain('网络连接意外中断');
    expect(formatUserErrorZh('connect ETIMEDOUT 1.2.3.4:443')).toContain('网络请求超时');
    expect(formatUserErrorZh('getaddrinfo ENOTFOUND fapi.binance.com')).toContain('域名解析失败');
    expect(formatUserErrorZh('TypeError: Failed to fetch')).toContain('网络请求失败');
    expect(
      formatUserErrorZh('Failed to fetch dynamically imported module: https://example.com/chunk.js'),
    ).toContain('页面模块加载失败');

    expect(formatUserErrorZh('418')).toContain('418');
    expect(formatUserErrorZh('418')).toContain('冷却封禁');
    expect(formatUserErrorZh('Download request failed with status: 403 Forbidden')).toContain('403');
    expect(formatUserErrorZh('Request failed: 403 Forbidden')).toContain('403');

    // Source-aware 429: avoid misleading "币安接口" on non-Binance/generic 429 errors
    const generic429 = formatUserErrorZh('429 Too Many Requests');
    expect(generic429).toContain('请求过于频繁');
    expect(generic429).not.toContain('币安接口');

    const github429 = formatUserErrorZh('429 Too Many Requests', { source: 'github' });
    expect(github429).toContain('GitHub');
    expect(github429).not.toContain('币安接口');

    const onchain429 = formatUserErrorZh('429 Too Many Requests', { source: 'onchain' });
    expect(onchain429).toContain('链上');
    expect(onchain429).not.toContain('币安接口');

    const notify429 = formatUserErrorZh('429 Too Many Requests', { source: 'notify' });
    expect(notify429).toContain('通知服务');
    expect(notify429).not.toContain('币安接口');

    const binance429 = formatUserErrorZh('429 Too Many Requests', { symbol: 'BTCUSDT' });
    expect(binance429).toContain('币安接口请求过于频繁');

    expect(formatUserErrorZh('DexScreener 限流 429')).toBe('DexScreener 限流 429');
  });

  it('translates missing payload arrays, serverTime/exchangeInfo, Testnet clock sync, and CoinGlass DNS/unknown code (#569)', () => {
    expect(
      formatUserErrorZh('接口返回数据异常：lead-data/positions missing data array'),
    ).toBe('币安接口返回数据结构异常（缺少必要字段），请稍后重试或切换代理节点');

    expect(
      formatUserErrorZh('接口返回数据异常：expected serverTime from /fapi/v1/time'),
    ).toBe('币安接口返回数据结构异常（缺少必要字段），请稍后重试或切换代理节点');

    expect(
      formatUserErrorZh('接口返回数据异常：expected symbols array from /fapi/v1/exchangeInfo'),
    ).toBe('币安接口返回数据结构异常（缺少必要字段），请稍后重试或切换代理节点');

    const tnClockErr = formatUserErrorZh('Testnet 校时请求失败: dns error: failed to lookup address');
    expect(tnClockErr).toContain('Testnet 校时');
    expect(tnClockErr).not.toContain('dns error');
    expect(tnClockErr).not.toContain('failed to lookup');

    const cgDnsErr = formatUserErrorZh('CoinGlass 请求失败: dns error: failed to lookup address');
    expect(cgDnsErr).toContain('CoinGlass');
    expect(cgDnsErr).not.toContain('dns error');
    expect(cgDnsErr).not.toContain('failed to lookup');

    const cgUnknownCode = formatUserErrorZh('CoinGlass 接口返回异常 (code=未知): invalid key');
    expect(cgUnknownCode).toContain('CoinGlass 接口返回业务异常');
    expect(cgUnknownCode).not.toContain('状态码 未知');
  });
});
