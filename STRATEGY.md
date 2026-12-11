# Selective momentum paper bot

Deterministic Node bot for the Pump.fun replay protocol: it reads the
`hello` message, then answers every `batch` (grouped by slot) with `orders`.

Entry is selective. A coin must already have meaningful real SOL reserves,
a confirmed gain from its first observed price, positive short-window
momentum, and recent buy flow that dominates sell flow across several
distinct buyers without one whale dominating, and the creator observed at
creation must not have sold. Stake is capped by the
order-size cap derived from real reserves.

Exits use spot value versus recorded cost: take-profit, an armed trailing
exit, stop-loss, a maximum holding time in slots, and a momentum-decay exit
when recent sell flow overwhelms buy flow near breakeven. Each mint is
bought at most once, which also helps reach the distinct-coin guardrail.
