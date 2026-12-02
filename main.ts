// btc-race-24h-20261201-1800 — patient trend rider (core only).
//
// Speaks agent-fun/bars-replay/v1 over NDJSON stdin/stdout. One asset
// (CBBTC), 1-minute bars, long only, $1,000 paper cash. Every decision is
// a pure function of the closes received: bigint fixed-point math, no
// network, no wall clock, no environment, no randomness.
//
// Strategy:
//   * BUY 100% of cash when the 240-bar close return exceeds +180 bps.
//   * Trailing stop 200 bps below the trailing peak — the highest close of
//     the last 60 bars — tightening to 100 bps while the current close
//     shows the position +1% over the entry decision's close. (A peak held
//     since entry would have sold two bars earlier on the dev window.)
//   * 60-bar cooldown after an exit before the next entry.
//   * Probe: if the core never filled, buy 10% of cash at bar 1200.
//   * No shorting, no other trades. Orders fill at the next bar's open.
import * as readline from "node:readline";

const BPS = 10000n;
const ENTER_WINDOW = 240; // bars back for the momentum return
const ENTER_BPS = 180n; // buy when 240-bar return exceeds +180 bps
const STOP_BPS = 200n; // trailing stop distance, bps below peak
const STOP_TIGHT_BPS = 100n; // tightened stop once +1% in profit
const COOLDOWN_BARS = 60; // bars to wait after an exit before re-entry
const PROBE_BAR = 1200; // probe bar index when the core never filled
const PROBE_BPS = 1000n; // probe spends 10% of cash
const STOP_WINDOW = 60; // bars of trailing-peak lookback
const MAX_SLIPPAGE_BPS = 200; // vs latest close, per order

const SYMBOL = "CBBTC";

let closes: bigint[] = [];
let entryRef: bigint | null = null; // close at the bar the buy was decided on
let lastExitBar = -1000000; // bar index at which the latest sell was decided
let filled = false; // a buy (core or probe) has been decided at least once
let orderSeq = 0;

function decide(seq: number, cash: bigint, qty: bigint): object[] {
  const orders: object[] = [];
  const n = closes.length;
  if (n === 0) return orders;
  const close = closes[n - 1];

  if (qty > 0n && entryRef !== null) {
    // In a position: trailing stop off the highest close of the last
    // STOP_WINDOW bars (the closes the bot has seen so far).
    const from = Math.max(0, n - STOP_WINDOW);
    let peakClose = closes[from];
    for (let i = from + 1; i < n; i++) {
      if (closes[i] > peakClose) peakClose = closes[i];
    }
    // The stop tightens to 100 bps only while the current close shows the
    // position at least +1% over the entry decision's close.
    const stopBps = close * 100n >= entryRef * 101n ? STOP_TIGHT_BPS : STOP_BPS;
    if (close * BPS <= peakClose * (BPS - stopBps)) {
      orderSeq += 1;
      lastExitBar = seq; // cooldown counts from the exit decision bar
      entryRef = null;
      orders.push({
        side: "sell",
        client_id: `exit-${seq}-${orderSeq}`,
        symbol: SYMBOL,
        qty: qty.toString(),
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      });
    }
    return orders;
  }

  // Flat: the probe comes first — once the core has been decided it never
  // fires, and from bar 1200 on it fires instead of a core entry.
  if (!filled && seq >= PROBE_BAR) {
    const notional = (cash * PROBE_BPS) / BPS;
    if (notional >= 1000000n) {
      orderSeq += 1;
      filled = true;
      entryRef = close;
      orders.push({
        side: "buy",
        client_id: `probe-${seq}-${orderSeq}`,
        symbol: SYMBOL,
        notional_quote_units: notional.toString(),
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      });
    }
    return orders;
  }

  // Core entry needs the cooldown to have elapsed since the last exit.
  if (seq - lastExitBar < COOLDOWN_BARS) return orders;

  // Core entry: 240-bar return above +180 bps (integer-bps, floored),
  // 100% of cash.
  if (n > ENTER_WINDOW) {
    const then = closes[n - 1 - ENTER_WINDOW];
    const retBps = ((close - then) * BPS) / then;
    if (retBps > ENTER_BPS) {
      if (cash >= 1000000n) {
        orderSeq += 1;
        filled = true;
        entryRef = close;
        orders.push({
          side: "buy",
          client_id: `entry-${seq}-${orderSeq}`,
          symbol: SYMBOL,
          notional_quote_units: cash.toString(),
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        });
      }
      return orders;
    }
  }
  return orders;
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on("line", (line: string) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.type === "hello") return; // no reply to hello
  if (msg.type === "done") {
    rl.close();
    return;
  }
  if (msg.type !== "batch") return;

  const seq: number = msg.seq;
  const bars: any[] = msg.bars || [];
  const fills: any[] = msg.fills || [];
  const account: any = msg.account || {};
  const cash: bigint = BigInt(account.cash_quote_units || "0");
  const positions: any[] = account.positions || [];
  const qty: bigint = positions.length > 0 ? BigInt(positions[0].qty) : 0n;

  // Fills of orders decided on the previous batch land in this batch.
  // Decisions already recorded their own state (entry reference, cooldown,
  // filled flag); a fill only backstops the entry reference if a buy ever
  // filled without a recorded decision (never in this harness).
  for (const f of fills) {
    if (f.status !== "filled") continue;
    if (f.side === "buy" && entryRef === null) entryRef = BigInt(f.price);
  }

  // Record this batch's close (the bar that just closed).
  for (const b of bars) {
    if (b.symbol === SYMBOL) closes.push(BigInt(b.c));
  }

  const orders = decide(seq, cash, qty);
  process.stdout.write(JSON.stringify({ type: "reply", seq, orders }) + "\n");
});
