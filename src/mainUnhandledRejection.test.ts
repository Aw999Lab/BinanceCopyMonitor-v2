import { describe, expect, it, vi } from 'vitest';

vi.mock('react-dom/client', () => ({
  createRoot: vi.fn(() => ({
    render: vi.fn(),
  })),
}));

describe('main.tsx global unhandledrejection handler (#413)', () => {
  it('logs unhandledrejection via console.error without calling event.preventDefault()', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await import('./main');
      const ev = new Event('unhandledrejection', { cancelable: true }) as Event & {
        reason?: unknown;
      };
      ev.reason = new Error('boom rejection');
      window.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
      expect(errSpy).toHaveBeenCalledWith('[BCM unhandledrejection]', ev.reason);
    } finally {
      errSpy.mockRestore();
      document.body.innerHTML = '';
    }
  });
});
