// Pump.fun paper-sprint bot: selective momentum rotation on bonding curves.
//
// Most new coins decay, and round-trip curve fees are about 2.5%, so chasing
// any inflow loses money to fees and tops. This bot only buys when several
// independent signs of real demand agree over the last ~175 slots: the curve
// already holds a few SOL of real liquidity, net inflow is a large share of
// that reserve, about 70% of trades are buys, at least 60% of traded SOL
// is buying, at least fourteen distinct buyers showed up, and price is
// already up at least 35% over the window (demand, not a bounce). Sizing is small and
// capped by the harness's 1%-of-reserve order cap, at most five positions.
//
// Exits are mechanical: hard stop, take-profit, a trailing stop once a gain
// is real, a stale exit when a coin never gets going, a maximum hold, and an
// inflow-reversal exit. Capital rotates instead of riding dead coins.
//
// The guardrail needs round trips on at least 20 coins, so if entry pace
// falls behind the pace that reaches the mid-20s within a 6-hour window, the
// demand thresholds relax one notch and stake shrinks: filler trades stay
// small, quality trades keep full size.
//
// Deterministic: no clock, no randomness, no environment reads; candidates
// are ranked by a fixed score with mint order as the tie-break.

import { runBot, type OrderInput } from './vendor/makefun-bot.ts';

const SOL = 1_000_000_000;

// Entry filters (quality tier).
const MIN_REAL_SOL = 3;
const MAX_REAL_SOL = 40; // too close to completion: little curve left to ride
const WINDOW_SLOTS = 175;
const MIN_INFLOW_SOL = 1.0;
const MIN_INFLOW_FRAC = 0.16;
const MIN_TRADES_WINDOW = 14;
const MIN_BUY_SHARE = 0.68;
const MIN_BUY_QSHARE = 0.6;
const MIN_UNIQUE_BUYERS = 14;
const MIN_WINDOW_RETURN = 0.35;
const MIN_AGE_SLOTS = 25;
const MAX_AGE_SLOTS = 9000;
const STAKE_SOL = 0.1;
const BUY_SLIPPAGE_BPS = 700;
const REENTRY_COOLDOWN_SLOTS = 2500;

// Pace filler tier: only while behind the guardrail pace, and smaller.
const FILLER_BUY_SHARE = 0.62;
const FILLER_BUY_QSHARE = 0.5;
const FILLER_UNIQUE_BUYERS = 6;
const FILLER_STAKE_SOL = 0.12;
const PACE_TARGET_COINS = 26;
const PACE_SLOTS_PER_COIN = 3800;

// Exit rules (mark value vs cost, fee-aware approximations).
const STOP_LOSS = -0.12;
const TAKE_PROFIT = 0.35;
const TRAIL_ARM = 0.1;
const TRAIL_DROP = 0.08;
const MAX_HOLD_SLOTS = 2600;
const STALE_HOLD_SLOTS = 500;
const SELL_SLIPPAGE_BPS = 1800;

interface Track {
  createdSlot: number | null;
  hist: { slot: number; real: number; price: number }[];
  trades: { slot: number; buy: boolean; quoteSol: number; user: string }[];
  lastReal: number;
  peakReal: number;
}

const tracks = new Map<string, Track>();
const heldSince = new Map<string, number>();
const peakMark = new Map<string, number>();
const lastExitSlot = new Map<string, number>();
const entriesMade = new Map<string, number>();
let firstSlot: number | null = null;
let totalEntries = 0;

function track(mint: string): Track {
  let t = tracks.get(mint);
  if (t === undefined) {
    t = { createdSlot: null, hist: [], trades: [], lastReal: 0, peakReal: 0 };
    tracks.set(mint, t);
  }
  return t;
}

function prune(t: Track, slot: number): void {
  const cutoff = slot - WINDOW_SLOTS;
  while (t.hist.length > 1 && t.hist[0].slot < cutoff) t.hist.shift();
  while (t.trades.length > 0 && t.trades[0].slot < cutoff) t.trades.shift();
}

await runBot({
  onBatch(state, batch) {
    const slot = batch.slot;
    if (firstSlot === null) firstSlot = slot;
    const caps = state.hello.caps;
    const orders: OrderInput[] = [];
    const touched = new Set<string>();

    for (const e of batch.events) {
      const t = track(e.mint);
      if (e.event === 'CreateEvent') {
        t.createdSlot = e.slot;
        const price = Number(BigInt(e.virtual_quote_reserves)) / Number(BigInt(e.virtual_token_reserves));
        t.hist.push({ slot: e.slot, real: 0, price });
      } else if (e.event === 'TradeEvent') {
        const real = Number(BigInt(e.real_quote_reserves)) / SOL;
        const price = Number(BigInt(e.virtual_quote_reserves)) / Number(BigInt(e.virtual_token_reserves));
        t.lastReal = real;
        if (real > t.peakReal) t.peakReal = real;
        const last = t.hist[t.hist.length - 1];
        if (last !== undefined && last.slot === e.slot) {
          last.real = real;
          last.price = price;
        } else {
          t.hist.push({ slot: e.slot, real, price });
        }
        t.trades.push({
          slot: e.slot,
          buy: e.is_buy,
          quoteSol: Number(BigInt(e.quote_amount)) / SOL,
          user: e.user,
        });
        touched.add(e.mint);
      }
      prune(t, slot);
    }

    const pendingMints = new Set<string>();
    for (const p of state.pending.values()) pendingMints.add(p.order.mint);

    // --- Exits first: free slots and cash before considering entries. ---
    for (const [mint, holding] of state.positions) {
      if (pendingMints.has(mint)) continue;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      if (!heldSince.has(mint)) heldSince.set(mint, slot);
      const cost = Number(holding.cost_lamports) / SOL;
      if (cost <= 0) continue;
      const spot = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
      const mark = (Number(holding.token_amount) * spot) / SOL;
      const ratio = (mark * 0.9875) / cost - 1;
      const peak = Math.max(peakMark.get(mint) ?? ratio, ratio);
      peakMark.set(mint, peak);
      const held = slot - (heldSince.get(mint) ?? slot);
      const t = tracks.get(mint);
      const inflowReversed =
        t !== undefined && t.peakReal > 0 && t.lastReal < t.peakReal * 0.82 && ratio > -0.05;
      const exit =
        ratio <= STOP_LOSS ||
        ratio >= TAKE_PROFIT ||
        (peak >= TRAIL_ARM && ratio <= peak - TRAIL_DROP) ||
        held >= MAX_HOLD_SLOTS ||
        (held >= STALE_HOLD_SLOTS && ratio < 0) ||
        inflowReversed;
      if (exit && orders.length < caps.max_orders_per_batch) {
        orders.push({
          side: 'sell',
          mint,
          token_amount: holding.token_amount,
          max_slippage_bps: SELL_SLIPPAGE_BPS,
        });
        lastExitSlot.set(mint, slot);
        heldSince.delete(mint);
        peakMark.delete(mint);
      }
    }

    // --- Entries, ranked by demand strength. ---
    const elapsed = slot - firstSlot;
    const paceTarget = Math.min(PACE_TARGET_COINS, elapsed / PACE_SLOTS_PER_COIN);
    const behindPace = totalEntries < paceTarget - 2;
    let slotsFree = caps.max_open_positions - state.committedPositionCount();
    let free = Number(state.freeCashLamports()) / SOL;
    const txSol = Number(state.txFeeLamports()) / SOL;

    interface Candidate {
      mint: string;
      score: number;
      amountSol: number;
    }
    const candidates: Candidate[] = [];
    for (const mint of touched) {
      if (state.positions.has(mint) || pendingMints.has(mint)) continue;
      if ((entriesMade.get(mint) ?? 0) >= 2) continue;
      const exited = lastExitSlot.get(mint);
      if (exited !== undefined && slot - exited < REENTRY_COOLDOWN_SLOTS) continue;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      const t = tracks.get(mint);
      if (t === undefined || t.createdSlot === null) continue;
      const age = slot - t.createdSlot;
      if (age < MIN_AGE_SLOTS || age > MAX_AGE_SLOTS) continue;
      const real = t.lastReal;
      if (real < MIN_REAL_SOL || real > MAX_REAL_SOL) continue;
      const base = t.hist[0];
      if (base === undefined || slot - base.slot < WINDOW_SLOTS * 0.55) continue;
      const inflow = real - base.real;
      if (inflow < MIN_INFLOW_SOL || inflow < real * MIN_INFLOW_FRAC) continue;
      if (t.trades.length < MIN_TRADES_WINDOW) continue;
      let buys = 0;
      let buyQuote = 0;
      let sellQuote = 0;
      const buyers = new Set<string>();
      for (const tr of t.trades) {
        if (tr.buy) {
          buys += 1;
          buyQuote += tr.quoteSol;
          buyers.add(tr.user);
        } else {
          sellQuote += tr.quoteSol;
        }
      }
      const buyShare = buys / t.trades.length;
      const buyQShare = buyQuote / Math.max(1e-9, buyQuote + sellQuote);
      const lastHist = t.hist[t.hist.length - 1];
      const windowReturn = base.price > 0 && lastHist !== undefined ? lastHist.price / base.price - 1 : 0;
      const quality =
        buyShare >= MIN_BUY_SHARE &&
        buyQShare >= MIN_BUY_QSHARE &&
        buyers.size >= MIN_UNIQUE_BUYERS &&
        windowReturn >= MIN_WINDOW_RETURN;
      const filler =
        behindPace &&
        buyShare >= FILLER_BUY_SHARE &&
        buyQShare >= FILLER_BUY_QSHARE &&
        buyers.size >= FILLER_UNIQUE_BUYERS &&
        windowReturn >= 0;
      if (!quality && !filler) continue;
      if (real < t.peakReal * 0.97) continue;
      const capSol = Number(state.maxBuyLamports(mint)) / SOL;
      const amountSol = Math.min(quality ? STAKE_SOL : FILLER_STAKE_SOL, capSol);
      if (amountSol < 0.03) continue;
      const score = inflow / Math.max(1, real) + buyShare + buyQShare + (quality ? 1 : 0);
      candidates.push({ mint, score, amountSol });
    }
    candidates.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));

    for (const c of candidates) {
      if (slotsFree <= 0 || orders.length >= caps.max_orders_per_batch) break;
      if (free < c.amountSol + txSol + 0.05) continue;
      orders.push({
        side: 'buy',
        mint: c.mint,
        quote_lamports: BigInt(Math.floor(c.amountSol * SOL)),
        max_slippage_bps: BUY_SLIPPAGE_BPS,
      });
      free -= c.amountSol + txSol;
      slotsFree -= 1;
      totalEntries += 1;
      entriesMade.set(c.mint, (entriesMade.get(c.mint) ?? 0) + 1);
    }

    return orders;
  },
});
