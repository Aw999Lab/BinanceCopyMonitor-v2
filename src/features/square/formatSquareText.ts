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

function pushTextSegment(out: SquareTextSegment[], chunk: string): void {
  if (!chunk) return;
  const prev = out[out.length - 1];
  if (prev && prev.kind === 'text') {
    prev.text += chunk;
  } else {
    out.push({ kind: 'text', text: chunk });
  }
}

/**
 * Parses raw Binance Square text into display segments, converting Markdown links
 * `[text](url)` and image embeds into readable mentions/labels without raw URLs.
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
    }
    i += 1;
  }

  if (plainStart < normalized.length) {
    pushTextSegment(out, normalized.slice(plainStart));
  }

  // Collapse 3+ consecutive newlines caused by stripped image lines
  return out
    .map((seg) =>
      seg.kind === 'text'
        ? { ...seg, text: seg.text.replace(/\n{3,}/g, '\n\n') }
        : seg,
    )
    .filter((seg) => seg.text.length > 0);
}

export function formatSquareText(raw: string): string {
  return parseSquareTextSegments(raw)
    .map((s) => s.text)
    .join('')
    .trim();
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
