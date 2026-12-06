import { describe, expect, it } from 'vitest';
import './tokens.css';

describe('Binance design-system layout tokens', () => {
  it('aligns desktop futures right sizing panel to 300px, bottom padding to 32px, and footer height to 28px (#45)', () => {
    const workspace = document.createElement('main');
    workspace.className = 'futures-workspace';
    const footer = document.createElement('footer');
    footer.className = 'bn-footer';
    document.body.append(workspace, footer);

    try {
      const wsStyle = getComputedStyle(workspace);
      const footerStyle = getComputedStyle(footer);
      expect(wsStyle.gridTemplateColumns).toBe('1fr 260px 300px');
      expect(wsStyle.paddingBottom).toBe('32px');
      expect(footerStyle.height).toBe('28px');
    } finally {
      workspace.remove();
      footer.remove();
    }
  });

  it('aligns copy-trading desktop container maxWidth to 1248px (#43)', () => {
    const container = document.createElement('div');
    container.className = 'ct-container';
    document.body.append(container);

    try {
      expect(getComputedStyle(container).maxWidth).toBe('1248px');
    } finally {
      container.remove();
    }
  });
});
