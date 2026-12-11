// Timeline: the term week by week, as each account type sees it. Members get only the events and
// milestones the board chose to show them, through the hub_timeline function.
import { html, useState, useMemo, useEffect } from "../../vendor/preact-htm.module.js";
import { Roadmap } from "../roadmap.js";
import { CountUp } from "../motion.js";
import * as api from "../api.js";
import { useApp, useData, setQuery, useTitle } from "../state.js";
import { Empty, Loading, Banner, Seg } from "../ui.js";
import { Icon } from "../icons.js";
import { EVENT_KIND_LABEL, AUDIENCE_LABEL, ATT_LABEL, isAdvisor } from "../domain.js";
import { todayISO, weekStart, addDays, daysBetween, fmtRange, fmtShort, fmtTime, parseDay, groupBy } from "../util.js";

const PREVIEW = [
  { value: "", label: "All" },
  { value: "member", label: "Member" },
  { value: "new_member", label: "New member" },
  { value: "pl", label: "PL" },
  { value: "board", label: "+ Board tasks" },
];
const PREVIEW_TEXT = {
  member: "What members see.",
  new_member: "What new members see.",
  pl: "What project leads see.",
  board: "Everything, including board-only tasks.",
};
const dowFmt = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
const dayNumFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const STATUS_TONE = { present: "good", excused: "info", absent: "bad" };

export function TimelinePage({ route }) {
  const ctx = useApp();
  useTitle("Timeline");
  const q = route.query;
  const termId = q.get("term") || (ctx.term && ctx.term.id);
  const as = ctx.isExec ? q.get("as") || "" : "";
  const [showPast, setShowPast] = useState(false);
  const [focusKey, setFocusKey] = useState(null);
  const { data, error, loading, reload } = useData(() => (termId ? api.timeline(termId, as || null) : Promise.resolve([])), [termId, as]);
  const today = todayISO();
  const thisWeek = weekStart(today);
  const term = ctx.terms.find((t) => t.id === termId);
  const isCurrent = !!(ctx.term && term && ctx.term.id === term.id);

  const weeks = useMemo(() => {
    const g = groupBy(data || [], (r) => weekStart(r.day));
    return [...g.keys()].sort().map((wk) => ({ wk, items: g.get(wk) }));
  }, [data]);
  const past = isCurrent ? weeks.filter((w) => w.wk < thisWeek) : [];
  const shown = isCurrent && !showPast ? weeks.filter((w) => w.wk >= thisWeek) : weeks;

  useEffect(() => { setShowPast(false); setFocusKey(null); }, [termId, as]);
  // A mark picked on the chart scrolls to its row in the list and highlights it briefly.
  useEffect(() => {
    if (!focusKey) return;
    const el = document.getElementById("tl-" + focusKey);
    if (!el) return;
    el.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
    el.focus({ preventScroll: true });
    const t = setTimeout(() => setFocusKey(null), 2400);
    return () => clearTimeout(t);
  }, [focusKey, showPast]);
  const pick = (r) => {
    if (isCurrent && weekStart(r.day) < thisWeek) setShowPast(true);
    setFocusKey(r.item_type + "-" + r.id);
  };

  const who = ctx.isExec
    ? (as ? PREVIEW_TEXT[as] || "" : "Everything members, new members and PLs can see.")
    : ctx.isNewMember ? "Your first semester: GBMs, trainings and dates to know."
    : ctx.isPL ? "GBMs, PL dates and the milestones for every team."
    : "GBMs, presentations and the dates every member needs.";

  return html`<div>
    <div class="page-head">
      <div><h1>Timeline</h1><p>${term ? term.name : "No term"} · ${who}</p></div>
      <div class="page-head__actions">
        ${ctx.terms.length > 1 ? html`<label class="sr-only" for="tl-term">Term</label>
          <select class="select" id="tl-term" style="width:auto" value=${termId || ""} onChange=${(e) => setQuery({ term: e.currentTarget.value === (ctx.term && ctx.term.id) ? null : e.currentTarget.value })}>
            ${ctx.terms.map((t) => html`<option value=${t.id}>${t.name}</option>`)}</select>` : null}
      </div>
    </div>
    ${ctx.isExec ? html`<div class="filters"><span class="small muted" style="font-weight:600">Preview as</span>
      <${Seg} label="Preview the timeline as" value=${as} options=${PREVIEW} onChange=${(v) => setQuery({ as: v || null })} /></div>` : null}
    ${data && data.length && term ? html`<${Glance} items=${data} term=${term} today=${today} isCurrent=${isCurrent} onPick=${pick} advisor=${isAdvisor(ctx.me)} />` : null}
    ${error && !data ? html`<${Banner} tone="bad">Couldn't load the timeline. <button class="btn btn--sm btn--ghost" type="button" onClick=${reload}>Try again</button><//>`
      : !data ? html`<${Loading} label="Loading the timeline" />`
      : !weeks.length ? html`<${Empty} title="Nothing on the timeline yet">${ctx.isExec ? "Events show here automatically. To add a task, open it on the Tasks page and choose who sees it on the timeline." : "The board hasn't added dates for this term yet. Check back soon."}<//>`
      : html`<div aria-busy=${loading ? "true" : "false"}>
        ${past.length ? html`<button class="btn btn--ghost btn--sm" type="button" style="margin-bottom:16px" aria-expanded=${String(showPast)} onClick=${() => setShowPast(!showPast)}>
          ${showPast ? "Hide earlier weeks" : `Show ${past.length} earlier week${past.length === 1 ? "" : "s"}`}</button>` : null}
        ${isCurrent && !showPast && !shown.length ? html`<${Empty} title="Nothing else this term">Everything on the timeline has passed. Show earlier weeks to look back.<//>` : null}
        ${shown.map(({ wk, items }) => html`<section key=${wk} class=${"week" + (wk === thisWeek ? " week--now" : "")} aria-labelledby=${"tl-" + wk}>
          <div class="week__head"><h3 id=${"tl-" + wk}>${fmtRange(wk, addDays(wk, 6))}</h3><span class="muted">${items.length} item${items.length === 1 ? "" : "s"}</span></div>
          <ul class="card tasklist">${items.map((r) => html`<${Item} key=${r.item_type + r.id} r=${r} ctx=${ctx} today=${today} focused=${focusKey === r.item_type + "-" + r.id} />`)}</ul>
        </section>`)}
      </div>`}
  </div>`;
}

function Item({ r, ctx, today, focused }) {
  const d = parseDay(r.day);
  const isEvent = r.item_type === "event";
  const passed = r.day < today;
  const href = !ctx.isExec ? null : isEvent ? "#/turnout/event/" + r.id : "#/tasks?q=" + encodeURIComponent(r.title);
  const title = href ? html`<a href=${href} style="color:inherit">${r.title}</a>` : r.title;
  const meta = isEvent
    ? [fmtTime(r.starts_at), r.location, EVENT_KIND_LABEL[r.kind]].filter(Boolean).join(" · ")
    : r.kind;
  return html`<li class=${"task tl-item" + (focused ? " tl-item--focus" : "")} id=${"tl-" + r.item_type + "-" + r.id} tabindex="-1" style=${passed && !focused ? "opacity:0.72" : ""}>
    <div class="tl-date" aria-hidden="true"><span>${dowFmt.format(d)}</span><strong>${dayNumFmt.format(d)}</strong></div>
    <div class="task__main" style="cursor:default">
      <div class="task__title small"><span class="sr-only">${dowFmt.format(d)} ${dayNumFmt.format(d)}: </span>${title}</div>
      <div class="task__meta"><span class="tl-meta"><${Icon} name=${isEvent ? "calendar" : "flag"} size=${13} />${meta}</span></div>
      ${r.details ? html`<p class="xs muted" style="margin:4px 0 0;white-space:pre-wrap">${r.details}</p>` : null}
    </div>
    <div class="task__side tl-side">
      ${r.my_status ? html`<span class=${"pill pill--" + STATUS_TONE[r.my_status]}>You: ${ATT_LABEL[r.my_status]}</span>`
        : isEvent && r.counts && !passed && !isAdvisor(ctx.me) ? html`<span class="pill pill--green">Attendance counts</span>` : null}
      ${ctx.isExec && r.audience !== "everyone" ? html`<span class=${"pill" + (r.audience === "board" ? " pill--dark" : " pill--info")}>${AUDIENCE_LABEL[r.audience]}</span>` : null}
    </div>
  </li>`;
}

// Stat tiles and the swimlane chart above the week list.
function Glance({ items, term, today, isCurrent, onPick, advisor }) {
  // Counted down to the term's end: the term row starts before classes do, so "week X of Y" would mislead.
  const left = daysBetween(today, term.ends_on);
  const weekLabel = today < term.starts_on ? `Starts ${fmtShort(term.starts_on)}`
    : today > term.ends_on ? "Term ended"
    : left === 0 ? "Last day" : left < 14 ? `${left} day${left === 1 ? "" : "s"} left` : `${Math.round(left / 7)} weeks left`;
  const weekSub = today < term.starts_on ? `Runs to ${fmtShort(term.ends_on)}` : today > term.ends_on ? `Ended ${fmtShort(term.ends_on)}` : `Ends ${fmtShort(term.ends_on)}`;
  const nextGbm = items.filter((r) => r.item_type === "event" && r.kind === "gbm" && r.day >= today).sort((a, b) => (a.day < b.day ? -1 : 1))[0];
  // Senior advisors aren't expected at GBMs, so they get the "next two weeks" tile instead of an attendance count.
  const marked = advisor ? [] : items.filter((r) => r.item_type === "event" && r.my_status);
  const present = marked.filter((r) => r.my_status === "present").length;
  const soon = items.filter((r) => r.day >= today && r.day <= addDays(today, 13)).length;
  const pctDone = today < term.starts_on ? 0 : today > term.ends_on ? 100 : Math.round((daysBetween(term.starts_on, today) / Math.max(1, daysBetween(term.starts_on, term.ends_on))) * 100);
  return html`<div>
    <div class="grid grid--3" style="margin-bottom:16px">
      <div class="card stat">
        <div class="stat__label">${isCurrent ? "This term" : term.name}</div>
        <div class="stat__value">${weekLabel}</div>
        <div class="meter" style="margin-top:10px" role="img" aria-label=${`${pctDone}% of the term done`}><i style=${{ width: pctDone + "%" }}></i></div>
        <div class="stat__sub">${weekSub}</div>
      </div>
      <div class="card stat">
        <div class="stat__label">Next GBM</div>
        <div class="stat__value" style="font-size:1.25rem;margin-top:8px">${nextGbm ? nextGbm.title : "–"}</div>
        <div class="stat__sub">${nextGbm ? `${fmtShort(nextGbm.day)}${nextGbm.starts_at ? " · " + fmtTime(nextGbm.starts_at) : ""}${nextGbm.location ? " · " + nextGbm.location : ""}` : "No more GBMs this term"}</div>
      </div>
      ${marked.length ? html`<div class="card stat">
        <div class="stat__label">Your attendance</div>
        <div class="stat__value num"><${CountUp} value=${present} /><span class="muted" style="font-size:1rem;font-weight:600"> of ${marked.length}</span></div>
        <div class="stat__sub">Events you were marked present at</div>
      </div>` : html`<div class="card stat">
        <div class="stat__label">Next two weeks</div>
        <div class="stat__value num"><${CountUp} value=${soon} /></div>
        <div class="stat__sub">${soon === 1 ? "item" : "items"} coming up</div>
      </div>`}
    </div>
    <section class="card" style="margin-bottom:22px" aria-labelledby="tl-glance">
      <div class="card__head"><h2 id="tl-glance">Term at a glance</h2><span class="small muted">Pick a dot to jump to it</span></div>
      <div class="card__body"><${Roadmap} items=${items} term=${term} today=${today} onPick=${onPick} /></div>
    </section>
  </div>`;
}
