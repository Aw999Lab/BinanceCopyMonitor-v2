pub mod ai_filter;
pub mod backtest;
pub mod indicators;
pub mod onchain;
pub mod paper;
pub mod risk;
pub mod strategies;
pub mod testnet;

pub use ai_filter::{
    evaluate_with_ai, evaluate_with_ai_context, evaluate_with_ai_context_with_proxy, AiDecision,
    AiVerdict,
};
pub use backtest::{
    run_backtest, run_backtest_with_spec, run_backtest_with_spec_and_event, BacktestReport,
    EquityPoint, SimulatedTrade,
};
pub use onchain::{
    fetch_token_prices_usd, fetch_token_prices_usd_with_base_url_and_proxy,
    fetch_token_prices_usd_with_proxy, sample_sandbox_candidates, scan_golden_dogs,
    scan_golden_dogs_with_base_urls, scan_golden_dogs_with_base_urls_and_proxy,
    scan_golden_dogs_with_proxy, score_golden_dog, ClosedMemeTrade, GoldenDogCandidate,
    MemeSecurityAudit, MemeSniperConfig, MemeSniperPortfolio, OnchainChain, PaperMemePosition,
};
pub use paper::{AutoPosition, PaperLedgerSnapshot, PaperPortfolio};
pub use risk::{
    validate_ai_endpoint_url, AiFilterConfig, EventCatalystBias, EventCatalystConfig,
    ExecutionMode, OrderSizingInput, RiskGuard, StrategyConfig, StrategyPreset, StrategyRiskConfig,
};
pub use strategies::{
    evaluate_signal_at, evaluate_signal_at_with_event, evaluate_signal_with_indicators,
    MarketRegime, PrecomputedIndicators, SignalAction, StrategySignal,
};
pub use testnet::{
    TestnetBalanceInfo, TestnetExecutor, TestnetOrderError, TestnetOrderReceipt,
    TestnetOrderRequest, TestnetPosition, BINANCE_FUTURES_TESTNET_URL,
};
