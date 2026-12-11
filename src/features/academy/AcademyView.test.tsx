import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AcademyView, ACADEMY_SEARCH_INPUT_MAX_LEN, filterAcademyLessons } from './AcademyView';

describe('AcademyView scroll and syllabus positioning (#154)', () => {
  const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;

  afterEach(() => {
    HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    vi.restoreAllMocks();
  });

  it('smoothly scrolls active lesson inside syllabus container without scrolling window when layout metrics exist', async () => {
    const user = userEvent.setup();
    const onNavigateTarget = vi.fn();
    render(<AcademyView onNavigateTarget={onNavigateTarget} />);

    const syllabus = screen.getByRole('complementary', { name: '12 节课程目录' }) as HTMLElement;
    const buttons = Array.from(syllabus.querySelectorAll('button.ac-lesson-item')) as HTMLButtonElement[];
    expect(buttons).toHaveLength(12);

    // Mock a 620px-tall scrollable syllabus container where height reflects visible filtered items
    Object.defineProperty(syllabus, 'clientHeight', { value: 620, configurable: true });
    Object.defineProperty(syllabus, 'scrollHeight', {
      get: () => syllabus.querySelectorAll('button.ac-lesson-item').length * 80,
      configurable: true,
    });
    let currentScrollTop = 0;
    Object.defineProperty(syllabus, 'scrollTop', {
      get: () => currentScrollTop,
      set: (v: number) => {
        currentScrollTop = v;
      },
      configurable: true,
    });
    const syllabusScrollTo = vi.fn((opts?: ScrollToOptions | number, y?: number) => {
      if (typeof opts === 'object' && opts !== null && typeof opts.top === 'number') {
        currentScrollTop = opts.top;
      } else if (typeof y === 'number') {
        currentScrollTop = y;
      }
    });
    syllabus.scrollTo = syllabusScrollTo as unknown as typeof syllabus.scrollTo;
    syllabus.getBoundingClientRect = () =>
      ({ top: 100, bottom: 720, left: 0, right: 330, width: 330, height: 620, x: 0, y: 100, toJSON: () => {} }) as DOMRect;

    const origGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList?.contains('ac-lesson-item') && this.closest('.ac-syllabus') === syllabus) {
        const visibleButtons = Array.from(syllabus.querySelectorAll('button.ac-lesson-item'));
        const idx = visibleButtons.indexOf(this);
        const top = 108 + Math.max(0, idx) * 78 - currentScrollTop;
        return {
          top,
          bottom: top + 72,
          left: 8,
          right: 322,
          width: 314,
          height: 72,
          x: 8,
          y: top,
          toJSON: () => {},
        } as DOMRect;
      }
      return origGetBoundingClientRect.call(this);
    });

    const itemScrollIntoViewSpy = vi.fn();
    HTMLElement.prototype.scrollIntoView = itemScrollIntoViewSpy;

    // Search "强平", pick 第 10 课, then clear search -> 第 10 课 sits below container bottom (108 + 9*78 + 72 = 882 > 712)
    const searchInput = screen.getByLabelText('离线搜索交易学院课程');
    await user.type(searchInput, '强平');
    await user.click(screen.getByRole('tab', { name: /第 10 课/ }));
    syllabusScrollTo.mockClear();
    itemScrollIntoViewSpy.mockClear();

    await user.clear(searchInput);

    // Must scroll container smoothly so 第 10 课 fits within [top+8, bottom-8], without calling item.scrollIntoView (which would scroll window)
    expect(syllabusScrollTo).toHaveBeenCalledWith({
      top: expect.any(Number),
      behavior: 'smooth',
    });
    expect(currentScrollTop).toBeGreaterThan(0);
    expect(itemScrollIntoViewSpy).not.toHaveBeenCalled();

    // Clicking 上一课 (第 09 课) resets window scroll to top and keeps 第 09 课 visible in syllabus
    const windowScrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    await user.click(screen.getByRole('button', { name: '上一课' }));
    expect(windowScrollToSpy).toHaveBeenCalledWith(0, 0);

    // Clicking 下一课 (第 10 课) also resets window scroll to top
    windowScrollToSpy.mockClear();
    await user.click(screen.getByRole('button', { name: '下一课' }));
    expect(windowScrollToSpy).toHaveBeenCalledWith(0, 0);

    // Search with 0 hits then clear -> still safely scrolls active 第 10 课 back into view
    await user.type(searchInput, '不存在的关键词xyz');
    expect(screen.getByText(/未找到匹配课程/)).toBeInTheDocument();
    syllabusScrollTo.mockClear();
    currentScrollTop = 0;
    await user.clear(searchInput);
    expect(syllabusScrollTo).toHaveBeenCalledWith({
      top: expect.any(Number),
      behavior: 'smooth',
    });
    expect(currentScrollTop).toBeGreaterThan(0);

    // Select 第 01 课 while scrolled down -> scrolls syllabus back up toward 0
    await user.click(screen.getByRole('tab', { name: /第 01 课/ }));
    expect(currentScrollTop).toBe(0);
  });
});

describe('AcademyView track sync, empty search reset, bottom completion, and Lesson 12 target (#184, #185, #212)', () => {
  afterEach(() => {
    window.localStorage?.removeItem('bcm_academy_completed_v1');
    vi.restoreAllMocks();
  });

  it('auto-switches right reader to first matching lesson on track switch and preserves active lesson when still matched (#184)', async () => {
    const user = userEvent.setup();
    render(<AcademyView onNavigateTarget={vi.fn()} />);

    // Initially on 第 01 课
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('等比跟单精度陷阱');

    // Switch to 杠杆三口径 -> 第 01 课 is filtered out, reader must switch to 第 05 课
    await user.click(screen.getByRole('tab', { name: '杠杆三口径' }));
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('杠杆第一口径');
    const syllabus = screen.getByRole('complementary', { name: '12 节课程目录' });
    expect(syllabus.querySelector('button.ac-lesson-item.active')?.textContent).toContain('第 05 课');

    // Pick 第 06 课, then switch to 全部 12 课 -> 第 06 课 remains active
    await user.click(within(syllabus).getByRole('tab', { name: /第 06 课/ }));
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('杠杆第二与第三口径');
    await user.click(screen.getByRole('tab', { name: '全部 12 课' }));
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('杠杆第二与第三口径');

    // With 0-hit search active while on 第 06 课 (leverage), switching back to 杠杆三口径 preserves 第 06 课
    const searchInput = screen.getByLabelText('离线搜索交易学院课程');
    await user.type(searchInput, '不存在XYZ');
    await user.click(screen.getByRole('tab', { name: '杠杆三口径' }));
    await user.click(screen.getByRole('button', { name: '清空搜索关键词' }));
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('杠杆第二与第三口径');

    // On last lesson of 杠杆三口径 (第 08 课), 下一课 stays scoped within filtered track
    await user.click(within(syllabus).getByRole('tab', { name: /第 08 课/ }));
    expect(screen.getByRole('button', { name: '下一课' })).toBeDisabled();
  });

  it('shows inline clear × button, accurate track-scoped empty message, and one-click reset button (#184)', async () => {
    const user = userEvent.setup();
    render(<AcademyView onNavigateTarget={vi.fn()} />);

    const searchInput = screen.getByLabelText('离线搜索交易学院课程') as HTMLInputElement;
    expect(screen.queryByRole('button', { name: '清空搜索关键词' })).not.toBeInTheDocument();

    // Filter to 杠杆三口径 and search non-existent keyword
    await user.click(screen.getByRole('tab', { name: '杠杆三口径' }));
    await user.type(searchInput, '不存在XYZ');

    // Inline clear × button appears
    const clearBtn = screen.getByRole('button', { name: '清空搜索关键词' });
    expect(clearBtn).toBeInTheDocument();

    // Track-scoped empty state distinguishes current track (4 lessons) vs all (12 lessons)
    const syllabus = screen.getByRole('complementary', { name: '12 节课程目录' });
    expect(within(syllabus).getByText(/在「杠杆三口径」赛道下未找到匹配课程/)).toBeInTheDocument();
    expect(within(syllabus).getByText(/本赛道 4 节课程/)).toBeInTheDocument();

    // Clicking 清空搜索关键词 clears query and restores the 4 lessons of 杠杆三口径
    await user.click(clearBtn);
    expect(searchInput.value).toBe('');
    expect(syllabus.querySelectorAll('button.ac-lesson-item')).toHaveLength(4);

    // Search again and click empty-state 仅清空关键词 -> stays in 杠杆三口径 and restores its 4 lessons
    await user.type(searchInput, '不存在XYZ');
    await user.click(within(syllabus).getByRole('button', { name: '仅清空关键词' }));
    expect(searchInput.value).toBe('');
    expect(syllabus.querySelectorAll('button.ac-lesson-item')).toHaveLength(4);
    expect(screen.getByRole('tab', { name: '杠杆三口径' })).toHaveClass('active');

    // Search again and click one-click reset -> restores all 12 lessons and clears search
    await user.type(searchInput, '不存在XYZ');
    await user.click(within(syllabus).getByRole('button', { name: '重置筛选并查看全部 12 课' }));
    expect(searchInput.value).toBe('');
    expect(syllabus.querySelectorAll('button.ac-lesson-item')).toHaveLength(12);
    expect(screen.getByRole('tab', { name: '全部 12 课' })).toHaveClass('active');

    // Full-catalog empty state when trackFilter is 'all'
    await user.type(searchInput, '不存在XYZ');
    expect(within(syllabus).getByText(/未找到匹配课程，可清空关键词恢复全部 12 节课程/)).toBeInTheDocument();
    await user.click(within(syllabus).getByRole('button', { name: '重置筛选并查看全部 12 课' }));
    expect(syllabus.querySelectorAll('button.ac-lesson-item')).toHaveLength(12);
  });

  it('renders at most one completion CTA per lesson card and swaps to complete-and-next after correct quiz (#185, #249)', async () => {
    window.localStorage?.removeItem('bcm_academy_completed_v1');
    const user = userEvent.setup();
    render(<AcademyView onNavigateTarget={vi.fn()} />);

    const syllabus = screen.getByRole('complementary', { name: '12 节课程目录' });
    await user.click(within(syllabus).getByRole('tab', { name: /第 08 课/ }));
    expect(screen.getByText(/已完成 0 \/ 12 课/)).toBeInTheDocument();

    const reader = screen.getByRole('article', { name: '课程正文' });
    const countCompletionButtons = () =>
      within(reader)
        .queryAllByRole('button')
        .filter((btn) => /已学完/.test(btn.textContent ?? ''));

    // Initially exactly 1 completion toggle button in footer (no duplicate header button)
    expect(countCompletionButtons()).toHaveLength(1);
    const footerToggle = within(reader).getByRole('button', { name: '标记本课已学完' });
    await user.click(footerToggle);
    expect(screen.getByText(/已完成 1 \/ 12 课/)).toBeInTheDocument();
    expect(countCompletionButtons()).toHaveLength(1);
    expect(within(reader).getByRole('button', { name: '已学完（点击取消）' })).toBeInTheDocument();
    expect(reader.querySelector('.ac-done-badge')?.textContent).toBe('已学完');

    // Toggle back off from footer
    await user.click(within(reader).getByRole('button', { name: '已学完（点击取消）' }));
    expect(screen.getByText(/已完成 0 \/ 12 课/)).toBeInTheDocument();
    expect(reader.querySelector('.ac-done-badge')).toBeNull();

    // Wrong quiz answer keeps single footer completion button
    const optA = screen.getByRole('button', { name: /A\. 约 4\.0%/ });
    expect(optA).toHaveAttribute('aria-pressed', 'false');
    await user.click(optA);
    expect(optA).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/解析提示：/)).toBeInTheDocument();
    expect(countCompletionButtons()).toHaveLength(1);
    expect(within(reader).getByRole('button', { name: '标记本课已学完' })).toBeInTheDocument();

    // Answer quiz correctly -> replaces footer toggle with single 标记已学完并进入下一课 CTA
    const optB = screen.getByRole('button', { name: /B\. 约 3\.6%/ });
    await user.click(optB);
    expect(optB).toHaveAttribute('aria-pressed', 'true');
    expect(optA).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText(/回答正确：/)).toBeInTheDocument();
    expect(countCompletionButtons()).toHaveLength(1);
    expect(within(reader).queryByRole('button', { name: '标记本课已学完' })).not.toBeInTheDocument();
    await user.click(within(reader).getByRole('button', { name: '标记已学完并进入下一课' }));

    expect(screen.getByText(/已完成 1 \/ 12 课/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('短线精灵 8 大异动信号');

    // On final lesson (第 12 课, no nextLesson), answering correctly still leaves the single footer toggle visible
    await user.click(within(syllabus).getByRole('tab', { name: /第 12 课/ }));
    await user.click(screen.getByRole('button', { name: /B\. 仅开启“只读权限（Read-Only）”/ }));
    expect(screen.getByText(/回答正确：/)).toBeInTheDocument();
    expect(countCompletionButtons()).toHaveLength(1);
    expect(within(reader).getByRole('button', { name: '标记本课已学完' })).toBeInTheDocument();
  });

  it('passes futures_personal_compare target for Lesson 12 practice button (#212)', async () => {
    const user = userEvent.setup();
    const onNavigateTarget = vi.fn();
    render(<AcademyView onNavigateTarget={onNavigateTarget} />);

    const syllabus = screen.getByRole('complementary', { name: '12 节课程目录' });
    await user.click(within(syllabus).getByRole('tab', { name: /第 12 课/ }));
    await user.click(screen.getByRole('button', { name: '去合约台底部查看个人仓位对照' }));
    expect(onNavigateTarget).toHaveBeenCalledWith('futures_personal_compare');
  });

  it('deduplicates and filters invalid cached completed IDs so progress never exceeds 100% (#266)', () => {
    window.localStorage.setItem(
      'bcm_academy_completed_v1',
      JSON.stringify([
        'lesson-01',
        'lesson-01',
        'stale-removed-1',
        'stale-removed-2',
        'stale-removed-3',
        'stale-removed-4',
        'stale-removed-5',
        'stale-removed-6',
        'stale-removed-7',
        'stale-removed-8',
        'stale-removed-9',
        'stale-removed-10',
        'stale-removed-11',
        'stale-removed-12',
      ]),
    );
    render(<AcademyView onNavigateTarget={vi.fn()} />);
    expect(screen.getByText(/已完成 1 \/ 12 课 \(8%\)/)).toBeInTheDocument();
  });

  it('applies tabular-nums (.num) to lesson duration tags and active lesson number badge (#295)', () => {
    render(<AcademyView onNavigateTarget={vi.fn()} />);
    const reader = screen.getByRole('article', { name: '课程正文' });
    const activeBadge = within(reader).getByText(/第 01 课 ·/);
    expect(activeBadge).toHaveClass('num');

    const syllabus = screen.getByRole('complementary', { name: '12 节课程目录' });
    const durationTag = within(syllabus).getAllByText(/^\d+m$/)[0];
    expect(durationTag).toHaveClass('num');
  });
});

describe('AcademyView context persistence and reader scroll restoration (#352)', () => {
  afterEach(() => {
    window.localStorage?.removeItem('bcm_academy_completed_v1');
    vi.restoreAllMocks();
  });

  it('restores valid initialContext, emits updates on changes, and resets reader scroll on lesson switch', async () => {
    const user = userEvent.setup();
    const onContextChange = vi.fn();

    render(
      <AcademyView
        onNavigateTarget={vi.fn()}
        initialContext={{
          trackFilter: 'risk',
          searchQuery: '时间线',
          selectedId: 'lesson-03',
          quizSelection: { 'lesson-03': 0 },
          readerScrollTop: 220,
        }}
        onContextChange={onContextChange}
      />,
    );

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('识别操作时间线');
    expect(screen.getByRole('tab', { name: '仓位风控' })).toHaveAttribute('aria-selected', 'true');
    expect((screen.getByLabelText('离线搜索交易学院课程') as HTMLInputElement).value).toBe('时间线');
    expect(screen.getByText(/解析提示：/)).toBeInTheDocument();

    const reader = screen.getByRole('article', { name: '课程正文' }) as HTMLElement;
    expect(reader.scrollTop).toBe(220);

    // Clear search and switch to 第 01 课 -> resets reader scrollTop to 0 and emits updated context
    await user.click(screen.getByRole('button', { name: '清空搜索关键词' }));
    const syllabus = screen.getByRole('complementary', { name: '12 节课程目录' });
    await user.click(within(syllabus).getByRole('tab', { name: /第 01 课/ }));
    expect(reader.scrollTop).toBe(0);

    const lastCtx = onContextChange.mock.calls[onContextChange.mock.calls.length - 1]?.[0];
    expect(lastCtx).toMatchObject({
      trackFilter: 'risk',
      searchQuery: '',
      selectedId: 'lesson-01',
      readerScrollTop: 0,
    });
  });

  it('falls back safely when initialContext contains unknown lessonId, track, or invalid quiz indices', () => {
    render(
      <AcademyView
        onNavigateTarget={vi.fn()}
        initialContext={{
          trackFilter: 'invalid-track' as unknown as 'all',
          searchQuery: '',
          selectedId: 'lesson-999',
          quizSelection: { 'lesson-999': 1, 'lesson-01': -3, 'lesson-02': Number.NaN, 'lesson-03': 99 },
          readerScrollTop: -50,
        }}
      />,
    );

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('等比跟单精度陷阱');
    expect(screen.getByRole('tab', { name: '全部 12 课' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByText(/回答正确：|解析提示：/)).not.toBeInTheDocument();
  });

  it('auto-focuses first matching lesson and scopes prev/next navigation during search, and persists quizSelection across remount (#480)', async () => {
    window.localStorage?.removeItem('bcm_academy_completed_v1');
    const user = userEvent.setup();
    const { unmount } = render(<AcademyView onNavigateTarget={vi.fn()} />);

    // Initially on 第 01 课; search "强平" (Lesson 01 does not match) -> must auto-switch highlight & reader to first match (第 03 课)
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('等比跟单精度陷阱');
    const searchInput = screen.getByLabelText('离线搜索交易学院课程');
    await user.type(searchInput, '强平');

    const syllabus = screen.getByRole('complementary', { name: '12 节课程目录' });
    const firstMatchTab = within(syllabus).getByRole('tab', { name: /第 03 课/ });
    expect(firstMatchTab).toHaveAttribute('aria-selected', 'true');
    expect(firstMatchTab).toHaveClass('active');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('识别操作时间线');

    // Clicking 下一课 jumps to next search hit (第 05 课), NOT 第 04 课
    await user.click(screen.getByRole('button', { name: '下一课' }));
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('杠杆第一口径');

    // Switch to 第 10 课, answer quiz, and remount -> quizSelection & feedback must persist
    await user.click(within(syllabus).getByRole('tab', { name: /第 10 课/ }));
    await user.click(screen.getByRole('button', { name: /B\. 要么设在磁吸带外侧并缩小仓位/ }));
    expect(screen.getByText(/回答正确：/)).toBeInTheDocument();
    unmount();

    render(
      <AcademyView
        onNavigateTarget={vi.fn()}
        initialContext={{ selectedId: 'lesson-10' }}
      />,
    );
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('8档清算磁吸带 (本地估算)');
    expect(screen.getByText(/回答正确：/)).toBeInTheDocument();
    window.localStorage?.removeItem('bcm_academy_completed_v1');
  });

  it('focuses course search on Ctrl+K / / and clears search query on Escape (#491)', async () => {
    const user = userEvent.setup();
    render(<AcademyView onNavigateTarget={vi.fn()} />);

    const searchInput = screen.getByLabelText('离线搜索交易学院课程') as HTMLInputElement;
    const allTab = screen.getByRole('tab', { name: '全部 12 课' });
    allTab.focus();
    expect(searchInput).not.toHaveFocus();

    fireEvent.keyDown(allTab, { key: 'k', ctrlKey: true });
    expect(searchInput).toHaveFocus();

    await user.type(searchInput, '马丁');
    expect(searchInput.value).toBe('马丁');

    await user.keyboard('{Escape}');
    expect(searchInput.value).toBe('');
    expect(searchInput).not.toHaveFocus();

    await user.keyboard('/');
    expect(searchInput).toHaveFocus();
  }, 15000);

  it('bounds offline search input with maxLength=120 and truncates oversized search queries (#535)', () => {
    const oversizedWithMatchTail = `${'x'.repeat(200)}强平`;
    expect(filterAcademyLessons('all', oversizedWithMatchTail)).toHaveLength(0);
    expect(filterAcademyLessons('all', '强平').length).toBeGreaterThan(0);

    render(
      <AcademyView
        onNavigateTarget={vi.fn()}
        initialContext={{ searchQuery: oversizedWithMatchTail }}
      />,
    );

    const searchInput = screen.getByLabelText('离线搜索交易学院课程') as HTMLInputElement;
    expect(searchInput.maxLength).toBe(ACADEMY_SEARCH_INPUT_MAX_LEN);
    expect(searchInput.value.length).toBe(ACADEMY_SEARCH_INPUT_MAX_LEN);
    expect(screen.getByText(/未找到匹配课程/)).toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: `强平${'y'.repeat(500)}` } });
    expect(searchInput.value).toBe(`强平${'y'.repeat(ACADEMY_SEARCH_INPUT_MAX_LEN - 2)}`);
    expect(searchInput.value.length).toBe(ACADEMY_SEARCH_INPUT_MAX_LEN);

    fireEvent.change(searchInput, { target: { value: '强平' } });
    expect(screen.queryByText(/未找到匹配课程/)).not.toBeInTheDocument();
  });

  it('protects higher-version localStorage academy progress from downgrade overwrite (#463)', async () => {
    const user = userEvent.setup();
    const futureRaw = JSON.stringify({
      version: 99,
      completedIds: ['lesson-01'],
      quizSelection: { 'lesson-01': 0 },
      futureMeta: { streak: 7 },
    });
    window.localStorage.setItem('bcm_academy_completed_v1', futureRaw);

    render(<AcademyView onNavigateTarget={vi.fn()} />);
    expect(await screen.findByTestId('academy-storage-warning')).toHaveTextContent(
      '高版本',
    );

    await user.click(screen.getByRole('button', { name: '已学完（点击取消）' }));
    expect(window.localStorage.getItem('bcm_academy_completed_v1')).toBe(futureRaw);
    window.localStorage?.removeItem('bcm_academy_completed_v1');
  }, 15000);
});
