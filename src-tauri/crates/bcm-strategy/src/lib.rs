pub mod ai_filter;
pub mod backtest;
pub mod indicators;
pub mod onchain;
pub mod paper;
pub mod risk;
pub mod strategies;
pub mod testnet;

pub use ai_filter::{evaluate_with_ai, evaluate_with_ai_context, AiDecision, AiVerdict};
pub use backtest::{
    run_backtest, run_backtest_with_spec, run_backtest_with_spec_and_event, BacktestReport,
    EquityPoint, SimulatedTrade,
};
pub use onchain::{
    fetch_token_prices_usd, sample_sandbox_candidates, scan_golden_dogs,
    scan_golden_dogs_with_base_urls, score_golden_dog, ClosedMemeTrade, GoldenDogCandidate,
    MemeSecurityAudit, MemeSniperConfig, MemeSniperPortfolio, OnchainChain, PaperMemePosition,
};
pub use paper::{AutoPosition, PaperPortfolio};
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
