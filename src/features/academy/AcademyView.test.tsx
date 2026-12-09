import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AcademyView } from './AcademyView';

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
      if (this.classList?.contains('ac-lesson-item') && this.parentElement === syllabus) {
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
    await user.click(screen.getByRole('button', { name: /第 10 课/ }));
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
    expect(windowScrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ top: 0, left: 0 }));

    // Clicking 下一课 (第 10 课) also resets window scroll to top
    windowScrollToSpy.mockClear();
    await user.click(screen.getByRole('button', { name: '下一课' }));
    expect(windowScrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ top: 0, left: 0 }));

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
    await user.click(screen.getByRole('button', { name: /第 01 课/ }));
    expect(currentScrollTop).toBe(0);
  });
});
