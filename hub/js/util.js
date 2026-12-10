// Small shared helpers: dates (club time is America/Chicago), formatting, CSV.

export const TZ = "America/Chicago";

// Today's date in club time as "YYYY-MM-DD".
export function todayISO(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

// Parse "YYYY-MM-DD" as a calendar date (no time zone drift).
export function parseDay(iso) {
  if (!iso) return null;
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function dayISO(date) {
  return date.toISOString().slice(0, 10);
}

export function addDays(iso, n) {
  const d = parseDay(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return dayISO(d);
}

export function daysBetween(aISO, bISO) {
  return Math.round((parseDay(bISO) - parseDay(aISO)) / 86400000);
}

// Monday that starts the week containing iso (weeks run Monday to Sunday, like the semester plan).
export function weekStart(iso) {
  const d = parseDay(iso);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return dayISO(d);
}

const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
const shortFmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const longFmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });

export function fmtDay(iso) { return iso ? dayFmt.format(parseDay(iso)) : ""; }
export function fmtShort(iso) { return iso ? shortFmt.format(parseDay(iso)) : ""; }
export function fmtLong(iso) { return iso ? longFmt.format(parseDay(iso)) : ""; }

export function fmtRange(aISO, bISO) {
  if (!aISO) return "";
  if (!bISO || aISO === bISO) return fmtShort(aISO);
  const a = parseDay(aISO), b = parseDay(bISO);
  if (a.getUTCMonth() === b.getUTCMonth()) return `${fmtShort(aISO)} to ${b.getUTCDate()}`;
  return `${fmtShort(aISO)} to ${fmtShort(bISO)}`;
}

// Timestamps (events, check-ins) shown in club time.
const tsFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const timeFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
export function fmtTs(ts) { return ts ? tsFmt.format(new Date(ts)) : ""; }
export function fmtTime(ts) { return ts ? timeFmt.format(new Date(ts)) : ""; }
export function tsDayISO(ts) { return ts ? todayISO(new Date(ts)) : null; }

// "2027-02-16" + "19:00" in Chicago -> ISO timestamp with the right offset.
export function chicagoToISO(dayIso, hhmm) {
  const [y, m, d] = dayIso.split("-").map(Number);
  const [hh, mm] = (hhmm || "19:00").split(":").map(Number);
  // Start from the UTC guess, then correct by the zone offset at that instant.
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const offset = tzOffsetMinutes(new Date(guess));
  return new Date(guess - offset * 60000).toISOString();
}
function tzOffsetMinutes(date) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(date);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const asUTC = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return Math.round((asUTC - date.getTime()) / 60000);
}
export function tsToChicagoParts(ts) {
  if (!ts) return { day: "", time: "19:00" };
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ts));
  const get = (t) => parts.find((p) => p.type === t).value;
  return { day: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

export function relDue(dueISO, today = todayISO()) {
  if (!dueISO) return { text: "No date", tone: "" };
  const n = daysBetween(today, dueISO);
  if (n < 0) return { text: n === -1 ? "Due yesterday" : `${-n} days late`, tone: "late" };
  if (n === 0) return { text: "Due today", tone: "soon" };
  if (n === 1) return { text: "Due tomorrow", tone: "soon" };
  if (n <= 6) return { text: `Due ${fmtDay(dueISO)}`, tone: "soon" };
  return { text: `Due ${fmtShort(dueISO)}`, tone: "" };
}

export function initials(name = "") {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return ((parts[0][0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

export function firstName(name = "") { return name.trim().split(/\s+/)[0] || name; }

export function pct(n, d) { return d > 0 ? Math.round((n / d) * 100) : null; }

export function fmtNum(n) { return n == null ? "–" : new Intl.NumberFormat("en-US").format(n); }

export function normEmail(s = "") { return s.trim().toLowerCase(); }

export function isEmail(s = "") { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim()); }

export function safeUrl(s = "") {
  const v = s.trim();
  if (!v) return "";
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    return u.protocol === "https:" && u.hostname.includes(".") ? u.href : "";
  } catch { return ""; }
}

export function byKey(key, dir = 1) {
  return (a, b) => {
    const x = typeof key === "function" ? key(a) : a[key];
    const y = typeof key === "function" ? key(b) : b[key];
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    return (x < y ? -1 : x > y ? 1 : 0) * dir;
  };
}

export function groupBy(list, fn) {
  const m = new Map();
  for (const item of list) {
    const k = fn(item);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(item);
  }
  return m;
}

// ---- CSV ----
export function parseCSV(text) {
  const rows = [];
  let row = [], field = "", inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === "," || c === "\t") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((v) => v.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v.trim() !== "")) rows.push(row);
  return rows.map((r) => r.map((v) => v.trim()));
}

function csvCell(v) {
  let s = v == null ? "" : String(v);
  // Neutralise spreadsheet formulas in exported cells.
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCSV(rows) {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function downloadText(filename, text, type = "text/csv") {
  const blob = new Blob([text], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

// Loose name matching for paste-to-mark attendance.
export function normName(s = "") {
  return s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
}
