import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { redactHomePaths } from './dogfood/lib/redact.mjs';
import { findPreviousTag } from './generate-release-notes.mjs';
import { DEFAULT_REPO, normalizeTagAndVersion } from './generate-updater-manifest.mjs';
import { writeFileAtomic } from './lib/atomic-fs.mjs';

const ISSUE_REF_RE = /(?:^|[^\w&])#([1-9]\d*)(?![0-9a-fA-F])/g;

export function extractIssueNumbersFromText(text) {
  const input = String(text || '');
  const nums = new Set();
  let m;
  ISSUE_REF_RE.lastIndex = 0;
  while ((m = ISSUE_REF_RE.exec(input)) !== null) {
    const val = Number(m[1]);
    // Ignore obvious 6-digit hex colors or absurdly large non-issue numbers if ever matched
    if (Number.isInteger(val) && val > 0 && val < 100000) {
      nums.add(val);
    }
  }
  return [...nums].sort((a, b) => a - b);
}

export function extractCandidateIssueNumbers(commits) {
  const all = new Set();
  for (const commit of Array.isArray(commits) ? commits : []) {
    for (const num of extractIssueNumbersFromText(commit?.subject)) {
      all.add(num);
    }
    for (const num of extractIssueNumbersFromText(commit?.body)) {
      all.add(num);
    }
  }
  return [...all].sort((a, b) => a - b);
}

export function collectCommitsWithBodiesSince(prevTag, currentTag = '', limit = 300, options = {}) {
  const allowHeadFallback = Boolean(options?.allowHeadFallback);
  let endRef = 'HEAD';
  if (currentTag) {
    try {
      execFileSync('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${currentTag}`], {
        stdio: 'ignore',
      });
      endRef = currentTag;
    } catch (tagErr) {
      if (!allowHeadFallback) {
        throw new Error(
          `[collect-release-issues] Tag refs/tags/${currentTag} not found locally; pass --allow-head-fallback to inspect HEAD (${redactHomePaths(tagErr instanceof Error ? tagErr.message : String(tagErr))})`,
        );
      }
      console.warn(
        `[collect-release-issues] Tag refs/tags/${currentTag} not found locally; falling back to HEAD due to --allow-head-fallback`,
      );
      endRef = 'HEAD';
    }
  }
  try {
    const range = prevTag ? `${prevTag}..${endRef}` : endRef;
    const out = execFileSync(
      'git',
      ['log', '--no-merges', '-n', String(limit), '--pretty=format:%H%x1f%s%x1f%b%x1e', range],
      { encoding: 'utf8' },
    );
    return out
      .split('\x1e')
      .map((rec) => rec.trim())
      .filter(Boolean)
      .map((rec) => {
        const [sha = '', subject = '', body = ''] = rec.split('\x1f');
        return {
          sha: sha.trim(),
          subject: subject.trim(),
          body: body.trim(),
        };
      })
      .filter((c) => c.subject.length > 0 || c.body.length > 0);
  } catch (err) {
    console.warn(
      `[collect-release-issues] git log failed for range (${prevTag || 'ROOT'}..${endRef}): ${redactHomePaths(err instanceof Error ? err.message : String(err))}`,
    );
    return [];
  }
}

export function queryOpenIssuesViaGh({ repo = DEFAULT_REPO, limit = 500 } = {}) {
  try {
    const raw = execFileSync(
      'gh',
      [
        'issue',
        'list',
        '--repo',
        repo,
        '--state',
        'open',
        '--limit',
        String(limit),
        '--json',
        'number,title,url,labels',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const parsed = JSON.parse(raw);
    return {
      ok: true,
      openIssues: Array.isArray(parsed) ? parsed : [],
      error: '',
    };
  } catch (err) {
    return {
      ok: false,
      openIssues: [],
      error: redactHomePaths(err instanceof Error ? err.message : String(err)),
    };
  }
}

export function formatPendingIssuesMarkdown({
  tag: rawTag,
  prevTag = '',
  candidateNumbers = [],
  openIssues = [],
  queriedGitHub = false,
  queryError = '',
  repo = DEFAULT_REPO,
}) {
  const { tag } = normalizeTagAndVersion(rawTag);
  const rangeLabel = prevTag ? `${prevTag}...${tag}` : tag;
  const openMap = new Map((Array.isArray(openIssues) ? openIssues : []).map((iss) => [iss.number, iss]));
  const pendingOpen = candidateNumbers.filter((n) => openMap.has(n)).map((n) => openMap.get(n));
  const resolvedOrPr = candidateNumbers.filter((n) => !openMap.has(n));

  const lines = [
    `## 发版关联 Issue 待关单汇总（\`${rangeLabel}\`）`,
    '',
  ];

  if (candidateNumbers.length === 0) {
    lines.push('- 本次发版 commit 范围内未检测到 `#NNN` 关联单号。');
    return `${lines.join('\n')}\n`;
  }

  lines.push(`- 范围内提取到的候选单号（共 ${candidateNumbers.length} 个）：${candidateNumbers.map((n) => `\`#${n}\``).join('、')}`);

  if (!queriedGitHub) {
    lines.push(
      `- ⚠️ 未能在线查询 Issue 状态${queryError ? `（${redactHomePaths(queryError)}）` : ''}，请发版列车人工核验上述单号并完成关单：`,
    );
    for (const num of candidateNumbers) {
      lines.push(`  - [ ] #${num} — https://github.com/${repo}/issues/${num}`);
    }
    return `${lines.join('\n')}\n`;
  }

  if (pendingOpen.length > 0) {
    lines.push('', `### 仍处于 OPEN 状态（需发版后确认关闭：${pendingOpen.length} 个）`, '');
    for (const iss of pendingOpen) {
      const labelNames = Array.isArray(iss.labels)
        ? iss.labels.map((l) => l?.name).filter(Boolean)
        : [];
      const labelSuffix = labelNames.length > 0 ? ` [${labelNames.join(', ')}]` : '';
      const safeTitle = redactHomePaths(String(iss.title || ''));
      lines.push(`- [ ] #${iss.number} ${safeTitle}${labelSuffix}`);
      lines.push(`  - 快捷推进：\`gh issue close ${iss.number} --repo ${repo} --comment "已在 ${tag} 发布（https://github.com/${repo}/releases/tag/${tag}），请核验。"\``);
    }
  } else {
    lines.push('- ✅ 范围内关联的 Issue 已全部关闭，无遗留僵尸单。');
  }

  if (resolvedOrPr.length > 0) {
    lines.push('', `### 已关闭或为 PR 编号（${resolvedOrPr.length} 个）`, '');
    lines.push(`- ${resolvedOrPr.map((n) => `#${n}`).join('、')}`);
  }

  return `${lines.join('\n')}\n`;
}

function parseCliArgs(argv) {
  const parsed = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--query-gh') {
      parsed['query-gh'] = 'true';
      continue;
    }
    if (arg === '--allow-head-fallback') {
      parsed['allow-head-fallback'] = 'true';
      continue;
    }
    if (arg.startsWith('--') && i + 1 < argv.length) {
      parsed[arg.slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return parsed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = parseCliArgs(process.argv.slice(2));
  const rawTag = args.tag || process.env.RESOLVED_TAG || process.env.GITHUB_REF_NAME || process.env.RELEASE_TAG;
  const { tag } = normalizeTagAndVersion(rawTag);
  const repo = args.repo || process.env.GITHUB_REPOSITORY || DEFAULT_REPO;
  const prevTag = args['prev-tag'] !== undefined ? args['prev-tag'] : findPreviousTag(tag);
  const commits = collectCommitsWithBodiesSince(prevTag, tag, 300, {
    allowHeadFallback: args['allow-head-fallback'] === 'true',
  });
  const candidateNumbers = extractCandidateIssueNumbers(commits);

  let queriedGitHub = false;
  let openIssues = [];
  let queryError = '';
  if (args['query-gh'] === 'true' && candidateNumbers.length > 0) {
    const res = queryOpenIssuesViaGh({ repo });
    queriedGitHub = res.ok;
    openIssues = res.openIssues;
    queryError = res.error;
  } else if (candidateNumbers.length === 0) {
    queriedGitHub = true;
  }

  const markdown = formatPendingIssuesMarkdown({
    tag,
    prevTag,
    candidateNumbers,
    openIssues,
    queriedGitHub,
    queryError,
    repo,
  });

  if (args.out) {
    writeFileAtomic(args.out, markdown, 'utf8');
  }
  if (args.summary) {
    fs.appendFileSync(args.summary, `\n${markdown}\n`, 'utf8');
  }
  console.log(markdown);
}
