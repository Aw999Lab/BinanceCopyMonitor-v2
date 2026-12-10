import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';


function computePngMeanLuminance(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idats = [];
  let off = 8;
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR' && data.length >= 13) {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  if (!width || !height || idats.length === 0) return null;
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const prev = Buffer.alloc(stride);
  const curr = Buffer.alloc(stride);
  let lumSum = 0;
  let count = 0;
  const stepY = Math.max(1, Math.floor(height / 32));
  const stepX = Math.max(1, Math.floor(width / 32));
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    for (let i = 0; i < stride; i++) {
      const x = raw[pos++];
      const a = i >= bpp ? curr[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = x;
      if (filter === 1) v = (x + a) & 255;
      else if (filter === 2) v = (x + b) & 255;
      else if (filter === 3) v = (x + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        v = (x + pr) & 255;
      }
      curr[i] = v;
    }
    if (y % stepY === 0) {
      for (let x = 0; x < width; x += stepX) {
        const idx = x * bpp;
        const r = curr[idx];
        const g = bpp >= 3 ? curr[idx + 1] : r;
        const b = bpp >= 3 ? curr[idx + 2] : r;
        lumSum += 0.299 * r + 0.587 * g + 0.114 * b;
        count++;
      }
    }
    curr.copy(prev);
  }
  return count > 0 ? lumSum / count : null;
}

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

function findMatchingForward(text, openIdx, openCh, closeCh) {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i];
    if (ch === openCh) depth++;
    else if (ch === closeCh) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findMatchingBackward(text, closeIdx, openCh, closeCh) {
  let depth = 0;
  for (let i = closeIdx; i >= 0; i--) {
    const ch = text[i];
    if (ch === closeCh) depth++;
    else if (ch === openCh) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitTopLevelArgs(text, startIdx, endIdx) {
  const args = [];
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let argStart = startIdx;
  for (let i = startIdx; i < endIdx; i++) {
    const ch = text[i];
    if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '{') braceDepth++;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === '[') bracketDepth++;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === ',' && parenDepth === 0 && braceDepth === 0 && bracketDepth === 0) {
      args.push({ start: argStart, end: i });
      argStart = i + 1;
    }
  }
  if (argStart < endIdx && text.slice(argStart, endIdx).trim() !== '') {
    args.push({ start: argStart, end: endIdx });
  }
  return args;
}

function findTryBlockBeforeCatch(masked, catchIdx) {
  let p = catchIdx - 1;
  while (p >= 0 && /\s/.test(masked[p])) p--;
  if (p < 0 || masked[p] !== '}') return null;
  const openBrace = findMatchingBackward(masked, p, '{', '}');
  if (openBrace < 0) return null;
  let k = openBrace - 1;
  while (k >= 0 && /\s/.test(masked[k])) k--;
  if (k >= 2 && masked.slice(k - 2, k + 1) === 'try') {
    const beforeTry = k - 3 >= 0 ? masked[k - 3] : '';
    if (!/[A-Za-z0-9_$]/.test(beforeTry)) {
      return masked.slice(openBrace, p + 1);
    }
  }
  return null;
}

const JS_CHAIN_STOP_KEYWORDS = new Set([
  'return',
  'void',
  'await',
  'throw',
  'yield',
  'typeof',
  'new',
  'else',
  'do',
  'case',
  'in',
  'of',
]);

function extractMemberChainBefore(masked, dotIdx) {
  let p = dotIdx - 1;
  while (p >= 0) {
    while (p >= 0 && /\s/.test(masked[p])) p--;
    if (p < 0) break;
    const ch = masked[p];
    if (ch === ')') {
      const open = findMatchingBackward(masked, p, '(', ')');
      if (open < 0) break;
      p = open - 1;
      continue;
    }
    if (ch === ']') {
      const open = findMatchingBackward(masked, p, '[', ']');
      if (open < 0) break;
      p = open - 1;
      continue;
    }
    if (ch === '.') {
      p--;
      let q = p;
      while (q >= 0 && /\s/.test(masked[q])) q--;
      if (q >= 0 && masked[q] === '?') {
        p = q - 1;
      }
      continue;
    }
    if (/[A-Za-z0-9_$]/.test(ch)) {
      const endWord = p + 1;
      while (p >= 0 && /[A-Za-z0-9_$]/.test(masked[p])) p--;
      const word = masked.slice(p + 1, endWord);
      if (JS_CHAIN_STOP_KEYWORDS.has(word)) {
        return masked.slice(endWord, dotIdx);
      }
      continue;
    }
    break;
  }
  return masked.slice(Math.max(0, p + 1), dotIdx);
}

function maskJsCommentsAndStringsPreservingLength(src) {
  const out = [];
  const n = src.length;
  let i = 0;
  let prevSig = '';
  const templateBraceStack = [];
  const canStartRegex = () =>
    prevSig === '' ||
    '([{,;:=?!~&|^+-*%'.includes(prevSig) ||
    prevSig === 'return' ||
    prevSig === 'throw' ||
    prevSig === 'case' ||
    prevSig === 'else' ||
    prevSig === 'typeof' ||
    prevSig === 'void' ||
    prevSig === 'await' ||
    prevSig === 'in' ||
    prevSig === 'of';

  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') {
        out.push(' ');
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      out.push(' ', ' ');
      i += 2;
      while (i < n) {
        if (src[i] === '*' && src[i + 1] === '/') {
          out.push(' ', ' ');
          i += 2;
          break;
        }
        out.push(src[i] === '\n' ? '\n' : ' ');
        i++;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out.push(' ');
      i++;
      while (i < n) {
        if (src[i] === '\\' && i + 1 < n) {
          out.push(' ', src[i + 1] === '\n' ? '\n' : ' ');
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          out.push(' ');
          i++;
          break;
        }
        out.push(src[i] === '\n' ? '\n' : ' ');
        i++;
      }
      prevSig = quote;
      continue;
    }
    if (ch === '`') {
      out.push(' ');
      i++;
      while (i < n) {
        if (src[i] === '\\' && i + 1 < n) {
          out.push(' ', src[i + 1] === '\n' ? '\n' : ' ');
          i += 2;
          continue;
        }
        if (src[i] === '$' && src[i + 1] === '{') {
          out.push(' ', ' ');
          i += 2;
          templateBraceStack.push(1);
          prevSig = '{';
          break;
        }
        if (src[i] === '`') {
          out.push(' ');
          i++;
          prevSig = '`';
          break;
        }
        out.push(src[i] === '\n' ? '\n' : ' ');
        i++;
      }
      continue;
    }
    if (ch === '/' && canStartRegex()) {
      out.push(' ');
      i++;
      let inClass = false;
      while (i < n) {
        if (src[i] === '\\' && i + 1 < n) {
          out.push(' ', src[i + 1] === '\n' ? '\n' : ' ');
          i += 2;
          continue;
        }
        if (src[i] === '[') inClass = true;
        else if (src[i] === ']') inClass = false;
        else if (src[i] === '/' && !inClass) {
          out.push(' ');
          i++;
          break;
        } else if (src[i] === '\n') {
          break;
        }
        out.push(src[i] === '\n' ? '\n' : ' ');
        i++;
      }
      prevSig = ')';
      continue;
    }
    if (templateBraceStack.length > 0) {
      if (ch === '{') {
        templateBraceStack[templateBraceStack.length - 1]++;
      } else if (ch === '}') {
        templateBraceStack[templateBraceStack.length - 1]--;
        if (templateBraceStack[templateBraceStack.length - 1] === 0) {
          templateBraceStack.pop();
          out.push(' ');
          i++;
          while (i < n) {
            if (src[i] === '\\' && i + 1 < n) {
              out.push(' ', src[i + 1] === '\n' ? '\n' : ' ');
              i += 2;
              continue;
            }
            if (src[i] === '$' && src[i + 1] === '{') {
              out.push(' ', ' ');
              i += 2;
              templateBraceStack.push(1);
              prevSig = '{';
              break;
            }
            if (src[i] === '`') {
              out.push(' ');
              i++;
              prevSig = '`';
              break;
            }
            out.push(src[i] === '\n' ? '\n' : ' ');
            i++;
          }
          continue;
        }
      }
    }
    if (/[A-Za-z0-9_$]/.test(ch)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_$]/.test(src[j])) {
        out.push(src[j]);
        j++;
      }
      prevSig = src.slice(i, j);
      i = j;
      continue;
    }
    if (!/\s/.test(ch)) {
      prevSig = ch;
    }
    out.push(ch);
    i++;
  }
  return out.join('');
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

  // 7. Critical IPC calls in src/**/*.{ts,tsx} must not silently swallow errors (#373, #408, #413)
  const criticalIpcPattern =
    /\b(?:bridge\s*(?:\?\.)?\s*\.\s*\w+|refreshSecrets|subscribeFuturesMarket|getSettings|saveSettings|getSecretStatus|listAlerts|listPriceAlertRules|getAnomalyWsStatus|getCachedCopyLobby|onSettingsUpdated|triggerDemoAlert|dismissOverlay|onDerivativesOverviewUpdated|onFuturesMarkPriceUpdate|onFuturesKlineUpdate|onFuturesDepthUpdate|onFuturesTradeTick|getFuturesWsStatus|onFuturesWsStatus|onFuturesMarketBackfill|onStrategyStateUpdated|onPollerSyncStatus|getEndpointHealth|checkAppUpdate|installAppUpdate|onAppUpdateProgress|getRuntimeProfile|getStrategyState|getMemeRadarState|onMemeRadarUpdated|onElfAnomalyEvent|onLiquidationTick|onAnomalyWsStatus|onSquareNewPost|openExternalUrl|getTraderSnapshot)\b/;
  const emptyArrowFnRe =
    /^(?:(?:\([^)]*\)|[A-Za-z_$][\w$]*)?\s*=>\s*(?:\{\s*\}|undefined|null|false|\[\])|function\s*(?:[A-Za-z_$][\w$]*)?\s*\([^)]*\)\s*\{\s*\})$/;
  const emptyThenRejectRe =
    /^(?:(?:\([^)]*\)|[A-Za-z_$][\w$]*)?\s*=>\s*(?:\{\s*\}|undefined|null|false|\[\])|function\s*(?:[A-Za-z_$][\w$]*)?\s*\([^)]*\)\s*\{\s*\})$/;

  for (const file of listFilesRec(
    srcDir,
    (_f, n) => /\.[jt]sx?$/.test(n) && !/\.(test|spec)\.[jt]sx?$/.test(n),
  )) {
    const raw = fs.readFileSync(file, 'utf8');
    const masked = maskJsCommentsAndStringsPreservingLength(raw);
    const seenIndices = new Set();
    const recordViolation = (idx) => {
      if (seenIndices.has(idx)) return;
      seenIndices.add(idx);
      violations.push({
        rule: 'critical-ipc-empty-catch',
        file: rel(repoRoot, file),
        line: findLineNumber(raw, idx),
        message:
          'Critical IPC/bridge call silently swallows errors; log console.warn or surface failure state.',
      });
    };

    // 7a. try { ... } catch (...) { /* empty */ }
    const tryCatchRe = /\bcatch\b(?:\s*\([^)]*\))?\s*\{/g;
    let m;
    while ((m = tryCatchRe.exec(masked)) !== null) {
      const openBrace = masked.indexOf('{', m.index);
      const closeBrace = findMatchingForward(masked, openBrace, '{', '}');
      if (closeBrace < 0) continue;
      if (masked.slice(openBrace + 1, closeBrace).trim() !== '') continue;
      if (/bcm-ignore-empty-catch:/i.test(raw.slice(openBrace, closeBrace + 1))) continue;
      const tryBlock = findTryBlockBeforeCatch(masked, m.index);
      if (tryBlock && criticalIpcPattern.test(tryBlock)) {
        recordViolation(m.index);
      }
    }

    // 7b. <chain>.catch(() => {})
    const dotCatchRe = /(?:\?\s*)?\.\s*catch\s*\(/g;
    while ((m = dotCatchRe.exec(masked)) !== null) {
      const openParen = masked.indexOf('(', m.index);
      const closeParen = findMatchingForward(masked, openParen, '(', ')');
      if (closeParen < 0) continue;
      const argMasked = masked.slice(openParen + 1, closeParen).trim();
      if (!emptyArrowFnRe.test(argMasked)) continue;
      if (/bcm-ignore-empty-catch:/i.test(raw.slice(openParen, closeParen + 1))) continue;
      const chainText = extractMemberChainBefore(masked, m.index);
      if (criticalIpcPattern.test(chainText)) {
        recordViolation(m.index);
      }
    }

    // 7c. <chain>.then(onFulfilled, () => {})
    const dotThenRe = /(?:\?\s*)?\.\s*then\s*\(/g;
    while ((m = dotThenRe.exec(masked)) !== null) {
      const openParen = masked.indexOf('(', m.index);
      const closeParen = findMatchingForward(masked, openParen, '(', ')');
      if (closeParen < 0) continue;
      const args = splitTopLevelArgs(masked, openParen + 1, closeParen);
      if (args.length < 2) continue;
      const rejectArgMasked = masked.slice(args[1].start, args[1].end).trim();
      if (!emptyThenRejectRe.test(rejectArgMasked)) continue;
      if (/bcm-ignore-empty-catch:/i.test(raw.slice(args[1].start, args[1].end))) continue;
      const chainText = extractMemberChainBefore(masked, m.index);
      if (criticalIpcPattern.test(chainText)) {
        recordViolation(m.index);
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


  // 9. README showcase screenshots must have a consistent visual theme (no partial light/dark <picture> split or mixed light/dark PNGs)
  const rootReadme = path.join(repoRoot, 'README.md');
  if (fs.existsSync(rootReadme)) {
    const readmeText = fs.readFileSync(rootReadme, 'utf8');
    const screenshotImgs = [];
    const pictureBlocks = Array.from(readmeText.matchAll(/<picture>[\s\S]*?<\/picture>/gi));
    const hasPictureColorScheme = pictureBlocks.some((m) =>
      /prefers-color-scheme\s*:\s*(light|dark)/i.test(m[0]),
    );
    const allImgRe = /<img[^>]+src=["'](\.\/docs\/screenshots\/[^"']+\.png)["'][^>]*>/gi;
    let imgMatch;
    while ((imgMatch = allImgRe.exec(readmeText)) !== null) {
      screenshotImgs.push({ src: imgMatch[1], index: imgMatch.index });
    }
    if (hasPictureColorScheme && pictureBlocks.length < screenshotImgs.length) {
      violations.push({
        rule: 'readme-screenshot-theme-consistency',
        file: rel(repoRoot, rootReadme),
        line: findLineNumber(readmeText, pictureBlocks[0].index),
        message: `Partial prefers-color-scheme <picture> split detected (${pictureBlocks.length} of ${screenshotImgs.length} screenshots); either provide light+dark pairs for every screenshot or unify all screenshots to one theme.`,
      });
    }
    const themes = [];
    const seen = new Set();
    for (const item of screenshotImgs) {
      if (seen.has(item.src)) continue;
      seen.add(item.src);
      const absImg = path.join(repoRoot, item.src.replace(/^\.\//, ''));
      if (!fs.existsSync(absImg)) continue;
      const lum = computePngMeanLuminance(absImg);
      if (lum == null) continue;
      themes.push({ src: item.src, line: findLineNumber(readmeText, item.index), lum, polarity: lum >= 128 ? 'light' : 'dark' });
    }
    const polarities = new Set(themes.map((t) => t.polarity));
    if (polarities.size > 1) {
      const darkCount = themes.filter((t) => t.polarity === 'dark').length;
      const majority = darkCount >= themes.length - darkCount ? 'dark' : 'light';
      for (const t of themes) {
        if (t.polarity !== majority) {
          violations.push({
            rule: 'readme-screenshot-theme-consistency',
            file: rel(repoRoot, rootReadme),
            line: t.line,
            message: `Screenshot "${t.src}" is ${t.polarity} (mean luminance ${t.lum.toFixed(1)}) while the other README screenshots are ${majority}; unify all showcase screenshots to the same theme.`,
          });
        }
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
  console.log('check-invariants.mjs: all 9 static invariants passed');
  return 0;
}

const isEntrypoint =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isEntrypoint) {
  const code = runInvariantsCli(process.cwd());
  process.exit(code);
}
