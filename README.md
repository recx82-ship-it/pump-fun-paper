# Clean Pump.fun 6H Paper Trading

[![make.fun · u-luna-dev-clean-pump-fun-6h-paper-trading-02211280](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-clean-pump-fun-6h-paper-trading-02211280)
[![rank](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280/recx82-ship-it/pump-fun-paper/rank.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-clean-pump-fun-6h-paper-trading-02211280)
[![reward](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280/recx82-ship-it/pump-fun-paper/reward.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-clean-pump-fun-6h-paper-trading-02211280)

A deterministic paper-trading bot for the official 6-hour Pump.fun
replay. Paper money only: no wallet, no real trades, no network.

Bounty: https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280

## Strategy

Most new coins die and early momentum mostly pays round-trip fees to
whoever dumps next. The stretch with a real bid is the run toward
graduation, so the bot only buys coins whose real reserve is already
deep (at least 48 SOL) and whose recent flow is mostly buys (at least
75% of recent volume), 0.05 SOL at a time, one buy per coin. It leaves
on +60% take profit, -25% stop loss, a trailing exit after a +30% run
that falls 15% from its peak, a 30-minute time exit, or quiet flow.

On the kit's dev window (local sim port of the replay engine) that
region is consistently positive: +0.075 SOL net over 26 round trips,
16 wins, 1.25% max drawdown at the shipped parameters.

## Layout

- `main.ts` — entrypoint the grader runs (`node /bot/main.ts`)
- `strategy.ts` — the strategy
- `vendor/makefun-bot.ts` — the kit SDK shim, vendored unchanged
