import type { AlertEvent } from '../bridge/types';

export type AlertSoundMode =
  | 'chime_and_voice'
  | 'chime_only'
  | 'urgent_alarm'
  | 'voice_only';

export function normalizeAlertSoundMode(raw?: string | null): AlertSoundMode {
  switch (raw) {
    case 'chime_only':
    case 'urgent_alarm':
    case 'voice_only':
    case 'chime_and_voice':
      return raw;
    default:
      return 'chime_and_voice';
  }
}

const SYMBOL_ZH_NAMES: Record<string, string> = {
  BTCUSDT: '比特币',
  ETHUSDT: '以太坊',
  SOLUSDT: '索拉纳',
  BNBUSDT: '币安币',
  DOGEUSDT: '狗狗币',
  XRPUSDT: '瑞波币',
  ZECUSDT: '大零币',
  SUIUSDT: 'SUI',
  AVAXUSDT: '雪崩',
  ADAUSDT: '艾达币',
};

function humanizeCoinSymbols(text: string): string {
  let out = text;
  for (const [sym, zh] of Object.entries(SYMBOL_ZH_NAMES)) {
    out = out.replace(new RegExp(`\\b${sym}\\b`, 'gi'), zh);
  }
  return out.replace(/\b([A-Z0-9]{2,10})USDT\b/g, '$1');
}

export function formatAlertSpokenText(
  ev: Pick<AlertEvent, 'title' | 'summary' | 'symbol'>,
): string {
  const cleanTitle = humanizeCoinSymbols(ev.title)
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[*_`#>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const cleanSummary = humanizeCoinSymbols(ev.summary)
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[*_`#>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const combined =
    cleanSummary && cleanSummary !== cleanTitle
      ? `${cleanTitle}，${cleanSummary}`
      : cleanTitle || '币安监控提醒';

  if (combined.length <= 55) {
    return combined;
  }
  return `${combined.slice(0, 54)}。`;
}

export function pickBestZhVoice(
  voices: SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  if (!voices.length) return null;

  const scoreVoice = (v: SpeechSynthesisVoice): number => {
    const lang = (v.lang || '').toLowerCase();
    const name = v.name || '';
    const isZh = lang.startsWith('zh') || /chinese|中文|普通话/i.test(name);
    if (!isZh) return -1000;

    let score = 0;
    if (lang === 'zh-cn' || lang === 'zh_cn') score += 40;
    if (/(xiaoxiao|xiaoyi|yunxi|yunjian|yunyang)/i.test(name)) score += 120;
    if (/(natural|online)/i.test(name)) score += 90;
    if (/(tingting|meijia|google\s*普通话)/i.test(name)) score += 60;
    // Deprioritize legacy robotic Windows SAPI5 voices when natural voices exist
    if (/(huihui|kangkang|yaoyao)/i.test(name)) score -= 80;
    if (!v.localService) score += 15;
    return score;
  };

  let best: SpeechSynthesisVoice | null = null;
  let bestScore = -999;
  for (const v of voices) {
    const s = scoreVoice(v);
    if (s > bestScore) {
      bestScore = s;
      best = v;
    }
  }
  return bestScore > -1000 ? best : null;
}

const CHIME_COALESCE_MS = 450;
const SPEECH_AFTER_CANCEL_DELAY_MS = 60;

let activeAudioCtx: AudioContext | null = null;
let activeAudioCtor: typeof AudioContext | null = null;
let lastChimeAtMs = 0;
let pendingSpeechTimer: ReturnType<typeof setTimeout> | null = null;

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    Boolean(window.speechSynthesis) &&
    typeof window.speechSynthesis.speak === 'function' &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  try {
    if (!activeAudioCtx || activeAudioCtx.state === 'closed' || activeAudioCtor !== Ctor) {
      activeAudioCtx = new Ctor();
      activeAudioCtor = Ctor;
    }
    if (activeAudioCtx.state === 'suspended') {
      void activeAudioCtx.resume();
    }
    return activeAudioCtx;
  } catch {
    return null;
  }
}

export function playFinancialChime(urgent = false): void {
  const nowMs = Date.now();
  if (nowMs - lastChimeAtMs < CHIME_COALESCE_MS) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  lastChimeAtMs = nowMs;

  try {
    const now = ctx.currentTime;
    const notes = urgent
      ? [
          { freq: 880, start: 0, dur: 0.16, peak: 0.22 },
          { freq: 1174.66, start: 0.2, dur: 0.16, peak: 0.24 },
          { freq: 880, start: 0.44, dur: 0.16, peak: 0.22 },
          { freq: 1174.66, start: 0.64, dur: 0.22, peak: 0.26 },
        ]
      : [
          // Soft, pleasant two-note financial chime (C6 -> E6)
          { freq: 1046.5, start: 0, dur: 0.18, peak: 0.14 },
          { freq: 1318.51, start: 0.14, dur: 0.28, peak: 0.16 },
        ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = urgent ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.start);

      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(n.peak, now + n.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }
  } catch {
    // Ignore audio context errors in restricted environments
  }
}

export function stopAlertAudio(): void {
  if (pendingSpeechTimer !== null) {
    clearTimeout(pendingSpeechTimer);
    pendingSpeechTimer = null;
  }
  lastChimeAtMs = 0;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore environments without speech engine
    }
  }
}

export function playAlertAudio(
  ev: Pick<AlertEvent, 'title' | 'summary' | 'symbol'>,
  modeRaw?: string | null,
): void {
  const mode = normalizeAlertSoundMode(modeRaw);
  const shouldPlayTone = mode !== 'voice_only';
  const shouldSpeak = mode !== 'chime_only';

  if (shouldPlayTone) {
    playFinancialChime(mode === 'urgent_alarm');
  }

  if (!shouldSpeak) return;
  if (!isSpeechSynthesisSupported()) {
    // Android WebView and headless environments lack Web Speech API; guarantee audible chime fallback.
    if (!shouldPlayTone) {
      playFinancialChime(true);
    }
    return;
  }

  try {
    if (pendingSpeechTimer !== null) {
      clearTimeout(pendingSpeechTimer);
      pendingSpeechTimer = null;
    }
    const synth = window.speechSynthesis;
    const utter = new SpeechSynthesisUtterance(formatAlertSpokenText(ev));
    utter.lang = 'zh-CN';
    utter.rate = 1.0;
    utter.pitch = 1.02;
    const voices =
      typeof synth.getVoices === 'function' ? synth.getVoices() : [];
    const bestVoice = pickBestZhVoice(voices);
    if (bestVoice) {
      utter.voice = bestVoice;
    }
    if (synth.speaking || synth.pending) {
      synth.cancel();
      pendingSpeechTimer = setTimeout(() => {
        pendingSpeechTimer = null;
        try {
          if (isSpeechSynthesisSupported()) {
            window.speechSynthesis.speak(utter);
          }
        } catch {
          // Ignore delayed speech engine failures
        }
      }, SPEECH_AFTER_CANCEL_DELAY_MS);
    } else {
      synth.speak(utter);
    }
  } catch {
    // Fallback to audible chime if Web Speech throws synchronously in voice_only mode
    if (!shouldPlayTone) {
      playFinancialChime(true);
    }
  }
}
