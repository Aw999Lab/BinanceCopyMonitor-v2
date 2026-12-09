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

export function redactHomePaths(text) {
  if (text == null) {
    return '';
  }
  let out = String(text);

  const home = os.homedir();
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
    .replace(LINUX_HOME_RE, '<HOME>');
}

export function redact(text) {
  let out = redactHomePaths(text);
  if (!out) {
    return out;
  }

  let username = '';
  try {
    username = os.userInfo().username || '';
  } catch {
    username = '';
  }
  if (username.length >= 2) {
    const segRe = new RegExp(
      `(^|[^A-Za-z0-9_])${escapeRegExp(username)}(?=[^A-Za-z0-9_]|$)`,
      process.platform === 'win32' ? 'gi' : 'g',
    );
    out = out.replace(segRe, '$1<user>');
  }

  const host = os.hostname();
  if (host && host.length >= 2) {
    out = out.replace(new RegExp(escapeRegExp(host), 'gi'), '<host>');
  }

  return out;
}
