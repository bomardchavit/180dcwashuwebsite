// Motion for the hub: entrance choreography, count-ups, confetti, ripples, tilt and sliding indicators.
// Everything here checks motionOn(): the OS "reduce motion" setting or the hub's own Animations setting
// (Account) turns it all off, and the CSS does the same for the pure-CSS effects.
// Rule for this file: never change text or children that Preact renders. Effects only add classes, CSS
// variables, or elements outside the app's tree (confetti), so Preact's diffing never fights them.
import { html, useEffect, useLayoutEffect, useRef, useState } from "../vendor/preact-htm.module.js";

const KEY = "hub.motion";
const root = document.documentElement;
const mq = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;

export function motionPref() {
  try { return localStorage.getItem(KEY) === "off" ? "off" : "on"; } catch { return "on"; }
}
export function setMotionPref(v) {
  try { localStorage.setItem(KEY, v); } catch { /* the setting just won't stick */ }
  root.dataset.motion = v === "off" ? "off" : "on";
}
export function reducedMotion() {
  return root.dataset.motion === "off" || !!(mq && mq.matches);
}
export const motionOn = () => !reducedMotion();

// ---------- Entrance choreography ----------
// New elements inside #main rise in, staggered in the order they appear. Ones below the fold wait until
// they scroll into view. A class is added and removed again when the animation ends, so hover effects and
// Preact's own class updates work as usual afterwards.
const REVEAL = [
  ".page-head", ".card", ".stat", ".dir-card", ".alum", ".bcard", ".banner", ".empty", ".profile",
  ".tl-item", ".week", ".task", ".table tbody tr", ".filters", ".seg", ".roadmap", ".chart", ".tag",
].join(",");
const MAX_STAGGER = 14;
let io = null;
const waiting = new WeakSet();

function play(el) {
  waiting.delete(el);
  el.classList.remove("rv-wait");
}
function reveal(list) {
  if (!list.length) return;
  const vh = window.innerHeight || 800;
  let i = 0;
  for (const el of list) {
    // Never move something that holds an open dialog: a transform would re-anchor its fixed overlay.
    if (el.classList.contains("rv") || el.closest(".no-rv, .drawer, .modal") || el.querySelector(".overlay")) continue;
    // Nested matches (a stat inside a card) ride along with their parent.
    const parent = el.parentElement && el.parentElement.closest(".rv");
    if (parent) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    el.style.setProperty("--i", String(Math.min(i++, MAX_STAGGER)));
    el.classList.add("rv");
    if (r.top > vh * 0.98 && io) {
      el.classList.add("rv-wait");
      waiting.add(el);
      io.observe(el);
    }
  }
}

export function startReveal(container) {
  if (!container || container.__rv) return;
  container.__rv = true;
  io = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (en.isIntersecting) { io.unobserve(en.target); play(en.target); }
    }
  }, { rootMargin: "0px 0px -6% 0px" }) : null;
  let queued = [];
  let raf = 0;
  const flush = () => {
    raf = 0;
    const batch = queued;
    queued = [];
    if (!motionOn()) return;
    const found = [];
    for (const n of batch) {
      if (!n.isConnected) continue;
      if (n.matches && n.matches(REVEAL)) found.push(n);
      if (n.querySelectorAll) found.push(...n.querySelectorAll(REVEAL));
    }
    reveal([...new Set(found)]);
  };
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) queued.push(n);
    if (queued.length && !raf) raf = requestAnimationFrame(flush);
  }).observe(container, { childList: true, subtree: true });
  // Whatever is there already.
  queued.push(...container.children);
  raf = requestAnimationFrame(flush);
  document.addEventListener("animationend", (e) => {
    const el = e.target;
    if (e.animationName === "rv-in" && el.classList) { el.classList.remove("rv", "rv-wait"); el.style.removeProperty("--i"); }
  }, true);
  // Printing or saving as PDF must show everything.
  window.addEventListener("beforeprint", () => {
    for (const el of document.querySelectorAll(".rv")) el.classList.remove("rv", "rv-wait");
  });
}

/** Re-run the page entrance (new route). */
export function pageEnter(el) {
  if (!el || !motionOn()) return;
  el.classList.remove("page-enter");
  void el.offsetWidth;
  el.classList.add("page-enter");
}

// ---------- Numbers that count up ----------
const easeOut = (t) => 1 - Math.pow(1 - t, 4);
/** Shows value, counting up from the last value shown (from 0 the first time). Screen readers get the final value. */
export function CountUp({ value, duration = 900, decimals = 0, suffix = "" }) {
  const target = Number(value) || 0;
  const [shown, setShown] = useState(() => (motionOn() ? 0 : target));
  const from = useRef(motionOn() ? 0 : target);
  useEffect(() => {
    if (!motionOn()) { setShown(target); from.current = target; return; }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const v = a + (target - a) * easeOut(t);
      setShown(v);
      if (t < 1) raf = requestAnimationFrame(tick);
      else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); from.current = target; };
  }, [target]);
  const text = shown.toFixed(decimals) + suffix;
  return html`<span class="countup"><span aria-hidden="true">${text}</span><span class="sr-only">${target.toFixed(decimals) + suffix}</span></span>`;
}

// ---------- Confetti ----------
const COLORS = ["#c6eb90", "#73b842", "#3d7a1f", "#243617", "#fbb315", "#ffffff"];

/** A small burst of bits from a point (a task checked off). */
export function burst(x, y, n = 16) {
  if (!motionOn()) return;
  const layer = document.createElement("div");
  layer.className = "burst";
  layer.setAttribute("aria-hidden", "true");
  layer.style.left = x + "px";
  layer.style.top = y + "px";
  for (let i = 0; i < n; i++) {
    const b = document.createElement("i");
    const ang = (Math.PI * 2 * i) / n + Math.random() * 0.4;
    const dist = 28 + Math.random() * 34;
    b.style.setProperty("--dx", Math.cos(ang) * dist + "px");
    b.style.setProperty("--dy", Math.sin(ang) * dist - 10 + "px");
    b.style.setProperty("--r", Math.round(Math.random() * 540 - 270) + "deg");
    b.style.background = COLORS[i % (COLORS.length - 1)];
    layer.appendChild(b);
  }
  document.body.appendChild(layer);
  setTimeout(() => layer.remove(), 900);
}
export function burstAt(el) {
  if (!el || !el.getBoundingClientRect) return;
  const r = el.getBoundingClientRect();
  burst(r.left + r.width / 2, r.top + r.height / 2);
}

/** Full-screen confetti (the end of the welcome). */
export function confetti({ duration = 2600, count = 160 } = {}) {
  if (!motionOn()) return;
  const c = document.createElement("canvas");
  c.className = "confetti";
  c.setAttribute("aria-hidden", "true");
  document.body.appendChild(c);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = window.innerWidth, H = window.innerHeight;
  c.width = W * dpr; c.height = H * dpr;
  const g = c.getContext("2d");
  g.scale(dpr, dpr);
  const bits = Array.from({ length: count }, (_, i) => {
    const fromLeft = i % 2 === 0;
    return {
      x: fromLeft ? -10 : W + 10, y: H * (0.55 + Math.random() * 0.3),
      vx: (fromLeft ? 1 : -1) * (5 + Math.random() * 9), vy: -(9 + Math.random() * 10),
      w: 6 + Math.random() * 6, h: 8 + Math.random() * 8, a: Math.random() * Math.PI, va: (Math.random() - 0.5) * 0.3,
      color: COLORS[i % COLORS.length], shape: i % 3,
    };
  });
  const start = performance.now();
  const step = (now) => {
    const t = now - start;
    g.clearRect(0, 0, W, H);
    for (const b of bits) {
      b.vy += 0.32; b.vx *= 0.985; b.vy *= 0.985;
      b.x += b.vx; b.y += b.vy; b.a += b.va;
      g.save();
      g.globalAlpha = Math.max(0, 1 - Math.max(0, t - duration + 700) / 700);
      g.translate(b.x, b.y); g.rotate(b.a);
      g.fillStyle = b.color;
      if (b.color === "#ffffff") { g.strokeStyle = "rgba(19,32,14,.18)"; g.lineWidth = 1; }
      if (b.shape === 0) { g.beginPath(); g.arc(0, 0, b.w / 2, 0, Math.PI * 2); g.fill(); }
      else g.fillRect(-b.w / 2, -b.h / 2, b.w, b.shape === 1 ? b.h : b.h / 2.5);
      g.restore();
    }
    if (t < duration) requestAnimationFrame(step); else c.remove();
  };
  requestAnimationFrame(step);
}

// ---------- Pointer effects: ripple, spotlight, tilt ----------
const RIPPLE = ".btn, .icon-btn, .seg button, .side__link, .tabs-bottom a, .task__check, .chip-pick, .dir-tag";
const SPOT = ".card, .dir-card, .alum, .bcard, .profile";
const TILT = ".dir-card, .tilt";
let fxInstalled = false;
export function installPointerFx() {
  if (fxInstalled) return;
  fxInstalled = true;
  const fine = typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches;
  document.addEventListener("pointerdown", (e) => {
    if (!motionOn()) return;
    const el = e.target.closest && e.target.closest(RIPPLE);
    if (!el || el.disabled) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--rx", e.clientX - r.left + "px");
    el.style.setProperty("--ry", e.clientY - r.top + "px");
    el.style.setProperty("--rs", Math.max(r.width, r.height) * 2.4 + "px");
    el.classList.remove("rippling");
    void el.offsetWidth;
    el.classList.add("rippling");
    clearTimeout(el.__rt);
    el.__rt = setTimeout(() => el.classList.remove("rippling"), 650);
  }, { passive: true });
  if (!fine) return;
  let raf = 0, last = null;
  document.addEventListener("pointermove", (e) => {
    last = e;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (!motionOn() || !last) return;
      const t = last.target;
      const spot = t.closest && t.closest(SPOT);
      if (spot) {
        const r = spot.getBoundingClientRect();
        spot.style.setProperty("--mx", last.clientX - r.left + "px");
        spot.style.setProperty("--my", last.clientY - r.top + "px");
      }
      const tilt = t.closest && t.closest(TILT);
      if (tilt) {
        const r = tilt.getBoundingClientRect();
        const px = (last.clientX - r.left) / r.width - 0.5, py = (last.clientY - r.top) / r.height - 0.5;
        tilt.style.setProperty("--ty", (px * 10).toFixed(2) + "deg");
        tilt.style.setProperty("--tx", (-py * 10).toFixed(2) + "deg");
      }
    });
  }, { passive: true });
}

// ---------- Sliding indicator ----------
/**
 * Positions an indicator element under the active item of a container (the sidebar's current page, a Seg's
 * pressed button). Returns a ref for the container and the indicator's style; null until measured.
 */
export function useGlider(activeSelector, deps, axis = "y") {
  const box = useRef(null);
  const [pos, setPos] = useState(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const a = el.querySelector(activeSelector);
      if (!a) { setPos(null); return; }
      const next = axis === "y"
        ? { top: a.offsetTop, height: a.offsetHeight, left: a.offsetLeft, width: a.offsetWidth }
        : { left: a.offsetLeft, width: a.offsetWidth, top: a.offsetTop, height: a.offsetHeight };
      setPos((p) => (p && p.top === next.top && p.left === next.left && p.width === next.width && p.height === next.height ? p : { ...next, instant: first.current }));
      first.current = false;
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(el);
    return () => ro && ro.disconnect();
  }, deps);
  const style = pos ? `transform:translate(${pos.left}px,${pos.top}px);width:${pos.width}px;height:${pos.height}px;${pos.instant ? "transition:none;" : ""}` : "display:none";
  return [box, style, !!pos];
}

/** Adds .is-loaded to an <img> once it has loaded, so photos fade in instead of popping. */
export function onImgLoad(e) {
  e.currentTarget.classList.add("is-loaded");
}
