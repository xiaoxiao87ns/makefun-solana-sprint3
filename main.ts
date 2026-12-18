// Harbor Breakout — long-only hourly Solana bars bot (agent-fun/bars-replay/v1).
// Fresh design for the 72h unseen final window: buy strength only inside an
// established uptrend, either on a fresh 10-bar breakout or on a pullback to
// the fast EMA that is reclaimed, sized by volatility and market breadth,
// with ATR exits and cash discipline when nothing trends. Deterministic:
// no clock, no environment, no randomness. All price math uses ratios of raw
// bar values, so per-symbol price scales cancel.

import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

interface BarRec { c: number; h: number; l: number }
interface Held { entrySeq: number; entryRet: number; atr: number; peakRet: number; probe: boolean }

const hist = new Map<string, BarRec[]>();
const base = new Map<string, bigint>();
const held = new Map<string, Held>();
const pendingBuy = new Map<string, { atr: number; probe: boolean }>();
const pendingSell = new Set<string>();
const cooldownUntil = new Map<string, number>();
let peakEquity = 0;
let filledTrades = 0;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

function ema(vals: number[], period: number): number {
  const k = 2 / (period + 1);
  let e = vals[0];
  for (let i = 1; i < vals.length; i++) e += k * (vals[i] - e);
  return e;
}
function atrPct(bars: BarRec[], period = 14): number {
  const n = Math.min(period, bars.length - 1);
  if (n <= 0) return 0.02;
  let s = 0;
  for (let i = bars.length - n; i < bars.length; i++) {
    const pc = bars[i - 1].c;
    s += Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - pc), Math.abs(bars[i].l - pc)) / bars[i].c;
  }
  return s / n;
}
function rsi(closes: number[], period = 14): number {
  if (closes.length <= period) return 50;
  let g = 0, l = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) g += d; else l -= d;
  }
  if (l === 0) return 100;
  return 100 - 100 / (1 + g / l);
}
const ret = (closes: number[], n: number) =>
  closes.length > n ? closes[closes.length - 1] / closes[closes.length - 1 - n] - 1 : 0;

interface Sig {
  symbol: string; close: number; ema13: number; ema34: number; atr: number;
  r4: number; r12: number; r24: number; rsi: number; score: number; entry: boolean;
}

function signal(symbol: string): Sig | null {
  const bars = hist.get(symbol);
  if (!bars || bars.length < 36) return null;
  const closes = bars.map((b) => b.c);
  const c = closes[closes.length - 1];
  const e13 = ema(closes, 13), e34 = ema(closes, 34);
  const e13Prev = ema(closes.slice(0, -3), 13);
  const atr = atrPct(bars);
  const r4 = ret(closes, 4), r12 = ret(closes, 12), r24 = ret(closes, 24);
  const r = rsi(closes);
  const priorHigh = Math.max(...bars.slice(-11, -1).map((b) => b.h));
  const breakout = c >= priorHigh * 0.998;
  const recentLow = Math.min(...bars.slice(-4).map((b) => b.l));
  const pullbackReclaim = recentLow <= e13 * 1.006 && c > e13 && r4 > 0;
  const trend = c > e34 && e13 > e34 && e13 > e13Prev;
  const entry = trend && (breakout || pullbackReclaim) && r12 > 0 && r24 > 0 && r >= 50 && r <= 70 && r4 < 3 * atr && r4 > -0.5 * atr;
  // Risk-adjusted strength: 12-bar return in ATR units, breakout bonus.
  const score = r12 / Math.max(atr, 0.004) + (breakout ? 0.5 : 0);
  return { symbol, close: c, ema13: e13, ema34: e34, atr, r4, r12, r24, rsi: r, score, entry };
}

await runBars({
  onBatch(state, batch) {
    // Record history from this batch's bars (normalized ratios).
    for (const b of batch.bars) {
      if (!base.has(b.symbol)) base.set(b.symbol, BigInt(b.c));
      const denom = Number(base.get(b.symbol)!);
      const arr = hist.get(b.symbol) ?? [];
      arr.push({ c: Number(BigInt(b.c)) / denom, h: Number(BigInt(b.h)) / denom, l: Number(BigInt(b.l)) / denom });
      hist.set(b.symbol, arr);
    }
    // Fills: track entries/exits and the trade count for the 8-trade guardrail.
    for (const f of batch.fills) {
      if (f.status !== 'filled') { pendingBuy.delete(f.symbol); pendingSell.delete(f.symbol); continue; }
      filledTrades++;
      if (f.side === 'buy') {
        const p = pendingBuy.get(f.symbol);
        const sig = signal(f.symbol);
        held.set(f.symbol, {
          entrySeq: batch.seq, entryRet: sig ? sig.close : 1,
          atr: p?.atr ?? 0.02, peakRet: 0, probe: p?.probe ?? false,
        });
        pendingBuy.delete(f.symbol);
      } else {
        held.delete(f.symbol);
        pendingSell.delete(f.symbol);
        cooldownUntil.set(f.symbol, batch.seq + 10);
      }
    }
    if (state.warmingUp) return [];
    const equity = Number(state.equity);
    if (equity > peakEquity) peakEquity = equity;
    const drawdown = peakEquity > 0 ? 1 - equity / peakEquity : 0;

    const sigs = state.hello.symbols.map((s) => signal(s.symbol)).filter((s): s is Sig => s !== null);
    const breadth = sigs.length ? sigs.filter((s) => s.r24 > 0 && s.close > s.ema34).length / sigs.length : 0;
    const orders: OrderInput[] = [];

    // Exits first.
    for (const [symbol, pos] of state.positions) {
      if (pendingSell.has(symbol)) continue;
      const h = held.get(symbol);
      const sig = sigs.find((s) => s.symbol === symbol);
      if (!h || !sig) continue;
      const curRet = sig.close / h.entryRet - 1;
      h.peakRet = Math.max(h.peakRet, curRet);
      const age = batch.seq - h.entrySeq;
      const stop = -Math.max(1.6 * h.atr, 0.028);
      const take = Math.max(6 * h.atr, 0.14);
      const trail = h.peakRet > 0.04 && curRet < h.peakRet - Math.max(2.2 * h.atr, 0.03);
      const trendBreak = age >= 4 && ((sig.close < sig.ema34 && sig.r4 < -sig.atr) || (sig.ema13 < sig.ema34 && sig.close < sig.ema13));
      const probeOut = h.probe && (curRet > 0.025 || curRet < -0.03 || age >= 8);
      if (curRet <= stop || curRet >= take || trail || trendBreak || age >= 36 || probeOut) {
        orders.push({ side: 'sell', symbol, qty: pos.qty, max_slippage_bps: 300 });
        pendingSell.add(symbol);
      }
    }

    // Entries.
    const openCount = state.positions.size + pendingBuy.size - pendingSell.size;
    const cashFloor = breadth >= 0.5 ? 0.05 : breadth >= 0.3 ? 0.15 : 0.3;
    const breadthFactor = breadth >= 0.5 ? 1 : breadth >= 0.3 ? 0.65 : 0.4;
    let spendable = Number(state.cash) - cashFloor * equity;
    const candidates = sigs
      .filter((s) => s.entry && s.score >= 1.1 && breadth >= 0.28 && !state.positions.has(s.symbol) && !pendingBuy.has(s.symbol)
        && (cooldownUntil.get(s.symbol) ?? -1) < batch.seq)
      .sort((a, b) => b.score - a.score);
    if (drawdown < 0.10) {
      for (const s of candidates) {
        if (openCount + orders.filter((o) => o.side === 'buy').length >= 4) break;
        const frac = clamp(0.21 * breadthFactor * clamp(0.02 / Math.max(s.atr, 0.004), 0.65, 1.1), 0.05, 0.235);
        let notional = Math.min(frac * equity, spendable, Number(state.weightRoom(s.symbol)));
        const impact = state.impactBps(s.symbol, BigInt(Math.floor(notional)));
        if (impact !== null && impact > 120n) continue;
        if (notional < 1_000_000) continue;
        notional = Math.floor(notional);
        orders.push({ side: 'buy', symbol: s.symbol, notional_quote_units: BigInt(notional), max_slippage_bps: 300 });
        pendingBuy.set(s.symbol, { atr: s.atr, probe: false });
        spendable -= notional;
      }
    }

    // Pacing probe: keep the 8-trade minimum reachable without forcing size.
    const scored = batch.seq - state.warmupBars;
    const paceNeeded = scored < 48 ? 0 : Math.floor((scored - 24) / 6);
    if (orders.length === 0 && filledTrades + pendingBuy.size < Math.min(8, paceNeeded)
      && drawdown < 0.10 && openCount < 5) {
      const probe = sigs
        .filter((s) => !state.positions.has(s.symbol) && !pendingBuy.has(s.symbol) && s.r12 > -0.02
          && (cooldownUntil.get(s.symbol) ?? -1) < batch.seq)
        .sort((a, b) => b.r12 / Math.max(b.atr, 0.004) - a.r12 / Math.max(a.atr, 0.004))[0];
      if (probe) {
        const notional = Math.floor(Math.min(0.06 * equity, Number(state.cash) * 0.9, Number(state.weightRoom(probe.symbol))));
        if (notional >= 1_000_000) {
          orders.push({ side: 'buy', symbol: probe.symbol, notional_quote_units: BigInt(notional), max_slippage_bps: 300 });
          pendingBuy.set(probe.symbol, { atr: probe.atr, probe: true });
        }
      }
    }
    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
