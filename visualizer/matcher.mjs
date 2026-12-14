// Spec-identical in-browser mirror of lob::OrderBook plus structural memory
// layout trackers for the three C++17 backends (OrderBook, PooledOrderBook,
// LadderOrderBook). Produces orda-book/replay-trace/v1 frames so the exact same
// 3D and 2D renderers power both C++ replay traces and live interactive play.

function toBigInt(v, fallback = 0n) {
  try {
    return typeof v === "bigint" ? v : BigInt(String(v).trim());
  } catch {
    return fallback;
  }
}

export class LiveOrderBook {
  constructor() {
    this.reset();
  }

  reset() {
    this.bids = new Map(); // priceBigInt -> [{ orderId, side, price, quantity }]
    this.asks = new Map();
    this.index = new Map(); // orderIdStr -> { side, price }
    this.nextId = 1n;
    this.frames = [
      {
        step: 0,
        event: null,
        accepted: true,
        error: "none",
        trades: [],
        bids: [],
        asks: [],
      },
    ];
  }

  sortedBidPrices() {
    return [...this.bids.keys()].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  }

  sortedAskPrices() {
    return [...this.asks.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  snapshotSide(map, prices) {
    const out = [];
    for (const p of prices) {
      const q = map.get(p);
      if (!q) continue;
      for (const o of q) {
        out.push({
          orderId: String(o.orderId),
          price: String(o.price),
          quantity: String(o.quantity),
        });
      }
    }
    return out;
  }

  recordFrame(event, accepted, error, trades) {
    const frame = {
      step: this.frames.length,
      event,
      accepted,
      error,
      trades: trades.map((t) => ({
        restingOrderId: String(t.restingOrderId),
        incomingOrderId: String(t.incomingOrderId),
        price: String(t.price),
        quantity: String(t.quantity),
        aggressorSide: t.aggressorSide,
      })),
      bids: this.snapshotSide(this.bids, this.sortedBidPrices()),
      asks: this.snapshotSide(this.asks, this.sortedAskPrices()),
    };
    this.frames.push(frame);
    return frame;
  }

  crosses(side, incomingPrice, restingPrice, isMarket) {
    if (isMarket) return true;
    return side === "BUY" ? incomingPrice >= restingPrice : incomingPrice <= restingPrice;
  }

  availableCrossingQty(side, price, isMarket, cap) {
    const oppMap = side === "BUY" ? this.asks : this.bids;
    const oppPrices = side === "BUY" ? this.sortedAskPrices() : this.sortedBidPrices();
    let avail = 0n;
    for (const p of oppPrices) {
      if (!this.crosses(side, price, p, isMarket)) break;
      for (const o of oppMap.get(p) || []) {
        avail += o.quantity;
        if (avail >= cap) return avail;
      }
    }
    return avail;
  }

  addResting(orderId, side, price, quantity) {
    const map = side === "BUY" ? this.bids : this.asks;
    let queue = map.get(price);
    if (!queue) {
      queue = [];
      map.set(price, queue);
    }
    queue.push({ orderId, side, price, quantity });
    this.index.set(String(orderId), { side, price });
  }

  removeResting(orderId) {
    const key = String(orderId);
    const loc = this.index.get(key);
    if (!loc) return null;
    const map = loc.side === "BUY" ? this.bids : this.asks;
    const queue = map.get(loc.price);
    let removed = null;
    if (queue) {
      const idx = queue.findIndex((o) => String(o.orderId) === key);
      if (idx >= 0) {
        removed = queue.splice(idx, 1)[0];
      }
      if (queue.length === 0) map.delete(loc.price);
    }
    this.index.delete(key);
    return removed;
  }

  matchIncoming(orderId, side, price, quantity, isMarket, trades) {
    const oppMap = side === "BUY" ? this.asks : this.bids;
    let remaining = quantity;
    while (remaining > 0n) {
      const oppPrices = side === "BUY" ? this.sortedAskPrices() : this.sortedBidPrices();
      if (oppPrices.length === 0) break;
      const bestP = oppPrices[0];
      if (!this.crosses(side, price, bestP, isMarket)) break;
      const queue = oppMap.get(bestP);
      while (remaining > 0n && queue.length > 0) {
        const resting = queue[0];
        const fill = remaining < resting.quantity ? remaining : resting.quantity;
        trades.push({
          restingOrderId: resting.orderId,
          incomingOrderId: orderId,
          price: resting.price,
          quantity: fill,
          aggressorSide: side,
        });
        resting.quantity -= fill;
        remaining -= fill;
        if (resting.quantity === 0n) {
          queue.shift();
          this.index.delete(String(resting.orderId));
        }
      }
      if (queue.length === 0) oppMap.delete(bestP);
    }
    return remaining;
  }

  submitAdd({
    orderId = null,
    side = "BUY",
    orderType = "LIMIT",
    timeInForce = "GTC",
    price = 100n,
    quantity = 1n,
    postOnly = false,
  }) {
    const oid = orderId !== null ? toBigInt(orderId, this.nextId) : this.nextId;
    if (oid >= this.nextId) this.nextId = oid + 1n;
    const p = orderType === "MARKET" ? 0n : toBigInt(price, 0n);
    const q = toBigInt(quantity, 0n);
    const tif = orderType === "MARKET" ? "IOC" : timeInForce;

    const event = {
      kind: "add",
      orderId: String(oid),
      side,
      orderType,
      timeInForce: tif,
      price: String(p),
      quantity: String(q),
      postOnly: Boolean(postOnly),
    };

    if (q <= 0n) return this.recordFrame(event, false, "invalid_quantity", []);
    if (orderType !== "MARKET" && p <= 0n) return this.recordFrame(event, false, "invalid_price", []);
    if (this.index.has(String(oid))) return this.recordFrame(event, false, "duplicate_order_id", []);

    const isMarket = orderType === "MARKET";
    const avail = this.availableCrossingQty(side, p, isMarket, q);

    if (postOnly && avail > 0n) {
      return this.recordFrame(event, false, "would_take_liquidity", []);
    }
    if (tif === "FOK" && avail < q) {
      return this.recordFrame(event, false, "insufficient_liquidity", []);
    }

    const trades = [];
    const remaining = this.matchIncoming(oid, side, p, q, isMarket, trades);
    if (remaining > 0n && !isMarket && tif === "GTC") {
      this.addResting(oid, side, p, remaining);
    }
    return this.recordFrame(event, true, "none", trades);
  }

  submitCancel(orderId) {
    const key = String(orderId);
    const event = { kind: "cancel", orderId: key };
    if (!this.index.has(key)) {
      return this.recordFrame(event, false, "unknown_order_id", []);
    }
    this.removeResting(key);
    return this.recordFrame(event, true, "none", []);
  }

  submitModify(orderId, newPrice, newQuantity) {
    const key = String(orderId);
    const p = toBigInt(newPrice, 0n);
    const q = toBigInt(newQuantity, 0n);
    const event = {
      kind: "modify",
      orderId: key,
      price: String(p),
      quantity: String(q),
    };
    const loc = this.index.get(key);
    if (!loc) return this.recordFrame(event, false, "unknown_order_id", []);
    if (p <= 0n) return this.recordFrame(event, false, "invalid_price", []);
    if (q <= 0n) return this.recordFrame(event, false, "invalid_quantity", []);

    const side = loc.side;
    this.removeResting(key);
    const trades = [];
    const remaining = this.matchIncoming(toBigInt(key), side, p, q, false, trades);
    if (remaining > 0n) {
      this.addResting(toBigInt(key), side, p, remaining);
    }
    return this.recordFrame(event, true, "none", trades);
  }

  seedBalancedBook() {
    this.reset();
    this.submitAdd({ side: "BUY", price: 100, quantity: 3 });
    this.submitAdd({ side: "BUY", price: 100, quantity: 2 });
    this.submitAdd({ side: "BUY", price: 99, quantity: 4 });
    this.submitAdd({ side: "BUY", price: 98, quantity: 3 });
    this.submitAdd({ side: "SELL", price: 101, quantity: 3 });
    this.submitAdd({ side: "SELL", price: 101, quantity: 2 });
    this.submitAdd({ side: "SELL", price: 102, quantity: 4 });
    this.submitAdd({ side: "SELL", price: 103, quantity: 3 });
  }
}

/* ---------- Structural Memory Model for the 3 C++17 Backends ---------- */

export const LADDER_MIN_PRICE = 96;
export const LADDER_MAX_PRICE = 105;
export const POOL_CAPACITY = 12;

export class BackendMemoryModel {
  constructor() {
    this.reset();
  }

  reset() {
    this.nextOrderId = 1;
    // Baseline heap tracking
    this.baselineAllocs = 0;
    this.baselineFrees = 0;
    this.baselineHeapNodes = []; // { addr, orderId, side, price, qty, live }
    this.nextHeapAddr = 0x1040;

    // PooledOrderBook flat slab: slots_[1..POOL_CAPACITY], kInvalidSlot = 0
    this.slots = Array.from({ length: POOL_CAPACITY + 1 }, (_, i) => ({
      slot: i,
      orderId: 0,
      side: null,
      price: 0,
      qty: 0,
      prev: 0,
      next: 0,
      freeNext: i > 0 && i < POOL_CAPACITY ? i + 1 : 0,
      live: false,
    }));
    this.freeHead = 1;
    this.pooledAllocs = 1; // one reserve_orders(capacity) vector allocation
    this.pooledReuses = 0;

    // Shared logical price levels (identical across all 3 backends)
    this.levels = new Map(); // `${side}:${price}` -> { side, price, slots: [slotIdx...] }
    this.orderToSlot = new Map(); // orderId -> slotIdx

    // Ladder bitsets over [LADDER_MIN_PRICE..LADDER_MAX_PRICE]
    this.bidMask = 0;
    this.askMask = 0;

    this.lastOp = "Reserved 12-slot slab";
    this.lastSlot = 0;
    this.lastFreedSlot = 0;
    this.lastLookupPrice = 0;
    this.lastLookupSide = null;
  }

  bitFor(price) {
    return price >= LADDER_MIN_PRICE && price <= LADDER_MAX_PRICE ? price - LADDER_MIN_PRICE : -1;
  }

  recomputeBitsets() {
    let bm = 0;
    let am = 0;
    for (const lvl of this.levels.values()) {
      if (lvl.slots.length === 0) continue;
      const bit = this.bitFor(lvl.price);
      if (bit < 0) continue;
      if (lvl.side === "BUY") bm |= 1 << bit;
      else am |= 1 << bit;
    }
    this.bidMask = bm;
    this.askMask = am;
  }

  liveCount() {
    return this.orderToSlot.size;
  }

  bestBid() {
    for (let p = LADDER_MAX_PRICE; p >= LADDER_MIN_PRICE; p -= 1) {
      if (this.bidMask & (1 << (p - LADDER_MIN_PRICE))) return p;
    }
    return null;
  }

  bestAsk() {
    for (let p = LADDER_MIN_PRICE; p <= LADDER_MAX_PRICE; p += 1) {
      if (this.askMask & (1 << (p - LADDER_MIN_PRICE))) return p;
    }
    return null;
  }

  allocSlot(orderId, side, price, qty) {
    if (this.freeHead === 0) return 0;
    const idx = this.freeHead;
    const slot = this.slots[idx];
    this.freeHead = slot.freeNext;
    if (slot.orderId > 0) this.pooledReuses += 1;
    slot.orderId = orderId;
    slot.side = side;
    slot.price = price;
    slot.qty = qty;
    slot.prev = 0;
    slot.next = 0;
    slot.freeNext = 0;
    slot.live = true;
    return idx;
  }

  releaseSlot(idx) {
    const slot = this.slots[idx];
    if (!slot || !slot.live) return;
    slot.live = false;
    slot.prev = 0;
    slot.next = 0;
    slot.freeNext = this.freeHead;
    this.freeHead = idx;
    this.lastFreedSlot = idx;
  }

  addOrder(side, price, qty) {
    if (this.freeHead === 0) {
      this.lastOp = "Slab full (12/12) -> capacity_exceeded";
      return false;
    }
    const orderId = this.nextOrderId++;
    const idx = this.allocSlot(orderId, side, price, qty);
    const key = `${side}:${price}`;
    let lvl = this.levels.get(key);
    if (!lvl) {
      lvl = { side, price, slots: [] };
      this.levels.set(key, lvl);
    }
    if (lvl.slots.length > 0) {
      const tail = lvl.slots[lvl.slots.length - 1];
      this.slots[tail].next = idx;
      this.slots[idx].prev = tail;
    }
    lvl.slots.push(idx);
    this.orderToSlot.set(orderId, idx);

    // Baseline allocates a fresh scattered heap node per order
    this.baselineAllocs += 1;
    const stride = 0x38 + ((orderId * 0x28) % 0x90);
    this.nextHeapAddr += stride;
    this.baselineHeapNodes.push({
      addr: `0x${this.nextHeapAddr.toString(16)}`,
      orderId,
      side,
      price,
      qty,
      live: true,
    });
    if (this.baselineHeapNodes.length > 14) {
      const deadIdx = this.baselineHeapNodes.findIndex((n) => !n.live);
      if (deadIdx >= 0) this.baselineHeapNodes.splice(deadIdx, 1);
    }

    this.recomputeBitsets();
    this.lastSlot = idx;
    this.lastFreedSlot = 0;
    this.lastLookupPrice = price;
    this.lastLookupSide = side;
    this.lastOp = `ADD #${orderId} ${side} ${qty}@${price} -> slot[${idx}]`;
    return orderId;
  }

  cancelOrder(orderId) {
    const idx = this.orderToSlot.get(orderId);
    if (!idx) return false;
    const slot = this.slots[idx];
    const key = `${slot.side}:${slot.price}`;
    const lvl = this.levels.get(key);
    if (lvl) {
      const prev = slot.prev;
      const next = slot.next;
      if (prev) this.slots[prev].next = next;
      if (next) this.slots[next].prev = prev;
      lvl.slots = lvl.slots.filter((s) => s !== idx);
      if (lvl.slots.length === 0) this.levels.delete(key);
    }
    this.orderToSlot.delete(orderId);
    this.releaseSlot(idx);

    this.baselineFrees += 1;
    const hNode = this.baselineHeapNodes.find((n) => n.orderId === orderId && n.live);
    if (hNode) hNode.live = false;

    this.recomputeBitsets();
    this.lastSlot = 0;
    this.lastLookupPrice = slot.price;
    this.lastLookupSide = slot.side;
    this.lastOp = `CANCEL #${orderId} -> push slot[${idx}] to free_head_`;
    return true;
  }

  cancelFrontBid() {
    const best = this.bestBid();
    if (best === null) return false;
    const lvl = this.levels.get(`BUY:${best}`);
    if (!lvl || lvl.slots.length === 0) return false;
    const oid = this.slots[lvl.slots[0]].orderId;
    return this.cancelOrder(oid);
  }

  modifyFrontBid() {
    const best = this.bestBid();
    if (best === null) return false;
    const lvl = this.levels.get(`BUY:${best}`);
    if (!lvl || lvl.slots.length === 0) return false;
    const frontSlot = this.slots[lvl.slots[0]];
    const oid = frontSlot.orderId;
    const qty = frontSlot.qty;
    this.cancelOrder(oid);
    // Re-add at tail of same price level (cancel-replace!)
    const idx = this.allocSlot(oid, "BUY", best, qty);
    let targetLvl = this.levels.get(`BUY:${best}`);
    if (!targetLvl) {
      targetLvl = { side: "BUY", price: best, slots: [] };
      this.levels.set(`BUY:${best}`, targetLvl);
    }
    if (targetLvl.slots.length > 0) {
      const tail = targetLvl.slots[targetLvl.slots.length - 1];
      this.slots[tail].next = idx;
      this.slots[idx].prev = tail;
    }
    targetLvl.slots.push(idx);
    this.orderToSlot.set(oid, idx);
    this.baselineAllocs += 1;
    this.nextHeapAddr += 0x48;
    this.baselineHeapNodes.push({
      addr: `0x${this.nextHeapAddr.toString(16)}`,
      orderId: oid,
      side: "BUY",
      price: best,
      qty,
      live: true,
    });
    this.recomputeBitsets();
    this.lastSlot = idx;
    this.lastLookupPrice = best;
    this.lastLookupSide = "BUY";
    this.lastOp = `MODIFY #${oid} @${best} -> unlink & reuse slot[${idx}] at tail`;
    return true;
  }

  seedDefault() {
    this.reset();
    this.addOrder("BUY", 100, 3);
    this.addOrder("BUY", 100, 2);
    this.addOrder("BUY", 99, 4);
    this.addOrder("BUY", 98, 2);
    this.addOrder("SELL", 101, 3);
    this.addOrder("SELL", 102, 2);
    this.addOrder("SELL", 103, 3);
    this.lastOp = "7 resting orders across 6 price levels";
  }
}
