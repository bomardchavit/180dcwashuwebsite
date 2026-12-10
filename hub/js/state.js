// App-wide context, hash routing and a small data-loading hook.
import { createContext, useContext, useEffect, useState, useCallback, useRef } from "../vendor/preact-htm.module.js";

export const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

// ---------- Routing: #/path?query ----------
export function parseHash(hash = location.hash) {
  const raw = hash.replace(/^#/, "");
  if (!raw.startsWith("/")) return { path: "/", parts: [], query: new URLSearchParams() };
  const [path, qs = ""] = raw.split("?");
  return { path, parts: path.split("/").filter(Boolean), query: new URLSearchParams(qs) };
}
export function navigate(path, { replace = false } = {}) {
  const target = "#" + path;
  if (replace) history.replaceState(null, "", target);
  else if (location.hash !== target) history.pushState(null, "", target);
  window.dispatchEvent(new Event("hub:route"));
}
export function setQuery(patch) {
  const { path, query } = parseHash();
  for (const [k, v] of Object.entries(patch)) {
    if (v == null || v === "" || v === false) query.delete(k); else query.set(k, String(v));
  }
  const qs = query.toString();
  navigate(path + (qs ? "?" + qs : ""), { replace: true });
}
export function useRoute() {
  const [route, setRoute] = useState(() => parseHash());
  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener("hashchange", on);
    window.addEventListener("popstate", on);
    window.addEventListener("hub:route", on);
    return () => {
      window.removeEventListener("hashchange", on);
      window.removeEventListener("popstate", on);
      window.removeEventListener("hub:route", on);
    };
  }, []);
  return route;
}

// ---------- Data loading ----------
// Runs `load` when deps change; keeps showing the last data during reloads.
export function useData(load, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const seq = useRef(0);
  const run = useCallback(async () => {
    const n = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await load();
      if (n === seq.current) setState({ data, error: null, loading: false });
    } catch (error) {
      console.error(error);
      if (n === seq.current) setState((s) => ({ data: s.data, error, loading: false }));
    }
  }, deps);
  useEffect(() => { run(); }, [run]);
  // Reload when the tab comes back into view after a while, so stale boards refresh.
  useEffect(() => {
    let hiddenAt = 0;
    const on = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 60000) run();
    };
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, [run]);
  return { ...state, reload: run, setData: (fn) => setState((s) => ({ ...s, data: typeof fn === "function" ? fn(s.data) : fn })) };
}

export function useTitle(title) {
  useEffect(() => { document.title = title ? `${title} · 180 DC Exec Hub` : "180 DC Exec Hub"; }, [title]);
}
