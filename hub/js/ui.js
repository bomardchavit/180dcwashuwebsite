// UI primitives: toasts, drawer, modal, confirm, avatars, empty and error states.
import { html, useEffect, useRef, useState } from "../vendor/preact-htm.module.js";
import { Icon } from "./icons.js";
import { initials } from "./util.js";
import { useAvatarUrl } from "./avatars.js";
import { useGlider, onImgLoad, motionOn } from "./motion.js";

// ---------- Toasts ----------
let toastListeners = new Set();
let toastSeq = 0;
let toasts = [];
function emitToasts() { for (const fn of toastListeners) fn(toasts); }

export function toast(message, opts = {}) {
  const id = ++toastSeq;
  const ms = opts.ms || (opts.action ? 6000 : 3200);
  toasts = [...toasts, { id, message, tone: opts.tone || "", action: opts.action || null, ms }];
  emitToasts();
  setTimeout(() => dismissToast(id), ms);
  return id;
}
export function toastError(err, fallback = "Something went wrong. Try again.") {
  const msg = friendlyError(err, fallback);
  console.error(err);
  return toast(msg, { tone: "bad", ms: 6000 });
}
// Toasts slide out for a moment before they go (instantly when motion is off).
export function dismissToast(id) {
  const t = toasts.find((x) => x.id === id);
  if (!t || t.leaving) return;
  if (!motionOn()) { toasts = toasts.filter((x) => x.id !== id); emitToasts(); return; }
  toasts = toasts.map((x) => (x.id === id ? { ...x, leaving: true } : x));
  emitToasts();
  setTimeout(() => { toasts = toasts.filter((x) => x.id !== id); emitToasts(); }, 220);
}

export function friendlyError(err, fallback = "Something went wrong. Try again.") {
  if (!err) return fallback;
  const m = (err.message || String(err)).toLowerCase();
  if (m.includes("failed to fetch") || m.includes("network")) return "Can't reach the hub's database. Check your connection and try again.";
  if (m.includes("jwt") || m.includes("not authenticated")) return "Your session expired. Sign in again.";
  if (err.code === "42501" || m.includes("row-level security") || m.includes("permission denied")) return "You don't have permission to do that.";
  if (m.includes("deck_required") || m.includes("final deck")) return "Add the final deck before closing this project.";
  if (err.code === "23505") return "That already exists.";
  return err.message || fallback;
}

export function Toasts() {
  const [list, setList] = useState(toasts);
  useEffect(() => { toastListeners.add(setList); return () => toastListeners.delete(setList); }, []);
  return html`<div class="toasts" role="status" aria-live="polite">
    ${list.map((t) => html`<div class=${"toast" + (t.tone === "bad" ? " toast--bad" : "") + (t.leaving ? " toast--leaving" : "")} key=${t.id} style=${`--ms:${t.ms}ms`}>
      <span>${t.message}</span>
      ${t.action ? html`<button type="button" onClick=${() => { t.action.run(); dismissToast(t.id); }}>${t.action.label}</button>` : null}
    </div>`)}
  </div>`;
}

// ---------- Focus handling for overlays ----------
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
// Open overlays, newest last. Only the top one answers Escape and keeps Tab inside, so closing a dialog
// opened from a drawer (the photo cropper, a confirm) leaves the drawer open.
const overlayStack = [];
// The page's own scroll setting, saved when the first overlay opens and put back when the last one closes
// (in whatever order they unmount: a drawer and the dialog inside it can go in the same render).
let pageOverflow = "";
function useOverlay(ref, onClose) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const token = {};
    if (!overlayStack.length) pageOverflow = document.body.style.overflow;
    overlayStack.push(token);
    const prev = document.activeElement;
    const el = ref.current;
    const first = el && (el.querySelector("[data-autofocus]") || el.querySelector(FOCUSABLE));
    if (first) setTimeout(() => first.focus(), 30);
    const onKey = (e) => {
      if (overlayStack[overlayStack.length - 1] !== token) return;
      if (e.key === "Escape") { e.stopPropagation(); closeRef.current(); return; }
      if (e.key === "Tab" && el) {
        const items = [...el.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null);
        if (!items.length) return;
        const a = items[0], b = items[items.length - 1];
        if (e.shiftKey && document.activeElement === a) { e.preventDefault(); b.focus(); }
        else if (!e.shiftKey && document.activeElement === b) { e.preventDefault(); a.focus(); }
      }
    };
    document.addEventListener("keydown", onKey, true);
    document.body.style.overflow = "hidden";
    return () => {
      const i = overlayStack.indexOf(token);
      if (i >= 0) overlayStack.splice(i, 1);
      document.removeEventListener("keydown", onKey, true);
      if (!overlayStack.length) document.body.style.overflow = pageOverflow;
      if (prev && prev.focus && prev.isConnected) prev.focus();
    };
  }, []);
}

// Closing from the overlay, Escape or the X plays a short exit first (skipped when motion is off).
// If the parent keeps the panel open (it asked "discard changes?" and the answer was no), it comes back.
function useExit(onClose, ms = 200) {
  const [leaving, setLeaving] = useState(false);
  const busy = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const close = () => {
    if (busy.current) return;
    if (!motionOn()) { onClose(); return; }
    busy.current = true;
    setLeaving(true);
    setTimeout(async () => {
      try { await onClose(); } finally {
        setTimeout(() => { if (alive.current) { busy.current = false; setLeaving(false); } }, 60);
      }
    }, ms);
  };
  return [leaving, close];
}

export function Drawer({ title, subtitle, onClose, children, footer, labelId = "drawer-title" }) {
  const ref = useRef(null);
  const [leaving, close] = useExit(onClose);
  useOverlay(ref, close);
  return html`<div class=${leaving ? "is-leaving" : ""}>
    <div class="overlay" onClick=${close}></div>
    <section class="drawer" role="dialog" aria-modal="true" aria-labelledby=${labelId} ref=${ref}>
      <header class="drawer__head">
        <div><h2 id=${labelId}>${title}</h2>${subtitle ? html`<p>${subtitle}</p>` : null}</div>
        <button class="icon-btn" type="button" onClick=${close} aria-label="Close"><${Icon} name="x" /></button>
      </header>
      <div class="drawer__body">${children}</div>
      ${footer ? html`<footer class="drawer__foot">${footer}</footer>` : null}
    </section>
  </div>`;
}

export function Modal({ title, onClose, children, labelId = "modal-title", wide = false }) {
  const ref = useRef(null);
  useOverlay(ref, onClose);
  return html`<div>
    <div class="overlay overlay--modal" onClick=${onClose}></div>
    <section class=${"modal" + (wide ? " modal--wide" : "")} role="dialog" aria-modal="true" aria-labelledby=${labelId} ref=${ref}>
      <h2 id=${labelId}>${title}</h2>
      ${children}
    </section>
  </div>`;
}

// Promise-based confirm dialog rendered by <ConfirmHost/>.
let confirmSetter = null;
export function confirmDialog({ title, body, confirmLabel = "Confirm", danger = false }) {
  return new Promise((resolve) => {
    if (!confirmSetter) { resolve(window.confirm(`${title}\n\n${body || ""}`)); return; }
    confirmSetter({ title, body, confirmLabel, danger, resolve });
  });
}
export function ConfirmHost() {
  const [req, setReq] = useState(null);
  useEffect(() => { confirmSetter = setReq; return () => { confirmSetter = null; }; }, []);
  if (!req) return null;
  const close = (v) => { req.resolve(v); setReq(null); };
  return html`<${Modal} title=${req.title} onClose=${() => close(false)} labelId="confirm-title">
    ${req.body ? html`<p class="muted">${req.body}</p>` : null}
    <div class="form-actions">
      <button class="btn btn--ghost" type="button" onClick=${() => close(false)}>Cancel</button>
      <button class=${"btn " + (req.danger ? "btn--danger" : "btn--dark")} type="button" data-autofocus onClick=${() => close(true)}>${req.confirmLabel}</button>
    </div>
  <//>`;
}

// ---------- Small pieces ----------
// Initials until a photo path is given and its signed link loads; a photo that fails to load falls back too.
export function Avatar({ name, path, size, dark }) {
  const url = useAvatarUrl(path || null);
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [url]);
  const cls = "avatar" + (size ? " avatar--" + size : "") + (dark ? " avatar--dark" : "") + (url && !broken ? " avatar--photo" : "");
  return html`<span class=${cls} title=${name || ""} aria-hidden="true">${url && !broken
    ? html`<img src=${url} alt="" loading="lazy" decoding="async" onLoad=${onImgLoad} onError=${() => setBroken(true)} />`
    : initials(name || "")}</span>`;
}

export function PersonChip({ person, fallback = "Unassigned" }) {
  if (!person) return html`<span class="muted">${fallback}</span>`;
  return html`<span class="row" style="gap:6px;flex-wrap:nowrap"><${Avatar} name=${person.full_name} path=${person.avatar_path} size="sm" /><span>${person.full_name}</span></span>`;
}

export function Empty({ title, children, action }) {
  return html`<div class="empty"><strong>${title}</strong>${children ? html`<p>${children}</p>` : null}${action || null}</div>`;
}

export function Banner({ tone = "info", children }) {
  const icon = tone === "good" ? "circleCheck" : tone === "info" ? "info" : "alert";
  return html`<div class=${"banner banner--" + tone} role=${tone === "bad" ? "alert" : null}><${Icon} name=${icon} /><div>${children}</div></div>`;
}

export function Loading({ label = "Loading" }) {
  return html`<div class="skeleton" aria-busy="true">
    <div class="skeleton__bar" style="width:38%"></div><div class="skeleton__bar"></div><div class="skeleton__bar" style="width:82%"></div>
    <span class="small muted">${label}…</span>
  </div>`;
}

export const HEALTH_LABEL = { green: "On track", yellow: "At risk", red: "Off track", none: "No check-in" };
// A colored dot with its label. With `dot`, the label is for screen readers only (the caller shows it in text).
export function Health({ value, dot }) {
  const v = value || "none";
  const label = HEALTH_LABEL[v];
  return html`<span class=${"health health--" + v}><i aria-hidden="true"></i>${dot ? html`<span class="sr-only">${label}</span>` : label}</span>`;
}

export function Seg({ value, options, onChange, label }) {
  const [box, thumb, ready] = useGlider('button[aria-pressed="true"]', [value, options.length], "x");
  return html`<div class=${"seg" + (ready ? " seg--glide" : "")} role="group" aria-label=${label} ref=${box}>
    <span class="seg__thumb" aria-hidden="true" style=${thumb}></span>
    ${options.map((o) => html`<button type="button" key=${o.value} aria-pressed=${String(value === o.value)} onClick=${() => onChange(o.value)}>${o.label}</button>`)}
  </div>`;
}

// Run an async action with a busy flag and an error toast.
// Resolves to the action's result (true if it returned nothing), or false if it failed.
export function useBusy() {
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const run = async (fn, okMsg) => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    try {
      const r = await fn();
      if (okMsg) toast(okMsg);
      return r === undefined ? true : r;
    } catch (e) {
      toastError(e);
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return [busy, run];
}
