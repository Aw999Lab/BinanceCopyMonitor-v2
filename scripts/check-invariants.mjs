import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function listFilesRec(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      listFilesRec(full, predicate, out);
    } else if (entry.isFile() && predicate(full, entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function rel(root, absPath) {
  return path.relative(root, absPath).replace(/\\/g, '/');
}

function findLineNumber(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

/**
 * Replaces Rust comments, string/raw-string literals, and char literals with spaces (preserving
 * newlines and exact character offsets) while leaving lifetimes like `'_` and `'static` intact.
 */
function stripCommentsAndStringsPreservingLines(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      let depth = 1;
      while (i < n && depth > 0) {
        if (src[i] === '/' && src[i + 1] === '*') {
          depth++;
          out += '  ';
          i += 2;
        } else if (src[i] === '*' && src[i + 1] === '/') {
          depth--;
          out += '  ';
          i += 2;
        } else {
          out += src[i] === '\n' ? '\n' : ' ';
          i++;
        }
      }
      continue;
    }
    // Raw strings: r"...", r#"..."#, br#"..."#, cr#"..."#
    const prev = i > 0 ? src[i - 1] : '';
    const isIdentBoundary = !/[A-Za-z0-9_]/.test(prev);
    let rawPrefixLen = 0;
    if (isIdentBoundary && ch === 'r') {
      rawPrefixLen = 1;
    } else if (isIdentBoundary && (ch === 'b' || ch === 'c') && next === 'r') {
      rawPrefixLen = 2;
    }
    if (rawPrefixLen > 0) {
      let hashes = 0;
      let j = i + rawPrefixLen;
      while (j < n && src[j] === '#') {
        hashes++;
        j++;
      }
      if (j < n && src[j] === '"') {
        out += ' '.repeat(rawPrefixLen + hashes + 1);
        i = j + 1;
        while (i < n) {
          if (src[i] === '"') {
            let matchHashes = 0;
            while (matchHashes < hashes && src[i + 1 + matchHashes] === '#') {
              matchHashes++;
            }
            if (matchHashes === hashes) {
              out += ' '.repeat(1 + hashes);
              i += 1 + hashes;
              break;
            }
          }
          out += src[i] === '\n' ? '\n' : ' ';
          i++;
        }
        continue;
      }
    }
    if (ch === '"') {
      out += ' ';
      i++;
      while (i < n && src[i] !== '"') {
        if (src[i] === '\\' && i + 1 < n) {
          out += src[i + 1] === '\n' ? '\n' : '  ';
          i += 2;
          continue;
        }
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < n) {
        out += ' ';
        i++;
      }
      continue;
    }
    if (ch === "'") {
      // Only treat single quotes as char literals (never lifetimes like `'_`, `'a`, `'static`).
      if (next === '\\') {
        const rest = src.slice(i, i + 16);
        const escMatch = /^'\\(?:[nrt0\\'"]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\})'/.exec(rest);
        if (escMatch) {
          out += ' '.repeat(escMatch[0].length);
          i += escMatch[0].length;
          continue;
        }
      } else if (i + 2 < n && next !== "'" && next !== '\\' && next !== '\r' && next !== '\n' && src[i + 2] === "'") {
        out += '   ';
        i += 3;
        continue;
      }
      out += ch;
      i++;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function extractBalancedBraceBlock(text, startIdx) {
  let depth = 0;
  let started = false;
  for (let i = startIdx; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{') {
      depth++;
      started = true;
    } else if (ch === '}') {
      depth--;
      if (started && depth === 0) {
        return { start: startIdx, end: i + 1, slice: text.slice(startIdx, i + 1) };
      }
    }
  }
  return { start: startIdx, end: text.length, slice: text.slice(startIdx) };
}

/**
 * Runs 8 zero-token static invariants across a repo root.
 * Returns an array of `{ rule, file, line, message }` violations.
 */
export function collectInvariantViolations(repoRoot) {
  const violations = [];

  // 1. Zero `bigint` in ts-rs generated bindings
  const cratesDir = path.join(repoRoot, 'src-tauri', 'crates');
  if (fs.existsSync(cratesDir)) {
    for (const entry of fs.readdirSync(cratesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const bindingsDir = path.join(cratesDir, entry.name, 'bindings');
      for (const file of listFilesRec(bindingsDir, (_f, n) => n.endsWith('.ts'))) {
        const text = fs.readFileSync(file, 'utf8');
        const re = /\bbigint\b/g;
        let m;
        while ((m = re.exec(text)) !== null) {
          violations.push({
            rule: 'no-bigint-ts-bindings',
            file: rel(repoRoot, file),
            line: findLineNumber(text, m.index),
            message: 'ts-rs binding exports `bigint`; add #[ts(type = "number")] on the Rust field.',
          });
        }
      }
    }
  }

  // 2. No bare `tokio::spawn` inside Tauri `.setup(...)` or direct sync helpers called by `.setup(...)`
  const appSrcDir = path.join(cratesDir, 'bcm-app', 'src');
  const appLibRs = path.join(appSrcDir, 'lib.rs');
  if (fs.existsSync(appLibRs)) {
    const rawLib = fs.readFileSync(appLibRs, 'utf8');
    const cleanLib = stripCommentsAndStringsPreservingLines(rawLib);
    const setupIdx = cleanLib.indexOf('.setup(');
    if (setupIdx >= 0) {
      const setupBlock = extractBalancedBraceBlock(cleanLib, setupIdx);
      const spawnRe = /\btokio::spawn\s*\(/g;
      let m;
      while ((m = spawnRe.exec(setupBlock.slice)) !== null) {
        violations.push({
          rule: 'no-bare-tokio-spawn-in-setup',
          file: rel(repoRoot, appLibRs),
          line: findLineNumber(rawLib, setupIdx + m.index),
          message: 'Bare `tokio::spawn(` inside `.setup(...)` panics without a reactor; use `tauri::async_runtime::spawn`.',
        });
      }

      // Also check direct helper calls inside `.setup(...)` (e.g. `foo(...)` or `state.foo(...)`) defined in bcm-app/src/
      const calledHelpers = new Set();
      const callRe = /(?:\.|\b)([a-z_][a-z0-9_]*)\s*\(/g;
      let cm;
      while ((cm = callRe.exec(setupBlock.slice)) !== null) {
        const fnName = cm[1];
        if (!['setup', 'unwrap', 'unwrap_or_else', 'expect', 'clone', 'map', 'unwrap_or', 'join', 'is_some', 'is_none', 'path', 'app_data_dir', 'manage', 'handle', 'get_webview_window', 'set_title', 'set_skip_taskbar', 'set_always_on_bottom', 'open_at', 'new_in_memory', 'set_runtime_profile', 'get_settings_sync', 'set_futures_app_handle', 'spawn', 'subscribe', 'elapsed', 'interval', 'set_missed_tick_behavior', 'tick', 'cancelled', 'wal_checkpoint_truncate', 'read', 'write', 'lock', 'push', 'contains', 'cloned', 'iter', 'filter_map', 'collect', 'emit', 'Ok'].includes(fnName)) {
          calledHelpers.add(fnName);
        }
      }
      if (calledHelpers.size > 0) {
        for (const rsFile of listFilesRec(appSrcDir, (_f, n) => n.endsWith('.rs'))) {
          const rawRs = fs.readFileSync(rsFile, 'utf8');
          const cleanRs = stripCommentsAndStringsPreservingLines(rawRs);
          for (const fnName of calledHelpers) {
            const fnDefRe = new RegExp(`\\bfn\\s+${fnName}\\s*(?:<[^>]*>)?\\s*\\(`, 'g');
            let fm;
            while ((fm = fnDefRe.exec(cleanRs)) !== null) {
              const sigSlice = cleanRs.slice(fm.index, fm.index + 300);
              const headerSlice = cleanRs.slice(Math.max(0, fm.index - 40), fm.index + 10);
              if (/\basync\s+fn\b/.test(headerSlice)) continue;
              const braceOffset = sigSlice.indexOf('{');
              if (braceOffset < 0) continue;
              const fnBlock = extractBalancedBraceBlock(cleanRs, fm.index + braceOffset);
              if (/\bhandle\(\)\.inner\(\)\.enter\(\)/.test(fnBlock.slice)) continue;
              const fnSpawnRe = /\btokio::spawn\s*\(/g;
              let sm;
              while ((sm = fnSpawnRe.exec(fnBlock.slice)) !== null) {
                violations.push({
                  rule: 'no-bare-tokio-spawn-in-setup',
                  file: rel(repoRoot, rsFile),
                  line: findLineNumber(rawRs, fm.index + braceOffset + sm.index),
                  message: `Sync helper \`${fnName}\` called from \`.setup(...)\` invokes bare \`tokio::spawn(\` without entering Tauri's async runtime.`,
                });
              }
            }
          }
        }
      }
    }
  }

  // 3. Persistent strategy Config structs require #[serde(default)]
  const strategySrcDir = path.join(cratesDir, 'bcm-strategy', 'src');
  for (const file of listFilesRec(strategySrcDir, (_f, n) => n.endsWith('.rs'))) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*pub\s+struct\s+\w*Config\b/.test(lines[i])) {
        const header = lines.slice(Math.max(0, i - 6), i).join('\n');
        if (!/#\s*\[\s*serde\([^\]]*\bdefault\b/.test(header)) {
          violations.push({
            rule: 'strategy-config-serde-default',
            file: rel(repoRoot, file),
            line: i + 1,
            message: `Config struct must declare #[serde(default)] for backward-compatible SQLite deserialization: ${lines[i].trim()}`,
          });
        }
      }
    }
  }

  // 4. All `<input type="number"` in src/**/*.tsx (excluding tests) must have aria-label or id
  const srcDir = path.join(repoRoot, 'src');
  for (const file of listFilesRec(srcDir, (_f, n) => n.endsWith('.tsx') && !/\.(test|spec)\.tsx$/.test(n))) {
    const text = fs.readFileSync(file, 'utf8');
    const tagRe = /<input\b[^>]*?>/gs;
    let m;
    while ((m = tagRe.exec(text)) !== null) {
      const tag = m[0];
      if (/type\s*=\s*["']number["']/.test(tag)) {
        const hasLabel = /\baria-label\s*=/.test(tag) || /\bid\s*=/.test(tag);
        if (!hasLabel) {
          violations.push({
            rule: 'labelled-number-inputs',
            file: rel(repoRoot, file),
            line: findLineNumber(text, m.index),
            message: '<input type="number"> in src/**/*.tsx must define aria-label or id.',
          });
        }
      }
    }
  }

  // 5. Multi-step userEvent tests (>= 3 userEvent. calls or >= 12 user.* calls) in src/**/*.test.tsx need explicit timeout
  for (const testFile of listFilesRec(srcDir, (_f, n) => n.endsWith('.test.tsx'))) {
    const lines = fs.readFileSync(testFile, 'utf8').split(/\r?\n/);
    const testStarts = [];
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*(it|test)\s*\(/.test(lines[i])) {
        testStarts.push(i);
      }
    }
    for (let t = 0; t < testStarts.length; t++) {
      const start = testStarts[t];
      const end = t + 1 < testStarts.length ? testStarts[t + 1] : lines.length;
      const blockLines = lines.slice(start, end);
      const blockText = blockLines.join('\n');
      const userEventCount = (blockText.match(/\buserEvent\./g) || []).length;
      const userInstanceCount = (
        blockText.match(/\buser\.(click|type|clear|selectOptions|keyboard|tab|hover|dblClick)\b/g) ||
        []
      ).length;
      if (userEventCount >= 3 || userInstanceCount >= 12) {
        const tailText = blockLines.slice(-8).join('\n');
        const hasTimeout = /,\s*\d{4,6}\s*\)\s*;/.test(tailText);
        if (!hasTimeout) {
          violations.push({
            rule: 'multistep-test-explicit-timeout',
            file: rel(repoRoot, testFile),
            line: start + 1,
            message: `Test with ${Math.max(userEventCount, userInstanceCount)} user interaction calls must specify explicit timeout (e.g. 15000) before closing ');'.`,
          });
        }
      }
    }
  }

  // 6. Workspace crates must all be documented in docs/subsystems/README.md
  const subsystemsReadme = path.join(repoRoot, 'docs', 'subsystems', 'README.md');
  if (fs.existsSync(cratesDir) && fs.existsSync(subsystemsReadme)) {
    const readmeText = fs.readFileSync(subsystemsReadme, 'utf8');
    for (const entry of fs.readdirSync(cratesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (!readmeText.includes(entry.name)) {
        violations.push({
          rule: 'subsystems-readme-sync',
          file: rel(repoRoot, subsystemsReadme),
          line: 1,
          message: `Workspace crate "${entry.name}" is missing from docs/subsystems/README.md.`,
        });
      }
    }
  }

  // 7. Critical IPC calls in src/**/*.{ts,tsx} must not silently swallow errors (#373, #408)
  const findEmptyThenRejectOffsets = (raw) => {
    const hits = [];
    const thenRe = /\??\.\s*then\s*\(/g;
    let m;
    while ((m = thenRe.exec(raw)) !== null) {
      let i = m.index + m[0].length;
      let depth = 1;
      let topCommaIdx = -1;
      let closeIdx = -1;
      while (i < raw.length && depth > 0) {
        const ch = raw[i];
        if (ch === '"' || ch === "'" || ch === '`') {
          const q = ch;
          i += 1;
          while (i < raw.length && raw[i] !== q) {
            if (raw[i] === '\\') i += 1;
            i += 1;
          }
        } else if (ch === '/' && raw[i + 1] === '/') {
          while (i < raw.length && raw[i] !== '\n') i += 1;
        } else if (ch === '/' && raw[i + 1] === '*') {
          i += 2;
          while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i += 1;
          i += 1;
        } else if (ch === '(' || ch === '{' || ch === '[') {
          depth += 1;
        } else if (ch === ')' || ch === '}' || ch === ']') {
          depth -= 1;
          if (depth === 0 && ch === ')') {
            closeIdx = i;
            break;
          }
        } else if (ch === ',' && depth === 1 && topCommaIdx === -1) {
          topCommaIdx = i;
        }
        i += 1;
      }
      if (topCommaIdx !== -1 && closeIdx !== -1) {
        const arg2 = raw.slice(topCommaIdx + 1, closeIdx).trim();
        if (
          /^(?:\([^)]*\)|[A-Za-z_$][\w$]*)?\s*=>\s*(?:\{\s*(?:(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*)*\}|undefined|null|false|\[\])\s*,?$/.test(
            arg2,
          )
        ) {
          hits.push({ index: topCommaIdx, snippet: arg2 });
        }
      }
    }
    return hits;
  };
  const findTryBlockBodyBeforeCatch = (raw, catchIdx) => {
    // Walk backwards from `catch` to find the closing `}` of its `try { ... }`, then balance `{` / `}` to `try {`.
    let i = catchIdx - 1;
    while (i >= 0 && /\s/.test(raw[i])) i -= 1;
    if (i < 0 || raw[i] !== '}') return null;
    let depth = 1;
    i -= 1;
    while (i >= 0 && depth > 0) {
      const ch = raw[i];
      if (ch === '}') depth += 1;
      else if (ch === '{') depth -= 1;
      i -= 1;
    }
    if (depth !== 0) return null;
    const openBraceIdx = i + 1;
    const prefix = raw.slice(Math.max(0, openBraceIdx - 16), openBraceIdx);
    if (!/\btry\s*$/.test(prefix)) return null;
    return raw.slice(openBraceIdx, catchIdx);
  };
  const tryEmptyCatchRe = /catch\s*(?:\([^)]*\))?\s*\{\s*(?:(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*)*\}/gm;
  const chainEmptyCatchRe = /\??\.\s*catch\s*\(\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)?\s*=>\s*(?:\{\s*(?:(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*)*\}|undefined|null|false|\[\])\s*\)/gm;
  const criticalIpcPattern = /\b(?:bridge\s*(?:\?\.)?\s*\.\s*\w+|refreshSecrets|subscribeFuturesMarket|getSettings|saveSettings|getSecretStatus|listAlerts|listPriceAlertRules|getAnomalyWsStatus|getCachedCopyLobby|onSettingsUpdated|triggerDemoAlert|dismissOverlay|getEndpointHealth|checkAppUpdate|getFuturesWsStatus)\b/;
  for (const file of listFilesRec(srcDir, (_f, n) => /\.[jt]sx?$/.test(n) && !/\.(test|spec)\.[jt]sx?$/.test(n))) {
    const raw = fs.readFileSync(file, 'utf8');
    const matches = [];
    tryEmptyCatchRe.lastIndex = 0;
    let m;
    while ((m = tryEmptyCatchRe.exec(raw)) !== null) {
      matches.push({ index: m.index, snippet: m[0], kind: 'try-catch' });
    }
    chainEmptyCatchRe.lastIndex = 0;
    while ((m = chainEmptyCatchRe.exec(raw)) !== null) {
      matches.push({ index: m.index, snippet: m[0], kind: 'chain' });
    }
    for (const hit of findEmptyThenRejectOffsets(raw)) {
      matches.push({ ...hit, kind: 'chain' });
    }
    matches.sort((a, b) => a.index - b.index);
    for (const hit of matches) {
      if (/bcm-ignore-empty-catch:/i.test(hit.snippet)) continue;
      const ctxBefore =
        hit.kind === 'try-catch'
          ? (findTryBlockBodyBeforeCatch(raw, hit.index) ?? raw.slice(Math.max(0, hit.index - 2200), hit.index))
          : raw.slice(Math.max(0, hit.index - 2200), hit.index);
      if (criticalIpcPattern.test(ctxBefore)) {
        violations.push({
          rule: 'critical-ipc-empty-catch',
          file: rel(repoRoot, file),
          line: findLineNumber(raw, hit.index),
          message: 'Critical IPC/bridge call silently swallows errors; log console.warn or surface failure state.',
        });
      }
    }
  }

  // 8. No uncontrolled target="_blank" or window.open( in src/ (use controlled bridge.openExternalUrl)
  if (fs.existsSync(srcDir)) {
    const srcFiles = listFilesRec(
      srcDir,
      (_f, n) =>
        (n.endsWith('.ts') || n.endsWith('.tsx')) &&
        !n.endsWith('.test.ts') &&
        !n.endsWith('.test.tsx'),
    );
    const unsafeOpenRe = /target\s*=\s*["']_blank["']|\bwindow\.open\s*\(/g;
    for (const file of srcFiles) {
      const text = fs.readFileSync(file, 'utf8');
      let m;
      unsafeOpenRe.lastIndex = 0;
      while ((m = unsafeOpenRe.exec(text)) !== null) {
        violations.push({
          rule: 'no-uncontrolled-external-open',
          file: rel(repoRoot, file),
          line: findLineNumber(text, m.index),
          message: `Disallowed raw "${m[0]}"; route external links through controlled bridge.openExternalUrl() / open_external_url.`,
        });
      }
    }
  }

  return violations;
}

export function runInvariantsCli(repoRoot = process.cwd()) {
  const violations = collectInvariantViolations(repoRoot);
  if (violations.length > 0) {
    console.error(`STATIC INVARIANTS FAILED (${violations.length} violation(s)):`);
    for (const v of violations) {
      console.error(`  [${v.rule}] ${v.file}:${v.line} - ${v.message}`);
    }
    return 1;
  }
  console.log('check-invariants.mjs: all 8 static invariants passed');
  return 0;
}

const isEntrypoint =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isEntrypoint) {
  const code = runInvariantsCli(process.cwd());
  process.exit(code);
}
