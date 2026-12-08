import { describe, expect, it, vi } from 'vitest';
import { run as runSquareScenario } from './scenarios/04-square.mjs';

function createFakePage({
  feedText = '发现广场',
  commentsText = '回复 0\n暂无公开评论',
  backClickError = null,
} = {}) {
  let inDetail = false;
  let cardWaitCalls = 0;

  const makeLocator = (selector) => {
    if (selector === '.sq-shell') {
      return { waitFor: vi.fn(async () => {}) };
    }
    if (selector === '.sq-mid') {
      return {
        innerText: vi.fn(async () => feedText),
      };
    }
    if (selector === '.sq-post-card') {
      return {
        count: vi.fn(async () => (inDetail ? 0 : 2)),
        first: () => ({
          waitFor: vi.fn(async () => {
            cardWaitCalls += 1;
            if (cardWaitCalls >= 2 && inDetail) {
              throw new Error('locator.waitFor: Timeout 8000ms exceeded: waiting for .sq-post-card');
            }
          }),
          click: vi.fn(async () => {
            inDetail = true;
          }),
        }),
      };
    }
    if (selector === 'section[aria-label="公开评论与回复区"]') {
      return {
        waitFor: vi.fn(async () => {}),
        innerText: vi.fn(async () => commentsText),
      };
    }
    if (selector === '.sq-lightbox-backdrop button') {
      return {
        isVisible: vi.fn(async () => false),
        click: vi.fn(async () => {}),
      };
    }
    return {
      waitFor: vi.fn(async () => {}),
      isVisible: vi.fn(async () => false),
      click: vi.fn(async () => {}),
    };
  };

  return {
    getByRole: vi.fn((_role, opts) => {
      if (opts?.name === '广场') {
        return { click: vi.fn(async () => {}) };
      }
      if (opts?.name === '← 返回广场') {
        return {
          waitFor: vi.fn(async () => {}),
          isVisible: vi.fn(async () => inDetail),
          click: vi.fn(async () => {
            if (backClickError) {
              throw backClickError;
            }
            inDetail = false;
          }),
        };
      }
      return { click: vi.fn(async () => {}), isVisible: vi.fn(async () => false) };
    }),
    locator: vi.fn(makeLocator),
    waitForFunction: vi.fn(async () => {}),
  };
}

describe('04-square dogfood scenario', () => {
  it('fails explicitly when feed renders an API error banner even with cached cards', async () => {
    const page = createFakePage({
      feedText: '发现广场\n拉取广场动态失败：endpoint pool failed',
    });
    await expect(
      runSquareScenario(page, { screenshot: vi.fn(async () => {}) }),
    ).rejects.toThrow(/拉取广场动态失败/);
  });

  it('fails explicitly when comments render an API error banner', async () => {
    const page = createFakePage({
      commentsText: '回复 0\n拉取公开评论失败：invalid response payload: square comment list missing data.data',
    });
    await expect(
      runSquareScenario(page, { screenshot: vi.fn(async () => {}) }),
    ).rejects.toThrow(/拉取公开评论失败/);
  });

  it('surfaces back-button click failure instead of swallowing it in finally', async () => {
    const page = createFakePage({
      backClickError: new Error('backBtn click timed out'),
    });
    await expect(
      runSquareScenario(page, { screenshot: vi.fn(async () => {}) }),
    ).rejects.toThrow(/backBtn click timed out/);
  });

  it('passes and returns feedPostCount when feed and comments settle cleanly and back button returns to feed', async () => {
    const page = createFakePage({
      commentsText: '回复 0\n暂无公开评论',
    });
    const screenshot = vi.fn(async () => {});
    const res = await runSquareScenario(page, { screenshot });
    expect(res).toEqual({ feedPostCount: 2 });
    expect(screenshot).toHaveBeenCalledWith('04-square-detail');
  });
});
