// Turnout column chart and sparkline, hand-built SVG.
// Marks follow the dataviz spec: columns <= 24px, 4px rounded tops square at the baseline,
// hairline solid grid, a legend for 2 series, a tooltip per column (hover and keyboard focus).
import { html, useState, useRef } from "../vendor/preact-htm.module.js";

const SERIES = {
  now: { color: "var(--series-now)", label: "This term" },
  past: { color: "var(--series-past)", label: "Last term" },
};

function niceMax(v) {
  if (v <= 5) return 5;
  const step = v <= 20 ? 5 : v <= 50 ? 10 : v <= 100 ? 20 : 50;
  return Math.ceil(v / step) * step;
}

// Column path: rounded 4px top corners, square at the baseline.
function colPath(x, y, w, h, r = 4) {
  if (h <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

/** points: [{ key, label, sub, value, total, series: 'now'|'past', note }] */
export function TurnoutChart({ points, height = 240, title }) {
  const [tip, setTip] = useState(null);
  const wrap = useRef(null);
  const W = 760, H = height, padL = 34, padR = 8, padT = 18, padB = 46;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const max = niceMax(Math.max(1, ...points.map((p) => p.value || 0)));
  const ticks = [0, max / 2, max].map((t) => Math.round(t));
  const n = Math.max(points.length, 1);
  const band = plotW / n;
  const barW = Math.min(24, Math.max(6, band - 6));
  const y = (v) => padT + plotH - (v / max) * plotH;
  const seriesPresent = [...new Set(points.map((p) => p.series))];
  const lastNow = [...points].reverse().find((p) => p.series === "now" && p.value != null);
  const peak = points.reduce((a, p) => (p.value != null && (!a || p.value > a.value) ? p : a), null);
  const labelEvery = n > 16 ? Math.ceil(n / 12) : 1;

  const show = (p, cx) => {
    const box = wrap.current && wrap.current.getBoundingClientRect();
    const scale = box ? box.width / W : 1;
    setTip({ p, left: cx * scale, top: y(p.value || 0) * scale });
  };

  return html`<div class="chart" ref=${wrap}>
    <svg viewBox=${`0 0 ${W} ${H}`} role="img" aria-label=${title || "Turnout by event"}>
      ${ticks.map((t) => html`<g key=${"t" + t}>
        <line class="tick-line" x1=${padL} x2=${W - padR} y1=${y(t)} y2=${y(t)} />
        <text x=${padL - 8} y=${y(t) + 4} text-anchor="end" class="num">${t}</text>
      </g>`)}
      ${points.map((p, i) => {
        const cx = padL + band * i + band / 2;
        const v = p.value || 0;
        const top = y(v);
        const hgt = padT + plotH - top;
        const s = SERIES[p.series] || SERIES.now;
        const labelIt = p === lastNow || p === peak;
        return html`<g key=${p.key}>
          <rect class="bar-hit" x=${padL + band * i} y=${padT} width=${band} height=${plotH} tabindex="0"
            aria-label=${`${p.label}${p.sub ? ", " + p.sub : ""}: ${p.value == null ? "no attendance recorded" : p.value + " attended"}${p.total ? ` of ${p.total}` : ""}`}
            onPointerEnter=${() => show(p, cx)} onPointerLeave=${() => setTip(null)} onFocus=${() => show(p, cx)} onBlur=${() => setTip(null)} />
          ${p.value == null
            ? html`<text x=${cx} y=${padT + plotH - 6} text-anchor="middle" style="font-size:10px">–</text>`
            : html`<path class=${"bar" + (tip && tip.p === p ? " bar--hover" : "")} d=${colPath(cx - barW / 2, top, barW, hgt)} fill=${s.color} pointer-events="none" style=${`--i:${i}`} />`}
          ${labelIt && p.value != null ? html`<text class="val num" x=${cx} y=${top - 6} text-anchor="middle">${p.value}</text>` : null}
          ${i % labelEvery === 0 ? html`<text x=${cx} y=${H - padB + 16} text-anchor="middle">${p.short || p.label}</text>` : null}
          ${i % labelEvery === 0 && p.sub ? html`<text x=${cx} y=${H - padB + 30} text-anchor="middle" style="font-size:10px">${p.sub}</text>` : null}
        </g>`;
      })}
      <line x1=${padL} x2=${W - padR} y1=${padT + plotH} y2=${padT + plotH} stroke="var(--line-strong)" stroke-width="1" shape-rendering="crispEdges" />
    </svg>
    ${tip ? html`<div class="tooltip" style=${{ left: tip.left + "px", top: tip.top + "px" }}>
      <strong class="num">${tip.p.value == null ? "No data" : tip.p.value}${tip.p.total && tip.p.value != null ? html` <span>of ${tip.p.total} (${Math.round((tip.p.value / tip.p.total) * 100)}%)</span>` : null}</strong>
      <span>${tip.p.label}${tip.p.sub ? " · " + tip.p.sub : ""}</span>
      ${tip.p.note ? html`<br/><span>${tip.p.note}</span>` : null}
    </div>` : null}
    ${seriesPresent.length > 1 ? html`<div class="legend">
      ${seriesPresent.map((k) => html`<span key=${k}><i style=${{ background: (SERIES[k] || SERIES.now).color }}></i>${(SERIES[k] || SERIES.now).label}</span>`)}
    </div>` : null}
  </div>`;
}

/** Small sparkline of turnout values; the latest point is marked in the accent. */
export function Sparkline({ values, width = 120, height = 32, label }) {
  const vals = values.filter((v) => v != null);
  if (vals.length < 2) return null;
  const max = Math.max(...vals), min = Math.min(...vals);
  const span = max - min || 1;
  const step = width / (vals.length - 1);
  const pts = vals.map((v, i) => [i * step, height - 4 - ((v - min) / span) * (height - 8)]);
  const d = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1)).join("");
  const last = pts[pts.length - 1];
  return html`<svg width=${width} height=${height} viewBox=${`-4 0 ${width + 8} ${height}`} role="img" aria-label=${label || "Trend"}>
    <path class="spark__line" d=${d} pathLength="1" fill="none" stroke="var(--faint)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
    <circle class="spark__dot" cx=${last[0]} cy=${last[1]} r="4" fill="var(--series-now)" stroke="var(--paper)" stroke-width="2" />
  </svg>`;
}
