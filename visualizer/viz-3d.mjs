// Shared 3D isometric orthographic camera, backface-culled SVG slab builders,
// drafting chrome, and opt-in pentatonic Web Audio engine for orda-book.

export const SVG_NS = "http://www.w3.org/2000/svg";

export function prefersReducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function easeOutCubic(t) {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

export function easeInOutCubic(t) {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

export function svgEl(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (typeof child === "string") node.append(document.createTextNode(child));
    else if (child) node.append(child);
  }
  return node;
}

export function htmlEl(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = String(v);
    else if (k.startsWith("on") && typeof v === "function") {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (v === true) {
      node.setAttribute(k, "");
    } else {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (typeof child === "string" || typeof child === "number") {
      node.append(document.createTextNode(String(child)));
    } else if (child) {
      node.append(child);
    }
  }
  return node;
}

/* ---------- Opt-in Pentatonic Web Audio Engine (muted by default) ---------- */

const PENTATONIC = [
  261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0,
];

class OrdaAudioEngine {
  constructor() {
    this.enabled = false;
    this.ctx = null;
    this.lastTime = 0;
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) {
      this.ensure();
      this.chord([0, 2, 4], 0.04, 0.22);
    }
    return this.enabled;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
      return this.ctx;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    this.ctx = new AudioCtx();
    return this.ctx;
  }

  tone(norm, opts = {}) {
    if (!this.enabled) return;
    const nowMs = performance.now();
    if (nowMs - this.lastTime < (opts.minGapMs ?? 40)) return;
    this.lastTime = nowMs;

    const ac = this.ensure();
    if (!ac) return;
    const t = ac.currentTime;
    const idx = Math.max(0, Math.min(PENTATONIC.length - 1, Math.round(Math.max(0, Math.min(1, norm)) * (PENTATONIC.length - 1))));
    const freq = opts.freq || PENTATONIC[idx];
    const dur = opts.dur ?? 0.13;
    const gainPeak = opts.gain ?? 0.042;

    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = opts.type || "triangle";
    osc.frequency.setValueAtTime(freq, t);
    if (opts.slideTo) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(60, opts.slideTo), t + dur);
    }

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(gainPeak, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  chord(indices, gain = 0.034, dur = 0.25) {
    if (!this.enabled) return;
    const ac = this.ensure();
    if (!ac) return;
    const t = ac.currentTime;
    indices.forEach((rawIdx, offset) => {
      const idx = Math.max(0, Math.min(PENTATONIC.length - 1, rawIdx));
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(PENTATONIC[idx], t + offset * 0.035);
      g.gain.setValueAtTime(0.0001, t + offset * 0.035);
      g.gain.exponentialRampToValueAtTime(gain, t + offset * 0.035 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + offset * 0.035 + dur);
      osc.connect(g);
      g.connect(ac.destination);
      osc.start(t + offset * 0.035);
      osc.stop(t + offset * 0.035 + dur + 0.02);
    });
  }

  thud() {
    this.tone(0, { freq: 142, slideTo: 84, type: "sine", gain: 0.05, dur: 0.16, minGapMs: 45 });
  }
}

export const ordaAudio = new OrdaAudioEngine();

/* ---------- 3D Orthographic Orbit Camera ---------- */

export function createIsoCamera({
  cx = 460,
  cy = 212,
  yaw = Math.PI / 4,
  pitch = 0.54,
  scale = 1,
} = {}) {
  const state = {
    cx,
    cy,
    yaw,
    pitch,
    defaultYaw: yaw,
    defaultPitch: pitch,
    scale,
  };

  function proj(x, y, z = 0) {
    const cyaw = Math.cos(state.yaw);
    const syaw = Math.sin(state.yaw);
    const cpitch = Math.cos(state.pitch);
    const spitch = Math.sin(state.pitch);
    const rx = x * cyaw - y * syaw;
    const ry = x * syaw + y * cyaw;
    return {
      x: state.cx + rx * state.scale,
      y: state.cy + (ry * spitch - z * cpitch) * state.scale,
    };
  }

  function depth(x, y, z = 0) {
    const cyaw = Math.cos(state.yaw);
    const syaw = Math.sin(state.yaw);
    const cpitch = Math.cos(state.pitch);
    const spitch = Math.sin(state.pitch);
    const ry = x * syaw + y * cyaw;
    return ry * cpitch + z * spitch;
  }

  function reset() {
    state.yaw = state.defaultYaw;
    state.pitch = state.defaultPitch;
  }

  return { state, proj, depth, reset };
}

export function attachOrbitDrag(svg, cam, onUpdate, opts = {}) {
  let dragging = false;
  let moved = false;
  let startX = 0;
  let startY = 0;
  let startYaw = 0;
  let startPitch = 0;
  let horizontalSign = -1;
  let snapRaf = null;

  const minPitch = opts.minPitch ?? 0.28;
  const maxPitch = opts.maxPitch ?? 0.88;
  const minYaw = opts.minYaw ?? -Infinity;
  const maxYaw = opts.maxYaw ?? Infinity;
  const isEnabled = (e) => (opts.enabled ? opts.enabled(e) : true);

  const onSelectStart = (e) => {
    if (dragging) e.preventDefault();
  };

  const onDown = (e) => {
    if (!isEnabled(e)) return;
    if (e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    if (snapRaf) {
      cancelAnimationFrame(snapRaf);
      snapRaf = null;
    }
    dragging = true;
    moved = false;
    startX = e.clientX;
    startY = e.clientY;
    startYaw = cam.state.yaw;
    startPitch = cam.state.pitch;
    // Direct touch follows the finger; mouse/pen keep the original orbit direction.
    horizontalSign = e.pointerType === "touch" ? 1 : -1;
  };

  const onMove = (e) => {
    if (!dragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!moved && Math.hypot(dx, dy) < 6) return;
    e.preventDefault();
    if (!moved) {
      moved = true;
      svg.classList.add("is-orbiting");
      document.body.classList.add("is-orbiting");
      window.getSelection?.()?.removeAllRanges();
    }
    cam.state.yaw = Math.max(minYaw, Math.min(maxYaw, startYaw + horizontalSign * dx * 0.0072));
    cam.state.pitch = Math.max(minPitch, Math.min(maxPitch, startPitch + dy * 0.0052));
    onUpdate();
  };

  const onUp = () => {
    if (!dragging) return;
    dragging = false;
    svg.classList.remove("is-orbiting");
    document.body.classList.remove("is-orbiting");
    if (moved) {
      const swallow = (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      svg.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => svg.removeEventListener("click", swallow, { capture: true }), 40);
    }
  };

  const onDblClick = (e) => {
    const canReset = opts.allowDblReset ? opts.allowDblReset(e) : isEnabled(e);
    if (!canReset) return;
    e.preventDefault();
    window.getSelection?.()?.removeAllRanges();
    const y0 = cam.state.yaw;
    const p0 = cam.state.pitch;
    const y1 = cam.state.defaultYaw;
    const p1 = cam.state.defaultPitch;
    if (prefersReducedMotion()) {
      cam.reset();
      onUpdate();
      return;
    }
    const t0 = performance.now();
    const tick = (now) => {
      const k = easeOutCubic((now - t0) / 380);
      cam.state.yaw = lerp(y0, y1, k);
      cam.state.pitch = lerp(p0, p1, k);
      onUpdate();
      if (now - t0 < 380) snapRaf = requestAnimationFrame(tick);
      else snapRaf = null;
    };
    snapRaf = requestAnimationFrame(tick);
  };

  svg.addEventListener("pointerdown", onDown);
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
  window.addEventListener("blur", onUp);
  document.addEventListener("selectstart", onSelectStart);
  svg.addEventListener("dblclick", onDblClick);

  return () => {
    if (snapRaf) cancelAnimationFrame(snapRaf);
    svg.classList.remove("is-orbiting");
    document.body.classList.remove("is-orbiting");
    svg.removeEventListener("pointerdown", onDown);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    window.removeEventListener("blur", onUp);
    document.removeEventListener("selectstart", onSelectStart);
    svg.removeEventListener("dblclick", onDblClick);
  };
}

/* ---------- Architectural 3D SVG Primitives ---------- */

export function draftingChrome(W, H, hint = "", pos = "bottom") {
  const g = svgEl("g", { class: "viz-draft-chrome", "pointer-events": "none" });
  const m = 12;
  const len = 8;
  const corners = [
    `M${m},${m + len} L${m},${m} L${m + len},${m}`,
    `M${W - m - len},${m} L${W - m},${m} L${W - m},${m + len}`,
    `M${m},${H - m - len} L${m},${H - m} L${m + len},${H - m}`,
    `M${W - m - len},${H - m} L${W - m},${H - m} L${W - m},${H - m - len}`,
  ];
  for (const d of corners) {
    g.append(svgEl("path", { d, fill: "none", stroke: "#d4d9df", "stroke-width": 1.1 }));
  }
  if (hint) {
    g.append(
      svgEl(
        "text",
        {
          x: W - 24,
          y: pos === "top" ? 21 : H - 15,
          "text-anchor": "end",
          class: "viz-stage-hint",
        },
        [hint],
      ),
    );
  }
  return g;
}

export function isoBox3D(proj, x0, y0, x1, y1, z0, z1, colors, opts = {}) {
  const b00 = proj(x0, y0, z0);
  const b10 = proj(x1, y0, z0);
  const b11 = proj(x1, y1, z0);
  const b01 = proj(x0, y1, z0);

  const p00 = proj(x0, y0, z1);
  const p10 = proj(x1, y0, z1);
  const p11 = proj(x1, y1, z1);
  const p01 = proj(x0, y1, z1);

  const sw = opts.strokeWidth ?? 1;
  const stroke = colors.stroke || "#9aa3ad";
  const g = svgEl("g", { class: opts.className || null });

  const faces = [
    { pts: [p01, p11, b11, b01], fill: colors.left },
    { pts: [p11, p10, b10, b11], fill: colors.right },
    { pts: [p10, p00, b00, b10], fill: colors.left },
    { pts: [p00, p01, b01, b00], fill: colors.right },
  ];

  for (const f of faces) {
    const [a, b, c] = f.pts;
    const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (cross > 0.2) {
      g.append(
        svgEl("polygon", {
          points: f.pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" "),
          fill: f.fill,
          "fill-opacity": opts.fillOpacity ?? null,
          stroke,
          "stroke-width": sw,
          "stroke-linejoin": "round",
          "stroke-dasharray": opts.dash || null,
        }),
      );
    }
  }

  g.append(
    svgEl("polygon", {
      points: `${p00.x.toFixed(1)},${p00.y.toFixed(1)} ${p10.x.toFixed(1)},${p10.y.toFixed(1)} ${p11.x.toFixed(1)},${p11.y.toFixed(1)} ${p01.x.toFixed(1)},${p01.y.toFixed(1)}`,
      fill: colors.top,
      "fill-opacity": opts.fillOpacity ?? null,
      stroke,
      "stroke-width": sw,
      "stroke-linejoin": "round",
      "stroke-dasharray": opts.dash || null,
    }),
  );

  if (opts.specular !== false) {
    g.append(
      svgEl("polygon", {
        points: `${p00.x.toFixed(1)},${p00.y.toFixed(1)} ${p10.x.toFixed(1)},${p10.y.toFixed(1)} ${p11.x.toFixed(1)},${p11.y.toFixed(1)} ${p01.x.toFixed(1)},${p01.y.toFixed(1)}`,
        fill: "none",
        stroke: "#ffffff",
        "stroke-opacity": 0.42,
        "stroke-width": 0.85,
        "pointer-events": "none",
      }),
    );
  }
  return g;
}

export function isoPrism(cx, baseY, rx, ry, h, colors, opts = {}) {
  const lift = opts.lift || 0;
  const drawBaseY = baseY - lift;
  const topY = drawBaseY - h;
  const sw = opts.strokeWidth ?? 1.05;
  const stroke = colors.stroke || "#8993a0";
  const g = svgEl("g", { class: opts.className || null });

  if (opts.shadow || lift > 1) {
    const sScale = Math.max(0.68, 1 - lift * 0.008);
    const sRx = rx * sScale;
    const sRy = ry * sScale;
    g.append(
      svgEl("polygon", {
        points: `${(cx - sRx).toFixed(1)},${(baseY + 2).toFixed(1)} ${cx.toFixed(1)},${(baseY - sRy + 2).toFixed(1)} ${(cx + sRx).toFixed(1)},${(baseY + 2).toFixed(1)} ${cx.toFixed(1)},${(baseY + sRy + 2).toFixed(1)}`,
        fill: "#131619",
        "fill-opacity": lift > 1 ? Math.max(0.05, 0.12 - lift * 0.002) : 0.06,
      }),
    );
  }

  g.append(
    svgEl("polygon", {
      points: `${(cx - rx).toFixed(1)},${topY.toFixed(1)} ${cx.toFixed(1)},${(topY + ry).toFixed(1)} ${cx.toFixed(1)},${(drawBaseY + ry).toFixed(1)} ${(cx - rx).toFixed(1)},${drawBaseY.toFixed(1)}`,
      fill: colors.left,
      stroke,
      "stroke-width": sw,
      "stroke-linejoin": "round",
    }),
    svgEl("polygon", {
      points: `${cx.toFixed(1)},${(topY + ry).toFixed(1)} ${(cx + rx).toFixed(1)},${topY.toFixed(1)} ${(cx + rx).toFixed(1)},${drawBaseY.toFixed(1)} ${cx.toFixed(1)},${(drawBaseY + ry).toFixed(1)}`,
      fill: colors.right,
      stroke,
      "stroke-width": sw,
      "stroke-linejoin": "round",
    }),
    svgEl("polygon", {
      points: `${(cx - rx).toFixed(1)},${topY.toFixed(1)} ${cx.toFixed(1)},${(topY - ry).toFixed(1)} ${(cx + rx).toFixed(1)},${topY.toFixed(1)} ${cx.toFixed(1)},${(topY + ry).toFixed(1)}`,
      fill: colors.top,
      stroke,
      "stroke-width": opts.topStrokeWidth ?? sw,
      "stroke-linejoin": "round",
    }),
  );

  if (opts.label) {
    g.append(
      svgEl(
        "text",
        {
          x: cx.toFixed(1),
          y: (topY + 3.5).toFixed(1),
          "text-anchor": "middle",
          fill: colors.text || "#131619",
          class: opts.labelClass || "viz-iso-label",
          "pointer-events": "none",
        },
        [opts.label],
      ),
    );
  }
  return g;
}
