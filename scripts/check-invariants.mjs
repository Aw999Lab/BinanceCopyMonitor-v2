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
 * Runs 6 zero-token static invariants across a repo root.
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

  // 2. No bare `tokio::spawn` inside Tauri `.setup(...)` in bcm-app/src/lib.rs
  const appLibRs = path.join(cratesDir, 'bcm-app', 'src', 'lib.rs');
  if (fs.existsSync(appLibRs)) {
    const text = fs.readFileSync(appLibRs, 'utf8');
    const setupIdx = text.indexOf('.setup(');
    if (setupIdx >= 0) {
      let depth = 0;
      let started = false;
      let setupEnd = text.length;
      for (let i = setupIdx; i < text.length; i++) {
        const ch = text[i];
        if (ch === '{') {
          depth++;
          started = true;
        } else if (ch === '}') {
          depth--;
          if (started && depth === 0) {
            setupEnd = i + 1;
            break;
          }
        }
      }
      const setupSlice = text.slice(setupIdx, setupEnd);
      const spawnRe = /\btokio::spawn\s*\(/g;
      let m;
      while ((m = spawnRe.exec(setupSlice)) !== null) {
        violations.push({
          rule: 'no-bare-tokio-spawn-in-setup',
          file: rel(repoRoot, appLibRs),
          line: findLineNumber(text, setupIdx + m.index),
          message: 'Bare `tokio::spawn(` inside `.setup(...)` panics without a reactor; use `tauri::async_runtime::spawn`.',
        });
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

  // 4. All `<input type="number"` in src/features/**/*.tsx must have aria-label or id
  const featuresDir = path.join(repoRoot, 'src', 'features');
  for (const file of listFilesRec(featuresDir, (_f, n) => n.endsWith('.tsx'))) {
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
            message: '<input type="number"> in src/features/** must define aria-label or id.',
          });
        }
      }
    }
  }

  // 5. Multi-step userEvent tests (>= 3 userEvent. calls) in src/App.test.tsx need explicit timeout
  const appTestTsx = path.join(repoRoot, 'src', 'App.test.tsx');
  if (fs.existsSync(appTestTsx)) {
    const lines = fs.readFileSync(appTestTsx, 'utf8').split(/\r?\n/);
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
            file: rel(repoRoot, appTestTsx),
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
  console.log('check-invariants.mjs: all 6 static invariants passed');
  return 0;
}

const isEntrypoint =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isEntrypoint) {
  const code = runInvariantsCli(process.cwd());
  process.exit(code);
}
