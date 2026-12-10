import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { defaultBridge } from '../../bridge/client';
import { DEMO_SQUARE_POSTS } from '../../bridge/demoFixtures';
import type { BcmBridge, SquarePost } from '../../bridge/types';
import { SquareView } from './SquareView';

const MULTI_IMAGE_POST: SquarePost = {
  ...DEMO_SQUARE_POSTS[0],
  id: 'sq-lightbox-242',
  title: '多图灯箱测试帖',
  body: '附带三张 K 线分析截图。',
  images: [
    'https://public.bnbstatic.com/img-1.png',
    'https://public.bnbstatic.com/img-2.png',
    'https://public.bnbstatic.com/img-3.png',
  ],
};

describe('SquareView image lightbox keyboard & focus management (#242)', () => {
  it('moves focus into dialog on open, switches images with ArrowLeft/ArrowRight, closes on Escape, and restores focus to trigger', async () => {
    const user = userEvent.setup();
    const bridge: BcmBridge = {
      ...defaultBridge,
      querySquareFeed: vi.fn().mockResolvedValue({
        posts: [MULTI_IMAGE_POST],
        has_more: false,
      }),
      getSquareComments: vi.fn().mockResolvedValue({
        comments: [],
        has_more: false,
      }),
    };

    render(
      <SquareView
        bridge={bridge}
        watchedCreators={[]}
        bookmarks={[]}
        cachedPosts={[]}
        liveNewPosts={[]}
        onRefreshWatchedCreators={vi.fn()}
        onRefreshBookmarks={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
        proxyMode={{ kind: 'direct_first_auto' }}
      />,
    );

    const thumb1 = await screen.findByRole('button', { name: '查看大图 1' });
    await user.click(thumb1);

    const dialog = await screen.findByRole('dialog', { name: '广场图片预览' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
    expect(dialog.contains(document.activeElement)).toBe(true);

    // ArrowRight navigates forward and wraps around
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(await screen.findByText('2 / 3')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(await screen.findByText('3 / 3')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(await screen.findByText('1 / 3')).toBeInTheDocument();

    // ArrowLeft navigates backward and wraps around
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(await screen.findByText('3 / 3')).toBeInTheDocument();

    // Tab / Shift+Tab stays trapped inside the lightbox dialog (#357)
    const outsideProbe = document.createElement('button');
    outsideProbe.textContent = '外部按钮';
    document.body.appendChild(outsideProbe);
    try {
      const closeBtn = screen.getByRole('button', { name: '关闭' });
      closeBtn.focus();
      fireEvent.keyDown(window, { key: 'Tab' });
      expect(dialog.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).not.toBe(outsideProbe);

      const prevBtn = screen.getByRole('button', { name: '上一张' });
      prevBtn.focus();
      fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
      expect(dialog.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).toBe(closeBtn);
    } finally {
      outsideProbe.remove();
    }

    // Escape closes dialog and restores focus to trigger thumbnail
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '广场图片预览' })).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(thumb1);

    // Re-open on thumbnail 2 and close via button -> restores focus to thumbnail 2
    const thumb2 = screen.getByRole('button', { name: '查看大图 2' });
    await user.click(thumb2);
    expect(await screen.findByText('2 / 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '广场图片预览' })).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(thumb2);

    // Re-open on thumbnail 3 and close by clicking backdrop -> restores focus to thumbnail 3
    const thumb3 = screen.getByRole('button', { name: '查看大图 3' });
    await user.click(thumb3);
    const backdropDialog = await screen.findByRole('dialog', { name: '广场图片预览' });
    await user.click(backdropDialog);
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '广场图片预览' })).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(thumb3);
  }, 15000);

  it('handles single-image lightbox without prev/next controls and unmounts cleanly while open', async () => {
    const user = userEvent.setup();
    const singleImagePost: SquarePost = {
      ...DEMO_SQUARE_POSTS[0],
      id: 'sq-lightbox-single-242',
      images: ['https://public.bnbstatic.com/single.png'],
    };
    const bridge: BcmBridge = {
      ...defaultBridge,
      querySquareFeed: vi.fn().mockResolvedValue({
        posts: [singleImagePost],
        has_more: false,
      }),
      getSquareComments: vi.fn().mockResolvedValue({
        comments: [],
        has_more: false,
      }),
    };

    const { unmount } = render(
      <SquareView
        bridge={bridge}
        watchedCreators={[]}
        bookmarks={[]}
        cachedPosts={[]}
        liveNewPosts={[]}
        onRefreshWatchedCreators={vi.fn()}
        onRefreshBookmarks={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
        proxyMode={{ kind: 'direct_first_auto' }}
      />,
    );

    const thumb1 = await screen.findByRole('button', { name: '查看大图 1' });
    await user.click(thumb1);

    expect(await screen.findByRole('dialog', { name: '广场图片预览' })).toBeInTheDocument();
    expect(screen.getByText('1 / 1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '上一张' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '下一张' })).not.toBeInTheDocument();

    // ArrowLeft/ArrowRight do not error or alter single-image index
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByText('1 / 1')).toBeInTheDocument();

    expect(() => unmount()).not.toThrow();
  }, 15000);

  it('supports keyboard Tab focusability and Enter/Space activation on .sq-post-card without intercepting nested buttons (#357)', async () => {
    const bridge: BcmBridge = {
      ...defaultBridge,
      querySquareFeed: vi.fn().mockResolvedValue({
        posts: [MULTI_IMAGE_POST],
        has_more: false,
      }),
      getSquareComments: vi.fn().mockResolvedValue({
        comments: [],
        has_more: false,
      }),
    };

    const { container } = render(
      <SquareView
        bridge={bridge}
        watchedCreators={[]}
        bookmarks={[]}
        cachedPosts={[]}
        liveNewPosts={[]}
        onRefreshWatchedCreators={vi.fn()}
        onRefreshBookmarks={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
        proxyMode={{ kind: 'direct_first_auto' }}
      />,
    );

    await screen.findByText('多图灯箱测试帖');
    const card = container.querySelector('.sq-post-card') as HTMLElement;
    expect(card.tagName).toBe('ARTICLE');
    expect(card).not.toHaveAttribute('tabindex');
    expect(card).not.toHaveAttribute('role', 'button');

    // Nested watch button does not bubble and open post detail
    const watchBtn = card.querySelector('button') as HTMLElement;
    fireEvent.keyDown(watchBtn, { key: 'Enter' });
    expect(screen.queryByRole('button', { name: '← 返回广场' })).not.toBeInTheDocument();

    // Inner comment/detail button opens post detail for keyboard users (#492)
    const detailBtn = screen.getByRole('button', { name: /查看评论/ });
    detailBtn.focus();
    fireEvent.click(detailBtn);
    expect(await screen.findByRole('button', { name: '← 返回广场' })).toBeInTheDocument();
  }, 15000);

  it('prevents Shift+Tab escape when focus is on lightbox dialog container and marks background inert (#489)', async () => {
    const user = userEvent.setup();
    const bridge: BcmBridge = {
      ...defaultBridge,
      querySquareFeed: vi.fn().mockResolvedValue({
        posts: [MULTI_IMAGE_POST],
        has_more: false,
      }),
      getSquareComments: vi.fn().mockResolvedValue({
        comments: [],
        has_more: false,
      }),
    };

    const { container } = render(
      <SquareView
        bridge={bridge}
        watchedCreators={[]}
        bookmarks={[]}
        cachedPosts={[]}
        liveNewPosts={[]}
        onRefreshWatchedCreators={vi.fn()}
        onRefreshBookmarks={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
        proxyMode={{ kind: 'direct_first_auto' }}
      />,
    );

    const thumb1 = await screen.findByRole('button', { name: '查看大图 1' });
    const sqGrid = container.querySelector('.sq-grid') as HTMLElement;
    expect(sqGrid.hasAttribute('inert')).toBe(false);

    await user.click(thumb1);
    const dialog = await screen.findByRole('dialog', { name: '广场图片预览' });
    expect(document.activeElement).toBe(dialog);
    expect(sqGrid.hasAttribute('inert')).toBe(true);

    // Immediately pressing Shift+Tab while focus is on dialog container must wrap to last button ("关闭")
    const shiftTabEv = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(shiftTabEv);
    expect(shiftTabEv.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '关闭' }));

    // Refocus container and press Tab -> moves to first button ("上一张")
    dialog.focus();
    const fwdTabEv = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(fwdTabEv);
    expect(fwdTabEv.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '上一张' }));

    // Closing lightbox removes inert from background
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '广场图片预览' })).not.toBeInTheDocument();
    });
    expect(sqGrid.hasAttribute('inert')).toBe(false);
  }, 15000);
});
