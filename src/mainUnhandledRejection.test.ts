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
      const winDir = 'Users';
      ev.reason = new Error(
        `boom rejection C:\\${winDir}\\alice\\key.json https://bob:s3cr3t@proxy.example.com:8443`,
      );
      window.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
      expect(errSpy).toHaveBeenCalledTimes(1);
      const [tag, msg] = errSpy.mock.calls[0] as [string, string];
      expect(tag).toBe('[BCM unhandledrejection]');
      expect(typeof msg).toBe('string');
      expect(msg).not.toContain('alice');
      expect(msg).not.toContain('bob');
      expect(msg).not.toContain('s3cr3t');
      expect(msg).toContain('https://***@proxy.example.com:8443');
      expect(msg).toContain('[本地路径已脱敏]');
    } finally {
      errSpy.mockRestore();
      document.body.innerHTML = '';
    }
  });
});
