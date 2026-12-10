import { describe, expect, it } from 'vitest';
import {
  collectCommitsWithBodiesSince,
  extractCandidateIssueNumbers,
  formatPendingIssuesMarkdown,
} from './collect-release-issues.mjs';

describe('collect-release-issues', () => {
  it('extracts deduplicated sorted issue numbers while ignoring hex color literals', () => {
    const commits = [
      {
        sha: 'abc1234',
        subject: 'fix(copy): 修复卡片颜色 #181A20/#222222 与 HTML &#39;foo#999&#39; 精度口径（关联 #429, #367） (#433)',
        body: 'Closes #367, refs #374 and #0',
      },
      {
        sha: 'def5678',
        subject: 'feat(notify): 升级提示音（关联 #367）',
        body: 'See #356',
      },
    ];

    expect(extractCandidateIssueNumbers(commits)).toEqual([356, 367, 374, 429, 433]);
  });

  it('formats pending open issues separately from already-closed or PR numbers', () => {
    const md = formatPendingIssuesMarkdown({
      tag: 'v0.5.27',
      prevTag: 'v0.5.26',
      candidateNumbers: [261, 374, 433],
      openIssues: [
        {
          number: 261,
          title: '待关闭旧缺陷',
          url: 'https://github.com/Aw999Lab/bcm-terminal/issues/261',
          labels: [{ name: 'bug' }, { name: 'in-progress' }],
        },
      ],
      queriedGitHub: true,
    });

    expect(md).toContain('v0.5.26...v0.5.27');
    expect(md).toContain('#261');
    expect(md).toContain('待关闭旧缺陷');
    expect(md).toContain('gh issue close 261');
    expect(md).toContain('已关闭或为 PR 编号');
    expect(md).toContain('#374');
    expect(md).toContain('#433');
  });

  it('falls back cleanly when GitHub API query is unavailable', () => {
    const md = formatPendingIssuesMarkdown({
      tag: 'v0.5.27',
      prevTag: '',
      candidateNumbers: [374],
      openIssues: [],
      queriedGitHub: false,
      queryError: 'gh unavailable',
    });

    expect(md).toContain('未能在线查询 Issue 状态');
    expect(md).toContain('#374');
  });

  it('rejects unknown currentTag unless allowHeadFallback is explicitly enabled (#500)', () => {
    const nonexistentTag = 'v99.99.99-nonexistent-tag';
    expect(() => collectCommitsWithBodiesSince('', nonexistentTag, 5)).toThrow(/nonexistent-tag|not found|allow-head-fallback/i);
    const fallbackCommits = collectCommitsWithBodiesSince('', nonexistentTag, 2, { allowHeadFallback: true });
    expect(Array.isArray(fallbackCommits)).toBe(true);
  });
});
