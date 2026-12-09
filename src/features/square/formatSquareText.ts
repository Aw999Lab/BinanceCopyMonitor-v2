export type SquareTextSegment =
  | { kind: 'text'; text: string }
  | { kind: 'mention'; text: string }
  | { kind: 'link'; text: string; url: string };

function isUrlLikeTarget(raw: string): boolean {
  const trimmed = raw.trim();
  return /^(?:https?:\/\/|\/\/|\/|www\.|mailto:)/i.test(trimmed);
}

function stripOptionalLinkTitle(rawTarget: string): string {
  const trimmed = rawTarget.trim();
  const titleMatch = trimmed.match(/^(\S+?)\s+(?:"[^"]*"|'[^']*')$/);
  return titleMatch ? titleMatch[1] : trimmed;
}

function compactUrlLabel(rawUrl: string): string {
  const cleaned = rawUrl.trim();
  const match = cleaned.match(/^https?:\/\/(?:www\.)?([^/?#\s]+)(.*)$/i);
  if (!match) return cleaned;
  const host = match[1];
  const rest = match[2];
  if (!rest || rest === '/') return host;
  return `${host}/…`;
}

function extractProfileSlug(url: string): string | null {
  const match = url.match(/\/square\/profile\/([^/?#\s]+)/i);
  return match?.[1]?.trim() || null;
}

function isProfileUrl(url: string): boolean {
  return /\/square\/profile\//i.test(url);
}

interface ParsedMatch {
  endIndex: number;
  segment: SquareTextSegment | null;
}

/**
 * Finds the matching `)` for a `(` starting at `openParenIdx`, allowing up to
 * one level of balanced parentheses inside URLs (e.g., Wikipedia links) and
 * rejecting blank lines (`\n\n`).
 */
function findBalancedParenEnd(input: string, openParenIdx: number): number {
  let depth = 0;
  for (let i = openParenIdx; i < input.length; i++) {
    const ch = input[i];
    if (ch === '\n' && input[i + 1] === '\n') {
      return -1;
    }
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

function tryParseMarkdownLinkOrImage(input: string, startIdx: number): ParsedMatch | null {
  const isImage = input[startIdx] === '!';
  const bracketOpen = isImage ? startIdx + 1 : startIdx;
  if (input[bracketOpen] !== '[') return null;

  const bracketClose = input.indexOf(']', bracketOpen + 1);
  if (bracketClose === -1) return null;

  // Reject nested '[' or blank-line spanning labels
  const labelRaw = input.slice(bracketOpen + 1, bracketClose);
  if (labelRaw.includes('[') || /\n\s*\n/.test(labelRaw)) return null;

  let cursor = bracketClose + 1;
  // Allow inline whitespace and at most one single line break between `]` and `(`
  let seenNewline = false;
  while (cursor < input.length) {
    const ch = input[cursor];
    if (ch === ' ' || ch === '\t') {
      cursor += 1;
    } else if ((ch === '\r' || ch === '\n') && !seenNewline) {
      if (ch === '\r' && input[cursor + 1] === '\n') cursor += 2;
      else cursor += 1;
      seenNewline = true;
    } else {
      break;
    }
  }

  if (input[cursor] !== '(') return null;
  const closeParen = findBalancedParenEnd(input, cursor);
  if (closeParen === -1) return null;

  const innerTarget = stripOptionalLinkTitle(input.slice(cursor + 1, closeParen));
  if (!isUrlLikeTarget(innerTarget)) return null;

  // Collapse any accidental whitespace/newlines inside the URL
  const url = innerTarget.replace(/\s+/g, '');
  const label = labelRaw.replace(/\s+/g, ' ').trim();

  if (isImage) {
    const isGenericAlt = !label || /^(?:image|img|photo|picture)$/i.test(label);
    return {
      endIndex: closeParen + 1,
      segment: isGenericAlt ? null : { kind: 'text', text: `[图片: ${label}]` },
    };
  }

  if (isProfileUrl(url)) {
    const baseName =
      label && !isUrlLikeTarget(label)
        ? label
        : extractProfileSlug(url) ?? compactUrlLabel(url);
    const mentionText = baseName.startsWith('@') ? baseName : `@${baseName}`;
    return {
      endIndex: closeParen + 1,
      segment: { kind: 'mention', text: mentionText },
    };
  }

  const displayText =
    label && !isUrlLikeTarget(label) ? label : compactUrlLabel(url);
  return {
    endIndex: closeParen + 1,
    segment: { kind: 'link', text: displayText, url },
  };
}

function tryParseAngleAutolink(input: string, startIdx: number): ParsedMatch | null {
  if (input[startIdx] !== '<') return null;
  const closeIdx = input.indexOf('>', startIdx + 1);
  if (closeIdx === -1) return null;
  const inner = input.slice(startIdx + 1, closeIdx).trim();
  if (!/^https?:\/\/\S+$/i.test(inner)) return null;

  if (isProfileUrl(inner)) {
    const slug = extractProfileSlug(inner);
    return {
      endIndex: closeIdx + 1,
      segment: { kind: 'mention', text: slug ? `@${slug}` : compactUrlLabel(inner) },
    };
  }
  return {
    endIndex: closeIdx + 1,
    segment: { kind: 'link', text: compactUrlLabel(inner), url: inner },
  };
}

const KNOWN_SQUARE_WIDGET_KINDS = new Set([
  'alpha',
  'spot',
  'future',
  'futures',
  'margin',
  'convert',
  'earn',
  'stock',
  'web3',
  'token',
  'coin',
  'ct',
  'perps',
  'dex',
  'nft',
  'pool',
  'launchpool',
  'megadrop',
  'airdrop',
  'wallet',
  'defi',
  'campaign',
]);

const TRADING_WIDGET_KINDS = new Set([
  'spot',
  'future',
  'futures',
  'margin',
  'convert',
  'perps',
]);

function extractWidgetTicker(kind: string, payload: string): string | null {
  if (!TRADING_WIDGET_KINDS.has(kind)) return null;
  if (!/^[A-Z0-9]{2,15}(?:USDT|USDC|FDUSD|BUSD)?$/i.test(payload)) return null;
  const upper = payload.toUpperCase();
  const base = upper.replace(/(?:USDT|USDC|FDUSD|BUSD)$/, '');
  return `$${base || upper}`;
}

interface WidgetTagMatch {
  endIndex: number;
  standaloneLine: boolean;
  replacement: string | null;
}

/**
 * Matches Binance Square inline widget tokens like `{alpha}(560x...)`,
 * `{future}(EDENUSDT)`, or `{spot}(XRPUSDT)`.
 */
function tryParseSquareWidgetTag(input: string, startIdx: number): WidgetTagMatch | null {
  if (input[startIdx] !== '{') return null;
  const closeBrace = input.indexOf('}', startIdx + 1);
  if (closeBrace === -1 || input[closeBrace + 1] !== '(') return null;

  const rawKind = input.slice(startIdx + 1, closeBrace);
  if (!/^[a-z][a-z0-9_-]{1,20}$/i.test(rawKind)) return null;

  const closeParen = input.indexOf(')', closeBrace + 2);
  if (closeParen === -1) return null;

  const payload = input.slice(closeBrace + 2, closeParen).trim();
  if (!payload || /[\s\r\n]/.test(payload)) return null;

  const kind = rawKind.toLowerCase();
  const isKnownKind = KNOWN_SQUARE_WIDGET_KINDS.has(kind);
  const looksLikeWidgetPayload =
    /^(?:\d+0x[0-9a-f]{12,}|CT_\d+\S+|[A-Z0-9]{2,15}(?:USDT|USDC|FDUSD|BUSD))$/i.test(payload);
  if (!isKnownKind && !looksLikeWidgetPayload) return null;

  // Determine whether the widget sits alone on its own line.
  const lineStart = input.lastIndexOf('\n', startIdx - 1) + 1;
  const beforeOnLine = input.slice(lineStart, startIdx);
  const nextNewline = input.indexOf('\n', closeParen + 1);
  const lineEnd = nextNewline === -1 ? input.length : nextNewline;
  const afterOnLine = input.slice(closeParen + 1, lineEnd);

  const standaloneLine = /^[ \t]*$/.test(beforeOnLine) && /^[ \t]*$/.test(afterOnLine);
  if (standaloneLine) {
    return {
      endIndex: nextNewline === -1 ? input.length : nextNewline + 1,
      standaloneLine: true,
      replacement: null,
    };
  }

  return {
    endIndex: closeParen + 1,
    standaloneLine: false,
    replacement: extractWidgetTicker(kind, payload),
  };
}

function pushTextSegment(out: SquareTextSegment[], chunk: string): void {
  if (!chunk) return;
  const prev = out[out.length - 1];
  if (prev && prev.kind === 'text') {
    prev.text += chunk;
  } else {
    out.push({ kind: 'text', text: chunk });
  }
}

function endsWithHorizontalSpace(out: SquareTextSegment[]): boolean {
  const prev = out[out.length - 1];
  if (!prev || prev.kind !== 'text' || prev.text.length === 0) return false;
  const last = prev.text[prev.text.length - 1];
  return last === ' ' || last === '\t';
}

function trimTrailingSpacesOnLastText(out: SquareTextSegment[]): void {
  const prev = out[out.length - 1];
  if (prev && prev.kind === 'text') {
    prev.text = prev.text.replace(/[ \t]+$/, '');
  }
}

/**
 * Parses raw Binance Square text into display segments, converting Markdown links
 * `[text](url)`, image embeds, and internal `{alpha}(...)`/`{spot}(...)` widget tags
 * into readable text without raw URLs or markup tokens.
 */
export function parseSquareTextSegments(raw: string): SquareTextSegment[] {
  if (!raw) return [];
  const normalized = raw.replace(/\r\n/g, '\n');
  const out: SquareTextSegment[] = [];
  let plainStart = 0;
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i];
    if (ch === '!' || ch === '[') {
      const parsed = tryParseMarkdownLinkOrImage(normalized, i);
      if (parsed) {
        if (i > plainStart) {
          pushTextSegment(out, normalized.slice(plainStart, i));
        }
        if (parsed.segment) {
          out.push(parsed.segment);
        }
        i = parsed.endIndex;
        plainStart = i;
        continue;
      }
    } else if (ch === '<') {
      const parsed = tryParseAngleAutolink(normalized, i);
      if (parsed) {
        if (i > plainStart) {
          pushTextSegment(out, normalized.slice(plainStart, i));
        }
        if (parsed.segment) {
          out.push(parsed.segment);
        }
        i = parsed.endIndex;
        plainStart = i;
        continue;
      }
    } else if (ch === '{') {
      const widget = tryParseSquareWidgetTag(normalized, i);
      if (widget) {
        if (i > plainStart) {
          pushTextSegment(out, normalized.slice(plainStart, i));
        }
        if (widget.standaloneLine) {
          trimTrailingSpacesOnLastText(out);
          i = widget.endIndex;
        } else if (widget.replacement) {
          pushTextSegment(out, widget.replacement);
          i = widget.endIndex;
        } else {
          let nextIdx = widget.endIndex;
          const hadLeadingSpace = endsWithHorizontalSpace(out);
          const atLineStart =
            out.length === 0 ||
            (out[out.length - 1].kind === 'text' &&
              out[out.length - 1].text.endsWith('\n'));
          if (hadLeadingSpace || atLineStart) {
            while (
              nextIdx < normalized.length &&
              (normalized[nextIdx] === ' ' || normalized[nextIdx] === '\t')
            ) {
              nextIdx += 1;
            }
            if (
              hadLeadingSpace &&
              (nextIdx === normalized.length || normalized[nextIdx] === '\n')
            ) {
              trimTrailingSpacesOnLastText(out);
            }
          }
          i = nextIdx;
        }
        plainStart = i;
        continue;
      }
    }
    i += 1;
  }

  if (plainStart < normalized.length) {
    pushTextSegment(out, normalized.slice(plainStart));
  }

  // Collapse 3+ consecutive newlines and trim leading/trailing whitespace-only line ends
  const cleaned = out
    .map((seg) =>
      seg.kind === 'text'
        ? { ...seg, text: seg.text.replace(/\n{3,}/g, '\n\n') }
        : seg,
    )
    .filter((seg) => seg.text.length > 0);

  const first = cleaned[0];
  if (first && first.kind === 'text') {
    first.text = first.text.replace(/^\s+/, '');
    if (first.text.length === 0) {
      cleaned.shift();
    }
  }

  const last = cleaned[cleaned.length - 1];
  if (last && last.kind === 'text') {
    last.text = last.text.replace(/\s+$/, '');
    if (last.text.length === 0) {
      cleaned.pop();
    }
  }

  return cleaned;
}

export function formatSquareText(raw: string): string {
  return parseSquareTextSegments(raw)
    .map((s) => s.text)
    .join('')
    .trim();
}

/**
 * Formats a numeric string on Square futures-share cards with thousands separators
 * while preserving original sign and decimal precision (including trailing zeros).
 */
export function formatSquareShareNumber(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const match = /^([+-]?)(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) return trimmed;
  const [, sign, intPart, fracPart] = match;
  const groupedInt = intPart.replace(/,/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fracPart !== undefined ? `${sign}${groupedInt}.${fracPart}` : `${sign}${groupedInt}`;
}

export function truncateSquareSegments(
  segments: SquareTextSegment[],
  maxChars: number,
): { segments: SquareTextSegment[]; truncated: boolean } {
  if (maxChars <= 0) return { segments: [], truncated: segments.length > 0 };

  let remaining = maxChars;
  const out: SquareTextSegment[] = [];

  for (let idx = 0; idx < segments.length; idx++) {
    const seg = segments[idx];
    const chars = Array.from(seg.text);
    if (chars.length <= remaining) {
      out.push(seg);
      remaining -= chars.length;
      if (remaining === 0 && idx < segments.length - 1) {
        pushTextSegment(out, '…');
        return { segments: out, truncated: true };
      }
    } else {
      const sliced = chars.slice(0, remaining).join('');
      if (sliced) {
        out.push({ ...seg, text: sliced });
      }
      pushTextSegment(out, '…');
      return { segments: out, truncated: true };
    }
  }

  return { segments: out, truncated: false };
}
