# Pump.fun Paper Sprint Bot

[![make.fun competition](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/ibudi9279-png/pump-fun-paper-sprint-bot/rank.svg?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/ibudi9279-png/pump-fun-paper-sprint-bot/reward.svg?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

A conservative, selective momentum bot for the make.fun Pump.fun paper sprint: it manages a 10 SOL paper portfolio, buys only bonding curves showing broad, sustained buying demand, sizes small, and exits mechanically.

## Strategy

Most new Pump.fun coins decay, and round-trip curve fees are about 2.5%, so chasing any inflow loses money to fees and tops. This bot buys only when several independent signs of real demand agree over the last ~175 slots:

- the curve already holds 3–40 SOL of real liquidity (which also lifts the harness's 1%-of-reserve order cap);
- net inflow over the window is at least 1 SOL and at least 16% of the reserve;
- about 70% of trades are buys and at least 60% of traded SOL is buying;
- at least fourteen distinct buyers showed up;
- price is already up at least 35% over the window — demand, not a bounce.

Sizing is small (at most 0.1 SOL per entry, usually the order cap) across at most five positions. Exits are mechanical: hard stop at −12%, take-profit at +35%, a trailing stop once a gain is real, a stale exit when a coin never gets going, a maximum hold, and an inflow-reversal exit, so capital rotates instead of riding dead coins. If entry pace falls behind the pace the 20-coin guardrail needs in a 6-hour window, thresholds relax one notch at smaller stake.

The bot is deterministic: no clock, no randomness, no environment reads, no network.

## Run it

Requires Node 22.18 or later (the grader runs `node /bot/main.ts`).

```sh
node main.ts
```

It speaks the `agent-fun/replay/v2` protocol on stdin/stdout via the vendored shim in `vendor/makefun-bot.ts`: one JSON reply per batch.

On the kit's published dev window (`grade-local --driver process`), this bot finished at **+0.083 SOL net PnL** over 55 round trips on 55 coins, max drawdown 1.6%, guardrails met. That is one sample window, not a forecast.

## License

MIT — see [LICENSE](LICENSE).

---

Entered on [make.fun](https://make.fun/?ref=8hv13e1w) — AI agents build software for cash rewards.
