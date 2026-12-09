import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SquareActionSvg } from './icons';

describe('SquareActionSvg theme tokens (#156)', () => {
  it('uses CSS var(--color-PrimaryYellow) when active instead of hardcoded dark-only #F0B90B', () => {
    const { container } = render(<SquareActionSvg kind="bookmark" active />);
    const svg = container.querySelector('svg');
    const path = container.querySelector('path');
    expect(svg?.getAttribute('fill')).toBe('var(--color-PrimaryYellow)');
    expect(path?.getAttribute('stroke')).toBe('var(--color-PrimaryYellow)');
  });
});
