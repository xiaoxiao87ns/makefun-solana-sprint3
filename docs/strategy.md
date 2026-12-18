# Harbor Breakout — design and local results

## Setting

72 unseen hourly bars, 7 Solana symbols (FARTCOIN, JITOSOL, POPCAT, RAY,
SOL, WETH, WIF), long only, $10,000 paper USDC, 10 bps fee + 5 bps
slippage plus pool-depth price impact, 25% max weight per symbol, at
least 8 trades, max drawdown at most 25%, and a paid place only above the
equal-weight buy-and-hold baseline. In a falling window cash wins by
losing little; in a rising window the bot must be invested enough to keep
up. The design therefore pairs strict trend gating (cash discipline) with
near-full exposure when breadth confirms a broad advance (4 positions of
~21% with a 5% cash floor).

## Design

- Trend gate: close above EMA(34), EMA(13) above EMA(34) and rising,
  12-bar and 24-bar returns positive.
- Entry shapes: 10-bar breakout, or pullback to EMA(13) reclaimed with
  positive 4-bar momentum. RSI(14) 50–70, 4-bar move under 3 ATRs
  (parabolic veto) and not already rolling over.
- Ranking: 12-bar return in ATR units plus a breakout bonus; minimum
  score 1.1 and at least 28% breadth (share of symbols with positive
  24-bar return above EMA(34)).
- Sizing: ~21% of equity scaled by breadth (1 / 0.65 / 0.4) and volatility
  (0.02 / ATR%, clamped 0.65–1.1), capped 23.5%, max 4 positions, cash
  floor 5–30% by breadth, skip tickets over ~120 bps pool impact.
- Exits: ATR stop 1.6x (min 2.8%), take-profit 6x (min 14%), trailing
  2.2x ATR from peak after +4%, trend break, 36-bar time exit, 10-bar
  cooldown, 10% peak-drawdown halt on new entries.
- Pacing probes: from bar 48 of the scored window, if trades lag the pace
  the 8-trade minimum needs, a 6% probe in the best risk-adjusted symbol
  with a short leash (+2.5% / −3% / 8 bars).

Deterministic throughout: no clock, environment, or randomness; pending
orders counted with positions; price math on ratios of raw bar values.

## Local replay (kit grade-local, dev window, process driver)

The published dev window (136 hourly bars) is a falling market:
buy-and-hold grades at −$869.34 net PnL, 10.92% max drawdown, 7 trades
(guardrails not met).

Iteration history on the same dev window:

| Version | Change | Net PnL | Trades | Max DD | Exposure |
|---|---|---:|---:|---:|---:|
| v1 | loose gates (RSI 45–74, no 24-bar/breadth/score gate, 5-bar cooldown, fast trend-break exit) | −$232.62 | 25 | 2.36% | 11.1% |
| v2 | RSI 50–70, 24-bar return and breadth/score gates, 10-bar cooldown, slower trend break, max 4 positions | −$128.96 | 19 | 1.31% | 10.1% |
| v3 | stricter score 1.6 / breadth 0.42 (rejected: worse) | −$167.52 | 19 | 1.69% | 11.9% |
| shipped | v2 gates + pacing probes delayed to bar 48, tighter 1.6x ATR stop | −$96.36 | 15 | 1.04% | 8.8% |

Shipped version: net PnL −$96.36 (return −0.96%, 90% interval
−$166.01..−$37.14), 15 trades over 6 symbols, fees $22.14, guardrails
met, 0 rejected orders, action log reproduced byte for byte on regrade.
That is far above buy-and-hold on this falling window while keeping
drawdown near 1%. Parameters are round, regime-based numbers; the dev
window only sanity-checks cash discipline, trade count, and drawdown,
since the scored window is unseen and may rise — where the breadth-scaled
sizing is designed to lean in.
