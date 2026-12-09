pub mod ai_filter;
pub mod backtest;
pub mod indicators;
pub mod paper;
pub mod risk;
pub mod strategies;
pub mod testnet;

pub use ai_filter::{evaluate_with_ai, AiDecision, AiVerdict};
pub use backtest::{
    run_backtest, run_backtest_with_spec, BacktestReport, EquityPoint, SimulatedTrade,
};
pub use paper::{AutoPosition, PaperPortfolio};
pub use risk::{
    validate_ai_endpoint_url, AiFilterConfig, ExecutionMode, OrderSizingInput, RiskGuard,
    StrategyConfig, StrategyPreset, StrategyRiskConfig,
};
pub use strategies::{evaluate_signal_at, MarketRegime, SignalAction, StrategySignal};
pub use testnet::{
    TestnetBalanceInfo, TestnetExecutor, TestnetOrderError, TestnetOrderReceipt,
    TestnetOrderRequest, TestnetPosition, BINANCE_FUTURES_TESTNET_URL,
};
