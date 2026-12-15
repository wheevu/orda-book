import {
  buildScenario,
  cumulativeDepth,
  depthByEvent,
  depthProfile,
  groupOrders,
  integerText,
  priceOrder,
  priceScale,
  stepLinePath,
} from "./trace.mjs";
import {
  attachOrbitDrag,
  createIsoCamera,
  draftingChrome,
  easeInOutCubic,
  easeOutCubic,
  htmlEl,
  isoBox3D,
  lerp,
  ordaAudio,
  prefersReducedMotion,
  svgEl,
} from "./viz-3d.mjs";
import {
  BackendMemoryModel,
  LADDER_MAX_PRICE,
  LADDER_MIN_PRICE,
  LiveOrderBook,
  POOL_CAPACITY,
} from "./matcher.mjs";

/* ---------- Palette Tokens (Paper Light) ---------- */

const COLORS = {
  bid: {
    top: "#3A7460",
    left: "#2E5E4E",
    right: "#244B3E",
    stroke: "#1D3B31",
    text: "#FCFCFB",
  },
  bidFront: {
    top: "#468972",
    left: "#316856",
    right: "#265344",
    stroke: "#1B3B30",
    text: "#FFFFFF",
  },
  bidSelected: {
    top: "#D89A4B",
    left: "#B47B38",
    right: "#8F5E26",
    stroke: "#5E3C14",
    text: "#FFFFFF",
  },
  ask: {
    top: "#626C78",
    left: "#4A525C",
    right: "#3B424A",
    stroke: "#2B3037",
    text: "#FCFCFB",
  },
  askFront: {
    top: "#707B89",
    left: "#535C68",
    right: "#414953",
    stroke: "#2A2F36",
    text: "#FFFFFF",
  },
  refused: {
    top: "#A95F48",
    left: "#8A4B38",
    right: "#6F3B2B",
    stroke: "#522A1E",
    text: "#FFFFFF",
  },
  plinth: {
    top: "#F8F7F4",
    left: "#EAE8E2",
    right: "#DFDDD6",
    stroke: "#CFD4DA",
  },
  spine: {
    top: "#FFFFFF",
    left: "#ECEEEB",
    right: "#E1E4E8",
    stroke: "#C3C9D0",
  },
  slabEmpty: {
    top: "#F3F2EE",
    left: "#E7E5DF",
    right: "#DDDAD2",
    stroke: "#C6CCD2",
  },
  slabFreed: {
    top: "#F7EFE2",
    left: "#EAD9BE",
    right: "#DFC8A4",
    stroke: "#C49758",
  },
  tombstone: {
    top: "#EFEFEF",
    left: "#E2E4E6",
    right: "#D6D8DC",
    stroke: "#BFC5CC",
  },
  bitOff: {
    top: "#F2F3F5",
    left: "#E4E6EA",
    right: "#D7DBE0",
    stroke: "#C4CAD1",
  },
  bitBid: {
    top: "#468972",
    left: "#2E5E4E",
    right: "#23493C",
    stroke: "#1B3B30",
  },
  bitAsk: {
    top: "#6C7785",
    left: "#4A525C",
    right: "#394049",
    stroke: "#272C33",
  },
};

const TRACE_PATHS = {
  default: "./data/price-time-priority.json",
  "queue-position": "./data/queue-position.json",
  rejections: "./data/rejections.json",
};

const STAGE_W = 920;
const STAGE_H = 436;
const PLAY_INTERVAL_MS = 1350;

/* ---------- State ---------- */

const liveBook = new LiveOrderBook();
liveBook.seedBalancedBook();

const backendModel = new BackendMemoryModel();
backendModel.seedDefault();

const state = {
  plate: "replay", // "replay" | "live" | "backends"
  view: "3d", // "3d" | "2d"
  traceKey: "default",
  traceCache: new Map(),
  replayFrames: [],
  replayStep: 0,
  playing: false,
  playTimer: null,
  liveApiAvailable: false,
  paramsOpen: false,

  // Live Matcher
  liveSide: "BUY",
  selectedOrderId: null,
  flowRunning: false,
  flowTimer: null,

  // Backends
  backendKind: "pooled", // "baseline" | "pooled" | "ladder"

  // Interaction & FX
  hoveredBlock: null,
  blockMeta: new Map(), // key -> metadata for zero-rebuild HUD
  fxRaf: null,
  lastFxSpec: null,
};

const bookCam = createIsoCamera({
  cx: STAGE_W * 0.5,
  cy: STAGE_H * 0.53,
  yaw: 0.72,
  pitch: 0.54,
  scale: 1.0,
});

const backendCam = createIsoCamera({
  cx: STAGE_W * 0.5,
  cy: STAGE_H * 0.55,
  yaw: 0.52,
  pitch: 0.56,
  scale: 1.0,
});

function activeCam() {
  return state.plate === "backends" ? backendCam : bookCam;
}

/* ---------- DOM References ---------- */

const dom = {};

function bindDom() {
  const ids = [
    "provenance-badge",
    "sound-toggle",
    "page-title",
    "hero-deck",
    "toolbar-replay",
    "toolbar-live",
    "toolbar-backends",
    "toggle-params-btn",
    "parameter-panel",
    "param-buy1-size",
    "param-buy2-size",
    "param-buy2-price",
    "param-sell-price",
    "param-sell-size",
    "param-sell-type",
    "param-modify",
    "view-switch",
    "reset-cam-btn",
    "telemetry-pills",
    "best-prices",
    "iso-stage",
    "viz-scene",
    "viz-fx",
    "viz-hud",
    "ladder-stage",
    "ladder-wrap",
    "depth-chart",
    "price-ladder",
    "bid-axis",
    "ask-axis",
    "order-action-bar",
    "order-action-summary",
    "act-resend",
    "act-price-up",
    "act-price-down",
    "act-cancel",
    "act-dismiss",
    "dock-replay",
    "tape-bar",
    "event-list",
    "previous-button",
    "play-button",
    "next-button",
    "step-slider",
    "step-number",
    "dock-live",
    "live-type",
    "live-price-wrap",
    "live-price",
    "live-qty",
    "live-submit",
    "flow-toggle-btn",
    "dock-backends",
    "bk-add-bid",
    "bk-add-ask",
    "bk-cancel-front",
    "bk-modify-front",
    "bk-reset",
    "bk-op-log",
    "readout-grid",
    "selected-title",
    "event-summary",
    "event-explanation",
    "prediction",
    "prediction-text",
    "trades-title",
    "empty-trades",
    "trade-list",
    "history-panel",
    "depth-history-chart",
    "load-error",
  ];
  for (const id of ids) {
    dom[id] = document.getElementById(id);
  }
}

/* ---------- Frame Helpers & Copy ---------- */

function currentFrames() {
  return state.plate === "live" ? liveBook.frames : state.replayFrames;
}

function currentStep() {
  return state.plate === "live" ? Math.max(0, liveBook.frames.length - 1) : state.replayStep;
}

function currentFrame() {
  const frames = currentFrames();
  if (!frames.length) return null;
  return frames[Math.min(currentStep(), frames.length - 1)];
}

function previousFrame() {
  const frames = currentFrames();
  const idx = currentStep();
  if (idx <= 0 || !frames.length) return null;
  return frames[idx - 1];
}

function bestBidPrice(frame) {
  if (!frame || !frame.bids.length) return null;
  return [...groupOrders(frame.bids).keys()].sort(priceOrder(true))[0];
}

function bestAskPrice(frame) {
  if (!frame || !frame.asks.length) return null;
  return [...groupOrders(frame.asks).keys()].sort(priceOrder(false))[0];
}

function sumQty(orders) {
  let total = 0n;
  for (const o of orders) total += integerText(o.quantity, "qty");
  return total;
}

function shortEventLabel(frame) {
  if (!frame.event) return "Start";
  const ev = frame.event;
  if (ev.kind === "cancel") return `CXL #${ev.orderId}`;
  if (ev.kind === "modify") return `MOD #${ev.orderId} @${ev.price}`;
  const side = ev.side === "BUY" ? "BUY" : "SELL";
  if (ev.orderType === "MARKET") return `${side} MKT ×${ev.quantity}`;
  const tag = ev.postOnly ? " PO" : ev.timeInForce && ev.timeInForce !== "GTC" ? ` ${ev.timeInForce}` : "";
  return `${side} ${ev.quantity}@${ev.price}${tag}`;
}

function describeEvent(frame) {
  if (!frame || !frame.event) {
    return {
      title: "Starting position",
      summary: "Empty book. Step forward to watch orders queue and match.",
      detail: "Better prices execute first; equal prices execute strictly oldest first (FIFO).",
    };
  }
  const ev = frame.event;
  if (!frame.accepted) {
    const reasonMap = {
      duplicate_order_id: `Order #${ev.orderId} already rests in the book. Duplicate IDs are rejected without touching existing queues.`,
      would_take_liquidity: `Post-Only order #${ev.orderId} would cross the touch at ${ev.price}, so it bounces off the spread without resting or filling.`,
      insufficient_liquidity: `Fill-or-Kill order #${ev.orderId} asked for ${ev.quantity} at ${ev.price}, which exceeds available crossing depth, so zero shares execute.`,
      unknown_order_id: `Order #${ev.orderId} is no longer resting.`,
      invalid_price: "Price must be a positive integer.",
      invalid_quantity: "Quantity must be a positive integer.",
    };
    return {
      title: `Refused · ${frame.error}`,
      summary: `${shortEventLabel(frame)} rejected (${frame.error.replaceAll("_", " ")}).`,
      detail: reasonMap[frame.error] || "The book state remains unchanged.",
    };
  }

  if (ev.kind === "cancel") {
    return {
      title: `Cancel · #${ev.orderId}`,
      summary: `Order #${ev.orderId} unlinked from its price level.`,
      detail: "Removing an order preserves FIFO order for every block remaining behind it.",
    };
  }

  if (ev.kind === "modify") {
    const fills = frame.trades.length;
    return {
      title: `Modify · Cancel-Replace #${ev.orderId}`,
      summary: `Order #${ev.orderId} re-sent as ${ev.quantity} @ ${ev.price}${fills ? ` (${fills} fill${fills > 1 ? "s" : ""})` : ""}.`,
      detail: "A modify unlinks the original order first, matches any crossing size, and appends any remainder to the back of the queue.",
    };
  }

  const sideWord = ev.side === "BUY" ? "Buy" : "Sell";
  if (frame.trades.length > 0) {
    const filled = frame.trades.reduce((acc, t) => acc + integerText(t.quantity, "trade qty"), 0n);
    const total = integerText(ev.quantity, "order qty");
    const leftover = total - filled;
    const leftoverNote =
      leftover > 0n
        ? ev.orderType === "MARKET" || ev.timeInForce === "IOC"
          ? ` Unfilled ${leftover} cancelled immediately.`
          : ` Remaining ${leftover} rests at ${ev.price}.`
        : " Incoming order completely filled.";
    return {
      title: `Match · ${frame.trades.length} fill${frame.trades.length > 1 ? "s" : ""}`,
      summary: `${sideWord} #${ev.orderId} filled ${filled} of ${total} across the spread.`,
      detail: `Resting liquidity consumed from best price and front of queue first.${leftoverNote}`,
    };
  }

  return {
    title: `Resting · ${sideWord} #${ev.orderId}`,
    summary: `${sideWord} #${ev.orderId} rests ${ev.quantity} at ${ev.price}.`,
    detail: "Does not cross the opposite touch, so it joins the tail of its price queue.",
  };
}

function nextPrediction(frames, step) {
  if (step + 1 >= frames.length) return "";
  const next = frames[step + 1];
  if (!next || !next.event) return "";
  const ev = next.event;
  if (!next.accepted) {
    return `Next step sends ${shortEventLabel(next)} -> watch it bounce (${next.error.replaceAll("_", " ")}).`;
  }
  if (ev.kind === "modify") {
    return `Next step re-sends #${ev.orderId} -> watch it leap over the queue to the back.`;
  }
  if (next.trades.length > 0) {
    const first = next.trades[0];
    return `Next step crosses the spread -> resting #${first.restingOrderId} at ${first.price} is first in line.`;
  }
  return `Next step adds ${shortEventLabel(next)} to the book.`;
}

/* ---------- 3D Isometric Order Book Renderer (Plates 01 & 02) ---------- */

function computeActivePrices(frames, currentF) {
  const set = new Set();
  if (state.plate === "replay") {
    const { priceLevels } = priceScale(frames);
    for (const p of priceLevels) set.add(p);
  } else {
    for (const o of [...currentF.bids, ...currentF.asks]) set.add(o.price);
    if (currentF.event && currentF.event.price && currentF.event.price !== "0") {
      set.add(currentF.event.price);
    }
    if (set.size === 0) {
      ["102", "101", "100", "99"].forEach((p) => set.add(p));
    }
  }
  const sorted = [...set].sort(priceOrder(true));
  if (sorted.length > 8) return sorted.slice(0, 8);
  return sorted;
}

function buildOrderBookScene(frame, prevFrame, frames, opts = {}) {
  const gScene = dom["viz-scene"];
  const gFx = dom["viz-fx"];
  const gHud = dom["viz-hud"];

  gScene.replaceChildren();
  if (!opts.keepFx) {
    stopFx();
    gFx.replaceChildren();
  }
  gHud.replaceChildren();
  state.blockMeta.clear();

  const cam = bookCam;
  const proj = cam.proj;

  // Drafting corners + orbit hint
  gScene.append(
    draftingChrome(
      STAGE_W,
      STAGE_H,
      state.plate === "live"
        ? "DRAG TO ORBIT · CLICK BLOCK OR PRICE · DBL-CLICK RESET"
        : "DRAG TO ORBIT · HOVER BLOCKS · DBL-CLICK RESET",
      "bottom",
    ),
  );

  if (!frame) return;

  const prices = computeActivePrices(frames, frame);
  const bidGroups = groupOrders(frame.bids);
  const askGroups = groupOrders(frame.asks);
  const bidCum = cumulativeDepth(frame.bids, true);
  const askCum = cumulativeDepth(frame.asks, false);

  let maxQty = 4;
  for (const o of [...frame.bids, ...frame.asks]) {
    const q = Number(o.quantity);
    if (q > maxQty) maxQty = q;
  }
  let maxCum = 6;
  for (const v of [...bidCum.values(), ...askCum.values()]) {
    const n = Number(v);
    if (n > maxCum) maxCum = n;
  }

  const rowCount = Math.max(4, prices.length);
  const rowStep = Math.min(54, 290 / Math.max(1, rowCount - 0.2));
  const yStart = -((prices.length - 1) * rowStep) / 2;

  const spineHalfX = 24;
  const queueSpanX = 210;
  const plinthHalfX = spineHalfX + queueSpanX + 26;
  const plinthHalfY = Math.max(115, (prices.length * rowStep) / 2 + 26);

  // 1. Architectural Base Plinth
  gScene.append(
    isoBox3D(proj, -plinthHalfX, -plinthHalfY, plinthHalfX, plinthHalfY, -14, 0, COLORS.plinth, {
      strokeWidth: 1.1,
      specular: false,
    }),
  );

  // Subtle floor grid ticks & zone floor inlays
  const bidFloor0 = proj(-plinthHalfX + 12, -plinthHalfY + 12, 0.2);
  const bidFloor1 = proj(-spineHalfX - 4, -plinthHalfY + 12, 0.2);
  const bidFloor2 = proj(-spineHalfX - 4, plinthHalfY - 12, 0.2);
  const bidFloor3 = proj(-plinthHalfX + 12, plinthHalfY - 12, 0.2);
  gScene.append(
    svgEl("polygon", {
      points: [bidFloor0, bidFloor1, bidFloor2, bidFloor3].map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" "),
      fill: "rgba(46, 94, 78, 0.045)",
      stroke: "rgba(46, 94, 78, 0.14)",
      "stroke-width": 0.8,
      "pointer-events": "none",
    }),
  );

  const askFloor0 = proj(spineHalfX + 4, -plinthHalfY + 12, 0.2);
  const askFloor1 = proj(plinthHalfX - 12, -plinthHalfY + 12, 0.2);
  const askFloor2 = proj(plinthHalfX - 12, plinthHalfY - 12, 0.2);
  const askFloor3 = proj(spineHalfX + 4, plinthHalfY - 12, 0.2);
  gScene.append(
    svgEl("polygon", {
      points: [askFloor0, askFloor1, askFloor2, askFloor3].map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" "),
      fill: "rgba(74, 82, 92, 0.045)",
      stroke: "rgba(74, 82, 92, 0.14)",
      "stroke-width": 0.8,
      "pointer-events": "none",
    }),
  );

  // Side orientation floor labels (cleanly positioned outside block silhouettes)
  const bidLbl = proj(-plinthHalfX * 0.56, plinthHalfY + 20, 0);
  const askLbl = proj(plinthHalfX * 0.56, plinthHalfY + 20, 0);
  const touchLbl = proj(0, plinthHalfY + 20, 0);
  gScene.append(
    svgEl(
      "text",
      {
        x: bidLbl.x.toFixed(1),
        y: bidLbl.y.toFixed(1),
        "text-anchor": "middle",
        fill: "#2E5E4E",
        "font-family": "IBM Plex Mono, monospace",
        "font-size": "9.5",
        "font-weight": "600",
        "letter-spacing": "0.08em",
        "pointer-events": "none",
      },
      ["BIDS · FIFO ->"],
    ),
    svgEl(
      "text",
      {
        x: askLbl.x.toFixed(1),
        y: askLbl.y.toFixed(1),
        "text-anchor": "middle",
        fill: "#4A525C",
        "font-family": "IBM Plex Mono, monospace",
        "font-size": "9.5",
        "font-weight": "600",
        "letter-spacing": "0.08em",
        "pointer-events": "none",
      },
      ["<- FIFO · ASKS"],
    ),
    svgEl(
      "text",
      {
        x: touchLbl.x.toFixed(1),
        y: (touchLbl.y + 13).toFixed(1),
        "text-anchor": "middle",
        fill: "#69727D",
        "font-family": "IBM Plex Mono, monospace",
        "font-size": "8.8",
        "font-weight": "500",
        "letter-spacing": "0.08em",
        "pointer-events": "none",
      },
      ["PRICE SPINE"],
    ),
  );

  // Central machined Price Spine rail
  gScene.append(
    isoBox3D(proj, -spineHalfX, -plinthHalfY + 8, spineHalfX, plinthHalfY - 8, 0, 5.5, COLORS.spine, {
      strokeWidth: 1,
      specular: true,
    }),
  );

  // Compute best bid / best ask for spread accent
  const bBid = bestBidPrice(frame);
  const bAsk = bestAskPrice(frame);
  const priceYMap = new Map();
  prices.forEach((p, idx) => {
    priceYMap.set(p, yStart + idx * rowStep);
  });

  // Lane guide lines across the plinth
  for (const p of prices) {
    const py = priceYMap.get(p);
    const l0 = proj(-plinthHalfX + 16, py, 0.4);
    const l1 = proj(-spineHalfX - 2, py, 0.4);
    const r0 = proj(spineHalfX + 2, py, 0.4);
    const r1 = proj(plinthHalfX - 16, py, 0.4);
    const isBestBid = p === bBid;
    const isBestAsk = p === bAsk;
    gScene.append(
      svgEl("line", {
        x1: l0.x.toFixed(1),
        y1: l0.y.toFixed(1),
        x2: l1.x.toFixed(1),
        y2: l1.y.toFixed(1),
        stroke: isBestBid ? "rgba(46, 94, 78, 0.42)" : "rgba(19, 22, 25, 0.09)",
        "stroke-width": isBestBid ? 1.5 : 0.9,
        "stroke-dasharray": isBestBid ? null : "3 3",
        "pointer-events": "none",
      }),
      svgEl("line", {
        x1: r0.x.toFixed(1),
        y1: r0.y.toFixed(1),
        x2: r1.x.toFixed(1),
        y2: r1.y.toFixed(1),
        stroke: isBestAsk ? "rgba(74, 82, 92, 0.42)" : "rgba(19, 22, 25, 0.09)",
        "stroke-width": isBestAsk ? 1.5 : 0.9,
        "stroke-dasharray": isBestAsk ? null : "3 3",
        "pointer-events": "none",
      }),
    );
  }

  // Spread ribbon if both sides exist
  if (bBid && bAsk && priceYMap.has(bBid) && priceYMap.has(bAsk)) {
    const yMid = (priceYMap.get(bBid) + priceYMap.get(bAsk)) / 2;
    const s0 = proj(-spineHalfX - 14, yMid, 6.2);
    const s1 = proj(spineHalfX + 14, yMid, 6.2);
    gScene.append(
      svgEl("line", {
        x1: s0.x.toFixed(1),
        y1: s0.y.toFixed(1),
        x2: s1.x.toFixed(1),
        y2: s1.y.toFixed(1),
        stroke: "#B47B38",
        "stroke-width": 1.6,
        "stroke-dasharray": "4 3",
        "pointer-events": "none",
      }),
    );
  }

  // Collect depth-sorted 3D drawables (terraces + price ticks + order blocks)
  const drawables = [];

  // Translucent 3D Cumulative Depth Terraces at outer edges
  prices.forEach((p) => {
    const py = priceYMap.get(p);
    const halfH = rowStep * 0.36;
    const bc = bidCum.get(p);
    if (bc && bc > 0n) {
      const h = 10 + (Number(bc) / maxCum) * 46;
      const x0 = -plinthHalfX + 14;
      const x1 = -plinthHalfX + 34;
      drawables.push({
        depth: cam.depth((x0 + x1) / 2, py, h * 0.5),
        render: () =>
          isoBox3D(
            proj,
            x0,
            py - halfH,
            x1,
            py + halfH,
            0.4,
            h,
            { top: "#3A7460", left: "#2E5E4E", right: "#244B3E", stroke: "rgba(46,94,78,0.45)" },
            { fillOpacity: 0.24, strokeWidth: 0.85, specular: false },
          ),
      });
    }
    const ac = askCum.get(p);
    if (ac && ac > 0n) {
      const h = 10 + (Number(ac) / maxCum) * 46;
      const x0 = plinthHalfX - 34;
      const x1 = plinthHalfX - 14;
      drawables.push({
        depth: cam.depth((x0 + x1) / 2, py, h * 0.5),
        render: () =>
          isoBox3D(
            proj,
            x0,
            py - halfH,
            x1,
            py + halfH,
            0.4,
            h,
            { top: "#626C78", left: "#4A525C", right: "#3B424A", stroke: "rgba(74,82,92,0.42)" },
            { fillOpacity: 0.24, strokeWidth: 0.85, specular: false },
          ),
      });
    }
  });

  // Price Spine Ticks (clickable in Live Matcher to pick price)
  prices.forEach((p) => {
    const py = priceYMap.get(p);
    const isTouch = p === bBid || p === bAsk;
    const center = proj(0, py, 6.4);
    drawables.push({
      depth: cam.depth(0, py, 6.4) + 1.2,
      render: () => {
        const g = svgEl("g", {
          class: "iso-price-tick",
          "data-price": p,
        });
        g.append(
          svgEl("rect", {
            x: (center.x - 19).toFixed(1),
            y: (center.y - 9).toFixed(1),
            width: 38,
            height: 17,
            rx: 4,
            fill: p === bBid ? "#2E5E4E" : p === bAsk ? "#4A525C" : "#FFFFFF",
            stroke: isTouch ? "transparent" : "#CFD5DC",
            "stroke-width": 1,
          }),
          svgEl(
            "text",
            {
              x: center.x.toFixed(1),
              y: (center.y + 3).toFixed(1),
              "text-anchor": "middle",
              fill: isTouch ? "#FFFFFF" : "#1F262E",
              "font-family": "IBM Plex Mono, monospace",
              "font-size": "9.5",
              "font-weight": "600",
              "pointer-events": "none",
            },
            [p],
          ),
        );
        return g;
      },
    });
  });

  // Track resting block coordinates for FX choreography
  const blockCoords = new Map();
  const blockW = 36;
  const blockGap = 8;
  const blockDepthY = Math.min(26, rowStep * 0.58);

  const addSideBlocks = (side, groups, cumMap) => {
    const dir = side === "BUY" ? -1 : 1;
    for (const [price, group] of groups.entries()) {
      const py = priceYMap.get(price);
      if (py === undefined) continue;
      group.orders.forEach((order, idx) => {
        const rank = idx + 1;
        const innerDist = spineHalfX + 14 + idx * (blockW + blockGap);
        const outerDist = innerDist + blockW;
        const x0 = dir < 0 ? -outerDist : innerDist;
        const x1 = dir < 0 ? -innerDist : outerDist;
        const qtyNum = Number(order.quantity);
        const h = 18 + Math.min(72, (qtyNum / maxQty) * 58);

        const isSelected = state.plate === "live" && state.selectedOrderId === order.orderId;
        const palette = isSelected
          ? COLORS.bidSelected
          : side === "BUY"
            ? rank === 1
              ? COLORS.bidFront
              : COLORS.bid
            : rank === 1
              ? COLORS.askFront
              : COLORS.ask;

        const key = `${side}:${order.orderId}`;
        const cx3 = (x0 + x1) / 2;
        const topCenter = proj(cx3, py, h);
        blockCoords.set(order.orderId, { x0, x1, cx: cx3, cy: py, h, side, price, rank });

        state.blockMeta.set(key, {
          key,
          orderId: order.orderId,
          side,
          price,
          quantity: order.quantity,
          rank,
          queueLen: group.orders.length,
          cumDepth: String(cumMap.get(price) ?? order.quantity),
          screenX: topCenter.x,
          screenY: topCenter.y,
        });

        drawables.push({
          depth: cam.depth(cx3, py, h * 0.5),
          render: () => {
            const g = isoBox3D(proj, x0, py - blockDepthY / 2, x1, py + blockDepthY / 2, 0.5, h, palette, {
              className: "iso-order-block",
              strokeWidth: isSelected ? 1.8 : 1.05,
            });
            g.setAttribute("data-block-key", key);
            g.setAttribute("data-order-id", order.orderId);

            // Top face architectural stamp (#id and qty)
            g.append(
              svgEl(
                "text",
                {
                  x: topCenter.x.toFixed(1),
                  y: (topCenter.y - 1).toFixed(1),
                  "text-anchor": "middle",
                  fill: palette.text,
                  class: "viz-iso-label",
                  "pointer-events": "none",
                },
                [`#${order.orderId}`],
              ),
              svgEl(
                "text",
                {
                  x: topCenter.x.toFixed(1),
                  y: (topCenter.y + 8.5).toFixed(1),
                  "text-anchor": "middle",
                  fill: palette.text,
                  "fill-opacity": 0.85,
                  "font-family": "IBM Plex Mono, monospace",
                  "font-size": "8",
                  "pointer-events": "none",
                },
                [`×${order.quantity}`],
              ),
            );

            // Front-of-queue rank crown pip
            if (rank === 1) {
              const pip = proj(dir < 0 ? x1 - 4 : x0 + 4, py - blockDepthY * 0.25, h + 2);
              g.append(
                svgEl("circle", {
                  cx: pip.x.toFixed(1),
                  cy: pip.y.toFixed(1),
                  r: 2.3,
                  fill: "#FFFFFF",
                  "fill-opacity": 0.9,
                  "pointer-events": "none",
                }),
              );
            }
            return g;
          },
        });
      });
    }
  };

  addSideBlocks("BUY", bidGroups, bidCum);
  addSideBlocks("SELL", askGroups, askCum);

  // Painter's algorithm sort (back-to-front)
  drawables.sort((a, b) => a.depth - b.depth);
  for (const d of drawables) {
    gScene.append(d.render());
  }

  // Empty-book quiet plinth legend
  if (frame.bids.length === 0 && frame.asks.length === 0) {
    const c = proj(0, 0, 20);
    gScene.append(
      svgEl(
        "text",
        {
          x: c.x.toFixed(1),
          y: (c.y - 12).toFixed(1),
          "text-anchor": "middle",
          fill: "#69727D",
          "font-family": "IBM Plex Mono, monospace",
          "font-size": "11",
          "font-weight": "500",
          "pointer-events": "none",
        },
        [state.plate === "live" ? "BOOK EMPTY · SUBMIT AN ORDER BELOW" : "BOOK EMPTY · STEP FORWARD ->"],
      ),
    );
  }

  // Trigger transition choreography when advancing / submitting
  if (opts.animate && frame.event) {
    runOrderBookFx(frame, prevFrame, priceYMap, blockCoords, spineHalfX);
  } else if (opts.keepFx && state.lastFxSpec) {
    renderFxSnapshot(state.lastFxSpec, 1);
  }
}

/* ---------- 3D Motion Choreography (gFx layer only) ---------- */

function stopFx() {
  if (state.fxRaf) {
    cancelAnimationFrame(state.fxRaf);
    state.fxRaf = null;
  }
}

function runOrderBookFx(frame, prevFrame, priceYMap, blockCoords, spineHalfX) {
  stopFx();
  const ev = frame.event;
  if (!ev) return;

  let spec = null;

  if (!frame.accepted) {
    // Refusal shield rebound!
    const py = priceYMap.get(ev.price) ?? 0;
    const dir = ev.side === "BUY" ? -1 : 1;
    spec = {
      kind: "refusal",
      dir,
      py,
      spineHalfX,
      orderId: ev.orderId,
      error: frame.error,
    };
    ordaAudio.thud();
  } else if (ev.kind === "modify") {
    const dest = blockCoords.get(ev.orderId);
    const py = dest ? dest.cy : (priceYMap.get(ev.price) ?? 0);
    const dir = dest ? (dest.side === "BUY" ? -1 : 1) : -1;
    const fromX = dir * (spineHalfX + 32);
    const toX = dest ? dest.cx : dir * (spineHalfX + 82);
    spec = {
      kind: "modify",
      dir,
      py,
      fromX,
      toX,
      toZ: dest ? dest.h : 34,
      orderId: ev.orderId,
    };
    ordaAudio.tone(0.45, { slideTo: 520, dur: 0.22 });
  } else if (frame.trades.length > 0) {
    // Crossing fill beam(s)
    const dir = ev.side === "BUY" ? -1 : 1;
    const targets = frame.trades.map((t) => ({
      price: t.price,
      qty: t.quantity,
      restingId: t.restingOrderId,
      py: priceYMap.get(t.price) ?? 0,
    }));
    spec = {
      kind: "fill",
      dir,
      spineHalfX,
      orderId: ev.orderId,
      targets,
    };
    ordaAudio.chord([2, 4, 7], 0.036, 0.28);
  } else if (ev.kind === "add") {
    const dest = blockCoords.get(ev.orderId);
    if (dest) {
      spec = {
        kind: "arrival",
        dest,
        orderId: ev.orderId,
      };
      const norm = dest.side === "BUY" ? 0.25 : 0.65;
      ordaAudio.tone(norm, { dur: 0.14 });
    }
  } else if (ev.kind === "cancel") {
    ordaAudio.tone(0.12, { slideTo: 180, dur: 0.16 });
  }

  state.lastFxSpec = spec;
  if (!spec) return;

  if (prefersReducedMotion()) {
    renderFxSnapshot(spec, 1);
    return;
  }

  const dur = spec.kind === "modify" ? 760 : spec.kind === "refusal" ? 720 : 620;
  const t0 = performance.now();
  const tick = (now) => {
    const raw = (now - t0) / dur;
    const p = Math.min(1, raw);
    renderFxSnapshot(spec, p);
    if (p < 1) {
      state.fxRaf = requestAnimationFrame(tick);
    } else {
      state.fxRaf = null;
    }
  };
  state.fxRaf = requestAnimationFrame(tick);
}

function renderFxSnapshot(spec, progress) {
  const gFx = dom["viz-fx"];
  gFx.replaceChildren();
  if (!spec || state.plate === "backends" || state.view !== "3d") return;

  const proj = bookCam.proj;

  if (spec.kind === "modify") {
    // Visible parabolic cancel-replace jump arc OVER the queue
    const steps = 22;
    const pts = [];
    for (let i = 0; i <= steps; i += 1) {
      const u = i / steps;
      const x = lerp(spec.fromX, spec.toX, u);
      const z = lerp(22, spec.toZ + 6, u) + Math.sin(u * Math.PI) * 74;
      const p = proj(x, spec.py, z);
      pts.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
    }
    gFx.append(
      svgEl("polyline", {
        points: pts.join(" "),
        fill: "none",
        stroke: "#B47B38",
        "stroke-width": 2,
        "stroke-dasharray": "5 4",
        "stroke-opacity": 0.85,
      }),
    );

    const k = easeInOutCubic(progress);
    const curX = lerp(spec.fromX, spec.toX, k);
    const curZ = lerp(22, spec.toZ + 6, k) + Math.sin(k * Math.PI) * 74;
    const dot = proj(curX, spec.py, curZ);
    gFx.append(
      svgEl("circle", {
        cx: dot.x.toFixed(1),
        cy: dot.y.toFixed(1),
        r: progress < 1 ? 6 : 4,
        fill: "#D89A4B",
        stroke: "#FFFFFF",
        "stroke-width": 1.6,
      }),
    );

    const apex = proj((spec.fromX + spec.toX) / 2, spec.py, 94);
    gFx.append(
      svgEl("rect", {
        x: (apex.x - 54).toFixed(1),
        y: (apex.y - 12).toFixed(1),
        width: 108,
        height: 18,
        rx: 5,
        fill: "#FFFDF9",
        stroke: "#B47B38",
        "stroke-width": 1,
      }),
      svgEl(
        "text",
        {
          x: apex.x.toFixed(1),
          y: (apex.y + 0.5).toFixed(1),
          "text-anchor": "middle",
          fill: "#825521",
          "font-family": "IBM Plex Mono, monospace",
          "font-size": "9",
          "font-weight": "600",
        },
        [`#${spec.orderId} -> BACK OF QUEUE`],
      ),
    );
  } else if (spec.kind === "fill") {
    const k = easeOutCubic(progress);
    const fade = progress > 0.78 ? 1 - (progress - 0.78) / 0.22 : 1;
    const srcX = spec.dir * (spec.spineHalfX + 95);
    const dstX = -spec.dir * (spec.spineHalfX + 26);

    spec.targets.forEach((t, idx) => {
      const steps = 16;
      const pts = [];
      for (let i = 0; i <= steps; i += 1) {
        const u = (i / steps) * k;
        const x = lerp(srcX, dstX, u);
        const z = 34 + Math.sin(u * Math.PI) * 44;
        const p = proj(x, t.py, z);
        pts.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
      }
      gFx.append(
        svgEl("polyline", {
          points: pts.join(" "),
          fill: "none",
          stroke: "#2E5E4E",
          "stroke-width": 2.4,
          "stroke-opacity": (0.85 * Math.max(0.35, fade)).toFixed(2),
          "stroke-linecap": "round",
        }),
      );

      const impact = proj(dstX, t.py, 34);
      gFx.append(
        svgEl("circle", {
          cx: impact.x.toFixed(1),
          cy: impact.y.toFixed(1),
          r: (5 + k * 14).toFixed(1),
          fill: "none",
          stroke: "#D89A4B",
          "stroke-width": 1.6,
          "stroke-opacity": (Math.max(0, 1 - progress) * 0.9).toFixed(2),
        }),
      );

      if (idx === 0) {
        const badge = proj(0, t.py, 76);
        gFx.append(
          svgEl("rect", {
            x: (badge.x - 46).toFixed(1),
            y: (badge.y - 11).toFixed(1),
            width: 92,
            height: 18,
            rx: 5,
            fill: "#131619",
            "fill-opacity": 0.92,
          }),
          svgEl(
            "text",
            {
              x: badge.x.toFixed(1),
              y: (badge.y + 1.5).toFixed(1),
              "text-anchor": "middle",
              fill: "#FFFFFF",
              "font-family": "IBM Plex Mono, monospace",
              "font-size": "9",
              "font-weight": "600",
            },
            [`FILL ×${t.qty} @${t.price}`],
          ),
        );
      }
    });
  } else if (spec.kind === "refusal") {
    // Crisp terracotta barrier plane at spine + bouncing ghost block
    const bx = spec.dir * (spec.spineHalfX + 4);
    const p0 = proj(bx, spec.py - 28, 2);
    const p1 = proj(bx, spec.py + 28, 2);
    const p2 = proj(bx, spec.py + 28, 62);
    const p3 = proj(bx, spec.py - 28, 62);
    gFx.append(
      svgEl("polygon", {
        points: [p0, p1, p2, p3].map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" "),
        fill: "rgba(138, 75, 56, 0.22)",
        stroke: "#8A4B38",
        "stroke-width": 1.6,
      }),
    );

    // Bounce trajectory: approach to 0.42 then rebound outward
    const bounceX =
      progress < 0.42
        ? lerp(spec.dir * 165, spec.dir * (spec.spineHalfX + 22), easeOutCubic(progress / 0.42))
        : lerp(spec.dir * (spec.spineHalfX + 22), spec.dir * 118, easeOutCubic((progress - 0.42) / 0.58));
    const liftZ = progress < 0.42 ? 12 : 12 + Math.sin(((progress - 0.42) / 0.58) * Math.PI) * 26;

    gFx.append(
      isoBox3D(
        proj,
        bounceX - 15,
        spec.py - 12,
        bounceX + 15,
        spec.py + 12,
        liftZ,
        liftZ + 24,
        COLORS.refused,
        { fillOpacity: 0.78, dash: "3 2", strokeWidth: 1.2 },
      ),
    );

    const lbl = proj(bx, spec.py, 74);
    const reason = spec.error.replaceAll("_", " ").toUpperCase();
    const bw = Math.max(118, reason.length * 6.2 + 18);
    gFx.append(
      svgEl("rect", {
        x: (lbl.x - bw / 2).toFixed(1),
        y: (lbl.y - 11).toFixed(1),
        width: bw,
        height: 19,
        rx: 5,
        fill: "#8A4B38",
      }),
      svgEl(
        "text",
        {
          x: lbl.x.toFixed(1),
          y: (lbl.y + 1.5).toFixed(1),
          "text-anchor": "middle",
          fill: "#FFFFFF",
          "font-family": "IBM Plex Mono, monospace",
          "font-size": "8.8",
          "font-weight": "600",
        },
        [reason],
      ),
    );
  } else if (spec.kind === "arrival") {
    const k = easeOutCubic(progress);
    const d = spec.dest;
    const pulse = proj(d.cx, d.cy, d.h + 4);
    if (progress < 1) {
      gFx.append(
        svgEl("circle", {
          cx: pulse.x.toFixed(1),
          cy: pulse.y.toFixed(1),
          r: (4 + k * 20).toFixed(1),
          fill: "none",
          stroke: d.side === "BUY" ? "#2E5E4E" : "#4A525C",
          "stroke-width": 1.6,
          "stroke-opacity": (1 - progress).toFixed(2),
        }),
      );
    }
  }
}

/* ---------- Zero-Rebuild Hover HUD (gHud layer only) ---------- */

function renderHoverHud(meta) {
  const gHud = dom["viz-hud"];
  gHud.replaceChildren();
  if (!meta) return;

  const lines = meta.lines || [
    `Order #${meta.orderId} · ${meta.side} ${meta.quantity} @ ${meta.price}`,
    `Queue rank #${meta.rank} of ${meta.queueLen} · Cum depth ${meta.cumDepth}`,
    ...(state.plate === "live" ? ["Click block to cancel or re-send"] : []),
  ];

  const boxW = Math.max(...lines.map((l) => l.length * 5.8 + 20), 178);
  const boxH = lines.length * 14 + 14;
  let tx = meta.screenX + 18;
  let ty = meta.screenY - boxH - 12;
  if (tx + boxW > STAGE_W - 14) tx = meta.screenX - boxW - 18;
  if (ty < 14) ty = meta.screenY + 18;

  gHud.append(
    svgEl("circle", {
      cx: meta.screenX.toFixed(1),
      cy: meta.screenY.toFixed(1),
      r: 4.5,
      fill: "none",
      stroke: "#131619",
      "stroke-width": 1.4,
    }),
    svgEl("rect", {
      x: tx.toFixed(1),
      y: ty.toFixed(1),
      width: boxW.toFixed(1),
      height: boxH.toFixed(1),
      rx: 7,
      fill: "#131619",
      "fill-opacity": 0.94,
    }),
  );

  lines.forEach((line, idx) => {
    gHud.append(
      svgEl(
        "text",
        {
          x: (tx + 10).toFixed(1),
          y: (ty + 17 + idx * 14).toFixed(1),
          fill: idx === 0 ? "#FFFFFF" : "#C9D0D7",
          "font-family": "IBM Plex Mono, monospace",
          "font-size": idx === 0 ? "9.5" : "8.6",
          "font-weight": idx === 0 ? "600" : "400",
        },
        [line],
      ),
    );
  });
}

/* ---------- Plate 03: C++17 Storage Backends 3D Renderer ---------- */

function buildBackendScene() {
  const gScene = dom["viz-scene"];
  const gFx = dom["viz-fx"];
  const gHud = dom["viz-hud"];

  stopFx();
  gScene.replaceChildren();
  gFx.replaceChildren();
  gHud.replaceChildren();
  state.blockMeta.clear();

  const cam = backendCam;
  const proj = cam.proj;

  gScene.append(
    draftingChrome(
      STAGE_W,
      STAGE_H,
      "DRAG TO ORBIT · HOVER SLOTS OR BITS · DBL-CLICK RESET",
      "bottom",
    ),
  );

  const kind = state.backendKind;

  // Base drafting slab
  gScene.append(
    isoBox3D(proj, -255, -135, 255, 135, -12, 0, COLORS.plinth, {
      strokeWidth: 1.1,
      specular: false,
    }),
  );

  const drawables = [];

  if (kind === "baseline") {
    // Left deck: std::map<Price, PriceLevel> tree nodes
    const mapLevels = [...backendModel.levels.values()].sort((a, b) => b.price - a.price);
    const lblLeft = proj(-150, 122, 0);
    const lblRight = proj(95, 122, 0);
    gScene.append(
      svgEl("text", { x: lblLeft.x.toFixed(1), y: lblLeft.y.toFixed(1), "text-anchor": "middle", fill: "#2E5E4E", "font-family": "IBM Plex Mono, monospace", "font-size": "9.5", "font-weight": "600" }, ["std::map<Price, PriceLevel>"]),
      svgEl("text", { x: lblRight.x.toFixed(1), y: lblRight.y.toFixed(1), "text-anchor": "middle", fill: "#8A4B38", "font-family": "IBM Plex Mono, monospace", "font-size": "9.5", "font-weight": "600" }, ["SCATTERED HEAP std::list NODES"]),
    );

    const levelAnchor = new Map();
    mapLevels.forEach((lvl, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = -210 + col * 72;
      const y = -76 + row * 56;
      const key = `${lvl.side}:${lvl.price}`;
      levelAnchor.set(key, { x: x + 22, y, z: 16 });
      const pal = lvl.side === "BUY" ? COLORS.bid : COLORS.ask;
      const tc = proj(x + 22, y, 22);
      const bKey = `map:${key}`;
      state.blockMeta.set(bKey, {
        key: bKey,
        screenX: tc.x,
        screenY: tc.y,
        lines: [
          `std::map node · ${lvl.side} @ ${lvl.price}`,
          `Queue length: ${lvl.slots.length} · Lookup: O(log L)`,
        ],
      });
      drawables.push({
        depth: cam.depth(x + 22, y, 11),
        render: () => {
          const g = isoBox3D(proj, x, y - 16, x + 44, y + 16, 0.5, 22, pal, { className: "iso-order-block" });
          g.setAttribute("data-block-key", bKey);
          g.append(
            svgEl("text", { x: tc.x.toFixed(1), y: (tc.y + 3).toFixed(1), "text-anchor": "middle", fill: "#FFFFFF", class: "viz-iso-label", "pointer-events": "none" }, [`@${lvl.price}`]),
          );
          return g;
        },
      });
    });

    // Right zone: scattered heap nodes + freed tombstones + pointer arcs
    backendModel.baselineHeapNodes.forEach((node, idx) => {
      const col = idx % 4;
      const row = Math.floor(idx / 4);
      const jitterX = ((idx * 17) % 13) - 6;
      const jitterY = ((idx * 23) % 11) - 5;
      const x = -20 + col * 64 + jitterX;
      const y = -88 + row * 60 + jitterY;
      const h = node.live ? 20 + node.qty * 6 : 8;
      const pal = !node.live ? COLORS.tombstone : node.side === "BUY" ? COLORS.bidFront : COLORS.askFront;
      const tc = proj(x + 19, y, h);
      const bKey = `heap:${node.addr}`;

      state.blockMeta.set(bKey, {
        key: bKey,
        screenX: tc.x,
        screenY: tc.y,
        lines: [
          `Heap ${node.addr} · ${node.live ? `Order #${node.orderId}` : "FREED (fragmented)"}`,
          node.live ? `${node.side} ${node.qty} @ ${node.price} · separate malloc` : "Pointer invalidated on cancel/modify",
        ],
      });

      if (node.live) {
        const anchor = levelAnchor.get(`${node.side}:${node.price}`);
        if (anchor) {
          const p0 = proj(anchor.x, anchor.y, anchor.z);
          const pMid = proj((anchor.x + x + 19) / 2, (anchor.y + y) / 2, 46);
          const p1 = proj(x + 19, y, h);
          gFx.append(
            svgEl("path", {
              d: `M${p0.x.toFixed(1)},${p0.y.toFixed(1)} Q${pMid.x.toFixed(1)},${pMid.y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`,
              fill: "none",
              stroke: node.side === "BUY" ? "rgba(46,94,78,0.45)" : "rgba(74,82,92,0.42)",
              "stroke-width": 1.25,
              "stroke-dasharray": "4 3",
            }),
          );
        }
      }

      drawables.push({
        depth: cam.depth(x + 19, y, h * 0.5),
        render: () => {
          const g = isoBox3D(proj, x, y - 14, x + 38, y + 14, 0.5, h, pal, {
            className: "iso-order-block",
            dash: node.live ? null : "3 2",
          });
          g.setAttribute("data-block-key", bKey);
          g.append(
            svgEl("text", { x: tc.x.toFixed(1), y: (tc.y + 2).toFixed(1), "text-anchor": "middle", fill: node.live ? "#FFFFFF" : "#7D858E", "font-family": "IBM Plex Mono, monospace", "font-size": "8.5", "font-weight": "600", "pointer-events": "none" }, [node.live ? `#${node.orderId}` : "free"]),
          );
          return g;
        },
      });
    });
  } else if (kind === "pooled") {
    // 12-slot contiguous flat slab (2 rows of 6 slots for clear 3D inspection)
    gScene.append(
      svgEl("text", { x: 24, y: 26, fill: "#2E5E4E", "font-family": "IBM Plex Mono, monospace", "font-size": "10", "font-weight": "600", "letter-spacing": "0.05em", "pointer-events": "none" }, [`std::vector<OrderSlot> slots_[1..${POOL_CAPACITY}] · free_head_ = ${backendModel.freeHead || "NONE"}`]),
    );

    const slotCenter = new Map();
    for (let i = 1; i <= POOL_CAPACITY; i += 1) {
      const slot = backendModel.slots[i];
      const row = i <= 6 ? 0 : 1;
      const col = (i - 1) % 6;
      const x0 = -222 + col * 74;
      const x1 = x0 + 58;
      const y0 = row === 0 ? -74 : 18;
      const y1 = y0 + 56;
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      const h = slot.live ? 24 + slot.qty * 8 : 9;

      const isJustAlloc = i === backendModel.lastSlot;
      const isFreeHead = i === backendModel.freeHead;
      const pal = slot.live
        ? isJustAlloc
          ? COLORS.bidSelected
          : slot.side === "BUY"
            ? COLORS.bid
            : COLORS.ask
        : isFreeHead || i === backendModel.lastFreedSlot
          ? COLORS.slabFreed
          : COLORS.slabEmpty;

      const tc = proj(cx, cy, h);
      slotCenter.set(i, { cx, cy, h });
      const bKey = `slot:${i}`;
      state.blockMeta.set(bKey, {
        key: bKey,
        screenX: tc.x,
        screenY: tc.y,
        lines: [
          `slots_[${i}] · ${slot.live ? `LIVE #${slot.orderId} (${slot.side} ${slot.qty}@${slot.price})` : isFreeHead ? "FREE HEAD (next O(1) pop)" : "FREE SLOT"}`,
          slot.live
            ? `Intrusive links: prev=${slot.prev} next=${slot.next}`
            : `Freelist link: free_next=${slot.freeNext}`,
        ],
      });

      drawables.push({
        depth: cam.depth(cx, cy, h * 0.5),
        render: () => {
          const g = isoBox3D(proj, x0, y0, x1, y1, 0.5, h, pal, {
            className: "iso-order-block",
            strokeWidth: isFreeHead || isJustAlloc ? 1.7 : 1,
          });
          g.setAttribute("data-block-key", bKey);
          g.append(
            svgEl("text", { x: tc.x.toFixed(1), y: (tc.y - 1).toFixed(1), "text-anchor": "middle", fill: slot.live ? "#FFFFFF" : "#69727D", class: "viz-iso-label", "pointer-events": "none" }, [slot.live ? `#${slot.orderId} · @${slot.price}` : `[${i}] free`]),
            svgEl("text", { x: tc.x.toFixed(1), y: (tc.y + 9).toFixed(1), "text-anchor": "middle", fill: slot.live ? "rgba(255,255,255,0.85)" : "#825521", "font-family": "IBM Plex Mono, monospace", "font-size": "7.8", "pointer-events": "none" }, [slot.live ? `slot[${i}] ×${slot.qty}` : isFreeHead ? "free_head_" : `-> ${slot.freeNext}`]),
          );
          return g;
        },
      });
    }

    // Draw intrusive queue next links (sage) & freelist links (warm gold dashed)
    for (let i = 1; i <= POOL_CAPACITY; i += 1) {
      const slot = backendModel.slots[i];
      if (slot.live && slot.next) {
        const a = slotCenter.get(i);
        const b = slotCenter.get(slot.next);
        if (a && b) {
          const p0 = proj(a.cx, a.cy, a.h + 2);
          const pm = proj((a.cx + b.cx) / 2, (a.cy + b.cy) / 2, Math.max(a.h, b.h) + 34);
          const p1 = proj(b.cx, b.cy, b.h + 2);
          gFx.append(
            svgEl("path", {
              d: `M${p0.x.toFixed(1)},${p0.y.toFixed(1)} Q${pm.x.toFixed(1)},${pm.y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`,
              fill: "none",
              stroke: "#2E5E4E",
              "stroke-width": 2,
            }),
          );
        }
      } else if (!slot.live && slot.freeNext) {
        const a = slotCenter.get(i);
        const b = slotCenter.get(slot.freeNext);
        if (a && b) {
          const p0 = proj(a.cx, a.cy, a.h + 2);
          const pm = proj((a.cx + b.cx) / 2, (a.cy + b.cy) / 2, 26);
          const p1 = proj(b.cx, b.cy, b.h + 2);
          gFx.append(
            svgEl("path", {
              d: `M${p0.x.toFixed(1)},${p0.y.toFixed(1)} Q${pm.x.toFixed(1)},${pm.y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`,
              fill: "none",
              stroke: "#B47B38",
              "stroke-width": 1.35,
              "stroke-dasharray": "4 3",
              "stroke-opacity": 0.78,
            }),
          );
        }
      }
    }
  } else {
    // LadderOrderBook: direct-indexed price array [96..105] + 64-bit occupancy bitsets
    const count = LADDER_MAX_PRICE - LADDER_MIN_PRICE + 1; // 10 buckets
    const stepX = 46;
    const startX = -((count - 1) * stepX) / 2;
    const bBid = backendModel.bestBid();
    const bAsk = backendModel.bestAsk();

    // Fixed clean drafting header/footer captions so tall 3D buckets never occlude text
    gScene.append(
      svgEl("text", { x: 24, y: 26, fill: "#4A525C", "font-family": "IBM Plex Mono, monospace", "font-size": "10", "font-weight": "600", "letter-spacing": "0.05em", "pointer-events": "none" }, ["DIRECT ARRAY levels_[price - 96] · O(1) INDEXING"]),
      svgEl("text", { x: 24, y: STAGE_H - 15, fill: "#2E5E4E", "font-family": "IBM Plex Mono, monospace", "font-size": "9.8", "font-weight": "600", "pointer-events": "none" }, [`BITSETS · bid=0b${backendModel.bidMask.toString(2).padStart(10, "0")} · ask=0b${backendModel.askMask.toString(2).padStart(10, "0")}`]),
    );

    for (let i = 0; i < count; i += 1) {
      const price = LADDER_MIN_PRICE + i;
      const cx = startX + i * stepX;
      const bidLvl = backendModel.levels.get(`BUY:${price}`);
      const askLvl = backendModel.levels.get(`SELL:${price}`);
      const bidQty = bidLvl ? bidLvl.slots.reduce((a, s) => a + backendModel.slots[s].qty, 0) : 0;
      const askQty = askLvl ? askLvl.slots.reduce((a, s) => a + backendModel.slots[s].qty, 0) : 0;

      // Direct array bucket column at y = -48
      const bucketH = bidQty > 0 ? 18 + bidQty * 8 : askQty > 0 ? 18 + askQty * 8 : 7;
      const pal =
        bidQty > 0
          ? price === bBid
            ? COLORS.bidFront
            : COLORS.bid
          : askQty > 0
            ? price === bAsk
              ? COLORS.askFront
              : COLORS.ask
            : COLORS.slabEmpty;
      const tc = proj(cx, -44, bucketH);
      const bKey = `ladder:${price}`;
      state.blockMeta.set(bKey, {
        key: bKey,
        screenX: tc.x,
        screenY: tc.y,
        lines: [
          `levels_[${i}] -> Price ${price}`,
          bidQty > 0
            ? `Bid depth: ${bidQty} (${bidLvl.slots.length} order${bidLvl.slots.length > 1 ? "s" : ""})${price === bBid ? " · BEST BID" : ""}`
            : askQty > 0
              ? `Ask depth: ${askQty} (${askLvl.slots.length} order${askLvl.slots.length > 1 ? "s" : ""})${price === bAsk ? " · BEST ASK" : ""}`
              : "Empty bucket · bit = 0",
        ],
      });

      drawables.push({
        depth: cam.depth(cx, -44, bucketH * 0.5),
        render: () => {
          const g = isoBox3D(proj, cx - 17, -68, cx + 17, -20, 0.5, bucketH, pal, {
            className: "iso-order-block",
            strokeWidth: price === bBid || price === bAsk ? 1.7 : 1,
          });
          g.setAttribute("data-block-key", bKey);
          g.append(
            svgEl("text", { x: tc.x.toFixed(1), y: (tc.y + 2).toFixed(1), "text-anchor": "middle", fill: bidQty || askQty ? "#FFFFFF" : "#69727D", "font-family": "IBM Plex Mono, monospace", "font-size": "8.8", "font-weight": "600", "pointer-events": "none" }, [String(price)]),
          );
          return g;
        },
      });

      // Bid bit cube at y = +32
      const bidBit = Boolean(backendModel.bidMask & (1 << i));
      const bBitH = bidBit ? 20 : 6;
      const bBitTc = proj(cx, 30, bBitH);
      drawables.push({
        depth: cam.depth(cx, 30, bBitH * 0.5),
        render: () => {
          const g = isoBox3D(proj, cx - 14, 18, cx + 14, 42, 0.5, bBitH, bidBit ? COLORS.bitBid : COLORS.bitOff, {
            strokeWidth: price === bBid ? 1.8 : 0.9,
          });
          g.append(
            svgEl("text", { x: bBitTc.x.toFixed(1), y: (bBitTc.y + 3).toFixed(1), "text-anchor": "middle", fill: bidBit ? "#FFFFFF" : "#8A939E", "font-family": "IBM Plex Mono, monospace", "font-size": "8.5", "font-weight": "600", "pointer-events": "none" }, [bidBit ? "1" : "0"]),
          );
          return g;
        },
      });

      // Ask bit cube at y = +76
      const askBit = Boolean(backendModel.askMask & (1 << i));
      const aBitH = askBit ? 20 : 6;
      const aBitTc = proj(cx, 74, aBitH);
      drawables.push({
        depth: cam.depth(cx, 74, aBitH * 0.5),
        render: () => {
          const g = isoBox3D(proj, cx - 14, 62, cx + 14, 86, 0.5, aBitH, askBit ? COLORS.bitAsk : COLORS.bitOff, {
            strokeWidth: price === bAsk ? 1.8 : 0.9,
          });
          g.append(
            svgEl("text", { x: aBitTc.x.toFixed(1), y: (aBitTc.y + 3).toFixed(1), "text-anchor": "middle", fill: askBit ? "#FFFFFF" : "#8A939E", "font-family": "IBM Plex Mono, monospace", "font-size": "8.5", "font-weight": "600", "pointer-events": "none" }, [askBit ? "1" : "0"]),
          );
          return g;
        },
      });
    }

    // Highlight best bid (MSB) and best ask (LSB) bit-scan beams
    if (bBid !== null) {
      const bi = bBid - LADDER_MIN_PRICE;
      const bx = startX + bi * stepX;
      const p0 = proj(bx, 30, 22);
      const p1 = proj(bx, -44, 52);
      gFx.append(
        svgEl("line", { x1: p0.x.toFixed(1), y1: p0.y.toFixed(1), x2: p1.x.toFixed(1), y2: p1.y.toFixed(1), stroke: "#2E5E4E", "stroke-width": 1.6, "stroke-dasharray": "4 3" }),
      );
    }
    if (bAsk !== null) {
      const ai = bAsk - LADDER_MIN_PRICE;
      const ax = startX + ai * stepX;
      const p0 = proj(ax, 74, 22);
      const p1 = proj(ax, -44, 52);
      gFx.append(
        svgEl("line", { x1: p0.x.toFixed(1), y1: p0.y.toFixed(1), x2: p1.x.toFixed(1), y2: p1.y.toFixed(1), stroke: "#4A525C", "stroke-width": 1.6, "stroke-dasharray": "4 3" }),
      );
    }
  }

  drawables.sort((a, b) => a.depth - b.depth);
  for (const d of drawables) gScene.append(d.render());
}

/* ---------- 2D Ladder Renderer (trace.mjs powered) ---------- */

function render2DLadder(frame, prevFrame, frames) {
  const ladder = dom["price-ladder"];
  const depthSvg = dom["depth-chart"];
  ladder.replaceChildren();
  depthSvg.replaceChildren();
  if (!frame) return;

  const prices = computeActivePrices(frames, frame);
  const bidGroups = groupOrders(frame.bids);
  const askGroups = groupOrders(frame.asks);
  const bidProf = depthProfile(frame.bids, true, prices);
  const askProf = depthProfile(frame.asks, false, prices);

  const prevQty = new Map();
  if (prevFrame) {
    for (const o of [...prevFrame.bids, ...prevFrame.asks]) {
      prevQty.set(o.orderId, integerText(o.quantity, "prev qty"));
    }
  }

  let maxD = 1n;
  for (const v of [...bidProf, ...askProf]) {
    if (v !== null && v > maxD) maxD = v;
  }

  const bBid = bestBidPrice(frame);
  const bAsk = bestAskPrice(frame);
  const evId = frame.event?.orderId;

  prices.forEach((p) => {
    const row = htmlEl("div", {
      class: `price-row${p === bBid ? " is-touch-bid" : ""}${p === bAsk ? " is-touch-ask" : ""}`,
      role: "row",
    });

    const bidCell = htmlEl("div", { class: "queue-side bid-side", role: "cell" });
    const bGroup = bidGroups.get(p);
    if (bGroup) {
      // Oldest first closest to center price spine
      [...bGroup.orders].reverse().forEach((o, revIdx) => {
        const rank = bGroup.orders.length - revIdx;
        const oldQ = prevQty.get(o.orderId);
        const curQ = integerText(o.quantity, "qty");
        const delta = oldQ !== undefined && oldQ > curQ ? oldQ - curQ : 0n;
        const chip = htmlEl(
          "button",
          {
            type: "button",
            class: `order-chip bid${o.orderId === evId ? " is-new" : ""}`,
            onClick: () => {
              if (state.plate === "live") selectLiveOrder(o.orderId);
            },
          },
          [
            htmlEl("span", { class: "rank", text: `${rank}.` }),
            `#${o.orderId} ×${o.quantity}`,
            delta > 0n ? htmlEl("span", { class: "delta-mark", text: `(-${delta})` }) : null,
          ],
        );
        bidCell.append(chip);
      });
    }

    const priceCell = htmlEl("button", {
      type: "button",
      class: "price-cell",
      text: p,
      style: "border:0;background:transparent;",
      onClick: () => {
        if (state.plate === "live") {
          dom["live-price"].value = p;
        }
      },
    });

    const askCell = htmlEl("div", { class: "queue-side ask-side", role: "cell" });
    const aGroup = askGroups.get(p);
    if (aGroup) {
      aGroup.orders.forEach((o, idx) => {
        const rank = idx + 1;
        const oldQ = prevQty.get(o.orderId);
        const curQ = integerText(o.quantity, "qty");
        const delta = oldQ !== undefined && oldQ > curQ ? oldQ - curQ : 0n;
        const chip = htmlEl(
          "button",
          {
            type: "button",
            class: `order-chip ask${o.orderId === evId ? " is-new" : ""}`,
            onClick: () => {
              if (state.plate === "live") selectLiveOrder(o.orderId);
            },
          },
          [
            htmlEl("span", { class: "rank", text: `${rank}.` }),
            `#${o.orderId} ×${o.quantity}`,
            delta > 0n ? htmlEl("span", { class: "delta-mark", text: `(-${delta})` }) : null,
          ],
        );
        askCell.append(chip);
      });
    }

    row.append(bidCell, priceCell, askCell);
    ladder.append(row);
  });

  dom["bid-axis"].textContent = `Bid cum max: ${maxD}`;
  dom["ask-axis"].textContent = `Ask cum max: ${maxD}`;

  // Draw step depth bars inside SVG background
  const W = 1000;
  const rowH = 44;
  const H = Math.max(rowH, prices.length * rowH);
  depthSvg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const midL = W * 0.44;
  const midR = W * 0.56;
  const span = W * 0.43;

  prices.forEach((_, i) => {
    const y = i * rowH + 3;
    const bv = bidProf[i];
    if (bv !== null && bv > 0n) {
      const w = (Number(bv) / Number(maxD)) * span;
      depthSvg.append(
        svgEl("rect", {
          x: (midL - w).toFixed(1),
          y,
          width: w.toFixed(1),
          height: rowH - 6,
          rx: 3,
          class: "depth-bar-bid",
        }),
      );
    }
    const av = askProf[i];
    if (av !== null && av > 0n) {
      const w = (Number(av) / Number(maxD)) * span;
      depthSvg.append(
        svgEl("rect", {
          x: midR.toFixed(1),
          y,
          width: w.toFixed(1),
          height: rowH - 6,
          rx: 3,
          class: "depth-bar-ask",
        }),
      );
    }
  });
}

/* ---------- Depth Over Events Step Chart (trace.mjs powered) ---------- */

function renderDepthHistory(frames, activeIdx) {
  const svg = dom["depth-history-chart"];
  svg.replaceChildren();
  if (!frames || frames.length < 2) return;

  const { priceLevels } = priceScale(frames);
  const { bid, ask } = depthByEvent(frames, priceLevels);
  let maxVal = 1n;
  for (const v of [...bid, ...ask]) {
    if (v > maxVal) maxVal = v;
  }

  const W = 860;
  const H = 108;
  const padL = 32;
  const padR = 16;
  const padT = 12;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);

  const xAt = (i) => padL + (i / Math.max(1, frames.length - 1)) * plotW;
  const yAt = (v) => padT + plotH - (Number(v) / Number(maxVal)) * plotH;

  // Baseline & top guide
  svg.append(
    svgEl("line", { x1: padL, y1: padT + plotH, x2: W - padR, y2: padT + plotH, stroke: "#E4E7EA", "stroke-width": 1 }),
    svgEl("line", { x1: padL, y1: padT, x2: W - padR, y2: padT, stroke: "#F0F2F4", "stroke-width": 1, "stroke-dasharray": "3 3" }),
    svgEl("text", { x: padL - 6, y: padT + 4, "text-anchor": "end", fill: "#7C8590", "font-family": "IBM Plex Mono, monospace", "font-size": "9.5" }, [String(maxVal)]),
    svgEl("text", { x: padL - 6, y: padT + plotH + 3, "text-anchor": "end", fill: "#7C8590", "font-family": "IBM Plex Mono, monospace", "font-size": "9.5" }, ["0"]),
  );

  const bidPts = bid.map((v, i) => ({ x: xAt(i), y: yAt(v) }));
  const askPts = ask.map((v, i) => ({ x: xAt(i), y: yAt(v) }));

  svg.append(
    svgEl("path", { d: stepLinePath(bidPts), fill: "none", stroke: "#2E5E4E", "stroke-width": 2 }),
    svgEl("path", { d: stepLinePath(askPts), fill: "none", stroke: "#4A525C", "stroke-width": 2, "stroke-dasharray": "5 3" }),
  );

  // Active cursor
  const cx = xAt(Math.min(activeIdx, frames.length - 1));
  svg.append(
    svgEl("line", { x1: cx.toFixed(1), y1: padT - 2, x2: cx.toFixed(1), y2: padT + plotH + 2, stroke: "#B47B38", "stroke-width": 1.4 }),
    svgEl("circle", { cx: cx.toFixed(1), cy: bidPts[Math.min(activeIdx, bidPts.length - 1)].y.toFixed(1), r: 3.5, fill: "#2E5E4E", stroke: "#FFFFFF", "stroke-width": 1.2 }),
    svgEl("circle", { cx: cx.toFixed(1), cy: askPts[Math.min(activeIdx, askPts.length - 1)].y.toFixed(1), r: 3.5, fill: "#4A525C", stroke: "#FFFFFF", "stroke-width": 1.2 }),
  );
}

/* ---------- Telemetry, Readouts, Step Tape ---------- */

function renderTelemetry(frame) {
  const pills = dom["telemetry-pills"];
  pills.replaceChildren();

  if (state.plate === "backends") {
    const k = state.backendKind;
    const allocs = k === "baseline" ? backendModel.baselineAllocs : backendModel.pooledAllocs;
    const touch = k === "ladder" ? "O(1) bit-scan" : "O(1) begin()";
    const lookup = k === "ladder" ? "O(1) direct index" : "O(log L) RB-tree";
    const extraKey = k === "pooled" ? "free_head_" : k === "ladder" ? "Bitsets" : "Frees";
    const extraVal =
      k === "pooled"
        ? String(backendModel.freeHead || "full")
        : k === "ladder"
          ? `0x${backendModel.bidMask.toString(16)} / 0x${backendModel.askMask.toString(16)}`
          : String(backendModel.baselineFrees);

    const items = [
      { key: "Orders", val: `${backendModel.liveCount()} / ${POOL_CAPACITY}`, cls: "is-bid" },
      { key: "Heap Allocs", val: String(allocs), cls: k === "baseline" ? "is-refused" : "is-bid" },
      { key: "Slot Reuses", val: k === "baseline" ? "0" : String(backendModel.pooledReuses) },
      { key: "Price Lookup", val: lookup },
      { key: extraKey, val: extraVal },
    ];
    for (const it of items) {
      pills.append(
        htmlEl("span", { class: `t-pill ${it.cls || ""}`.trim() }, [
          htmlEl("span", { class: "t-key", text: it.key }),
          htmlEl("span", { class: "t-val", text: it.val }),
        ]),
      );
    }
    dom["best-prices"].textContent = `Touch: ${touch}`;
    dom["bk-op-log"].textContent = backendModel.lastOp;
    return;
  }

  if (!frame) return;
  const bBid = bestBidPrice(frame);
  const bAsk = bestAskPrice(frame);
  const spread =
    bBid && bAsk ? String(integerText(bAsk, "ask") - integerText(bBid, "bid")) : "open";
  const restingQty = sumQty(frame.bids) + sumQty(frame.asks);

  const items = [
    { key: "Best Bid", val: bBid ?? "none", cls: "is-bid" },
    { key: "Best Ask", val: bAsk ?? "none", cls: "is-ask" },
    { key: "Spread", val: spread },
    { key: "Resting", val: `${restingQty} qty` },
  ];
  if (!frame.accepted) {
    items.push({ key: "Status", val: frame.error, cls: "is-refused" });
  } else if (frame.trades.length > 0) {
    items.push({ key: "Fills", val: String(frame.trades.length), cls: "is-bid" });
  }

  for (const it of items) {
    pills.append(
      htmlEl("span", { class: `t-pill ${it.cls || ""}`.trim() }, [
        htmlEl("span", { class: "t-key", text: it.key }),
        htmlEl("span", { class: "t-val", text: it.val }),
      ]),
    );
  }

  dom["best-prices"].textContent =
    bBid && bAsk
      ? `Touch ${bBid} × ${bAsk}`
      : bBid
        ? `Bid ${bBid} · no asks`
        : bAsk
          ? `Ask ${bAsk} · no bids`
          : "No resting orders";
}

function renderReadouts(frame, frames) {
  const tradeList = dom["trade-list"];
  tradeList.replaceChildren();

  if (state.plate === "backends") {
    const info = {
      baseline: {
        title: "OrderBook · std::map + std::list",
        summary: "Reference C++17 matcher. Clear semantics, one heap allocation per resting order.",
        detail: "std::map keeps best prices at begin(); std::list gives O(1) FIFO push/pop and iterator cancels, but scatters nodes across the heap.",
        next: "Switch to PooledOrderBook or LadderOrderBook above to inspect the exact same book without changing state.",
        specs: [
          ["Price levels", "std::map<Price, PriceLevel> (RB-tree)"],
          ["Order queue", "std::list<Order> (heap node / order)"],
          ["Cancel index", "std::unordered_map<OrderId, iterator>"],
        ],
      },
      pooled: {
        title: "PooledOrderBook · Preallocated Intrusive Slab",
        summary: "Zero per-order heap allocations after reserve_orders(N).",
        detail: "Orders live inside a flat std::vector<OrderSlot> slab linked by integer prev/next indices. Cancels push slots onto free_head_ for immediate LIFO reuse.",
        next: "Press Cancel Front Bid then + Add Bid to watch free_head_ recycle the exact freed slot.",
        specs: [
          ["Order storage", "Contiguous std::vector<OrderSlot>"],
          ["Queue links", "Intrusive SlotIndex prev / next"],
          ["Allocator", "O(1) LIFO free_head_ freelist"],
        ],
      },
      ladder: {
        title: "LadderOrderBook · Bounded Price Array + 64-bit Bitsets",
        summary: "Direct O(1) price indexing with two-level 64-bit occupancy bitsets.",
        detail: "levels_[price - min_price_] removes tree traversal completely. Finding the next best bid or ask scans bid_occupied_ / ask_occupied_ bitmasks via hardware bit-scan.",
        next: "Cancel all orders at the touch price to watch the occupancy bit flip to 0 and touch scan jump immediately.",
        specs: [
          ["Price levels", "Direct vector indexed by price - min"],
          ["Touch lookup", "64-bit occupancy bitset scan (ctz/clz)"],
          ["Order storage", "Same intrusive flat slab as Pooled"],
        ],
      },
    }[state.backendKind];

    dom["selected-title"].textContent = info.title;
    dom["event-summary"].textContent = info.summary;
    dom["event-explanation"].textContent = info.detail;
    dom["prediction"].hidden = false;
    dom["prediction-text"].textContent = info.next;

    dom["trades-title"].textContent = "Layout contract (src/*.hpp)";
    dom["empty-trades"].hidden = true;
    for (const [k, v] of info.specs) {
      tradeList.append(
        htmlEl("li", { class: "trade-item" }, [
          htmlEl("strong", { text: k }),
          htmlEl("span", { class: "trade-meta", text: v }),
        ]),
      );
    }
    return;
  }

  dom["trades-title"].textContent = "Fills on this step";
  const desc = describeEvent(frame);
  dom["selected-title"].textContent = desc.title;
  dom["event-summary"].textContent = desc.summary;
  dom["event-explanation"].textContent = desc.detail;

  const pred = state.plate === "replay" ? nextPrediction(frames, currentStep()) : "Submit another order, click any resting block to cancel/re-send, or toggle Order Flow.";
  dom["prediction"].hidden = !pred;
  dom["prediction-text"].textContent = pred;

  if (!frame || frame.trades.length === 0) {
    dom["empty-trades"].hidden = false;
    dom["empty-trades"].textContent = frame && !frame.accepted ? "Order refused; zero fills." : "No fill on this step.";
  } else {
    dom["empty-trades"].hidden = true;
    frame.trades.forEach((t, idx) => {
      tradeList.append(
        htmlEl("li", { class: "trade-item" }, [
          htmlEl("strong", { text: `Fill #${idx + 1}: ${t.quantity} @ ${t.price}` }),
          htmlEl("span", {
            class: "trade-meta",
            text: `resting #${t.restingOrderId} <- incoming #${t.incomingOrderId} (${t.aggressorSide})`,
          }),
        ]),
      );
    });
  }
}

function renderStepTape() {
  const list = dom["event-list"];
  list.replaceChildren();
  const frames = state.replayFrames;

  frames.forEach((f, idx) => {
    const btn = htmlEl(
      "button",
      {
        type: "button",
        class: `event-pill${idx === state.replayStep ? " is-active" : ""}${!f.accepted ? " is-refused" : ""}`,
        onClick: () => {
          stopPlayback();
          goToStep(idx, true);
        },
      },
      [
        htmlEl("span", { class: "step-idx", text: String(idx) }),
        shortEventLabel(f),
      ],
    );
    list.append(htmlEl("li", {}, [btn]));
  });

  // Container-only horizontal centering (NEVER scrollIntoView!)
  const bar = dom["tape-bar"];
  const active = list.children[state.replayStep];
  if (bar && active) {
    const targetLeft = active.offsetLeft - bar.clientWidth / 2 + active.clientWidth / 2;
    bar.scrollLeft = Math.max(0, targetLeft);
  }
}

function syncTransport() {
  const max = Math.max(0, state.replayFrames.length - 1);
  dom["step-slider"].max = String(max);
  dom["step-slider"].value = String(state.replayStep);
  dom["step-number"].textContent = `${state.replayStep} / ${max}`;
  dom["previous-button"].disabled = state.replayStep <= 0;
  dom["next-button"].disabled = state.replayStep >= max;
  dom["play-button"].textContent = state.playing ? "Pause" : state.replayStep >= max ? "Replay" : "Play";
}

/* ---------- Master Render Pipeline ---------- */

function renderAll(opts = {}) {
  const plate = state.plate;

  // Visibility per plate
  dom["toolbar-replay"].hidden = plate !== "replay";
  dom["toolbar-live"].hidden = plate !== "live";
  dom["toolbar-backends"].hidden = plate !== "backends";
  dom["dock-replay"].hidden = plate !== "replay";
  dom["dock-live"].hidden = plate !== "live";
  dom["dock-backends"].hidden = plate !== "backends";
  dom["history-panel"].hidden = plate === "backends";
  dom["view-switch"].hidden = plate === "backends";
  dom["parameter-panel"].hidden = !(plate === "replay" && state.liveApiAvailable && state.paramsOpen);

  // Provenance badge + hero subtitle
  const badge = dom["provenance-badge"];
  if (plate === "replay") {
    badge.textContent = state.liveApiAvailable ? "Live orda_replay C++17" : "orda_replay C++17";
    badge.classList.remove("is-mirror");
    dom["hero-deck"].textContent =
      "Price-time priority on a C++17 limit order book. Drag the 3D stage to inspect queues, fills, and refusals.";
  } else if (plate === "live") {
    badge.textContent = "In-browser Mirror";
    badge.classList.add("is-mirror");
    dom["hero-deck"].textContent =
      "Spec-identical in-browser matcher. Submit GTC, IOC, FOK, Market, or Post-Only orders and click resting blocks to cancel or re-send.";
  } else {
    badge.textContent = "C++17 Layouts";
    badge.classList.remove("is-mirror");
    dom["hero-deck"].textContent =
      "Compare the three C++17 book backends side by side: red-black map + list, intrusive flat slab, and bounded ladder with 64-bit bitsets.";
  }

  const show3d = plate === "backends" || state.view === "3d";
  dom["iso-stage"].toggleAttribute("hidden", !show3d);
  // The book fits a tighter frame on phones; storage diagrams retain their full frame.
  const compactStage = window.matchMedia("(max-width: 600px)").matches && plate !== "backends";
  dom["iso-stage"].setAttribute("viewBox", compactStage ? "60 0 800 436" : "0 0 920 436");
  dom["ladder-stage"].toggleAttribute("hidden", show3d);
  dom["reset-cam-btn"].hidden = !show3d;

  if (plate === "backends") {
    dom["order-action-bar"].hidden = true;
    renderTelemetry(null);
    buildBackendScene();
    renderReadouts(null, []);
    return;
  }

  const frames = currentFrames();
  const frame = currentFrame();
  const prev = previousFrame();

  // Clear live selection if order is no longer resting
  if (plate === "live" && state.selectedOrderId) {
    const exists = [...(frame?.bids || []), ...(frame?.asks || [])].some(
      (o) => o.orderId === state.selectedOrderId,
    );
    if (!exists) state.selectedOrderId = null;
  }
  syncLiveActionBar(frame);

  renderTelemetry(frame);
  if (show3d) {
    buildOrderBookScene(frame, prev, frames, opts);
  } else {
    render2DLadder(frame, prev, frames);
  }
  renderReadouts(frame, frames);
  renderDepthHistory(frames, currentStep());

  if (plate === "replay") {
    renderStepTape();
    syncTransport();
  }
}

function syncLiveActionBar(frame) {
  const bar = dom["order-action-bar"];
  if (state.plate !== "live" || !state.selectedOrderId || !frame) {
    bar.hidden = true;
    return;
  }
  const bid = frame.bids.find((o) => o.orderId === state.selectedOrderId);
  const ask = frame.asks.find((o) => o.orderId === state.selectedOrderId);
  const ord = bid || ask;
  if (!ord) {
    bar.hidden = true;
    return;
  }
  const side = bid ? "BUY" : "SELL";
  dom["order-action-summary"].textContent = `Selected #${ord.orderId} · ${side} ${ord.quantity} @ ${ord.price}`;
  bar.hidden = false;
}

function selectLiveOrder(orderId) {
  state.selectedOrderId = state.selectedOrderId === orderId ? null : orderId;
  renderAll({ keepFx: true });
}

/* ---------- Playback & Trace Loading ---------- */

function stopPlayback() {
  state.playing = false;
  if (state.playTimer) {
    clearInterval(state.playTimer);
    state.playTimer = null;
  }
  syncTransport();
}

function togglePlayback() {
  if (state.plate !== "replay") return;
  const max = Math.max(0, state.replayFrames.length - 1);
  if (state.playing) {
    stopPlayback();
    return;
  }
  if (state.replayStep >= max) {
    state.replayStep = 0;
    renderAll({ animate: false });
  }
  state.playing = true;
  syncTransport();
  state.playTimer = setInterval(() => {
    if (state.replayStep < max) {
      goToStep(state.replayStep + 1, true);
    } else {
      stopPlayback();
    }
  }, PLAY_INTERVAL_MS);
}

function goToStep(idx, animate = true) {
  const max = Math.max(0, state.replayFrames.length - 1);
  state.replayStep = Math.max(0, Math.min(max, idx));
  renderAll({ animate });
}

async function loadStaticTrace(key) {
  stopPlayback();
  state.traceKey = key;
  document.querySelectorAll("[data-trace]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.trace === key));
  });

  try {
    let data = state.traceCache.get(key);
    if (!data) {
      const resp = await fetch(TRACE_PATHS[key]);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      data = await resp.json();
      state.traceCache.set(key, data);
    }
    dom["load-error"].hidden = true;
    state.replayFrames = data.frames || [];
    state.replayStep = Math.min(state.replayFrames.length - 1, key === "rejections" ? 4 : 6);
    renderAll({ animate: false });
  } catch (err) {
    dom["load-error"].hidden = false;
    dom["load-error"].textContent = `Could not load trace "${key}": ${err.message}`;
  }
}

async function probeLiveApi() {
  const host = window.location.hostname;
  if (host !== "127.0.0.1" && host !== "localhost") return;
  try {
    const resp = await fetch(`/api/trace?events=${encodeURIComponent(buildScenario())}`);
    if (!resp.ok) return;
    const data = await resp.json();
    if (data && Array.isArray(data.frames)) {
      state.liveApiAvailable = true;
      dom["toggle-params-btn"].hidden = false;
      renderAll({ keepFx: true });
    }
  } catch {
    // Static hosting: expected and fine.
  }
}

async function runLiveApiScenario() {
  if (!state.liveApiAvailable) return;
  const text = buildScenario({
    buy1Size: integerText(dom["param-buy1-size"].value || "3", "buy1"),
    buy2Size: integerText(dom["param-buy2-size"].value || "2", "buy2"),
    buy2Price: integerText(dom["param-buy2-price"].value || "100", "buy2 price"),
    sellPrice: integerText(dom["param-sell-price"].value || "100", "sell price"),
    sellSize: integerText(dom["param-sell-size"].value || "4", "sell size"),
    sellType: dom["param-sell-type"].value,
    modifyFirst: dom["param-modify"].checked,
  });
  try {
    const resp = await fetch(`/api/trace?events=${encodeURIComponent(text)}`);
    if (!resp.ok) return;
    const data = await resp.json();
    state.replayFrames = data.frames || [];
    state.replayStep = Math.max(0, state.replayFrames.length - 1);
    renderAll({ animate: true });
  } catch {
    // ignore transient parameter errors
  }
}

/* ---------- Live Matcher Presets & Order Flow ---------- */

function stopOrderFlow() {
  state.flowRunning = false;
  if (state.flowTimer) {
    clearInterval(state.flowTimer);
    state.flowTimer = null;
  }
  dom["flow-toggle-btn"].setAttribute("aria-pressed", "false");
  dom["flow-toggle-btn"].textContent = "Order Flow";
}

function toggleOrderFlow() {
  if (state.flowRunning) {
    stopOrderFlow();
    return;
  }
  state.flowRunning = true;
  dom["flow-toggle-btn"].setAttribute("aria-pressed", "true");
  dom["flow-toggle-btn"].textContent = "Flow: On";

  const stepFlow = () => {
    if (state.plate !== "live") {
      stopOrderFlow();
      return;
    }
    const f = currentFrame();
    const totalResting = (f?.bids.length || 0) + (f?.asks.length || 0);
    if (totalResting < 3) {
      liveBook.seedBalancedBook();
      renderAll({ animate: true });
      return;
    }
    const roll = Math.random();
    const bBid = Number(bestBidPrice(f) || "100");
    const bAsk = Number(bestAskPrice(f) || "101");
    if (roll < 0.34) {
      const side = Math.random() < 0.5 ? "BUY" : "SELL";
      const price = side === "BUY" ? bBid - Math.floor(Math.random() * 2) : bAsk + Math.floor(Math.random() * 2);
      liveBook.submitAdd({ side, price: Math.max(96, Math.min(105, price)), quantity: 1 + Math.floor(Math.random() * 3) });
    } else if (roll < 0.68) {
      const side = Math.random() < 0.5 ? "BUY" : "SELL";
      const price = side === "BUY" ? bAsk : bBid;
      liveBook.submitAdd({ side, price, quantity: 1 + Math.floor(Math.random() * 2) });
    } else if (roll < 0.85 && f.bids.length > 0) {
      const target = f.bids[0];
      liveBook.submitModify(target.orderId, target.price, target.quantity);
    } else {
      const side = Math.random() < 0.5 ? "BUY" : "SELL";
      const price = side === "BUY" ? bAsk : bBid;
      liveBook.submitAdd({ side, price, quantity: 2, postOnly: true });
    }
    renderAll({ animate: true });
  };

  stepFlow();
  state.flowTimer = setInterval(stepFlow, 1500);
}

function runLivePreset(name) {
  stopOrderFlow();
  state.selectedOrderId = null;

  if (name === "seed") {
    liveBook.seedBalancedBook();
  } else if (name === "clear") {
    liveBook.reset();
  } else if (name === "sweep") {
    liveBook.seedBalancedBook();
    liveBook.submitAdd({ side: "BUY", orderType: "LIMIT", timeInForce: "GTC", price: 103, quantity: 10 });
  } else if (name === "queue-jump") {
    liveBook.seedBalancedBook();
    const f = currentFrame();
    const frontBid = f.bids[0];
    if (frontBid) {
      liveBook.submitModify(frontBid.orderId, frontBid.price, frontBid.quantity);
    }
  } else if (name === "fok-bounce") {
    liveBook.seedBalancedBook();
    liveBook.submitAdd({ side: "SELL", orderType: "LIMIT", timeInForce: "FOK", price: 100, quantity: 12 });
  } else if (name === "post-only") {
    liveBook.seedBalancedBook();
    liveBook.submitAdd({ side: "SELL", orderType: "LIMIT", timeInForce: "GTC", price: 100, quantity: 2, postOnly: true });
  }
  renderAll({ animate: true });
}

/* ---------- Plate / View / Backend Switching ---------- */

function switchPlate(plate) {
  if (state.plate === plate) return;
  stopPlayback();
  stopOrderFlow();
  stopFx();
  state.plate = plate;
  state.hoveredBlock = null;
  document.querySelectorAll(".studio-tab").forEach((tab) => {
    tab.setAttribute("aria-selected", String(tab.dataset.plate === plate));
  });
  renderAll({ animate: false });
}

function switchView(view) {
  if (state.view === view) return;
  state.view = view;
  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.view === view));
  });
  renderAll({ keepFx: true });
}

function switchBackend(kind) {
  if (state.backendKind === kind) return;
  state.backendKind = kind;
  document.querySelectorAll("[data-backend]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.backend === kind));
  });
  renderAll({ animate: false });
}

/* ---------- Lightweight C++ Syntax Highlighter (runtime only) ---------- */

function highlightCodeBlocks() {
  const kw = /\b(using|struct|const|if|return)\b/g;
  const ty = /\b(std::map|std::list|std::greater|std::less|std::min|Price|PriceLevel|Quantity|Order|Side)\b/g;

  document.querySelectorAll(".code-block code").forEach((code) => {
    const raw = code.textContent;
    const escaped = raw
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    const highlighted = escaped
      .replace(ty, '<span class="tok-ty">$1</span>')
      .replace(kw, '<span class="tok-kw">$1</span>');
    code.innerHTML = highlighted;
  });
}

/* ---------- Event Wiring ---------- */

function wireEvents() {
  // Studio plate tabs
  document.querySelectorAll(".studio-tab").forEach((tab) => {
    tab.addEventListener("click", () => switchPlate(tab.dataset.plate));
  });

  // Replay trace switcher
  document.querySelectorAll("[data-trace]").forEach((btn) => {
    btn.addEventListener("click", () => loadStaticTrace(btn.dataset.trace));
  });

  // View switcher (3D Iso | 2D Ladder)
  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  // Backend switcher
  document.querySelectorAll("[data-backend]").forEach((btn) => {
    btn.addEventListener("click", () => switchBackend(btn.dataset.backend));
  });

  // Sound toggle
  dom["sound-toggle"].addEventListener("click", () => {
    const on = ordaAudio.toggle();
    dom["sound-toggle"].setAttribute("aria-pressed", String(on));
    dom["sound-toggle"].textContent = on ? "Sound: On" : "Sound: Off";
  });

  // Reset Camera
  dom["reset-cam-btn"].addEventListener("click", () => {
    activeCam().reset();
    renderAll({ keepFx: true });
  });

  // Live C++ parameter drawer toggle
  dom["toggle-params-btn"].addEventListener("click", () => {
    state.paramsOpen = !state.paramsOpen;
    dom["toggle-params-btn"].setAttribute("aria-expanded", String(state.paramsOpen));
    renderAll({ keepFx: true });
  });

  dom["parameter-panel"].addEventListener("change", runLiveApiScenario);

  // Replay Transport
  dom["previous-button"].addEventListener("click", () => {
    stopPlayback();
    goToStep(state.replayStep - 1, true);
  });
  dom["next-button"].addEventListener("click", () => {
    stopPlayback();
    goToStep(state.replayStep + 1, true);
  });
  dom["play-button"].addEventListener("click", togglePlayback);
  dom["step-slider"].addEventListener("input", (e) => {
    const targetStep = Number(e.target.value);
    stopPlayback();
    goToStep(targetStep, false);
  });

  // Live Matcher Side & Type & Submit
  document.querySelectorAll("[data-side]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.liveSide = btn.dataset.side;
      document.querySelectorAll("[data-side]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.dataset.side === state.liveSide));
      });
    });
  });

  dom["live-type"].addEventListener("change", () => {
    const isMkt = dom["live-type"].value === "MARKET";
    dom["live-price-wrap"].style.opacity = isMkt ? "0.45" : "1";
    dom["live-price"].disabled = isMkt;
  });

  dom["dock-live"].addEventListener("submit", (e) => {
    e.preventDefault();
    stopOrderFlow();
    const mode = dom["live-type"].value;
    const price = Number(dom["live-price"].value || 100);
    const quantity = Number(dom["live-qty"].value || 1);
    const cfg = {
      side: state.liveSide,
      price,
      quantity,
      orderType: mode === "MARKET" ? "MARKET" : "LIMIT",
      timeInForce: mode === "IOC" ? "IOC" : mode === "FOK" ? "FOK" : "GTC",
      postOnly: mode === "POST_ONLY",
    };
    liveBook.submitAdd(cfg);
    renderAll({ animate: true });
  });

  // Live Presets & Order Flow
  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => runLivePreset(btn.dataset.preset));
  });
  dom["flow-toggle-btn"].addEventListener("click", toggleOrderFlow);

  // Selected Order Contextual Actions
  dom["act-cancel"].addEventListener("click", () => {
    if (!state.selectedOrderId) return;
    liveBook.submitCancel(state.selectedOrderId);
    state.selectedOrderId = null;
    renderAll({ animate: true });
  });

  dom["act-resend"].addEventListener("click", () => {
    const f = currentFrame();
    const ord = [...(f?.bids || []), ...(f?.asks || [])].find((o) => o.orderId === state.selectedOrderId);
    if (!ord) return;
    liveBook.submitModify(ord.orderId, ord.price, ord.quantity);
    renderAll({ animate: true });
  });

  dom["act-price-up"].addEventListener("click", () => {
    const f = currentFrame();
    const ord = [...(f?.bids || []), ...(f?.asks || [])].find((o) => o.orderId === state.selectedOrderId);
    if (!ord) return;
    liveBook.submitModify(ord.orderId, Number(ord.price) + 1, ord.quantity);
    renderAll({ animate: true });
  });

  dom["act-price-down"].addEventListener("click", () => {
    const f = currentFrame();
    const ord = [...(f?.bids || []), ...(f?.asks || [])].find((o) => o.orderId === state.selectedOrderId);
    if (!ord) return;
    liveBook.submitModify(ord.orderId, Math.max(1, Number(ord.price) - 1), ord.quantity);
    renderAll({ animate: true });
  });

  dom["act-dismiss"].addEventListener("click", () => {
    state.selectedOrderId = null;
    renderAll({ keepFx: true });
  });

  // Plate 03 Backend operations
  const pickPrice = (side) => {
    const pool = side === "BUY" ? [100, 99, 98, 97, 96] : [101, 102, 103, 104, 105];
    return pool[backendModel.nextOrderId % pool.length];
  };
  dom["bk-add-bid"].addEventListener("click", () => {
    backendModel.addOrder("BUY", pickPrice("BUY"), 1 + (backendModel.nextOrderId % 4));
    ordaAudio.tone(0.3);
    renderAll({ animate: false });
  });
  dom["bk-add-ask"].addEventListener("click", () => {
    backendModel.addOrder("SELL", pickPrice("SELL"), 1 + (backendModel.nextOrderId % 4));
    ordaAudio.tone(0.65);
    renderAll({ animate: false });
  });
  dom["bk-cancel-front"].addEventListener("click", () => {
    const ok = backendModel.cancelFrontBid();
    if (ok) ordaAudio.tone(0.15, { slideTo: 180 });
    else ordaAudio.thud();
    renderAll({ animate: false });
  });
  dom["bk-modify-front"].addEventListener("click", () => {
    const ok = backendModel.modifyFrontBid();
    if (ok) ordaAudio.tone(0.5, { slideTo: 540 });
    else ordaAudio.thud();
    renderAll({ animate: false });
  });
  dom["bk-reset"].addEventListener("click", () => {
    backendModel.seedDefault();
    renderAll({ animate: false });
  });

  // Delegated zero-rebuild Hover HUD + Click interaction on 3D SVG
  const svg = dom["iso-stage"];
  svg.addEventListener("pointermove", (e) => {
    if (svg.classList.contains("is-orbiting")) return;
    const hit = e.target.closest("[data-block-key]");
    const key = hit ? hit.getAttribute("data-block-key") : null;
    if (key === state.hoveredBlock) return;
    state.hoveredBlock = key;
    renderHoverHud(key ? state.blockMeta.get(key) : null);
  });

  svg.addEventListener("pointerleave", () => {
    if (state.hoveredBlock !== null) {
      state.hoveredBlock = null;
      renderHoverHud(null);
    }
  });

  svg.addEventListener("click", (e) => {
    if (state.plate !== "live") return;
    const blockHit = e.target.closest("[data-order-id]");
    if (blockHit) {
      selectLiveOrder(blockHit.getAttribute("data-order-id"));
      return;
    }
    const priceHit = e.target.closest("[data-price]");
    if (priceHit) {
      const p = priceHit.getAttribute("data-price");
      dom["live-price"].value = p;
      ordaAudio.tone(0.5, { dur: 0.09 });
    }
  });

  // Attach orbit drag to both cameras via proxy adapter
  const camProxy = {
    get state() {
      return activeCam().state;
    },
    reset() {
      activeCam().reset();
    },
  };
  attachOrbitDrag(svg, camProxy, () => {
    renderAll({ keepFx: true });
  });

  // Keyboard shortcuts (Space blurs focused button so it never double-toggles!)
  window.addEventListener("keydown", (e) => {
    const tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;

    if (e.key === "1") {
      switchPlate("replay");
    } else if (e.key === "2") {
      switchPlate("live");
    } else if (e.key === "3") {
      switchPlate("backends");
    } else if (e.key === " " && state.plate === "replay") {
      e.preventDefault();
      if (document.activeElement && document.activeElement.tagName === "BUTTON") {
        document.activeElement.blur();
      }
      togglePlayback();
    } else if (e.key === "ArrowRight" && state.plate === "replay") {
      e.preventDefault();
      stopPlayback();
      goToStep(state.replayStep + 1, true);
    } else if (e.key === "ArrowLeft" && state.plate === "replay") {
      e.preventDefault();
      stopPlayback();
      goToStep(state.replayStep - 1, true);
    } else if (e.key === "r" || e.key === "R") {
      activeCam().reset();
      renderAll({ keepFx: true });
    } else if (e.key === "m" || e.key === "M") {
      dom["sound-toggle"].click();
    }
  });
}

/* ---------- Bootstrap ---------- */

async function init() {
  bindDom();
  highlightCodeBlocks();
  wireEvents();
  window.matchMedia("(max-width: 600px)").addEventListener("change", () => renderAll({ keepFx: true }));
  await loadStaticTrace("default");
  probeLiveApi();
}

document.addEventListener("DOMContentLoaded", init);
