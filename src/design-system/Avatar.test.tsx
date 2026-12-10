import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Avatar, normalizeAvatarUrl } from './Avatar';

describe('Avatar (#99)', () => {
  it('normalizes protocol-relative URLs and rejects unsafe or default placeholder URLs', () => {
    expect(normalizeAvatarUrl(null)).toBeNull();
    expect(normalizeAvatarUrl('   ')).toBeNull();
    expect(normalizeAvatarUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeAvatarUrl('http://public.bnbstatic.com/a.jpg')).toBeNull();
    expect(normalizeAvatarUrl('https://bin.bnbstatic.com/static/content/static-sources/square-default-avatar.png')).toBeNull();
    expect(normalizeAvatarUrl(' //public.bnbstatic.com/a.jpg ')).toBe('https://public.bnbstatic.com/a.jpg');
    expect(normalizeAvatarUrl('https://public-1306379396.file.myqcloud.com/image/pgc/202508/avatar.png')).toBe(
      'https://public-1306379396.file.myqcloud.com/image/pgc/202508/avatar.png',
    );
    expect(normalizeAvatarUrl('https://public.nftstatic.com/static/nft/res/nft-cex/S3/avatar.png')).toBe(
      'https://public.nftstatic.com/static/nft/res/nft-cex/S3/avatar.png',
    );
    expect(normalizeAvatarUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(normalizeAvatarUrl('https://evil.tracker.example/avatar.png')).toBeNull();
    expect(normalizeAvatarUrl('https://evil-999999.file.myqcloud.com/avatar.png')).toBeNull();
    expect(normalizeAvatarUrl('///public.bnbstatic.com/a.jpg')).toBeNull();
  });

  it('extracts full Emoji surrogate-pair initial and resets load state atomically on URL change without useEffect race', () => {
    const { rerender } = render(
      <Avatar name="🚀BTC" url="https://public.bnbstatic.com/first.png" size={44} />
    );

    expect(screen.getByText('🚀')).toBeInTheDocument();
    const img1 = screen.getByAltText('🚀BTC');
    fireEvent.load(img1);
    expect(img1).toHaveStyle({ opacity: '1' });
    expect(screen.queryByText('🚀')).not.toBeInTheDocument();

    // Switching URL must immediately show fallback while new URL loads (zero stale opacity:1 frame)
    rerender(<Avatar name="🚀BTC" url="https://public.bnbstatic.com/second.png" size={44} />);
    expect(screen.getByText('🚀')).toBeInTheDocument();
    const img2 = screen.getByAltText('🚀BTC');
    expect(img2).toHaveStyle({ opacity: '0' });

    fireEvent.load(img2);
    expect(img2).toHaveStyle({ opacity: '1' });
    expect(screen.queryByText('🚀')).not.toBeInTheDocument();
  });
});
