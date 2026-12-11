import type { BcmBridge, SecretBatchEntry } from './types';

/** Saves or clears multiple secrets atomically via `saveSecretsBatch` when supported. */
export async function saveSecretsAtomically(
  bridge: Pick<BcmBridge, 'saveSecret' | 'saveSecretsBatch'>,
  entries: readonly SecretBatchEntry[],
): Promise<void> {
  if (entries.length === 0) return;
  if (entries.length === 1) {
    await bridge.saveSecret(entries[0].key, entries[0].value);
    return;
  }
  if (bridge.saveSecretsBatch) {
    await bridge.saveSecretsBatch([...entries]);
    return;
  }
  for (const entry of entries) {
    await bridge.saveSecret(entry.key, entry.value);
  }
}

/** Formats masked backend secret status into Chinese UI copy without leaking `<empty>`. */
export function formatSecretStatusLabel(masked?: string | null): string {
  const trimmed = masked?.trim();
  if (!trimmed || trimmed === '<empty>') {
    return '未配置';
  }
  if (trimmed === '<decrypt_failed>') {
    return '密钥解密失败，请重新保存';
  }
  return trimmed;
}

export type SecretSettingsPanel = 'network' | 'notify' | 'readonly' | 'strategy';

interface SecretKeyDescriptor {
  label: string;
  panel: SecretSettingsPanel;
}

const SECRET_KEY_DESCRIPTORS: Record<string, SecretKeyDescriptor> = {
  custom_proxy_url: { label: '自定义代理地址', panel: 'network' },
  feishu_webhook: { label: '飞书 Webhook', panel: 'notify' },
  feishu_webhook_url: { label: '飞书 Webhook', panel: 'notify' },
  pushplus_token: { label: 'PushPlus 密钥', panel: 'notify' },
  wxpusher_app_token: { label: 'WxPusher AppToken', panel: 'notify' },
  wxpusher_uid: { label: 'WxPusher UID', panel: 'notify' },
  miaotixing_id: { label: '喵提醒 ID', panel: 'notify' },
  ntfy_topic_url: { label: 'ntfy 强提醒频道', panel: 'notify' },
  coinglass_api_key: { label: 'CoinGlass API Key', panel: 'notify' },
  binance_readonly_api_key: { label: '币安只读 API Key', panel: 'readonly' },
  binance_readonly_api_secret: { label: '币安只读 API Secret', panel: 'readonly' },
  binance_testnet_api_key: { label: 'Testnet API Key', panel: 'strategy' },
  binance_testnet_api_secret: { label: 'Testnet API Secret', panel: 'strategy' },
  ai_filter_api_key: { label: 'AI 过滤大模型密钥', panel: 'strategy' },
};

export interface UndecryptableSecretsSummary {
  allLabels: string[];
  networkLabels: string[];
  notifyLabels: string[];
  readonlyLabels: string[];
  strategyLabels: string[];
  unknownLabels: string[];
  hasAny: boolean;
  hasOnlyCustomProxy: boolean;
}

function pushUnique(target: string[], value: string): void {
  if (!target.includes(value)) {
    target.push(value);
  }
}

/** Summarizes backend `undecryptable_keys` into Chinese labels grouped by settings panel. */
export function summarizeUndecryptableKeys(
  keys?: readonly string[] | null,
): UndecryptableSecretsSummary {
  const allLabels: string[] = [];
  const networkLabels: string[] = [];
  const notifyLabels: string[] = [];
  const readonlyLabels: string[] = [];
  const strategyLabels: string[] = [];
  const unknownLabels: string[] = [];

  for (const rawKey of keys ?? []) {
    const key = rawKey.trim();
    if (!key) continue;
    const desc = SECRET_KEY_DESCRIPTORS[key];
    if (!desc) {
      pushUnique(unknownLabels, key);
      pushUnique(allLabels, key);
      continue;
    }
    pushUnique(allLabels, desc.label);
    if (desc.panel === 'network') pushUnique(networkLabels, desc.label);
    else if (desc.panel === 'notify') pushUnique(notifyLabels, desc.label);
    else if (desc.panel === 'readonly') pushUnique(readonlyLabels, desc.label);
    else if (desc.panel === 'strategy') pushUnique(strategyLabels, desc.label);
  }

  return {
    allLabels,
    networkLabels,
    notifyLabels,
    readonlyLabels,
    strategyLabels,
    unknownLabels,
    hasAny: allLabels.length > 0,
    hasOnlyCustomProxy:
      networkLabels.length > 0 &&
      notifyLabels.length === 0 &&
      readonlyLabels.length === 0 &&
      strategyLabels.length === 0 &&
      unknownLabels.length === 0,
  };
}
