// UI primitives: toasts, drawer, modal, confirm, avatars, empty and error states.
import { html, useEffect, useRef, useState } from "../vendor/preact-htm.module.js";
import { Icon } from "./icons.js";
import { initials } from "./util.js";
import { useAvatarUrl } from "./avatars.js";

// ---------- Toasts ----------
let toastListeners = new Set();
let toastSeq = 0;
let toasts = [];
function emitToasts() { for (const fn of toastListeners) fn(toasts); }

export function toast(message, opts = {}) {
  const id = ++toastSeq;
  toasts = [...toasts, { id, message, tone: opts.tone || "", action: opts.action || null }];
  emitToasts();
  setTimeout(() => dismissToast(id), opts.ms || (opts.action ? 6000 : 3200));
  return id;
}
export function toastError(err, fallback = "Something went wrong. Try again.") {
  const msg = friendlyError(err, fallback);
  console.error(err);
  return toast(msg, { tone: "bad", ms: 6000 });
}
export function dismissToast(id) { toasts = toasts.filter((t) => t.id !== id); emitToasts(); }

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
    ${list.map((t) => html`<div class=${"toast" + (t.tone === "bad" ? " toast--bad" : "")} key=${t.id}>
      <span>${t.message}</span>
      ${t.action ? html`<button type="button" onClick=${() => { t.action.run(); dismissToast(t.id); }}>${t.action.label}</button>` : null}
    </div>`)}
  </div>`;
}

// ---------- Focus handling for overlays ----------
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
function useOverlay(ref, onClose) {
  useEffect(() => {
    const prev = document.activeElement;
    const el = ref.current;
    const first = el && (el.querySelector("[data-autofocus]") || el.querySelector(FOCUSABLE));
    if (first) setTimeout(() => first.focus(), 30);
    const onKey = (e) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
      if (e.key === "Tab" && el) {
        const items = [...el.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null);
        if (!items.length) return;
        const a = items[0], b = items[items.length - 1];
        if (e.shiftKey && document.activeElement === a) { e.preventDefault(); b.focus(); }
        else if (!e.shiftKey && document.activeElement === b) { e.preventDefault(); a.focus(); }
      }
    };
    document.addEventListener("keydown", onKey, true);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prevOverflow;
      if (prev && prev.focus) prev.focus();
    };
  }, []);
}

export function Drawer({ title, subtitle, onClose, children, footer, labelId = "drawer-title" }) {
  const ref = useRef(null);
  useOverlay(ref, onClose);
  return html`<div>
    <div class="overlay" onClick=${onClose}></div>
    <section class="drawer" role="dialog" aria-modal="true" aria-labelledby=${labelId} ref=${ref}>
      <header class="drawer__head">
        <div><h2 id=${labelId}>${title}</h2>${subtitle ? html`<p>${subtitle}</p>` : null}</div>
        <button class="icon-btn" type="button" onClick=${onClose} aria-label="Close"><${Icon} name="x" /></button>
      </header>
      <div class="drawer__body">${children}</div>
      ${footer ? html`<footer class="drawer__foot">${footer}</footer>` : null}
    </section>
  </div>`;
}

export function Modal({ title, onClose, children, labelId = "modal-title" }) {
  const ref = useRef(null);
  useOverlay(ref, onClose);
  return html`<div>
    <div class="overlay" onClick=${onClose}></div>
    <section class="modal" role="dialog" aria-modal="true" aria-labelledby=${labelId} ref=${ref}>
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
    ? html`<img src=${url} alt="" loading="lazy" decoding="async" onError=${() => setBroken(true)} />`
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
  return html`<div class="empty" aria-busy="true"><div class="boot__dot" style="margin:0 auto 10px"></div><span class="small">${label}…</span></div>`;
}

export const HEALTH_LABEL = { green: "On track", yellow: "At risk", red: "Off track", none: "No check-in" };
// A colored dot with its label. With `dot`, the label is for screen readers only (the caller shows it in text).
export function Health({ value, dot }) {
  const v = value || "none";
  const label = HEALTH_LABEL[v];
  return html`<span class=${"health health--" + v}><i aria-hidden="true"></i>${dot ? html`<span class="sr-only">${label}</span>` : label}</span>`;
}

export function Seg({ value, options, onChange, label }) {
  return html`<div class="seg" role="group" aria-label=${label}>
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
