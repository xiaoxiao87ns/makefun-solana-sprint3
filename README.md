# Harbor Breakout — Hourly Bars Trend Bot

[![make.fun · u-tidy-panda-57-1115-free-solana-e325f39e](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/xiaoxiao87ns/makefun-solana-sprint3/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/xiaoxiao87ns/makefun-solana-sprint3/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)

Bounty: https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e

## Strategy

A long-only, cash-aware breakout/pullback bot for the hourly Solana bars
replay (`agent-fun/bars-replay/v1`, 7 symbols — FARTCOIN, JITOSOL, POPCAT,
RAY, SOL, WETH, WIF — $10,000 paper USDC, 10 bps fee + 5 bps slippage, 25%
max weight per symbol, scored on net PnL over an unseen 72-hour window,
guardrails of at least 8 trades and at most 25% max drawdown, prize only
above the buy-and-hold baseline).

- **Trend gate:** entries only when the close is above EMA(34), EMA(13) is
  above EMA(34) and still rising, and both 12-bar and 24-bar returns are
  positive. When nothing trends, the bot sits in cash.
- **Two entry shapes:** a fresh 10-bar breakout, or a pullback to EMA(13)
  that is reclaimed with positive 4-bar momentum. RSI(14) must be 50–70 and
  the 4-bar move must not already be parabolic (under 3 ATRs).
- **Ranking and breadth:** candidates rank by 12-bar return in ATR units
  (plus a breakout bonus) and need a score of at least 1.1 with at least
  28% of the complex trending up, so isolated strength in a falling market
  is skipped.
- **Sizing:** tickets target ~21% of equity scaled by market breadth
  (full / 65% / 40%) and by volatility (`0.02 / ATR%`, clamped 0.65–1.1),
  capped at 23.5% of equity, at most 4 open positions, with a cash floor
  of 5–30% depending on breadth. Tickets paying over ~120 bps of pool
  impact are skipped.
- **Exits:** ATR stop (1.6x entry ATR, at least 2.8%), wide ATR take-profit
  (6x, at least 14%), trailing stop (2.2x ATR back from the peak once up
  4%), trend break, and a 36-bar time exit. A 10-bar cooldown follows each
  exit. New entries halt if equity falls 10% from its peak.
- **Pacing probes:** late in the window, if the trade count is behind the
  pace the 8-trade minimum needs, the bot takes a small 6% probe in the
  best risk-adjusted symbol on a short leash instead of forcing size.

The bot is fully deterministic: no clock, no environment reads, no
randomness. Pending orders are counted alongside filled positions, and all
price math uses ratios of raw bar values so per-symbol price scales cancel.

## Run

Requires Node 22.18 or later (TypeScript runs as-is):

```
node main.ts
```

It speaks the `agent-fun/bars-replay/v1` line protocol on stdin/stdout via
the vendored shim in `vendor/makefun-bars.ts`.

## Development

Design notes and local replay numbers are in
[docs/strategy.md](docs/strategy.md).
