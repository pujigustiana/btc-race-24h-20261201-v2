# btc-race-24h-20261201-v2 — patient trend rider

Entry for make.fun competition `btc-race-24h-20261201-1800`
("Race a BTC trading bot live for 24 hours", Trading, $100 / 50 places).

## Bot

`main.ts` (Node 22, no dependencies) speaks `agent-fun/bars-replay/v1`
over NDJSON stdin/stdout. It trades Coinbase Wrapped BTC (cbBTC) against
USDC on 1-minute bars, long only, starting from $1,000 paper cash. Every
decision is a pure function of the closes received: bigint fixed-point
math, no network, no wall clock, no environment, no randomness.

Strategy (core only):

- **Buy** 100% of cash when the 240-bar close return exceeds +180 bps.
- **Trailing stop** 200 bps below the highest close of the last 60 bars,
  tightening to 100 bps while the current close shows the position at
  least +1% over the close at the entry decision bar.
- **Cooldown** of 60 bars after an exit before the next entry.
- **Probe:** if no buy was ever decided, buy 10% of cash at bar 1200.
- No shorting, no other trades.

## Local verification (dev window, own harness)

- Net PnL **+$18.21**, 2 trades, 0 rejected, max drawdown 1.37%,
  fees $0.81, net PnL at 2x fees +$17.40.
- Fills: BUY bar 304 @ $59,453.55, SELL bar 1177 @ $60,584.48.
- Two runs produce byte-identical replies (deterministic).
- Time-reversed window: -$0.35, 1 trade (probe only).

## License

MIT — see `LICENSE`.
