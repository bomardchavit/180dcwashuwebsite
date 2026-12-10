// Timeline: the term week by week, as each account type sees it. Members get only the events and
// milestones the board chose to show them, through the hub_timeline function.
import { html, useState, useMemo, useEffect } from "../../vendor/preact-htm.module.js";
import * as api from "../api.js";
import { useApp, useData, setQuery, useTitle } from "../state.js";
import { Empty, Loading, Banner, Seg } from "../ui.js";
import { Icon } from "../icons.js";
import { EVENT_KIND_LABEL, AUDIENCE_LABEL, ATT_LABEL } from "../domain.js";
import { todayISO, weekStart, addDays, fmtRange, fmtTime, parseDay, groupBy } from "../util.js";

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

  useEffect(() => { setShowPast(false); }, [termId, as]);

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
    ${error && !data ? html`<${Banner} tone="bad">Couldn't load the timeline. <button class="btn btn--sm btn--ghost" type="button" onClick=${reload}>Try again</button><//>`
      : !data ? html`<${Loading} label="Loading the timeline" />`
      : !weeks.length ? html`<${Empty} title="Nothing on the timeline yet">${ctx.isExec ? "Events show here automatically. To add a task, open it on the Tasks page and choose who sees it on the timeline." : "The board hasn't added dates for this term yet. Check back soon."}<//>`
      : html`<div aria-busy=${loading ? "true" : "false"}>
        ${past.length ? html`<button class="btn btn--ghost btn--sm" type="button" style="margin-bottom:16px" aria-expanded=${String(showPast)} onClick=${() => setShowPast(!showPast)}>
          ${showPast ? "Hide earlier weeks" : `Show ${past.length} earlier week${past.length === 1 ? "" : "s"}`}</button>` : null}
        ${isCurrent && !showPast && !shown.length ? html`<${Empty} title="Nothing else this term">Everything on the timeline has passed. Show earlier weeks to look back.<//>` : null}
        ${shown.map(({ wk, items }) => html`<section key=${wk} class=${"week" + (wk === thisWeek ? " week--now" : "")} aria-labelledby=${"tl-" + wk}>
          <div class="week__head"><h3 id=${"tl-" + wk}>${fmtRange(wk, addDays(wk, 6))}</h3><span class="muted">${items.length} item${items.length === 1 ? "" : "s"}</span></div>
          <ul class="card tasklist">${items.map((r) => html`<${Item} key=${r.item_type + r.id} r=${r} ctx=${ctx} today=${today} />`)}</ul>
        </section>`)}
      </div>`}
  </div>`;
}

function Item({ r, ctx, today }) {
  const d = parseDay(r.day);
  const isEvent = r.item_type === "event";
  const passed = r.day < today;
  const href = !ctx.isExec ? null : isEvent ? "#/turnout/event/" + r.id : "#/tasks?q=" + encodeURIComponent(r.title);
  const title = href ? html`<a href=${href} style="color:inherit">${r.title}</a>` : r.title;
  const meta = isEvent
    ? [fmtTime(r.starts_at), r.location, EVENT_KIND_LABEL[r.kind]].filter(Boolean).join(" · ")
    : r.kind;
  return html`<li class="task tl-item" style=${passed ? "opacity:0.72" : ""}>
    <div class="tl-date" aria-hidden="true"><span>${dowFmt.format(d)}</span><strong>${dayNumFmt.format(d)}</strong></div>
    <div class="task__main" style="cursor:default">
      <div class="task__title small"><span class="sr-only">${dowFmt.format(d)} ${dayNumFmt.format(d)}: </span>${title}</div>
      <div class="task__meta"><span class="tl-meta"><${Icon} name=${isEvent ? "calendar" : "flag"} size=${13} />${meta}</span></div>
      ${r.details ? html`<p class="xs muted" style="margin:4px 0 0;white-space:pre-wrap">${r.details}</p>` : null}
    </div>
    <div class="task__side tl-side">
      ${r.my_status ? html`<span class=${"pill pill--" + STATUS_TONE[r.my_status]}>You: ${ATT_LABEL[r.my_status]}</span>`
        : isEvent && r.counts && !passed ? html`<span class="pill pill--green">Attendance counts</span>` : null}
      ${ctx.isExec && r.audience !== "everyone" ? html`<span class=${"pill" + (r.audience === "board" ? " pill--dark" : " pill--info")}>${AUDIENCE_LABEL[r.audience]}</span>` : null}
    </div>
  </li>`;
}
