import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  formatAlertSpokenText,
  normalizeAlertSoundMode,
  pickBestZhVoice,
  playAlertAudio,
} from './alertAudio';

describe('alertAudio', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('prefers Microsoft Natural Chinese voices over legacy robotic Huihui voice', () => {
    const voices = [
      { name: 'Microsoft Huihui - Chinese (Simplified, PRC)', lang: 'zh-CN', localService: true },
      { name: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)', lang: 'zh-CN', localService: false },
      { name: 'Microsoft David Desktop - English (United States)', lang: 'en-US', localService: true },
    ] as unknown as SpeechSynthesisVoice[];

    const chosen = pickBestZhVoice(voices);
    expect(chosen?.name).toContain('Xiaoxiao');
  });

  it('formats alert title & summary into natural concise Chinese speech', () => {
    const spoken = formatAlertSpokenText({
      title: '[短线精灵] BTCUSDT 快速拉升',
      summary: '5分钟上涨 +2.4%，现价 49,200 USDT，详见 https://example.com/a',
      symbol: 'BTCUSDT',
    });
    expect(spoken).toContain('比特币');
    expect(spoken).not.toContain('BTCUSDT');
    expect(spoken).not.toContain('https://');
    expect(spoken.length).toBeLessThanOrEqual(55);
  });

  it('uses natural voice with rate=1.0 for chime_and_voice and skips TTS for chime_only', () => {
    const spokenUtterances: SpeechSynthesisUtterance[] = [];
    const mockVoice = {
      name: 'Microsoft Yunxi Online (Natural) - Chinese (Mainland)',
      lang: 'zh-CN',
      localService: false,
    } as unknown as SpeechSynthesisVoice;

    vi.stubGlobal('SpeechSynthesisUtterance', class {
      text: string;
      lang = '';
      rate = 1;
      pitch = 1;
      voice: SpeechSynthesisVoice | null = null;
      constructor(text: string) {
        this.text = text;
      }
    });
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        cancel: vi.fn(),
        getVoices: () => [mockVoice],
        speak: (u: SpeechSynthesisUtterance) => spokenUtterances.push(u),
      },
    });

    expect(normalizeAlertSoundMode('invalid')).toBe('chime_and_voice');

    playAlertAudio(
      { title: 'ETHUSDT 异动', summary: '带单员建仓 100 ETH', symbol: 'ETHUSDT' },
      'chime_and_voice',
    );
    expect(spokenUtterances).toHaveLength(1);
    expect(spokenUtterances[0].rate).toBe(1.0);
    expect(spokenUtterances[0].voice?.name).toContain('Yunxi');
    expect(spokenUtterances[0].text).toContain('以太坊');

    playAlertAudio(
      { title: 'BTCUSDT 预警', summary: '达到目标位', symbol: 'BTCUSDT' },
      'chime_only',
    );
    expect(spokenUtterances).toHaveLength(1);
  });
});
