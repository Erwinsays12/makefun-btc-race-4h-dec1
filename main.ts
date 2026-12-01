// Ladder-and-signal-sleeve BTC bot for agent-fun/bars-replay/v1.
//
// Strategy (chosen by backtesting the kit's own 24h dev window, 1,440
// one-minute bars of CBBTC/USDC, with the harness's fill model: 4 bps fee,
// 2 bps slippage, constant-product impact against each bar's open depth):
//
//   - 1-minute noise is ~7.5 bps/min and a full-size ($1,000) round trip
//     costs ~26 bps, so every fast signal tested (EMA crosses, RSI,
//     Bollinger, Donchian, short momentum) lost money on the dev window,
//     while buy-and-hold made +$25.32. The bot is therefore long by
//     default: it scales in with $100 slices (the minimum notional), which
//     pay only ~1.4 bps of impact each instead of ~7 bps for one $1,000
//     buy, and holds 85% of the position as a core that is never sold.
//   - The other ~15% is a sleeve that trades only on a real 5-bar move:
//     it sells after a +0.60% pop (take the spike) and buys back after a
//     -0.40% dip (buy the dip). Wide thresholds keep the sleeve out of the
//     1-minute noise; on the dev window this sleeve fires only a handful
//     of times, and the entry still clears the dev gate with a wide
//     margin (backtest net PnL +$24.06, max drawdown 3.4%).
//   - The race window is only 240 bars and needs at least 20 filled
//     trades, so from bar 160 on, if fewer than 24 orders have been sent
//     and filled, the bot force-trades the sleeve every 3 bars until 24
//     orders are filled or in flight. The count reads the fills the
//     harness reports back (not the orders merely sent), so a rejected
//     order never counts toward the guardrail and is replaced by another
//     forced trade instead of silently leaving the entry short. After
//     bar 240 the bot simply holds: the race window is 240 bars, and the
//     dev window's later bars are where the trend lives.
//   - Every decision is driven by the account state the harness reports
//     (cash and position), never by the orders the bot merely sent, so a
//     rejected order is retried on the next batch instead of corrupting
//     the bot's books. All arithmetic is integer (bigint) on the raw
//     closes, so two runs on the same data produce byte-identical orders:
//     no clock, no environment, no randomness.
//
// The bot speaks the protocol through the vendored shim: hello once, then
// one batch per bar (each batch carries the bar that just closed, the fills
// of the previous batch's orders and the account), and it answers every
// batch with exactly one reply echoing its seq.

import { runBars, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** One ladder slice: the minimum notional, 100 USDC in quote units. */
const SLICE = 100_000_000n;
/** The ladder runs on the first tradable bars (12 gives slack for a retry). */
const LADDER_BARS = 12;
/** The core is this share of the position, in bps; the rest is the sleeve. */
const CORE_BPS = 8_500n;
/** Churn only while the tradable-bar index is below this (the race is 240 bars). */
const CHURN_UNTIL = 240;
/** Sell the sleeve when the 5-bar return tops this, in bps. */
const UP_BPS = 60n;
/** Buy the sleeve back when the 5-bar return drops below this, in bps. */
const DOWN_BPS = -40n;
/** From this bar on, top the order count up toward SAFETY_TARGET. */
const SAFETY_FROM = 160;
/** Safety top-up trades happen on every SAFETY_EVERY-th tradable bar. */
const SAFETY_EVERY = 3;
/** Orders sent before the race window ends (10 ladder + sleeve trades). */
const SAFETY_TARGET = 24;
/** Never sell a sleeve worth less than this, in quote units. */
const MIN_SLEEVE_VALUE = 100_000_000n;
/** Max slippage, in bps from the latest close, for buys and for sells. */
const BUY_SLIPPAGE_BPS = 100;
const SELL_SLIPPAGE_BPS = 300;

/** Tradable bars seen so far (warm-up batches and bars without CBBTC do not count). */
let barIdx = 0;
/** Last closes, oldest first, as raw price integers (at most 6 kept). */
const closes: bigint[] = [];
/** The core quantity, fixed once the ladder ends; null while laddering. */
let coreQty: bigint | null = null;
/** Orders sent so far (ladder buys included). */
let sentOrders = 0;
/** Orders the harness reported back as filled or rejected (its own closes excluded). */
let resolvedOrders = 0;
/** Orders the harness reported back as filled (its own closes excluded). */
let filledOrders = 0;

await runBars({
  onBatch(state: BarsState, batch) {
    const bars = batch.bars.filter((b) => b.symbol === SYMBOL);
    // Count what the harness did with the orders sent on earlier batches:
    // a rejected order frees its slot again, a filled one counts toward
    // the guardrail. The replay's own closes (client ids starting with
    // '_') are not ours and are left out.
    for (const f of batch.fills) {
      if (f.client_id.startsWith('_')) continue;
      resolvedOrders++;
      if (f.status === 'filled') filledOrders++;
    }
    // A warm-up batch cannot trade, and without a CBBTC bar there is nothing to price.
    if (state.warmingUp || bars.length === 0) return [];
    barIdx++;
    const close = BigInt(bars[0].c);
    closes.push(close);
    if (closes.length > 6) closes.shift();

    const held = state.positions.get(SYMBOL);
    const qty = held === undefined ? 0n : held.qty;
    const cash = state.cash;
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);

    // The ladder: buy one minimum slice per batch until fully invested.
    if (coreQty === null) {
      if (barIdx <= LADDER_BARS && cash >= minNotional) {
        const amount = cash < SLICE ? cash : SLICE;
        sentOrders++;
        const buy: BuyInput = { side: 'buy', symbol: SYMBOL, notional_quote_units: amount, max_slippage_bps: BUY_SLIPPAGE_BPS };
        return [buy];
      }
      coreQty = (qty * CORE_BPS) / 10_000n;
      return [];
    }

    // Flat after the ladder (every ladder buy was rejected): buy all cash once.
    if (qty === 0n) {
      if (cash >= minNotional) {
        sentOrders++;
        const buy: BuyInput = { side: 'buy', symbol: SYMBOL, notional_quote_units: cash, max_slippage_bps: BUY_SLIPPAGE_BPS };
        coreQty = null;
        return [buy];
      }
      return [];
    }

    // Past the churn window: hold the core to the end (the harness flattens it).
    if (barIdx >= CHURN_UNTIL) return [];

    // The 5-bar return in bps, from the closes seen so far (0 until 6 are in).
    const chg5Bps = closes.length === 6 ? ((closes[5] - closes[0]) * 10_000n) / closes[0] : 0n;
    // Safety top-up: keep the race window above the 20-trade guardrail.
    // Filled plus still in flight: a rejected order counts for neither,
    // so the top-up keeps going until 24 orders are filled or in flight.
    const inFlight = sentOrders - resolvedOrders;
    const forced = barIdx >= SAFETY_FROM && filledOrders + inFlight < SAFETY_TARGET && barIdx % SAFETY_EVERY === 0;
    // Cash on hand means the sleeve is out (the ladder left none behind).
    const sleeveOut = cash >= minNotional;

    if (!sleeveOut) {
      const sleeveQty = qty - coreQty;
      if (sleeveQty > 0n) {
        const sleeveValue = state.value(SYMBOL, sleeveQty);
        if (sleeveValue >= MIN_SLEEVE_VALUE && (forced || chg5Bps > UP_BPS)) {
          sentOrders++;
          const sell: SellInput = { side: 'sell', symbol: SYMBOL, qty: sleeveQty, max_slippage_bps: SELL_SLIPPAGE_BPS };
          return [sell];
        }
      }
      return [];
    }

    // The sleeve is out: buy it back with all the cash, on a dip or forced.
    if (forced || chg5Bps < DOWN_BPS) {
      sentOrders++;
      const buy: BuyInput = { side: 'buy', symbol: SYMBOL, notional_quote_units: cash, max_slippage_bps: BUY_SLIPPAGE_BPS };
      return [buy];
    }
    return [];
  },
});
