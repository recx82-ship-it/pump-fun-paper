// Clean Pump.fun paper-trading strategy (replay only, no real trades).
//
// The universe is a thin slice of new coins and most of them die, and
// buying early momentum mostly pays the round-trip fees to whoever dumps
// next. The one stretch with a real bid is the run toward graduation:
// a coin whose real reserve is already deep and whose recent flow is
// mostly buys. So this bot only buys there, small, and leaves on take
// profit, stop loss, a trailing exit after a good run, or a time exit on
// anything that goes quiet. One buy per coin, ever.

import type { BotState, OrderInput } from "./vendor/makefun-bot.ts";

export interface Params {
  stakeLamports: bigint;
  minBuyLamports: bigint;
  minRealReserveLamports: bigint;
  minTrades: number;
  minBuyShare: number;
  minRunUp: number;
  maxRunUp: number;
  maxAgeSlots: number;
  takeProfit: number;
  stopLoss: number;
  trailArm: number;
  trailDrop: number;
  maxHoldSlots: number;
  quietSlots: number;
}

export const DEFAULT_PARAMS: Params = {
  stakeLamports: 50_000_000n, // 0.05 SOL
  minBuyLamports: 12_000_000n, // above the 0.01 SOL round-trip bar
  minRealReserveLamports: 48_000_000_000n, // deep into the graduation run
  minTrades: 8,
  minBuyShare: 0.75,
  minRunUp: 0.25,
  maxRunUp: 30.0,
  maxAgeSlots: 54_000, // the whole window; reserve depth is the filter
  takeProfit: 0.6,
  stopLoss: -0.25,
  trailArm: 0.3,
  trailDrop: 0.15,
  maxHoldSlots: 4_500, // about 30 minutes
  quietSlots: 1_500,
};

interface Seen {
  createdSlot: number;
  firstPrice: number;
  lastPrice: number;
  peakPrice: number;
  lastTradeSlot: number;
  recent: { buy: boolean; sol: number }[];
  bought: boolean;
  entrySlot: number;
  entryPrice: number;
  peakSinceEntry: number;
  selling: boolean;
}

function priceOf(virtualQuote: bigint, virtualToken: bigint): number {
  if (virtualToken === 0n) return 0;
  return Number(virtualQuote) / Number(virtualToken);
}

export function createStrategy(params: Params = DEFAULT_PARAMS) {
  const seen = new Map<string, Seen>();

  function track(mint: string, slot: number): Seen {
    let s = seen.get(mint);
    if (s === undefined) {
      s = {
        createdSlot: slot,
        firstPrice: 0,
        lastPrice: 0,
        peakPrice: 0,
        lastTradeSlot: slot,
        recent: [],
        bought: false,
        entrySlot: -1,
        entryPrice: 0,
        peakSinceEntry: 0,
        selling: false,
      };
      seen.set(mint, s);
    }
    return s;
  }

  return {
    onBatch(state: BotState, batch: { slot: number; events: any[] }): OrderInput[] {
      const orders: OrderInput[] = [];
      const touched = new Set<string>();

      for (const e of batch.events) {
        if (e.event === "CreateEvent") {
          const s = track(e.mint, batch.slot);
          s.createdSlot = batch.slot;
          s.firstPrice = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
          s.lastPrice = s.firstPrice;
          s.peakPrice = s.firstPrice;
        } else if (e.event === "TradeEvent") {
          const s = track(e.mint, batch.slot);
          const price = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
          if (s.firstPrice === 0) s.firstPrice = price;
          s.lastPrice = price;
          if (price > s.peakPrice) s.peakPrice = price;
          if (s.entryPrice > 0 && price > s.peakSinceEntry) s.peakSinceEntry = price;
          s.lastTradeSlot = batch.slot;
          s.recent.push({ buy: e.is_buy, sol: Number(BigInt(e.sol_amount)) / 1e9 });
          if (s.recent.length > 24) s.recent.shift();
          touched.add(e.mint);
        }
      }

      // Exits first: free a slot before looking for the next coin.
      for (const [mint, holding] of state.positions) {
        const s = seen.get(mint);
        const curve = state.curves.get(mint);
        if (s === undefined || curve === undefined || curve.complete || s.selling) continue;
        const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
        if (price > 0 && price > s.peakSinceEntry) s.peakSinceEntry = price;
        // Mark value of the holding against what it cost, fees included.
        const value = Number(holding.token_amount) * price;
        const gain = holding.cost_lamports > 0n ? value / Number(holding.cost_lamports) - 1 : 0;
        const heldSlots = s.entrySlot >= 0 ? batch.slot - s.entrySlot : 0;
        const trailHit =
          s.peakSinceEntry > 0 &&
          s.entryPrice > 0 &&
          s.peakSinceEntry / s.entryPrice - 1 >= params.trailArm &&
          price <= s.peakSinceEntry * (1 - params.trailDrop);
        const quiet = batch.slot - s.lastTradeSlot >= params.quietSlots;
        if (
          gain >= params.takeProfit ||
          gain <= params.stopLoss ||
          trailHit ||
          heldSlots >= params.maxHoldSlots ||
          (quiet && heldSlots >= 300)
        ) {
          s.selling = true;
          orders.push({
            side: "sell",
            mint,
            token_amount: holding.token_amount,
            max_slippage_bps: 2_500,
          });
        }
      }

      // Entries: coins deep into the graduation run, with recent flow
      // mostly buys and price still near its peak.
      let slots = state.hello.caps.max_open_positions - state.committedPositionCount();
      let free = state.freeCashLamports();
      const tx = state.txFeeLamports();
      for (const mint of touched) {
        if (slots <= 0 || orders.length >= state.hello.caps.max_orders_per_batch) break;
        const s = seen.get(mint);
        const curve = state.curves.get(mint);
        if (s === undefined || curve === undefined || curve.complete || s.bought) continue;
        if (state.positions.has(mint)) continue;
        if (batch.slot - s.createdSlot > params.maxAgeSlots) continue;
        if (curve.real_quote_reserves < params.minRealReserveLamports) continue;
        if (s.recent.length < params.minTrades) continue;
        let buySol = 0;
        let totalSol = 0;
        for (const r of s.recent) {
          totalSol += r.sol;
          if (r.buy) buySol += r.sol;
        }
        if (totalSol <= 0 || buySol / totalSol < params.minBuyShare) continue;
        if (s.firstPrice <= 0) continue;
        const runUp = s.lastPrice / s.firstPrice - 1;
        if (runUp < params.minRunUp || runUp > params.maxRunUp) continue;
        // Not buying the top tick of a spike that already rolled over.
        if (s.peakPrice > 0 && s.lastPrice < s.peakPrice * 0.82) continue;

        const cap = state.maxBuyLamports(mint);
        const amount = cap < params.stakeLamports ? cap : params.stakeLamports;
        if (amount < params.minBuyLamports) continue;
        if (free < amount + tx) continue;
        s.bought = true;
        s.entrySlot = batch.slot;
        s.entryPrice = s.lastPrice;
        s.peakSinceEntry = s.lastPrice;
        orders.push({
          side: "buy",
          mint,
          quote_lamports: amount,
          max_slippage_bps: 1_500,
        });
        free -= amount + tx;
        slots -= 1;
      }

      return orders;
    },
  };
}
