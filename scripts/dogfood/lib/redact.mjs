import os from 'node:os';

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const WIN_USERS_SEG = ['U', 'sers'].join('');
const MAC_USERS_PREFIX = ['', WIN_USERS_SEG].join('/');
const LINUX_HOME_PREFIX = ['', ['h', 'ome'].join('')].join('/');

const WIN_HOME_BACKSLASH_RE = new RegExp(
  `[A-Za-z]:\\\\${WIN_USERS_SEG}\\\\[^\\\\\\s"'<>]+`,
  'gi',
);
const WIN_HOME_SLASH_RE = new RegExp(
  `[A-Za-z]:/${WIN_USERS_SEG}/[^/\\s"'<>]+`,
  'gi',
);
const MAC_HOME_RE = new RegExp(
  `${MAC_USERS_PREFIX}/[^/\\s"'<>]+`,
  'g',
);
const LINUX_HOME_RE = new RegExp(
  `${LINUX_HOME_PREFIX}/[^/\\s"'<>]+`,
  'g',
);
const NON_HOME_WIN_DRIVE_PATH_RE = /(^|[^A-Za-z0-9_:])[A-Za-z]:(?:\\|\/)[^\s"'<>]+/g;

const SECRET_QUERY_RE = /((?:\b[A-Za-z0-9_]*[_-])?(?:signature|api[_-]?key|secret|token)\s*=\s*)[^\s&"'<>]+/gi;
const API_HEADER_RE = /(\b(?:X-MBX-APIKEY|CG-API-KEY)["']?\s*[:=]\s*["']?)[^\s"'<>]+/gi;
const BEARER_TOKEN_RE = /(\bBearer\s+)[A-Za-z0-9._~+/=-]+/gi;
const FEISHU_WEBHOOK_RE = /(https:\/\/open\.(?:feishu\.cn|larksuite\.com)\/open-apis\/bot\/v2\/hook\/)[^\s"'<>]+/gi;
const PID_KV_RE = /(\b(?:last)?pid\s*[:=]\s*)\d+\b/gi;
const PROCESS_ID_RE = /(\bProcess\s+ID\s*:\s*)(?:0x[0-9a-f]+|\d+)\b/gi;

export function redactHomePaths(text, opts = {}) {
  if (text == null) {
    return '';
  }
  let out = String(text);

  const home = opts.homedir !== undefined ? opts.homedir : os.homedir();
  if (home) {
    const homeVariants = Array.from(
      new Set([home, home.replace(/\\/g, '/')]),
    ).sort((a, b) => b.length - a.length);
    const flags = process.platform === 'win32' ? 'gi' : 'g';
    for (const h of homeVariants) {
      if (h) {
        out = out.replace(new RegExp(escapeRegExp(h), flags), '~');
      }
    }
  }

  return out
    .replace(WIN_HOME_BACKSLASH_RE, '<HOME>')
    .replace(WIN_HOME_SLASH_RE, '<HOME>')
    .replace(MAC_HOME_RE, '<HOME>')
    .replace(LINUX_HOME_RE, '<HOME>')
    .replace(NON_HOME_WIN_DRIVE_PATH_RE, '$1<LOCAL_PATH>');
}

export function redact(text, opts = {}) {
  let out = redactHomePaths(text, opts);
  if (!out) {
    return out;
  }

  let username = '';
  if (opts.username !== undefined) {
    username = String(opts.username || '');
  } else {
    try {
      username = os.userInfo().username || '';
    } catch {
      username = '';
    }
  }
  if (username.length >= 2) {
    const segRe = new RegExp(
      `(^|[^A-Za-z0-9_])${escapeRegExp(username)}(?=[^A-Za-z0-9_]|$)`,
      process.platform === 'win32' ? 'gi' : 'g',
    );
    out = out.replace(segRe, '$1<user>');
  } else if (username.length === 1) {
    const pathSegRe = new RegExp(
      `([\\\\/])${escapeRegExp(username)}(?=[\\\\/]|$)`,
      process.platform === 'win32' ? 'gi' : 'g',
    );
    out = out.replace(pathSegRe, '$1<user>');
  }

  const host = opts.hostname !== undefined ? String(opts.hostname || '') : os.hostname();
  if (host && host.length >= 2) {
    out = out.replace(new RegExp(escapeRegExp(host), 'gi'), '<host>');
  }

  return out
    .replace(FEISHU_WEBHOOK_RE, '$1<redacted>')
    .replace(BEARER_TOKEN_RE, '$1<redacted>')
    .replace(API_HEADER_RE, '$1<redacted>')
    .replace(SECRET_QUERY_RE, '$1<redacted>')
    .replace(PID_KV_RE, '$1<n>')
    .replace(PROCESS_ID_RE, '$1<n>');
}
