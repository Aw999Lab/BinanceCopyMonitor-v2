import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('App bootstrap', () => {
  it('renders BINANCE FUTURES brand mark', () => {
    render(<App />);
    expect(screen.getByText(/BINANCE/i)).toBeInTheDocument();
  });
});
