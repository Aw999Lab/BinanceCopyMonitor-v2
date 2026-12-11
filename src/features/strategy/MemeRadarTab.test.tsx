import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BcmBridge, MemeRadarDashboardState } from '../../bridge/types';
import * as clipboardUtils from '../../utils/clipboard';
import { MemeRadarTab } from './MemeRadarTab';

function makeMemeState(overrides: Partial<MemeRadarDashboardState> = {}): MemeRadarDashboardState {
  return {
    config: {
      chain: 'All',
      auto_scan_enabled: false,
      auto_paper_snipe: false,
      initial_capital_usdt: 500,
      budget_per_snipe_usdt: 50,
      min_liquidity_usd: 15000,
      min_fdv_usd: 30000,
      max_fdv_usd: 5000000,
      min_score: 65,
      stop_loss_pct: 35,
      double_take_half: true,
      max_open_dogs: 5,
    },
    candidates: [
      {
        chain: 'solana',
        token_address: 'So1GoldenDogSample1111111111111111111111111',
        pair_address: 'PairSolGolden111',
        symbol: 'GOLDDOG',
        name: 'Golden Dog Sandbox',
        price_usd: 0.0042,
        liquidity_usd: 82000,
        fdv_usd: 420000,
        vol_h1_usd: 195000,
        vol_h24_usd: 680000,
        price_change_m5_pct: 14.5,
        price_change_h1_pct: 64.0,
        buys_m5: 24,
        sells_m5: 11,
        buys_h1: 142,
        sells_h1: 78,
        pair_age_hours: 3.5,
        score: 88,
        grade: 'S',
        reasons: ['流动性健康', '买盘活跃'],
        audit: {
          provider: 'RugCheck',
          is_honeypot: false,
          mintable: false,
          freezable: false,
          buy_tax_pct: 0,
          sell_tax_pct: 0,
          risk_flags: [],
          passed: true,
        },
        dex_url: 'https://dexscreener.com/solana/PairSolGolden111',
        scanned_at_ms: 1700000000000,
      },
      {
        chain: 'bsc',
        token_address: '0xRugPullSample333333333333333333333333333',
        pair_address: 'PairBscRug333',
        symbol: 'HONEYTRAP',
        name: 'Honey Trap Token',
        price_usd: 0.0001,
        liquidity_usd: 18000,
        fdv_usd: 260000,
        vol_h1_usd: 45000,
        vol_h24_usd: 120000,
        price_change_m5_pct: 12.0,
        price_change_h1_pct: 185.0,
        buys_m5: 32,
        sells_m5: 0,
        buys_h1: 110,
        sells_h1: 0,
        pair_age_hours: 1.0,
        score: 12,
        grade: 'D',
        reasons: ['高危貔貅'],
        audit: {
          provider: 'GoPlus',
          is_honeypot: true,
          mintable: true,
          freezable: false,
          buy_tax_pct: 5,
          sell_tax_pct: 99,
          risk_flags: ['GoPlus 检测高卖出税 99%'],
          passed: false,
        },
        dex_url: 'https://dexscreener.com/bsc/PairBscRug333',
        scanned_at_ms: 1700000000000,
      },
    ],
    portfolio: {
      initial_capital_usdt: 500,
      cash_usdt: 500,
      equity_usdt: 500,
      realized_pnl_usdt: 0,
      open_positions: [],
      closed_trades: [],
    },
    last_scan_ms: 1700000000000,
    last_error: null,
    ...overrides,
  };
}

function makeFakeBridge(initialState: MemeRadarDashboardState): BcmBridge {
  let state = structuredClone(initialState);
  return {
    getMemeRadarState: vi.fn(async () => state),
    onMemeRadarUpdated: vi.fn(async () => () => {}),
    scanGoldenDogsNow: vi.fn(async () => state),
    saveMemeSniperConfig: vi.fn(async (cfg) => {
      state = { ...state, config: cfg };
      return state;
    }),
    paperSnipeGoldenDog: vi.fn(async (addr) => {
      state = {
        ...state,
        portfolio: {
          ...state.portfolio,
          cash_usdt: 450,
          open_positions: [
            {
              id: 'pos-1',
              chain: 'solana',
              token_address: addr,
              symbol: 'GOLDDOG',
              name: 'Golden Dog Sandbox',
              entry_price_usd: 0.0042,
              current_price_usd: 0.0045,
              qty: 11904,
              cost_usdt: 50,
              realized_usdt: 0,
              stop_loss_price_usd: 0.00273,
              buy_tax_pct: 0,
              sell_tax_pct: 0,
              doubled_principal_out: false,
      quad_take_profit_done: false,
      peak_price_usd: 0,
              unrealized_pnl_usdt: 3.57,
              unrealized_pnl_pct: 7.14,
              dex_url: 'https://dexscreener.com/solana/PairSolGolden111',
              opened_at_ms: 1700000001000,
            },
          ],
        },
      };
      return state;
    }),
    closePaperMemePosition: vi.fn(async () => {
      state = {
        ...state,
        portfolio: {
          ...state.portfolio,
          cash_usdt: 503.57,
          equity_usdt: 503.57,
          realized_pnl_usdt: 3.57,
          open_positions: [],
        },
      };
      return state;
    }),
    resetPaperMemePortfolio: vi.fn(async (cap) => {
      state = {
        ...state,
        config: { ...state.config, initial_capital_usdt: cap },
        portfolio: {
          initial_capital_usdt: cap,
          cash_usdt: cap,
          equity_usdt: cap,
          realized_pnl_usdt: 0,
          open_positions: [],
          closed_trades: [],
        },
      };
      return state;
    }),
  } as unknown as BcmBridge;
}

describe('MemeRadarTab', () => {
  it('sets role="alert" only on error banners and keeps honeypot candidate disabled (#376)', async () => {
    const bridge = makeFakeBridge(makeMemeState({ last_error: 'DexScreener 限流 429' }));
    render(<MemeRadarTab bridge={bridge} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('DexScreener 限流 429');

    const blockedBtn = await screen.findByRole('button', { name: '高危禁止冲' });
    expect(blockedBtn).toBeDisabled();
  });

  it('supports scan, paper snipe, close position, config save, and reset flows without role=alert on success (#376)', async () => {
    const user = userEvent.setup();
    const bridge = makeFakeBridge(makeMemeState());
    render(<MemeRadarTab bridge={bridge} />);

    await screen.findByText('GOLDDOG');

    await user.click(screen.getByRole('button', { name: '立即扫链' }));
    await waitFor(() => {
      expect(screen.getByText(/扫链完成：共发现 2 个候选代币/)).toBeInTheDocument();
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '模拟冲狗' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '立即模拟卖出 GOLDDOG' })).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: '复制 GOLDDOG CA' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '在 DexScreener 查看 GOLDDOG' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全链 (SOL/BSC/Base)' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: '立即模拟卖出 GOLDDOG' }));
    await waitFor(() => {
      expect(screen.getByText(/已模拟卖出 GOLDDOG/)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: '保存扫链配置' }));
    await waitFor(() => {
      expect(screen.getByText(/扫链与风控配置已保存/)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: '重置模拟盘' }));
    expect(bridge.resetPaperMemePortfolio).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '确认重置模拟盘' }));
    await waitFor(() => {
      expect(screen.getByText(/链上金狗模拟盘已重置为/)).toBeInTheDocument();
    });
  }, 15000);

  it('validates numeric bounds with comma stripping, maxLength, onBlur feedback, and wraps closed trades in .bn-table-scroll (#397, #437)', async () => {
    const user = userEvent.setup();
    const stateWithClosed = makeMemeState();
    stateWithClosed.portfolio.closed_trades = [
      {
        id: 'closed-1',
        chain: 'solana',
        symbol: 'BONKTEST',
        entry_price_usd: 0.001,
        exit_price_usd: 0.002,
        cost_usdt: 50,
        pnl_usdt: 50,
        pnl_pct: 100,
        close_reason: '止盈测试',
        opened_at_ms: 1700000050000,
        closed_at_ms: 1700000100000,
      },
    ];
    const bridge = makeFakeBridge(stateWithClosed);
    const { container } = render(<MemeRadarTab bridge={bridge} />);

    const minLiqInput = (await screen.findByLabelText('最低流动性 (USD)')) as HTMLInputElement;
    const budgetInput = screen.getByLabelText('单笔模拟预算 (USDT)') as HTMLInputElement;
    const resetInput = screen.getByLabelText('链上金狗模拟盘初始资金') as HTMLInputElement;

    expect(minLiqInput.maxLength).toBe(16);
    expect(budgetInput.maxLength).toBe(16);
    expect(resetInput.maxLength).toBe(16);

    // Closed trades table is wrapped in .bn-table-scroll.on-card rather than raw overflowX on the card
    const closedTable = container.querySelector('table');
    expect(closedTable?.closest('.bn-table-scroll.on-card')).toBeTruthy();

    // Thousand-separator comma input "15,000" is accepted and persisted as 15000
    await user.clear(minLiqInput);
    await user.type(minLiqInput, '15,000');
    await user.click(screen.getByRole('button', { name: '保存扫链配置' }));
    await waitFor(() => {
      expect(bridge.saveMemeSniperConfig).toHaveBeenCalledWith(
        expect.objectContaining({ min_liquidity_usd: 15000 }),
      );
    });

    // Invalid input blocks save, shows role=alert, and does not show green saved status
    await user.clear(budgetInput);
    await user.type(budgetInput, 'abc');
    await user.tab();
    expect(await screen.findByRole('alert')).toHaveTextContent(/单笔模拟预算/);

    // Blurring another valid field must NOT wipe out the active budget validation alert
    await user.click(minLiqInput);
    await user.tab();
    expect(screen.getByRole('alert')).toHaveTextContent(/单笔模拟预算/);

    // Drag-cancel pointerDown on Save button must NOT permanently disable onBlur validation
    const saveBtn = screen.getByRole('button', { name: '保存扫链配置' });
    await user.pointer({ keys: '[MouseLeft>]', target: saveBtn });
    await user.pointer({ keys: '[/MouseLeft]', target: minLiqInput });
    await user.clear(budgetInput);
    await user.type(budgetInput, '50');
    await user.clear(minLiqInput);
    await user.type(minLiqInput, 'bad');
    await user.tab();
    expect(await screen.findByRole('alert')).toHaveTextContent(/最低流动性/);

    await user.click(saveBtn);
    expect(bridge.saveMemeSniperConfig).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/扫链与风控配置已保存/)).not.toBeInTheDocument();
  }, 15000);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows red role=alert and inline failure on CA copy failure, never swallowed by last_error, and clears copy error on success (#489)', async () => {
    const user = userEvent.setup();
    const copySpy = vi.spyOn(clipboardUtils, 'copyTextToClipboard');
    const bridge = makeFakeBridge(makeMemeState({ last_error: 'DexScreener 限流 429' }));
    render(<MemeRadarTab bridge={bridge} />);

    await screen.findByText('GOLDDOG');
    expect(await screen.findByRole('alert')).toHaveTextContent('DexScreener 限流 429');

    // 1) Copy fails -> must display role="alert" (red Sell tone, NOT green role="status") and inline "复制失败", not swallowed by last_error
    copySpy.mockResolvedValueOnce(false);
    const copyButtons = screen.getAllByRole('button', { name: /复制 .* CA/ });
    await user.click(copyButtons[0]);

    const failAlert = await screen.findByRole('alert');
    expect(failAlert).toHaveTextContent(/自动复制失败，请手动复制 GOLDDOG 合约地址/);
    expect(failAlert.style.color).toBe('var(--color-Sell)');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '复制 GOLDDOG CA 失败' })).toBeInTheDocument();

    // 2) Copy succeeds -> clears temporary copy error, shows green role="status" even while last_error exists, and inline "已复制"
    copySpy.mockResolvedValueOnce(true);
    await user.click(screen.getByRole('button', { name: '复制 GOLDDOG CA 失败' }));

    const successStatus = await screen.findByRole('status');
    expect(successStatus).toHaveTextContent(/已复制 GOLDDOG 合约地址/);
    expect(successStatus.style.color).toBe('var(--color-Buy)');
    expect(screen.getByRole('button', { name: '已复制 GOLDDOG CA' })).toBeInTheDocument();
    const remainingAlert = screen.getByRole('alert');
    expect(remainingAlert).toHaveTextContent('DexScreener 限流 429');
  }, 15000);

  it('preserves existing form errorMsg across CA copy failure/success and ignores stale slow copy failures (#489)', async () => {
    const user = userEvent.setup();
    const copySpy = vi.spyOn(clipboardUtils, 'copyTextToClipboard');
    const bridge = makeFakeBridge(makeMemeState());
    render(<MemeRadarTab bridge={bridge} />);

    const budgetInput = await screen.findByLabelText('单笔模拟预算 (USDT)');
    await user.clear(budgetInput);
    await user.type(budgetInput, 'bad');
    await user.tab();
    expect(await screen.findByRole('alert')).toHaveTextContent(/单笔模拟预算/);

    // 1) Slow failing copy followed immediately by fast succeeding copy
    let resolveSlowFail!: (v: boolean) => void;
    copySpy.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveSlowFail = resolve;
        }),
    );
    copySpy.mockResolvedValueOnce(true);

    const copyBtns = screen.getAllByRole('button', { name: /复制 .* CA/ });
    await user.click(copyBtns[0]);
    await user.click(copyBtns[1]);

    expect(await screen.findByRole('status')).toHaveTextContent(/已复制 HONEYTRAP 合约地址/);
    expect(screen.getByRole('button', { name: '已复制 HONEYTRAP CA' })).toBeInTheDocument();

    // Late slow failure resolves -> must be ignored by copyCaSeqRef
    resolveSlowFail(false);
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/已复制 HONEYTRAP 合约地址/);
    });
    // Underlying form validation errorMsg is preserved rather than wiped
    expect(screen.getByRole('alert')).toHaveTextContent(/单笔模拟预算/);
  }, 15000);

  it('provides HelpTips, empty-state scan CTA, visible USDT unit on reset capital, and unified chain casing (#450)', async () => {
    const user = userEvent.setup();
    const emptyState = makeMemeState({ candidates: [] });
    emptyState.portfolio.open_positions = [
      {
        id: 'pos-sol-1',
        chain: 'solana',
        token_address: 'So1GoldenDogSample1111111111111111111111111',
        symbol: 'GOLDDOG',
        name: 'Golden Dog Sandbox',
        entry_price_usd: 0.0042,
        current_price_usd: 0.0045,
        qty: 11904,
        cost_usdt: 50,
        realized_usdt: 0,
        stop_loss_price_usd: 0.00273,
        buy_tax_pct: 0,
        sell_tax_pct: 0,
        doubled_principal_out: false,
      quad_take_profit_done: false,
      peak_price_usd: 0,
        unrealized_pnl_usdt: 3.57,
        unrealized_pnl_pct: 7.14,
        dex_url: 'https://dexscreener.com/solana/PairSolGolden111',
        opened_at_ms: 1700000001000,
      },
    ];
    emptyState.portfolio.closed_trades = [
      {
        id: 'closed-bsc-1',
        chain: 'bsc',
        symbol: 'BONKTEST',
        entry_price_usd: 0.001,
        exit_price_usd: 0.002,
        cost_usdt: 50,
        pnl_usdt: 50,
        pnl_pct: 100,
        close_reason: '止盈测试',
        opened_at_ms: 1700000050000,
        closed_at_ms: 1700000100000,
      },
    ];
    const bridge = makeFakeBridge(emptyState);
    const { container } = render(<MemeRadarTab bridge={bridge} />);

    // 1) Avoids raw SQLite developer jargon and exposes beginner HelpTips
    await screen.findByText('GOLDDOG');
    expect(container.textContent).not.toContain('SQLite');
    expect(screen.getByRole('button', { name: /解释：FDV/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /解释：最低流动性/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /解释：综合金狗评分/ })).toBeInTheDocument();

    // 2) Visible label + USDT suffix on reset capital input
    const resetInput = screen.getByLabelText('链上金狗模拟盘初始资金');
    const resetLabel = resetInput.closest('label');
    expect(resetLabel).toHaveTextContent('模拟盘初始本金');
    expect(resetInput.closest('.bn-field')).toHaveTextContent('USDT');

    // 3) Unified chain casing (Solana / BSC, not raw lowercase solana / bsc) & signed PnL % (#450, #557)
    expect(screen.getByText('(Solana)')).toBeInTheDocument();
    expect(screen.getByText(/BONKTEST \(BSC\)/)).toBeInTheDocument();
    expect(screen.getByText(/\(\+7\.1%\)/)).toBeInTheDocument();
    expect(screen.getByText(/\(\+100\.0%\)/)).toBeInTheDocument();

    // 4) Actionable scan CTA inside empty candidates state
    const emptyScanBtn = screen.getByRole('button', { name: '开始首次扫链' });
    await user.click(emptyScanBtn);
    expect(bridge.scanGoldenDogsNow).toHaveBeenCalledTimes(1);
  }, 15000);

  it('hides DexScreener button for untrusted or credentialed dex_url domains aligned with openExternalUrl (#495)', async () => {
    const base = makeMemeState();
    const evilCand = {
      ...base.candidates[0],
      token_address: 'EvilToken1111111111111111111111111111111111',
      pair_address: 'EvilPair111',
      symbol: 'EVILURL',
      dex_url: 'https://evil.example.com/phish',
    };
    const credCand = {
      ...base.candidates[0],
      token_address: 'CredToken1111111111111111111111111111111111',
      pair_address: 'CredPair111',
      symbol: 'CREDURL',
      dex_url: 'https://user:pass@dexscreener.com/solana/cred',
    };
    const gmgnCand = {
      ...base.candidates[0],
      token_address: 'GmgnToken1111111111111111111111111111111111',
      pair_address: 'GmgnPair111',
      symbol: 'GMGNOK',
      dex_url: 'https://gmgn.ai/sol/token/GmgnToken111',
    };
    const state = makeMemeState({
      candidates: [base.candidates[0], evilCand, credCand, gmgnCand],
    });
    const bridge = makeFakeBridge(state);
    render(<MemeRadarTab bridge={bridge} />);

    await screen.findByText('GOLDDOG');
    expect(screen.getByRole('button', { name: '在 DexScreener 查看 GOLDDOG' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '在 DexScreener 查看 GMGNOK' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '在 DexScreener 查看 EVILURL' })).toBeNull();
    expect(screen.queryByRole('button', { name: '在 DexScreener 查看 CREDURL' })).toBeNull();
  }, 15000);

  it('avoids low-contrast rgba(132,142,156,0.16) on neutral chain badge and avoids opacity:0.5 on disabled snipe button (#561)', async () => {
    const base = makeMemeState();
    const blockedCand = {
      ...base.candidates[0],
      token_address: 'BlockedToken111111111111111111111111111111',
      pair_address: 'BlockedPair111',
      symbol: 'BLOCKDOG',
      audit: { ...base.candidates[0].audit, passed: false },
    };
    const bridge = makeFakeBridge(makeMemeState({ candidates: [blockedCand] }));
    render(<MemeRadarTab bridge={bridge} />);

    const blockedBtn = await screen.findByRole('button', { name: '高危禁止冲' });
    expect(blockedBtn).toBeDisabled();
    expect(blockedBtn.style.opacity).toBe('');

    const chainBadge = screen
      .getAllByText('Solana')
      .find((el) => el.classList.contains('micro-badge'));
    expect(chainBadge).toBeDefined();
    expect(chainBadge!.style.background).not.toContain('132, 142, 156');
  });

  it('allows max_fdv_usd between 5000 and 9999 aligned with backend min_fdv_usd (#486)', async () => {
    const user = userEvent.setup();
    const bridge = makeFakeBridge(makeMemeState());
    render(<MemeRadarTab bridge={bridge} />);

    const minFdvInput = await screen.findByLabelText('最低 FDV (USD)');
    const maxFdvInput = screen.getByLabelText('最高 FDV (USD)');

    await user.clear(minFdvInput);
    await user.type(minFdvInput, '5000');
    await user.clear(maxFdvInput);
    await user.type(maxFdvInput, '8000');

    await user.click(screen.getByRole('button', { name: '保存扫链配置' }));
    await waitFor(() => {
      expect(bridge.saveMemeSniperConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          min_fdv_usd: 5000,
          max_fdv_usd: 8000,
        }),
      );
    });

    // Cross-validation minFdv > maxFdv must still be rejected
    await user.clear(minFdvInput);
    await user.type(minFdvInput, '9000');
    await user.click(screen.getByRole('button', { name: '保存扫链配置' }));
    const errAlert = await screen.findByRole('alert');
    expect(errAlert).toHaveTextContent('「最低 FDV」不能高于「最高 FDV」');
  });
});
