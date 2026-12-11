// "Term at a glance": the term as swimlanes on one date axis, hand-built SVG.
// Lanes carry identity by position (GBMs, presentations, trainings and socials, milestones), so color only
// does emphasis (coming up in the accent, past in gray) and the member's own status. Status always ships
// with a glyph and a label (legend, tooltip, accessible name), never color alone. Marks are >= 12px with a
// 2px surface ring and a 24px hit area; the week list under the chart is the table view.
import { html, useState, useRef, useLayoutEffect } from "../vendor/preact-htm.module.js";
import { daysBetween, addDays, parseDay, weekStart, fmtTime } from "./util.js";
import { EVENT_KIND_LABEL, ATT_LABEL } from "./domain.js";

const LANES = [
  { key: "gbm", label: "GBMs", test: (r) => r.item_type === "event" && r.kind === "gbm" },
  { key: "presentation", label: "Presentations", test: (r) => r.item_type === "event" && r.kind === "presentation" },
  { key: "other", label: "Trainings & socials", test: (r) => r.item_type === "event" && r.kind !== "gbm" && r.kind !== "presentation" },
  { key: "task", label: "Milestones", test: (r) => r.item_type === "task" },
];
const monthFmt = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const dayFmt = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const MARK = 7; // radius: 14px marks
const ROW_GAP = 16; // vertical step when marks in one lane would overlap

function glyph(status, cx, cy) {
  if (status === "present") return html`<path d=${`M${cx - 3.2},${cy + 0.2}l2.2,2.3l4.2,-4.6`} fill="none" stroke="var(--paper)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />`;
  if (status === "absent") return html`<path d=${`M${cx - 2.6},${cy - 2.6}l5.2,5.2M${cx + 2.6},${cy - 2.6}l-5.2,5.2`} stroke="var(--bad)" stroke-width="1.8" stroke-linecap="round" />`;
  if (status === "excused") return html`<path d=${`M${cx - 3},${cy}h6`} stroke="var(--paper)" stroke-width="1.8" stroke-linecap="round" />`;
  return null;
}

function markStyle(r, past) {
  if (r.my_status === "present") return { fill: "var(--good)", stroke: "var(--paper)" };
  if (r.my_status === "excused") return { fill: "var(--info)", stroke: "var(--paper)" };
  if (r.my_status === "absent") return { fill: "var(--paper)", stroke: "var(--bad)" };
  return past ? { fill: "var(--faint)", stroke: "var(--paper)" } : { fill: "var(--series-now)", stroke: "var(--paper)" };
}

function shortTitle(t) {
  const m = t.match(/^(GBM \d+)/i);
  if (m) return m[1];
  return t.length > 22 ? t.slice(0, 21).trimEnd() + "…" : t;
}

function describe(r) {
  const parts = [r.title, dayFmt.format(parseDay(r.day))];
  if (r.starts_at) parts.push(fmtTime(r.starts_at));
  if (r.location) parts.push(r.location);
  if (r.item_type === "task") parts.push("Milestone" + (r.kind ? ` (${r.kind})` : ""));
  else if (r.kind && EVENT_KIND_LABEL[r.kind]) parts.push(EVENT_KIND_LABEL[r.kind]);
  if (r.my_status) parts.push("You: " + ATT_LABEL[r.my_status]);
  return parts.join(", ");
}

/**
 * items: hub_timeline rows; term: { starts_on, ends_on }; today: ISO day; onPick(row) when a mark is chosen.
 */
export function Roadmap({ items, term, today, onPick }) {
  const [tip, setTip] = useState(null);
  const [width, setWidth] = useState(960);
  const wrap = useRef(null);
  const svgRef = useRef(null);
  // Draw at the card's real width so text stays at its true size; phones scroll sideways below 520px.
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(520, Math.round(el.clientWidth)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  if (!term || !items.length) return null;

  // The axis spans the term, stretched to include any item dated outside it.
  const days = items.map((r) => r.day).sort();
  const start = days[0] < term.starts_on ? days[0] : term.starts_on;
  const end = days[days.length - 1] > term.ends_on ? days[days.length - 1] : term.ends_on;
  const span = Math.max(daysBetween(start, end) + 1, 7);

  const W = width, padL = 132, padR = 20, padT = 30, laneGap = 10;
  const plotW = W - padL - padR;
  const x = (iso) => padL + ((daysBetween(start, iso) + 0.5) / span) * plotW;

  // Lay out each lane: marks that would touch move to another row inside the lane.
  let yCursor = padT;
  const lanes = LANES.map((lane) => {
    const rows = items.filter(lane.test).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
    if (!rows.length) return null;
    const lastX = [];
    const placed = rows.map((r) => {
      const cx = x(r.day);
      let row = lastX.findIndex((lx) => cx - lx >= MARK * 2 + 4);
      if (row === -1) { row = lastX.length; lastX.push(cx); } else lastX[row] = cx;
      return { r, cx, row };
    });
    const nRows = Math.max(lastX.length, 1);
    const height = 28 + (nRows - 1) * ROW_GAP + 8;
    const top = yCursor;
    yCursor += height + laneGap;
    const mid = top + height / 2;
    return {
      ...lane, top, height,
      marks: placed.map((p) => ({ ...p, cy: mid + (p.row - (nRows - 1) / 2) * ROW_GAP })),
    };
  }).filter(Boolean);
  const plotBottom = yCursor - laneGap;
  const H = plotBottom + 24;

  // Weeks start on Monday; months label the top axis.
  const weeks = [];
  for (let d = weekStart(start); d <= end; d = addDays(d, 7)) if (d >= start) weeks.push(d);
  // Month labels sit at each month's first day; the term's opening month is dropped when the next
  // label would crowd it.
  const monthStarts = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (d === start || d.endsWith("-01")) monthStarts.push(d);
  }
  const months = monthStarts.filter((d, i) => i > 0 || monthStarts.length < 2 || x(monthStarts[1]) - x(d) >= 40);
  const showToday = today >= start && today <= end;
  const upcoming = items.filter((r) => r.day >= today).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const next = upcoming.find((r) => r.item_type === "event") || upcoming[0] || null;
  const statuses = [...new Set(items.map((r) => r.my_status).filter(Boolean))];
  const hasPast = items.some((r) => r.day < today);
  const hasNext = items.some((r) => r.day >= today);

  const show = (m) => {
    if (!wrap.current || !svgRef.current) return;
    const box = svgRef.current.getBoundingClientRect();
    const host = wrap.current.getBoundingClientRect();
    const scale = box.width / W;
    setTip({ m, left: box.left - host.left + m.cx * scale, top: box.top - host.top + (m.cy - MARK) * scale });
  };
  const pick = (m) => { setTip(null); if (onPick) onPick(m.r); };

  const eventsCount = items.filter((r) => r.item_type === "event").length;
  const milestones = items.length - eventsCount;
  const summary = `Term at a glance: ${eventsCount} event${eventsCount === 1 ? "" : "s"} and ${milestones} milestone${milestones === 1 ? "" : "s"} from ${dayFmt.format(parseDay(start))} to ${dayFmt.format(parseDay(end))}. The list below has every item.`;

  return html`<div class="roadmap" ref=${wrap}>
    <div class="legend roadmap__legend" aria-hidden="true">
      <span><svg width="14" height="14"><circle cx="7" cy="7" r="5.5" fill="var(--series-now)" /></svg>Event</span>
      <span><svg width="14" height="14"><rect x="2.5" y="2.5" width="9" height="9" rx="1.5" transform="rotate(45 7 7)" fill="var(--series-now)" /></svg>Milestone</span>
      ${hasNext ? html`<span><i style="background:var(--series-now)"></i>Coming up</span>` : null}
      ${hasPast ? html`<span><i style="background:var(--faint)"></i>Past</span>` : null}
      ${statuses.includes("present") ? html`<span><svg width="14" height="14"><circle cx="7" cy="7" r="6" fill="var(--good)" />${glyph("present", 7, 7)}</svg>You were there</span>` : null}
      ${statuses.includes("excused") ? html`<span><svg width="14" height="14"><circle cx="7" cy="7" r="6" fill="var(--info)" />${glyph("excused", 7, 7)}</svg>Excused</span>` : null}
      ${statuses.includes("absent") ? html`<span><svg width="14" height="14"><circle cx="7" cy="7" r="5.5" fill="var(--paper)" stroke="var(--bad)" stroke-width="1.5" />${glyph("absent", 7, 7)}</svg>Missed</span>` : null}
    </div>
    <div class="roadmap__scroll">
      <svg ref=${svgRef} viewBox=${`0 0 ${W} ${H}`} width=${W} height=${H} role="group" aria-label=${summary}>
        ${weeks.map((d) => html`<line key=${"w" + d} class="tick-line" x1=${x(d) - (0.5 / span) * plotW} x2=${x(d) - (0.5 / span) * plotW} y1=${padT - 6} y2=${plotBottom} />`)}
        ${months.map((d) => html`<text key=${"m" + d} x=${Math.max(x(d) - (0.5 / span) * plotW, padL) + 4} y=${padT - 12} class="roadmap__month">${monthFmt.format(parseDay(d))}</text>`)}
        ${lanes.map((ln) => html`<g key=${ln.key}>
          <rect x=${padL} y=${ln.top} width=${plotW} height=${ln.height} rx="8" fill="var(--ground)" />
          <text x=${padL - 12} y=${ln.top + ln.height / 2 + 4} text-anchor="end" class="roadmap__lane">${ln.label}</text>
        </g>`)}
        ${showToday ? html`<g aria-hidden="true">
          <line class="roadmap__todayline" pathLength="1" x1=${x(today)} x2=${x(today)} y1=${padT - 6} y2=${plotBottom + 6} stroke="var(--ink)" stroke-width="1.5" />
          <text x=${Math.min(Math.max(x(today), padL + 18), W - padR - 18)} y=${plotBottom + 20} text-anchor="middle" class="roadmap__today">Today</text>
        </g>` : null}
        ${lanes.map((ln) => ln.marks.map((m) => {
          const past = m.r.day < today;
          const s = markStyle(m.r, past);
          const isNext = next && m.r === next;
          const label = describe(m.r);
          return html`<g key=${m.r.item_type + m.r.id} class="roadmap__mark" tabindex="0" role="button" aria-label=${label} style=${`--d:${Math.round(((m.cx - padL) / plotW) * 900)}ms`}
            onPointerEnter=${() => show(m)} onPointerLeave=${() => setTip(null)} onFocus=${() => show(m)} onBlur=${() => setTip(null)}
            onClick=${() => pick(m)} onKeyDown=${(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(m); } }}>
            <circle cx=${m.cx} cy=${m.cy} r="12" fill="transparent" />
            ${m.r.item_type === "task"
              ? html`<rect x=${m.cx - MARK + 1} y=${m.cy - MARK + 1} width=${(MARK - 1) * 2} height=${(MARK - 1) * 2} rx="2" transform=${`rotate(45 ${m.cx} ${m.cy})`}
                  fill=${s.fill} stroke=${s.stroke} stroke-width="2" class="roadmap__shape" />`
              : html`<circle cx=${m.cx} cy=${m.cy} r=${MARK} fill=${s.fill} stroke=${s.stroke} stroke-width="2" class="roadmap__shape" />`}
            ${m.r.my_status && m.r.item_type === "event" ? glyph(m.r.my_status, m.cx, m.cy) : null}
            ${isNext ? html`<text x=${Math.min(Math.max(m.cx, padL + 44), W - padR - 44)} y=${m.cy - MARK - 7} text-anchor="middle" class="roadmap__next">Next: ${shortTitle(m.r.title)}</text>` : null}
          </g>`;
        }))}
      </svg>
    </div>
    ${tip ? html`<div class="tooltip roadmap__tip" style=${{ left: tip.left + "px", top: tip.top + "px" }}>
      <strong>${tip.m.r.title}</strong>
      <span>${dayFmt.format(parseDay(tip.m.r.day))}${tip.m.r.starts_at ? " · " + fmtTime(tip.m.r.starts_at) : ""}${tip.m.r.location ? " · " + tip.m.r.location : ""}</span>
      ${tip.m.r.my_status ? html`<br/><span>You: ${ATT_LABEL[tip.m.r.my_status]}</span>` : null}
    </div>` : null}
  </div>`;
}
