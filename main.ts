// Selective Pump.fun paper bot.
// Protocol: hello first, then one batch per slot group; answer each batch
// with orders. Deterministic: no clock, no randomness, sorted decisions.

const SOL = 1_000_000_000;

// Variant parameters (edited between local grades).
const P = {
  minRealSol: 1.0,
  maxRealSol: 40,
  minAgeSlots: 30,
  maxAgeSlots: 6000,
  minGainFromFirst: 1.15,
  maxGainFromFirst: 3.5,
  momentumSlots: 120,
  minMomentum: 1.07,
  flowSlots: 240,
  minBuySol: 0.6,
  minBuySellRatio: 2.2,
  minBuyers: 5,
  minTrades: 7,
  maxWhaleShare: 0.50,
  stakeSol: 0.50,
  minStakeSol: 0.012,
  capUse: 0.98,
  takeProfit: 1.30,
  trailArm: 1.18,
  trailGiveback: 0.88,
  stopLoss: 0.86,
  maxHoldSlots: 600,
  buySlippageBps: 2500,
  sellSlippageBps: 3500,
};

type Flow = { slot: number; buy: number; sell: number; user: string; big: number };
type Coin = {
  mint: string;
  firstSlot: number;
  lastSlot: number;
  firstPrice: number;
  price: number;
  realQuote: number;
  virtualQuote: number;
  virtualToken: number;
  complete: boolean;
  prices: Array<[number, number]>;
  flow: Flow[];
  creator: string;
  creatorSold: boolean;
};
type Position = { mint: string; token_amount: string; cost_lamports: string };

const coins = new Map<string, Coin>();
const heldSince = new Map<string, number>();
const peakRatio = new Map<string, number>();
const pending = new Map<string, { mint: string; side: string }>();
const traded = new Set<string>();
let caps = { max_open_positions: 5, max_order_bps_of_real_reserve: 100, max_orders_per_batch: 16 };
let txFee = 105_000;
let orderSeq = 0;
let lastPruneSlot = 0;

function num(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function priceOf(virtualQuote: number, virtualToken: number): number {
  return virtualToken > 0 ? virtualQuote / virtualToken : 0;
}

function getCoin(mint: string, slot: number): Coin {
  let c = coins.get(mint);
  if (!c) {
    c = {
      mint, firstSlot: slot, lastSlot: slot, firstPrice: 0, price: 0,
      realQuote: 0, virtualQuote: 0, virtualToken: 0, complete: false,
      prices: [], flow: [], creator: "", creatorSold: false,
    };
    coins.set(mint, c);
  }
  return c;
}

function updateReserves(c: Coin, slot: number, vq: number, vt: number, rq: number): void {
  if (vq > 0 && vt > 0) {
    c.virtualQuote = vq;
    c.virtualToken = vt;
    c.price = priceOf(vq, vt);
    if (c.firstPrice === 0) c.firstPrice = c.price;
    const last = c.prices[c.prices.length - 1];
    if (!last || last[0] !== slot) c.prices.push([slot, c.price]);
    else last[1] = c.price;
  }
  if (rq >= 0) c.realQuote = rq;
  c.lastSlot = slot;
}

function prune(c: Coin, slot: number): void {
  while (c.prices.length > 2 && c.prices[0][0] < slot - 2400) c.prices.shift();
  while (c.flow.length > 0 && c.flow[0].slot < slot - P.flowSlots) c.flow.shift();
}

function priceAgo(c: Coin, slot: number, back: number): number {
  let best = 0;
  for (const [s, p] of c.prices) {
    if (s <= slot - back) best = p;
    else break;
  }
  return best;
}

function flowStats(c: Coin) {
  let buy = 0, sell = 0, big = 0;
  const buyers = new Set<string>();
  for (const f of c.flow) {
    buy += f.buy;
    sell += f.sell;
    if (f.buy > big) big = f.buy;
    if (f.buy > 0 && f.user) buyers.add(f.user);
  }
  return { buy, sell, big, buyers: buyers.size, trades: c.flow.length };
}

function pendingFor(mint: string, side?: string): boolean {
  for (const p of pending.values()) {
    if (p.mint === mint && (!side || p.side === side)) return true;
  }
  return false;
}

function committedCount(positions: Position[]): number {
  const mints = new Set(positions.map((p) => p.mint));
  for (const p of pending.values()) if (p.side === "buy") mints.add(p.mint);
  return mints.size;
}

function decide(msg: any): any[] {
  const slot: number = msg.slot ?? 0;
  const positions: Position[] = msg.account?.positions ?? [];
  const posByMint = new Map(positions.map((p) => [p.mint, p]));
  let cash = num(msg.account?.cash_lamports);

  for (const f of msg.fills ?? []) {
    pending.delete(f.client_id);
    if (f.status === "filled" && f.side === "buy" && !heldSince.has(f.mint)) {
      heldSince.set(f.mint, f.slot ?? slot);
      peakRatio.set(f.mint, 1);
    }
    if (f.side === "sell" && f.status === "filled") {
      heldSince.delete(f.mint);
      peakRatio.delete(f.mint);
    }
  }

  const touched = new Set<string>();
  for (const e of msg.events ?? []) {
    const mint = e.mint;
    if (!mint) continue;
    const c = getCoin(mint, slot);
    touched.add(mint);
    if (e.event === "CreateEvent") {
      c.creator = e.creator ?? "";
      c.firstSlot = slot;
    } else if (e.event === "CompleteEvent") {
      c.complete = true;
    } else if (e.event === "TradeEvent") {
      updateReserves(
        c, slot,
        num(e.virtual_quote_reserves || e.virtual_sol_reserves),
        num(e.virtual_token_reserves),
        num(e.real_quote_reserves || e.real_sol_reserves),
      );
      const sol = num(e.sol_amount) / SOL;
      if (!e.is_buy && c.creator && e.user === c.creator) c.creatorSold = true;
      c.flow.push({
        slot,
        buy: e.is_buy ? sol : 0,
        sell: e.is_buy ? 0 : sol,
        user: e.user ?? "",
        big: e.is_buy ? sol : 0,
      });
      prune(c, slot);
    }
  }
  for (const m of msg.marks ?? []) {
    const c = getCoin(m.mint, slot);
    updateReserves(c, slot, num(m.virtual_quote_reserves), num(m.virtual_token_reserves), num(m.real_quote_reserves));
    touched.add(m.mint);
  }

  if (slot - lastPruneSlot > 3000) {
    lastPruneSlot = slot;
    for (const [mint, c] of coins) {
      if (!posByMint.has(mint) && slot - c.lastSlot > 6000) coins.delete(mint);
    }
  }

  const orders: any[] = [];
  const maxOrders = caps.max_orders_per_batch;

  // Exits first: free slots before considering new entries in this batch.
  const exits: Array<{ mint: string; urgency: number; order: any }> = [];
  for (const pos of positions) {
    const c = coins.get(pos.mint);
    if (!c || c.price <= 0 || pendingFor(pos.mint, "sell")) continue;
    const tokens = num(pos.token_amount);
    const cost = num(pos.cost_lamports);
    if (tokens <= 0 || cost <= 0) continue;
    // Spot value before curve impact/fees; exits use ratios, not exact PnL.
    const value = tokens * c.price;
    const ratio = value / cost;
    const peak = Math.max(peakRatio.get(pos.mint) ?? ratio, ratio);
    peakRatio.set(pos.mint, peak);
    const held = slot - (heldSince.get(pos.mint) ?? slot);
    const fs = flowStats(c);
    let urgency = -1;
    if (c.complete || c.creatorSold) urgency = 5;
    else if (ratio <= P.stopLoss) urgency = 4;
    else if (ratio >= P.takeProfit) urgency = 3;
    else if (peak >= P.trailArm && ratio <= peak * P.trailGiveback) urgency = 3;
    else if (held >= P.maxHoldSlots) urgency = 2;
    else if (held >= 450 && ratio < 1.03 && fs.sell > fs.buy * 1.8 && fs.sell > 0.4) urgency = 1;
    if (urgency >= 0) {
      exits.push({
        mint: pos.mint,
        urgency,
        order: {
          side: "sell",
          client_id: `s${orderSeq++}`,
          mint: pos.mint,
          token_amount: String(pos.token_amount),
          max_slippage_bps: urgency >= 4 ? 10000 : P.sellSlippageBps,
        },
      });
    }
  }
  exits.sort((a, b) => b.urgency - a.urgency || (a.mint < b.mint ? -1 : 1));
  for (const x of exits) {
    if (orders.length >= maxOrders) break;
    orders.push(x.order);
    pending.set(x.order.client_id, { mint: x.mint, side: "sell" });
  }

  // Entries: only coins active in this batch, best score first.
  let slotsFree = caps.max_open_positions - committedCount(positions);
  if (slotsFree > 0 && orders.length < maxOrders) {
    type Cand = { c: Coin; score: number; stake: number };
    const cands: Cand[] = [];
    for (const mint of touched) {
      if (posByMint.has(mint) || traded.has(mint) || pendingFor(mint)) continue;
      const c = coins.get(mint);
      if (!c || c.complete || c.creatorSold || c.price <= 0 || c.firstPrice <= 0) continue;
      const realSol = c.realQuote / SOL;
      const age = slot - c.firstSlot;
      if (realSol < P.minRealSol || realSol > P.maxRealSol) continue;
      if (age < P.minAgeSlots || age > P.maxAgeSlots) continue;
      const gain = c.price / c.firstPrice;
      if (gain < P.minGainFromFirst || gain > P.maxGainFromFirst) continue;
      const ago = priceAgo(c, slot, P.momentumSlots);
      if (ago <= 0) continue;
      const momentum = c.price / ago;
      if (momentum < P.minMomentum) continue;
      const fs = flowStats(c);
      if (fs.buy < P.minBuySol || fs.trades < P.minTrades || fs.buyers < P.minBuyers) continue;
      if (fs.buy < fs.sell * P.minBuySellRatio) continue;
      if (fs.big > fs.buy * P.maxWhaleShare) continue;
      const cap = (c.realQuote * caps.max_order_bps_of_real_reserve) / 10000;
      const stake = Math.floor(Math.min(P.stakeSol * SOL, cap * P.capUse));
      if (stake < P.minStakeSol * SOL) continue;
      const score =
        Math.log(gain) * 2 + Math.log(momentum) * 3 +
        Math.log(1 + fs.buy) + Math.min(fs.buyers, 30) / 30 +
        Math.min(realSol, 40) / 80;
      cands.push({ c, score, stake });
    }
    cands.sort((a, b) => b.score - a.score || (a.c.mint < b.c.mint ? -1 : 1));
    for (const cand of cands) {
      if (slotsFree <= 0 || orders.length >= maxOrders) break;
      if (cash < cand.stake + txFee) continue;
      const order = {
        side: "buy",
        client_id: `b${orderSeq++}`,
        mint: cand.c.mint,
        quote_lamports: String(cand.stake),
        max_slippage_bps: P.buySlippageBps,
      };
      orders.push(order);
      pending.set(order.client_id, { mint: cand.c.mint, side: "buy" });
      traded.add(cand.c.mint);
      cash -= cand.stake + txFee;
      slotsFree -= 1;
    }
  }
  return orders;
}

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  buf += chunk;
  let idx: number;
  while ((idx = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, idx);
    buf = buf.slice(idx + 1);
    if (!line.trim()) continue;
    let msg: any;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.type === "hello") {
      caps = msg.caps ?? caps;
      txFee = num(msg.fees?.base_fee_lamports) + num(msg.fees?.priority_fee_lamports);
    } else if (msg.type === "batch") {
      const orders = decide(msg);
      process.stdout.write(JSON.stringify({ type: "reply", seq: msg.seq, orders }) + "\n");
    } else if (msg.type === "done") {
      process.exit(0);
    }
  }
});
