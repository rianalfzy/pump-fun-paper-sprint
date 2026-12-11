# Pump.fun Paper Sprint

[![make.fun bounty](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/rianalfzy/pump-fun-paper-sprint/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/rianalfzy/pump-fun-paper-sprint/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)

Entry for the [make.fun Pump.fun 6h Paper Sprint bounty](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81).

A deterministic selective momentum paper-trading bot. It reads the replay
`hello` message, answers every `batch` with `orders`, and only enters coins
with meaningful real reserves, confirmed momentum, dominant recent buy flow
from several buyers, and no observed creator sell. Exits use take-profit,
trailing, stop-loss, holding-time, and momentum-decay rules. See
`STRATEGY.md`.

## Run

The grader runs `main.ts` with Node 22. It uses only the Node.js standard
library, reads newline-delimited JSON on stdin, and writes one reply per
batch on stdout. No network access is needed.

## License

MIT. See `LICENSE`.
