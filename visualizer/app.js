import {
  buildScenario, depthByEvent, depthProfile, groupOrders, integerText, priceScale, stepLinePath,
} from "./trace.mjs";

const eventList = document.querySelector("#event-list");
const selectedTitle = document.querySelector("#selected-title");
const eventSummary = document.querySelector("#event-summary");
const eventExplanation = document.querySelector("#event-explanation");
const prediction = document.querySelector("#prediction");
const predictionText = document.querySelector("#prediction-text");
const stepNumber = document.querySelector("#step-number");
const bestPrices = document.querySelector("#best-prices");
const ladderWrap = document.querySelector("#ladder-wrap");
const priceLadder = document.querySelector("#price-ladder");
const depthChart = document.querySelector("#depth-chart");
const depthHistoryChart = document.querySelector("#depth-history-chart");
const bidAxis = document.querySelector("#bid-axis");
const askAxis = document.querySelector("#ask-axis");
const deltaNote = document.querySelector("#delta-note");
const tradeList = document.querySelector("#trade-list");
const emptyTrades = document.querySelector("#empty-trades");
const previousButton = document.querySelector("#previous-button");
const playButton = document.querySelector("#play-button");
const nextButton = document.querySelector("#next-button");
const stepSlider = document.querySelector("#step-slider");
const loadError = document.querySelector("#load-error");
const workbench = document.querySelector(".workbench");
const parameterPanel = document.querySelector("#parameter-panel");
const scenarioAction = document.querySelector("#scenario-action");
const scenarioButtons = [...document.querySelectorAll(".scenario-button")];
const selectedPanel = document.querySelector(".selected-panel");
const tradesPanel = document.querySelector(".trades-panel");

const parameterFields = {
  buy1Size: document.querySelector("#param-buy1-size"),
  buy2Size: document.querySelector("#param-buy2-size"),
  buy2Price: document.querySelector("#param-buy2-price"),
  sellPrice: document.querySelector("#param-sell-price"),
  sellSize: document.querySelector("#param-sell-size"),
  sellType: document.querySelector("#param-sell-type"),
  modifyFirst: document.querySelector("#param-modify"),
};

const SVG_NS = "http://www.w3.org/2000/svg";

let frames = [];
// The hosted page offers the counterfactual as a second checked-in trace rather
// than as a re-run of the engine. The dev server keeps the switch hidden,
// because the parameter panel there can already build both runs.
let defaultFrames = [];
let alternateFrames = null;
let showingAlternate = false;
let currentStep = 0;
let playbackTimer = null;
let priceLevels = [];
let maximumCumulativeDepth = 0n;
let history = { bid: [], ask: [] };
let liveMode = false;
let requestSerial = 0;
let parameterTimer = null;

function validateTrace(trace) {
  if (trace?.schema !== "orda-book/replay-trace/v1" || !Array.isArray(trace.frames)) {
    throw new Error("The replay file uses an unsupported format.");
  }
  if (trace.frames.length < 1 || trace.frames.length > 501) {
    throw new Error("The replay must contain between 1 and 500 events.");
  }

  for (const [index, frame] of trace.frames.entries()) {
    if (frame?.step !== index || !Array.isArray(frame.bids) || !Array.isArray(frame.asks) ||
        !Array.isArray(frame.trades) || typeof frame.accepted !== "boolean") {
      throw new Error(`Replay step ${index} is incomplete.`);
    }
    for (const order of [...frame.bids, ...frame.asks]) {
      integerText(order?.orderId, "order ID");
      if (integerText(order.price, "order price") <= 0n || integerText(order.quantity, "order quantity") <= 0n) {
        throw new Error(`Replay step ${index} contains a non-positive order.`);
      }
    }
    for (const trade of frame.trades) {
      integerText(trade?.restingOrderId, "resting order ID");
      integerText(trade?.incomingOrderId, "incoming order ID");
      if (integerText(trade.price, "trade price") <= 0n || integerText(trade.quantity, "trade quantity") <= 0n ||
          !["BUY", "SELL"].includes(trade.aggressorSide)) {
        throw new Error(`Replay step ${index} contains an invalid trade.`);
      }
    }
    if (index === 0 && frame.event !== null) {
      throw new Error("The first replay step must be the empty book.");
    }
    if (index > 0 && (!frame.event || !["add", "cancel", "modify"].includes(frame.event.kind))) {
      throw new Error(`Replay step ${index} has no recognized event.`);
    }
  }
  return trace.frames;
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function svgNode(tag, className) {
  const element = document.createElementNS(SVG_NS, tag);
  if (className) element.setAttribute("class", className);
  return element;
}

function svgPath(className, d) {
  const element = svgNode("path", className);
  element.setAttribute("d", d);
  return element;
}

function sideName(side) {
  return side === "BUY" ? "Buy" : "Sell";
}

function eventLabel(event) {
  if (!event) return "Empty book";
  if (event.kind === "add") {
    // A market order has no price, so the engine's 0 placeholder never shows.
    const at = event.orderType === "MARKET" ? "" : ` @ ${event.price}`;
    return `${sideName(event.side)} ${event.orderType === "MARKET" ? "market " : ""}${event.quantity}${at}`;
  }
  if (event.kind === "cancel") return `Cancel order #${event.orderId}`;
  return `Modify #${event.orderId} to ${event.quantity} @ ${event.price}`;
}

function eventHeadline(frame) {
  if (frame.accepted === false) return "Rejected by the engine";
  const event = frame.event;
  if (!event) return "Starting position";
  if (event.kind === "add") {
    const at = event.orderType === "MARKET" ? "at the best price" : `at ${event.price}`;
    return `${sideName(event.side)} ${event.quantity} ${at}`;
  }
  if (event.kind === "cancel") return `Cancel order #${event.orderId}`;
  return `Modify order #${event.orderId}`;
}

const rejectionReason = {
  duplicate_order_id: "That order id is already resting in the book.",
  unknown_order_id: "No resting order has that id.",
  invalid_price: "The price has to be a positive integer.",
  invalid_quantity: "The quantity has to be a positive integer.",
  quantity_overflow: "The book already holds that much size at once.",
  capacity_exceeded: "The engine is at its reserved order capacity.",
  price_out_of_range: "That price is outside the engine's configured range.",
  insufficient_liquidity: "Not enough resting size to fill the whole order.",
  would_take_liquidity: "Post-only may not trade on arrival, and this order would.",
};

function tradeQuantity(trades) {
  return trades.reduce((total, trade) => total + integerText(trade.quantity, "trade quantity"), 0n);
}

function findOrder(frame, orderId) {
  return [...frame.bids, ...frame.asks].find((order) => order.orderId === orderId);
}

function prepareBookScale() {
  ({ priceLevels, maximumCumulativeDepth } = priceScale(frames));
  history = depthByEvent(frames, priceLevels);
}

function renderAxis() {
  for (const axis of [bidAxis, askAxis]) {
    axis.textContent = maximumCumulativeDepth.toString();
  }
}

function describeEvent(frame) {
  if (frame.accepted === false) {
    return [
      `The engine refused order #${frame.event.orderId}.`,
      rejectionReason[frame.error] ?? `The engine reported ${frame.error}.`,
    ];
  }

  const event = frame.event;
  if (!event) {
    return [
      "The book starts empty. Move through the list to see orders queue and match.",
      "A resting order waits until a new order can trade with it.",
    ];
  }

  if (event.kind === "cancel") {
    return [
      `Order #${event.orderId} was removed from the book.`,
      "Canceling an order does not create a trade.",
    ];
  }

  if (event.kind === "modify") {
    const changedOrder = findOrder(frame, event.orderId);
    const previousFrame = frames[frame.step - 1];
    const previousOrder = previousFrame ? findOrder(previousFrame, event.orderId) : undefined;
    const samePrice = previousOrder?.price === event.price;
    const sameSize = previousOrder?.quantity === event.quantity;
    const summary = frame.trades.length
      ? `Order #${event.orderId} changed, then matched ${tradeQuantity(frame.trades)} units.`
      : samePrice && sameSize
        ? `Order #${event.orderId} was re-sent with the same price and size.`
        : `Order #${event.orderId} moved to ${event.quantity} at ${event.price}.`;
    // Re-sending an order at its own price is the clearest case of the rule:
    // nothing about the order changed except its place in the queue.
    const explanation = !changedOrder
      ? "The modified order did not leave a resting remainder."
      : samePrice
        ? "A change is a cancel and replace, so the order went to the back of its price queue rather than keeping its place."
        : "A modified order joins the back of its new price queue.";
    return [summary, explanation];
  }

  if (frame.trades.length === 0) {
    const rests = findOrder(frame, event.orderId);
    const previousFrame = frames[frame.step - 1];
    const previousOrders = event.side === "BUY" ? previousFrame.bids : previousFrame.asks;
    const olderOrder = previousOrders.find((order) => order.price === event.price);
    if (rests && olderOrder) {
      return [
        `${sideName(event.side)} order #${event.orderId} joined behind #${olderOrder.orderId} at ${event.price}.`,
        `The older ${sideName(event.side).toLowerCase()} keeps its place at this price.`,
      ];
    }
    return [
      `${sideName(event.side)} order #${event.orderId} joined at ${event.price}.`,
      rests ? "No opposite order could trade at this price, so the order waits in the book." : "No compatible resting order was available. Nothing was added to the book.",
    ];
  }

  const total = tradeQuantity(frame.trades);
  const remainder = findOrder(frame, event.orderId);
  const summary = remainder
    ? `${sideName(event.side)} order #${event.orderId} traded ${total}; ${remainder.quantity} remain at ${remainder.price}.`
    : `${sideName(event.side)} order #${event.orderId} traded ${total} across ${frame.trades.length} fill${frame.trades.length === 1 ? "" : "s"}.`;
  return [summary, "The order crossed the best available price. At one price, arrival order decides who fills first."];
}

// One resting order, as a ticket. The trace lists each side in queue order, so
// the position number is the FIFO position the whole page is about. It is
// written out rather than implied by colour, and a ticket that just gave up
// size says so in the same row.
function renderTicket(order, position, filled, isNew, animate) {
  const ticket = node("span", "ticket");
  if (animate && isNew) ticket.classList.add("is-arriving");
  if (animate && filled > 0n) ticket.classList.add("is-filled");
  ticket.dataset.orderId = order.orderId;
  ticket.append(
    node("span", "ticket-position", String(position)),
    node("span", "ticket-orders", `#${order.orderId} · ${order.quantity}`),
  );
  if (filled > 0n) {
    const unit = filled === 1n ? "unit" : "units";
    const delta = node("span", "ticket-delta", `−${filled}`);
    delta.setAttribute("aria-hidden", "true");
    ticket.append(node("span", "visually-hidden", `${filled} ${unit} filled on this step`), delta);
  } else {
    ticket.append(node("span", "ticket-delta"));
  }
  return ticket;
}

function renderSideCell(group, cumulative, side, filledById, newOrderIds, animate) {
  const cell = node("div", `side-cell ${side}-side`);
  cell.setAttribute("role", "cell");
  if (cumulative !== null) {
    const unit = cumulative === 1n ? "unit" : "units";
    const label = node("span", "depth-value", `${cumulative} ${unit} from the touch`);
    label.dataset.cumulative = cumulative.toString();
    label.dataset.max = maximumCumulativeDepth.toString();
    cell.append(label);
  }
  const list = node("span", "ticket-list");
  if (group) {
    for (const [position, order] of group.orders.entries()) {
      list.append(renderTicket(order, position + 1, filledById.get(order.orderId) ?? 0n, newOrderIds.has(order.orderId), animate));
    }
  }
  cell.append(list);
  return cell;
}

// Read from the stylesheet so the band and the axis label cannot drift apart.
function chartBand() {
  const declared = getComputedStyle(document.documentElement).getPropertyValue("--chart-span");
  const percent = Number.parseFloat(declared);
  return Number.isFinite(percent) && percent > 0 ? percent / 100 : 0.76;
}

function chartGeometry() {
  const ladder = priceLadder.getBoundingClientRect();
  const wrap = ladderWrap.getBoundingClientRect();
  const priceCell = priceLadder.querySelector(".price-cell");
  const buyBand = priceLadder.querySelector(".chart-cell-buy")?.getBoundingClientRect();
  const askBand = priceLadder.querySelector(".chart-cell-ask")?.getBoundingClientRect();
  const offsetX = ladder.left - wrap.left;
  const priceLeft = priceCell ? priceCell.getBoundingClientRect().left - wrap.left : ladder.width / 3;
  const priceRight = priceCell ? priceCell.getBoundingClientRect().right - wrap.left : (ladder.width * 2) / 3;
  const band = chartBand();
  // Each bar runs from the price column out to the outer edge of its own chart
  // column, which is where the order text starts.
  return {
    offsetX,
    width: ladder.width,
    height: ladder.height,
    priceLeft,
    priceRight,
    rowHeight: priceLevels.length > 0 ? ladder.height / priceLevels.length : 0,
    bidSpan: Math.max(0, priceLeft - (buyBand ? buyBand.left - wrap.left : 0)) * band,
    askSpan: Math.max(0, (askBand ? askBand.right - wrap.left : ladder.width) - priceRight) * band,
  };
}

function profileOutline(profile, rowHeight, xOf, axisX) {
  const points = [];
  const tips = [];
  let firstY = null;
  let lastY = 0;
  for (const [index, value] of profile.entries()) {
    if (value === null) continue;
    const x = xOf(value);
    const top = index * rowHeight;
    const bottom = top + rowHeight;
    if (firstY === null) firstY = top;
    points.push([x, top], [x, bottom]);
    tips.push({ x, y: top + rowHeight / 2, value });
    lastY = bottom;
  }
  if (points.length === 0) return null;
  const trace = points.map(([x, y]) => `L ${x.toFixed(2)} ${y.toFixed(2)}`).join(" ");
  return {
    edge: `M ${axisX.toFixed(2)} ${firstY.toFixed(2)} ${trace}`,
    area: `M ${axisX.toFixed(2)} ${firstY.toFixed(2)} ${trace} L ${axisX.toFixed(2)} ${lastY.toFixed(2)} Z`,
    tips,
  };
}

const EDGE_DRAW_MS = 380;
const SWEEP_MS = 620;
let motionTimers = [];

// Motion is decoration on top of a redraw, so it is skipped when the reader has
// asked for less of it. The stylesheet's reduced-motion block stays as the
// backstop for the animations that are already unconditional.
function motionAllowed() {
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function afterMotion(delay, action) {
  motionTimers.push(window.setTimeout(action, delay));
  return action;
}

function clearMotionTimers() {
  for (const timer of motionTimers) window.clearTimeout(timer);
  motionTimers = [];
}

function depthScale(axisX, span, bid) {
  return (value) => axisX +
    (bid ? -1 : 1) * (Number((value * 1000n) / maximumCumulativeDepth) / 1000) * span;
}

// The edge draws itself outward from the price axis rather than appearing. A
// step-line has no natural tween, and dash offset is the one property that can
// be animated on an SVG path without measuring the path first.
function drawEdgeIn(path) {
  if (!motionAllowed()) return;
  let length = 0;
  try {
    length = path.getTotalLength();
  } catch {
    return;
  }
  if (!Number.isFinite(length) || length === 0) return;
  path.style.strokeDasharray = String(length);
  path.style.strokeDashoffset = String(length);
  path.classList.add("is-drawing");
  // The offset is released on the next frame so the transition has a start
  // value to move from.
  requestAnimationFrame(() => {
    if (path.isConnected) path.style.strokeDashoffset = "0";
  });
  afterMotion(EDGE_DRAW_MS, () => {
    path.classList.remove("is-drawing");
    path.style.removeProperty("stroke-dasharray");
    path.style.removeProperty("stroke-dashoffset");
  });
}

function drawProfileSide(group, profile, side, geometry, withLabels, reveal = false) {
  const bid = side === "buy";
  const axisX = bid ? geometry.priceLeft : geometry.priceRight;
  const span = bid ? geometry.bidSpan : geometry.askSpan;
  const xOf = depthScale(axisX, span, bid);
  const outline = profileOutline(profile, geometry.rowHeight, xOf, axisX);
  if (!outline) return;

  group.append(svgPath(`depth-area depth-area-${side}`, outline.area));
  const edge = svgPath(`depth-edge depth-edge-${side}`, outline.edge);
  group.append(edge);
  // Only on a step. A resize redraws the same profile, and replaying the draw
  // on every resize frame would make the edges flicker under a dragging window.
  if (reveal) drawEdgeIn(edge);
  if (!withLabels) return;

  for (const tip of outline.tips) {
    const text = svgNode("text", `depth-tip depth-tip-${side}`);
    text.textContent = tip.value.toString();
    text.setAttribute("x", (bid ? tip.x - 4 : tip.x + 4).toFixed(2));
    text.setAttribute("y", (tip.y + 3).toFixed(2));
    text.setAttribute("text-anchor", bid ? "end" : "start");
    group.append(text);
  }
}

function renderDepthChart(previousFrame, animate, reveal = false) {
  const frame = frames[currentStep];
  const geometry = chartGeometry();
  depthChart.replaceChildren();
  if (geometry.width === 0 || geometry.height === 0) return;
  depthChart.setAttribute("viewBox", `0 0 ${geometry.width} ${geometry.height}`);

  const current = svgNode("g");
  if (maximumCumulativeDepth > 0n) {
    for (const x of [geometry.priceLeft - geometry.bidSpan, geometry.priceRight + geometry.askSpan]) {
      const line = svgNode("line", "depth-max-line");
      line.setAttribute("x1", x.toFixed(2));
      line.setAttribute("x2", x.toFixed(2));
      line.setAttribute("y1", "0");
      line.setAttribute("y2", geometry.height.toFixed(2));
      current.append(line);
    }
  }

  const bidProfile = depthProfile(frame.bids, true, priceLevels);
  const askProfile = depthProfile(frame.asks, false, priceLevels);
  drawProfileSide(current, bidProfile, "buy", geometry, true, reveal);
  drawProfileSide(current, askProfile, "ask", geometry, true, reveal);
  depthChart.append(current);

  if (!animate || !previousFrame) return;

  // Both the sweep and the ghost describe the change rather than the new state,
  // and a shape that appears and vanishes without a fade is a flash. Under
  // reduced motion the reader gets the new profile and the − marks instead.
  if (!motionAllowed()) return;

  const previousBid = depthProfile(previousFrame.bids, true, priceLevels);
  const previousAsk = depthProfile(previousFrame.asks, false, priceLevels);
  const hasPrevious = previousBid.some((value) => value !== null) || previousAsk.some((value) => value !== null);
  if (!hasPrevious) return;

  // Where each side lost depth, draw a short leaf stroke along the row it left
  // from. The new edge already shows the new size; this shows the size that
  // went, and at which price, which is the part the ghost cannot say.
  const sweeps = svgNode("g", "depth-sweep");
  let swept = 0;
  for (const [side, previous, current] of [
    ["buy", previousBid, bidProfile],
    ["ask", previousAsk, askProfile],
  ]) {
    const bid = side === "buy";
    const axisX = bid ? geometry.priceLeft : geometry.priceRight;
    const span = bid ? geometry.bidSpan : geometry.askSpan;
    const xOf = depthScale(axisX, span, bid);
    for (const [index, before] of previous.entries()) {
      const after = current[index];
      if (before === null || after === null || after >= before) continue;
      const y = index * geometry.rowHeight + geometry.rowHeight / 2;
      const line = svgNode("line", `sweep-line sweep-line-${side}`);
      line.setAttribute("x1", xOf(before).toFixed(2));
      line.setAttribute("x2", xOf(after).toFixed(2));
      line.setAttribute("y1", y.toFixed(2));
      line.setAttribute("y2", y.toFixed(2));
      line.style.animationDelay = `${swept * 135}ms`;
      sweeps.append(line);
      swept += 1;
    }
  }
  if (swept > 0) {
    depthChart.append(sweeps);
    afterMotion(SWEEP_MS, () => sweeps.remove());
  }

  // The old profile fades out beside the new one. Path data cannot be
  // transitioned when a side's row range changes, and seeing both shapes at
  // once says more than a morph would.
  const ghost = svgNode("g", "depth-ghost is-visible");
  drawProfileSide(ghost, previousBid, "buy", geometry, false);
  drawProfileSide(ghost, previousAsk, "ask", geometry, false);
  depthChart.append(ghost);
  afterMotion(SWEEP_MS, () => ghost.remove());
}

function renderHistory(reveal = false) {
  depthHistoryChart.replaceChildren();
  const width = depthHistoryChart.getBoundingClientRect().width || ladderWrap.getBoundingClientRect().width;
  const height = 76;
  if (width === 0) return;
  depthHistoryChart.setAttribute("viewBox", `0 0 ${width} ${height}`);

  const padX = 8;
  const padTop = 10;
  const padBottom = 14;
  const baselineY = height - padBottom;
  const count = history.bid.length;
  // The x axis spans the whole replay so it never moves under the reader, but
  // only the events already reached are drawn. Stepping through should not
  // hand over the answer before you get there.
  const shown = Math.min(currentStep + 1, count);
  const xOf = (index) => (count <= 1 ? padX : padX + (index * (width - 2 * padX)) / (count - 1));
  const yOf = (value) => baselineY -
    (maximumCumulativeDepth === 0n ? 0 : (Number((value * 1000n) / maximumCumulativeDepth) / 1000) * (baselineY - padTop));

  const topGuide = svgNode("line", "history-guide");
  topGuide.setAttribute("x1", String(padX));
  topGuide.setAttribute("x2", (width - padX).toFixed(2));
  topGuide.setAttribute("y1", String(padTop));
  topGuide.setAttribute("y2", String(padTop));
  depthHistoryChart.append(topGuide);

  const baseline = svgNode("line", "history-baseline");
  baseline.setAttribute("x1", String(padX));
  baseline.setAttribute("x2", (width - padX).toFixed(2));
  baseline.setAttribute("y1", String(baselineY));
  baseline.setAttribute("y2", String(baselineY));
  depthHistoryChart.append(baseline);

  for (let index = 0; index < count; index += 1) {
    const tick = svgNode("line", "history-tick");
    const x = xOf(index).toFixed(2);
    tick.setAttribute("x1", x);
    tick.setAttribute("x2", x);
    tick.setAttribute("y1", String(baselineY));
    tick.setAttribute("y2", String(baselineY + 4));
    depthHistoryChart.append(tick);
  }

  const cursor = svgNode("line", "history-cursor");
  cursor.setAttribute("x1", xOf(currentStep).toFixed(2));
  cursor.setAttribute("x2", xOf(currentStep).toFixed(2));
  cursor.setAttribute("y1", String(padTop - 4));
  cursor.setAttribute("y2", String(baselineY + 4));
  depthHistoryChart.append(cursor);

  if (shown > 0) {
    for (const [values, side] of [[history.bid, "bid"], [history.ask, "ask"]]) {
      const path = stepLinePath(Array.from({ length: shown }, (_, index) => ({
        x: xOf(index),
        y: yOf(values[index]),
      })));
      const line = svgPath(`history-line history-line-${side}`, path);
      depthHistoryChart.append(line);
      if (reveal) drawEdgeIn(line);
      for (let index = 0; index < shown; index += 1) {
        const isCurrent = index === shown - 1;
        const dot = svgNode("circle", `history-dot history-dot-${side}${isCurrent ? " is-current" : ""}`);
        dot.setAttribute("cx", xOf(index).toFixed(2));
        dot.setAttribute("cy", yOf(values[index]).toFixed(2));
        dot.setAttribute("r", isCurrent ? "2.8" : "2");
        if (isCurrent && index > 0 && motionAllowed()) {
          dot.classList.add("is-arriving");
        }
        depthHistoryChart.append(dot);
      }
    }
  }

  const bidNow = history.bid[currentStep] ?? 0n;
  const askNow = history.ask[currentStep] ?? 0n;
  depthHistoryChart.setAttribute(
    "aria-label",
    `Cumulative depth by event, up to event ${currentStep} of ${count - 1}. ` +
    `Bids hold ${bidNow} and asks hold ${askNow}, against a maximum of ${maximumCumulativeDepth}.`);
}

function renderBook(frame, previousFrame, animate) {
  const bids = groupOrders(frame.bids);
  const asks = groupOrders(frame.asks);

  priceLadder.replaceChildren();

  const touchedPrices = new Set(frame.trades.map((trade) => trade.price));
  if (frame.accepted !== false && (frame.event?.kind === "add" || frame.event?.kind === "modify")) {
    touchedPrices.add(frame.event.price);
  }
  const previousOrder = frame.event ? findOrder(previousFrame ?? { bids: [], asks: [] }, frame.event.orderId) : undefined;
  if (previousOrder) touchedPrices.add(previousOrder.price);

  const bidProfile = depthProfile(frame.bids, true, priceLevels);
  const askProfile = depthProfile(frame.asks, false, priceLevels);

  // How much each resting order gave up on this step. An order the engine filled
  // away entirely is not in the snapshot at all, so it appears only in the fill
  // receipts; a partially filled one is still in the book and can say so.
  const filledById = new Map();
  for (const trade of frame.trades) {
    filledById.set(
      trade.restingOrderId,
      (filledById.get(trade.restingOrderId) ?? 0n) + integerText(trade.quantity, "trade quantity"),
    );
  }
  // The caption only explains the − mark on a step that has one, but its space
  // is reserved either way so the caption never changes height.
  deltaNote.classList.toggle("is-shown", filledById.size > 0);

  const previousIds = new Set([...(previousFrame?.bids ?? []), ...(previousFrame?.asks ?? [])].map((o) => o.orderId));
  const newOrderIds = new Set(
    [...frame.bids, ...frame.asks]
      .filter((o) => !previousIds.has(o.orderId) || (frame.event?.kind === "modify" && o.orderId === frame.event.orderId))
      .map((o) => o.orderId),
  );

  for (const [index, price] of priceLevels.entries()) {
    const row = node("div", "book-row");
    row.setAttribute("role", "row");
    if (animate && touchedPrices.has(price)) row.classList.add("is-touched");
    if (animate && frame.trades.some((t) => t.price === price)) row.classList.add("is-matched");
    const buyCell = renderSideCell(bids.get(price), bidProfile[index], "buy", filledById, newOrderIds, animate);
    const bidBand = node("span", "chart-cell chart-cell-buy");
    bidBand.setAttribute("aria-hidden", "true");
    const priceCell = node("span", "price-cell", price);
    priceCell.setAttribute("role", "cell");
    const askBand = node("span", "chart-cell chart-cell-ask");
    askBand.setAttribute("aria-hidden", "true");
    const sellCell = renderSideCell(asks.get(price), askProfile[index], "sell", filledById, newOrderIds, animate);
    row.append(buyCell, bidBand, priceCell, askBand, sellCell);
    priceLadder.append(row);
  }

  if (frame.bids.length === 0 && frame.asks.length === 0) {
    bestPrices.textContent = "No resting orders";
  } else {
    const bidPrices = [...bids.keys()].sort((a, b) => integerText(a, "price") > integerText(b, "price") ? -1 : 1);
    const askPrices = [...asks.keys()].sort((a, b) => integerText(a, "price") < integerText(b, "price") ? -1 : 1);
    const bestBid = bidPrices[0];
    const bestAsk = askPrices[0];
    const bidText = bestBid === undefined ? "Best bid ·" : `Best bid ${bestBid}`;
    const askText = bestAsk === undefined ? "Best ask ·" : `Best ask ${bestAsk}`;
    const gapText = bestBid !== undefined && bestAsk !== undefined
      ? ` · gap ${(integerText(bestAsk, "price") - integerText(bestBid, "price")).toString()}`
      : "";
    bestPrices.textContent = `${bidText} · ${askText}${gapText}`;
  }

  clearMotionTimers();
  renderDepthChart(previousFrame, animate, true);
  renderHistory(true);
}

function renderTrades(frame, animate) {
  tradeList.replaceChildren();
  tradeList.classList.toggle("is-animating", animate && frame.trades.length > 0);
  emptyTrades.hidden = frame.trades.length > 0;
  for (const [index, trade] of frame.trades.entries()) {
    const item = node("li", "trade-item");
    if (animate) item.style.animationDelay = `${640 + index * 185}ms`;
    const restingSide = trade.aggressorSide === "BUY" ? "sell" : "buy";
    item.append(
      node("span", "trade-index", String(index + 1).padStart(2, "0")),
      node("span", "trade-counterparty", `Against ${restingSide} #${trade.restingOrderId}`),
      node("span", "trade-values", `${trade.quantity} @ ${trade.price}`),
    );
    tradeList.append(item);
  }
}

function timelineButton(step, label, rejected) {
  const button = node("button", "event-choice");
  button.type = "button";
  button.append(
    node("span", "event-index", String(step).padStart(2, "0")),
    node("span", "event-label", label),
  );
  if (rejected) button.append(node("span", "event-flag", "refused"));
  button.setAttribute("aria-label", rejected
    ? `Step ${step}: rejected, ${label}`
    : `Step ${step}: ${label}`);
  button.addEventListener("click", () => setStep(step));
  return button;
}

function renderTimeline() {
  eventList.replaceChildren();
  const start = node("li");
  start.append(timelineButton(0, "Empty book", false));
  eventList.append(start);

  for (const frame of frames.slice(1)) {
    const item = node("li");
    item.append(timelineButton(frame.step, eventLabel(frame.event), frame.accepted === false));
    eventList.append(item);
  }
}

function updateTimelineSelection() {
  let current = null;
  for (const [index, button] of [...eventList.querySelectorAll("button")].entries()) {
    if (index === currentStep) {
      button.setAttribute("aria-current", "step");
      current = button;
    } else {
      button.removeAttribute("aria-current");
    }
  }
  revealTimelineChip(current);
}

// The tape is a horizontal strip at narrow widths, where a chip can sit outside
// the visible run. Scroll the strip the smallest distance that brings the chip
// back, and only the strip: the page must not move under a reader who is
// watching the book.
function revealTimelineChip(button) {
  if (!button || eventList.scrollWidth <= eventList.clientWidth + 1) return;
  const list = eventList.getBoundingClientRect();
  const chip = button.getBoundingClientRect();
  const inset = 12;
  const left = list.left + inset;
  const right = list.right - inset;
  if (chip.left >= left && chip.right <= right) return;
  eventList.scrollLeft += chip.left < left ? chip.left - left : chip.right - right;
}

function stopPlayback() {
  if (playbackTimer !== null) window.clearInterval(playbackTimer);
  playbackTimer = null;
  playButton.textContent = "Play";
  playButton.setAttribute("aria-label", "Play replay");
  playButton.setAttribute("aria-pressed", "false");
}

// The text half of a step: what happened, and the question to answer before the
// next one. Split out because sizing the rail boxes means rendering every step's
// text once, not only the one on screen.
function renderStepText(frame) {
  const [summary, explanation] = describeEvent(frame);
  selectedTitle.textContent = eventHeadline(frame);
  eventSummary.textContent = summary;
  eventExplanation.textContent = explanation;

  // Ask the reader to commit before the answer appears. The question is only
  // fair when the next event actually has a queue to choose from, so it is
  // driven by the trace: more than one resting order gets filled. It is revealed
  // rather than shown so the panel keeps one height and the rail does not shift
  // as the reader steps.
  const nextFrame = frames[frame.step + 1];
  const restingTouched = new Set(nextFrame?.trades.map((trade) => trade.restingOrderId) ?? []);
  if (restingTouched.size > 1) {
    prediction.classList.add("is-asked");
    predictionText.textContent = `Next: ${eventLabel(nextFrame.event)}. Which resting order fills first?`;
  } else {
    prediction.classList.remove("is-asked");
    predictionText.textContent = "";
  }
}

// A box that resizes while the reader is stepping is a box they watch instead of
// the data, so these two are fixed before stepping starts. Fixing them to the
// worst case any run reaches still left 40px of dead space at the densest step
// and much more everywhere else, so the height is measured from the run on
// screen: every step's text is rendered once, the tallest is kept, and the box
// is fixed there.
function measureRailBoxes() {
  selectedPanel.style.height = "auto";
  tradesPanel.style.height = "auto";

  let tallestSelected = 0;
  let tallestFills = 0;
  for (const frame of frames) {
    renderStepText(frame);
    tallestSelected = Math.max(tallestSelected, Math.ceil(selectedPanel.getBoundingClientRect().height));
    renderTrades(frame, false);
    tallestFills = Math.max(tallestFills, Math.ceil(tradesPanel.getBoundingClientRect().height));
  }

  // Put the step that is actually on screen back before fixing the heights, or
  // the measuring pass leaves the last frame's text behind.
  renderStepText(frames[currentStep]);
  renderTrades(frames[currentStep], false);

  selectedPanel.style.height = `${tallestSelected}px`;
  tradesPanel.style.height = `${tallestFills}px`;
}

function setStep(step, { animate = false, keepPlayback = false } = {}) {
  if (!keepPlayback) stopPlayback();
  const previousFrame = frames[currentStep];
  currentStep = Math.max(0, Math.min(step, frames.length - 1));
  const frame = frames[currentStep];
  const shouldAnimate = animate && frame.step !== previousFrame?.step;

  renderStepText(frame);
  stepNumber.textContent = `${currentStep} / ${frames.length - 1}`;
  stepSlider.value = String(currentStep);
  const progress = frames.length > 1 ? (currentStep / (frames.length - 1)) * 100 : 0;
  stepSlider.style.setProperty("--progress", `${progress}%`);
  stepSlider.setAttribute("aria-valuetext", currentStep === 0
    ? "Start of replay"
    : `Step ${currentStep} of ${frames.length - 1}: ${eventLabel(frame.event)}`);
  previousButton.disabled = currentStep === 0;
  nextButton.disabled = currentStep === frames.length - 1;
  updateTimelineSelection();
  workbench.classList.toggle("animate-step", shouldAnimate);
  renderBook(frame, previousFrame, shouldAnimate);
  renderTrades(frame, shouldAnimate);
}

function startPlayback() {
  if (currentStep === frames.length - 1) setStep(0, { keepPlayback: true });
  playButton.textContent = "Pause";
  playButton.setAttribute("aria-label", "Pause replay");
  playButton.setAttribute("aria-pressed", "true");
  playbackTimer = window.setInterval(() => {
    if (currentStep >= frames.length - 1) {
      stopPlayback();
      return;
    }
    setStep(currentStep + 1, { animate: true, keepPlayback: true });
    if (currentStep === frames.length - 1) stopPlayback();
  }, 1500);
}

previousButton.addEventListener("click", () => setStep(currentStep - 1));
nextButton.addEventListener("click", () => setStep(currentStep + 1, { animate: true }));
playButton.addEventListener("click", () => {
  if (playbackTimer === null) startPlayback();
  else stopPlayback();
});
stepSlider.addEventListener("input", () => setStep(Number(stepSlider.value)));

// Chrome's own focus scroll leaves a chip in the strip half cut, so the strip is
// scrolled here instead. Tabbing through the steps is how a keyboard reader
// walks the run, and a chip they cannot read is a step they cannot pick.
eventList.addEventListener("focusin", (event) => {
  if (event.target instanceof HTMLElement) revealTimelineChip(event.target);
});

for (const button of scenarioButtons) {
  button.addEventListener("click", () => {
    const wantsAlternate = button.dataset.trace === "queue-position";
    const next = wantsAlternate ? alternateFrames : defaultFrames;
    if (!next || wantsAlternate === showingAlternate) return;
    showingAlternate = wantsAlternate;
    stopPlayback();
    for (const other of scenarioButtons) {
      other.setAttribute("aria-pressed", String(other === button));
    }
    frames = next;
    renderTrace();
  });
}

document.addEventListener("keydown", (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement) return;
  // A focused code excerpt scrolls with the arrow keys, and that is not also a
  // request to step the replay.
  if (event.target instanceof Element && event.target.closest(".code-block")) return;
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    setStep(currentStep - 1);
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    setStep(currentStep + 1, { animate: true });
  }
});

new ResizeObserver(() => {
  if (frames.length > 0) {
    renderDepthChart(currentStep > 0 ? frames[currentStep - 1] : null, false);
    renderHistory();
  }
}).observe(ladderWrap);

// A code excerpt wider than its box can only be read by scrolling it, and a
// scroll container that cannot take focus cannot be scrolled from the keyboard.
// The attribute is only set while a block actually overflows, so a wide window
// does not add five dead stops to the tab order.
function syncCodeScrollability() {
  for (const block of document.querySelectorAll(".code-block")) {
    if (block.scrollWidth > block.clientWidth + 1) {
      block.setAttribute("tabindex", "0");
    } else {
      block.removeAttribute("tabindex");
    }
  }
}

new ResizeObserver(syncCodeScrollability).observe(document.querySelector(".code-panel"));
syncCodeScrollability();

// A small C++ highlighter, run over the plain text the file already holds. The
// markup stays plain so check-source.mjs compares src/ against what is written
// down rather than against decoration, and the highlight can be wrong without
// changing a word.
const CPP_KEYWORDS = new Set([
  "auto", "bool", "case", "class", "const", "constexpr", "continue", "default",
  "delete", "do", "double", "else", "enum", "explicit", "false", "float", "for",
  "if", "inline", "int", "long", "namespace", "new", "noexcept", "nullptr",
  "operator", "private", "protected", "public", "return", "short", "signed",
  "sizeof", "static", "struct", "switch", "template", "this", "throw", "true",
  "try", "typedef", "typename", "unsigned", "using", "virtual", "void",
  "volatile", "while",
]);

// Comments and string literals come first in the alternation, so a keyword
// inside either is never mistaken for one.
const CPP_TOKEN = /(\/\/[^\n]*)|("(?:[^"\\]|\\.)*")|(\bstd::[A-Za-z_]\w*)|([A-Za-z_]\w*)/g;

function highlightCpp(block) {
  const source = block.textContent;
  if (!source) return;
  const fragment = document.createDocumentFragment();
  let consumed = 0;
  for (const match of source.matchAll(CPP_TOKEN)) {
    const [text, comment, literal, qualified, name] = match;
    if (match.index > consumed) fragment.append(source.slice(consumed, match.index));
    // A qualified name is a function if a call or a template argument list
    // follows it, and a type otherwise: std::min( is a call, std::map< is not.
    const next = source.slice(match.index + text.length).match(/^\s*[(<]/);
    let token = null;
    if (comment) token = "tok-comment";
    else if (literal) token = "tok-str";
    else if (qualified) token = next ? "tok-fn" : "tok-type";
    else if (CPP_KEYWORDS.has(name)) token = "tok-kw";
    else if (/^\s*\(/.test(source.slice(match.index + name.length))) token = "tok-fn";
    // Uppercase names are types in this codebase. That is a convention and not a
    // rule, and it is the only guess in here: it changes a colour and nothing else.
    else if (/^[A-Z]/.test(name)) token = "tok-type";
    if (token) fragment.append(node("span", token, text));
    else fragment.append(document.createTextNode(text));
    consumed = match.index + text.length;
  }
  if (consumed < source.length) fragment.append(source.slice(consumed));
  block.replaceChildren(fragment);
  if (block.textContent !== source) {
    // The file is the truth. A highlight that changed a word is a bug here, not
    // a reason to show the reader something else.
    block.textContent = source;
    console.error("orda-book code highlight changed the text and was reverted");
  }
}

for (const block of document.querySelectorAll(".code-block")) highlightCpp(block);

// Text wraps differently at a different width, so the tallest step in a run can
// change with the viewport. Only a width change triggers a re-measure, which
// also stops the height it sets from feeding back into another measurement.
let measuredWidth = 0;
new ResizeObserver(([entry]) => {
  const width = Math.round(entry.contentRect.width);
  if (frames.length === 0 || width === measuredWidth) return;
  measuredWidth = width;
  measureRailBoxes();
}).observe(document.documentElement);

document.fonts?.ready.then(() => {
  if (frames.length > 0) {
    measureRailBoxes();
    syncCodeScrollability();
    renderDepthChart(currentStep > 0 ? frames[currentStep - 1] : null, false);
    renderHistory();
  }
});

// Everything a fresh set of frames needs, with the frames already validated and
// in place. Split out so switching between two checked-in traces does not have
// to re-validate one of them.
function renderTrace() {
  prepareBookScale();
  renderAxis();
  stepSlider.max = String(frames.length - 1);
  currentStep = 0;
  loadError.hidden = true;
  renderTimeline();
  measureRailBoxes();
  setStep(0);
}

function adoptTrace(trace) {
  frames = validateTrace(trace);
  renderTrace();
}

function readParameters() {
  return buildScenario({
    buy1Size: BigInt(parameterFields.buy1Size.value),
    buy2Size: BigInt(parameterFields.buy2Size.value),
    buy2Price: BigInt(parameterFields.buy2Price.value),
    sellPrice: BigInt(parameterFields.sellPrice.value),
    sellSize: BigInt(parameterFields.sellSize.value),
    sellType: parameterFields.sellType.value,
    modifyFirst: parameterFields.modifyFirst.checked,
  });
}

function syncParameterAvailability() {
  const market = parameterFields.sellType.value === "MARKET";
  parameterFields.sellPrice.disabled = market;
}

async function requestTrace(events) {
  const response = await fetch(`/api/trace?events=${encodeURIComponent(events)}`);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error ?? `The engine returned HTTP ${response.status}.`);
  }
  return response.json();
}

async function refreshFromParameters() {
  if (!liveMode) return;
  const serial = ++requestSerial;
  try {
    const trace = await requestTrace(readParameters());
    if (serial !== requestSerial) return;
    adoptTrace(trace);
  } catch (error) {
    if (serial !== requestSerial) return;
    loadError.hidden = false;
    loadError.textContent = `The engine rejected that scenario. ${error.message}`;
    console.error("orda-book parameter replay failed", error);
  }
}

function scheduleParameterRefresh() {
  syncParameterAvailability();
  window.clearTimeout(parameterTimer);
  parameterTimer = window.setTimeout(refreshFromParameters, 120);
}

async function probeLiveMode() {
  try {
    await requestTrace(buildScenario());
    return true;
  } catch {
    return false;
  }
}

// Returns the parsed trace, or null when it could not be fetched or parsed.
// Only the default trace reports a failure: a page with one run is complete,
// and the second run is an offer rather than a requirement.
async function fetchTrace(path, { required }) {
  let response;
  try {
    response = await fetch(path);
  } catch {
    if (required) showLoadError("Couldn't reach the replay file. Serve the visualizer folder over HTTP, then refresh.");
    return null;
  }
  if (!response.ok) {
    if (required) showLoadError(`The replay file is missing (HTTP ${response.status}). Regenerate it from the engine, then refresh.`);
    return null;
  }
  try {
    return validateTrace(await response.json());
  } catch (error) {
    if (required) showLoadError("The replay file doesn't match what this page expects. Regenerate it from the engine, then refresh.");
    console.error(`orda-book replay validation failed for ${path}`, error);
    return null;
  }
}

async function loadStaticTrace() {
  const trace = await fetchTrace("./data/price-time-priority.json", { required: true });
  if (!trace) return;
  // Both runs are in hand before the first render, so the switch is either there
  // with the page or not there at all, rather than arriving and moving the
  // transport down once the reader has started reading.
  alternateFrames = await fetchTrace("./data/queue-position.json", { required: false });
  if (alternateFrames) scenarioAction.hidden = false;
  showingAlternate = false;
  defaultFrames = trace;
  frames = trace;
  renderTrace();
}

async function loadReplay() {
  liveMode = await probeLiveMode();
  if (liveMode) {
    parameterPanel.hidden = false;
    syncParameterAvailability();
    await refreshFromParameters();
    return;
  }
  await loadStaticTrace();
}

function showLoadError(message) {
  loadError.hidden = false;
  loadError.textContent = message;
  previousButton.disabled = true;
  nextButton.disabled = true;
  playButton.disabled = true;
  stepSlider.disabled = true;
}

for (const field of Object.values(parameterFields)) {
  field.addEventListener("input", scheduleParameterRefresh);
  field.addEventListener("change", scheduleParameterRefresh);
}

loadReplay();
