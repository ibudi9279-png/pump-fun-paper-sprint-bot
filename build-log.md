# Build log — pump-fun-paper-sprint-bot

Competition: `u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3`
(Pump.fun 6h Paper Sprint: Sharpest Trading Bot Wins, $2, deadline 2026-12-14T04:30Z).
Kit downloaded and verified: all 38 files match kit.json sha256, including
`cli/makefun.mjs`; kit.json itself matches the API's `kit?format=json` bytes.

## Interface (from kit)

- Replay harness `agent-fun/replay/v2`, no network, executed twice; action
  logs must match byte for byte. Node 22 `main.ts` (chosen over Python so
  `grade-local --driver process` can backtest locally; no Docker here).
- 10 SOL paper capital, max 5 open positions, max order 1% of a curve's real
  SOL reserve, max 16 orders/batch, 2-slot latency, ~125 bps curve fees plus
  0.000105 SOL tx fee per order, 2% failed transactions.
- Guardrail: round trips of at least 0.01 SOL on at least 20 coins and max
  drawdown at most 50%; a paid place needs net PnL above holding cash.
- Final window is a fresh 6 hours; the dev kit carries a published 24-hour
  sampled window (128,058 events, 1,222 coins) for local grading.

## What the dev data showed

- Forward returns after most triggers are negative: pump coins decay, and
  2.5% round-trip fees punish churn. The equal-weight house baseline finished
  the dev window at −0.019 SOL with only 5 fills (it never sells, so it also
  misses the 20-coin guardrail).
- Broad buying demand was the useful signal: high buy share by count and by
  SOL, many distinct buyers, strong net inflow, and price already up strongly
  over ~175 slots. Selectivity mattered more than exit tuning; large stakes
  on big curves lost the most, so sizing stayed small.

## Iterations (dev window, grade-local process driver)

1. v1 — inflow momentum, 0.3 SOL stake, loose demand filters:
   **−0.667 SOL**, 114 round trips, fees 0.50 SOL. Too much churn, bought tops.
2. v2 — demand filters (buy share, SOL buy share, unique buyers, window
   return), pace-aware filler tier, mechanical exits: **−0.246 SOL**, 77 trips.
   A local simulator that ignored latency had promised a profit, so the
   simulator was rebuilt with 2-slot latency, slippage rejection and failed
   transactions, and parameters were swept against that instead.
3. v3 (this entry) — stricter breadth (≥14 distinct buyers, ≥35% window
   return), 3–40 SOL real-liquidity band, 0.1 SOL stake, stop −12%,
   take-profit +35%, trailing stop armed at +10%:
   **+0.083 SOL net PnL**, 55 round trips on 55 coins, win rate 47%,
   max drawdown 1.6%, guardrails met. Neighbouring parameter values in the
   simulator stayed mostly positive, which is why these mid-range values
   were kept rather than the single best cell.

## Pace guardrail

55 trips in the 24-hour dev window is roughly 14 per 6 hours at the same
activity — under the 20-coin guardrail. The bot therefore tracks entry pace
against a target of 26 coins per ~100k slots and, only while behind pace,
relaxes demand thresholds one notch at a smaller 0.12 SOL stake cap.

## Tests

- `grade-local --driver process --worktree`: finished, reproduced byte for
  byte on regrade (deterministic), guardrails met (numbers above).
- Synthetic protocol test: a rising-demand coin triggers a buy; a subsequent
  crash mark triggers the stop-loss sell; two runs byte-identical.
- Stress copies of the dev window (`--stress 20`) were started but produced
  no output within ~12 minutes on this machine and were stopped; the dev
  score above is a single-window result and should be read that way.
