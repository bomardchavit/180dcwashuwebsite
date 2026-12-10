// Home: what needs attention this week.
import { html } from "../../vendor/preact-htm.module.js";
import * as api from "../api.js";
import { useApp, useData, useTitle } from "../state.js";
import { Loading, Banner, Avatar, Health, Empty } from "../ui.js";
import { Icon } from "../icons.js";
import { Sparkline } from "../charts.js";
import { CHECKIN_STAGES, STAGE_LABEL } from "../domain.js";
import { todayISO, weekStart, addDays, relDue, fmtLong, fmtTs, fmtShort, daysBetween, firstName, pct, tsDayISO, TZ } from "../util.js";

function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export function HomePage() {
  const ctx = useApp();
  useTitle("Home");
  const today = todayISO();
  const weekEnd = addDays(weekStart(today), 6);

  const { data, error, reload } = useData(async () => {
    const [tasks, projects, events] = await Promise.all([
      ctx.term ? api.listTasks(ctx.term.id) : [],
      api.listProjects(),
      ctx.isExec ? api.eventTurnout() : [],
    ]);
    const termProjects = projects.filter((p) => !ctx.term || p.term_id === ctx.term.id);
    const checkins = await api.listCheckins(termProjects.map((p) => p.id));
    return { tasks, projects: termProjects, events, checkins };
  }, [ctx.term && ctx.term.id]);

  const head = html`<div class="page-head"><div><h1>${greeting()}, ${firstName(ctx.me.full_name)}</h1><p>${fmtLong(today)}${ctx.term ? ` · ${ctx.term.name}` : ""}</p></div></div>`;
  if (error && !data) return html`${head}<${Banner} tone="bad">Couldn't load your week. <button class="btn btn--sm btn--ghost" onClick=${reload}>Try again</button><//>`;
  if (!data) return html`${head}<${Loading} label="Loading your week" />`;

  const mine = (t) => t.owner_id === ctx.me.id || (t.co_owner_ids || []).includes(ctx.me.id);
  const open = data.tasks.filter((t) => t.status !== "done");
  const myOpen = open.filter(mine);
  const myLate = myOpen.filter((t) => t.due_on && t.due_on < today);
  const myWeek = myOpen.filter((t) => t.due_on && t.due_on >= today && t.due_on <= weekEnd);
  const boardWeek = open.filter((t) => t.due_on && t.due_on <= weekEnd).sort((a, b) => (a.due_on < b.due_on ? -1 : 1));
  const boardLate = open.filter((t) => t.due_on && t.due_on < today).length;

  const latest = {};
  for (const c of data.checkins) if (!latest[c.project_id]) latest[c.project_id] = c;
  const running = data.projects.filter((p) => CHECKIN_STAGES.has(p.stage));
  const stale = running.filter((p) => !latest[p.id] || daysBetween(latest[p.id].week_of, today) >= 7);
  const myProjects = data.projects.filter((p) => p.pl_id === ctx.me.id);

  const now = new Date().toISOString();
  const termEvents = data.events.filter((e) => ctx.term && e.term_id === ctx.term.id);
  const upcoming = termEvents.filter((e) => e.starts_at > now).slice(0, 4);
  const marked = termEvents.filter((e) => e.counts && !e.no_data && (e.attendance_taken || e.historical_headcount != null));
  const lastGbm = marked[marked.length - 1];
  const unmarked = termEvents.filter((e) => e.counts && e.starts_at <= now && !e.attendance_taken && e.historical_headcount == null);

  const taskLine = (t) => {
    const d = relDue(t.due_on, today);
    const owner = ctx.peopleById[t.owner_id];
    return html`<li key=${t.id} class="task" style="grid-template-columns:auto minmax(0,1fr) auto">
      ${owner ? html`<span title=${owner.full_name}><${Avatar} name=${owner.full_name} size="sm" /></span>` : html`<span></span>`}
      <a class="task__main" href=${"#/tasks" + (mine(t) ? "?who=me" : "")} style="text-decoration:none;color:inherit"><div class="task__title small">${t.title}</div>
        <div class="task__meta"><span class=${d.tone ? "task__due--" + d.tone : ""}>${d.text}</span>${owner ? html`<span>${owner.full_name}</span>` : null}</div></a>
      <span class="pill">${t.category}</span>
    </li>`;
  };

  return html`<div>
    ${head}

    ${ctx.isExec && unmarked.length ? html`<div style="margin-bottom:16px"><${Banner} tone="warn">
      Attendance isn't marked for ${unmarked.map((e, i) => html`${i ? ", " : ""}<a href=${"#/turnout/event/" + e.id}>${e.title}</a>`)}. Mark it and upload it to WUGO.<//></div>` : null}

    <div class="grid grid--4" style="margin-bottom:16px">
      <a class="card stat" href="#/tasks?who=me" style="text-decoration:none;color:inherit">
        <div class="stat__label">Your open tasks</div>
        <div class="stat__value num">${myOpen.length}</div>
        <div class="stat__sub" style=${myLate.length ? "color:var(--bad);font-weight:650" : ""}>${myLate.length ? `${myLate.length} overdue` : myWeek.length ? `${myWeek.length} due this week` : "Nothing due this week"}</div>
      </a>
      <a class="card stat" href="#/tasks" style="text-decoration:none;color:inherit">
        <div class="stat__label">Board, this week</div>
        <div class="stat__value num">${boardWeek.length}</div>
        <div class="stat__sub">${boardLate ? `${boardLate} overdue across the board` : "open tasks due by Sunday"}</div>
      </a>
      <a class="card stat" href="#/projects" style="text-decoration:none;color:inherit">
        <div class="stat__label">Projects running</div>
        <div class="stat__value num">${running.length}</div>
        <div class="stat__sub">${running.length ? (stale.length ? `${stale.length} need a check-in` : "All checked in this week") : `${data.projects.length} in the pipeline`}</div>
      </a>
      ${ctx.isExec ? html`<a class="card stat" href="#/turnout" style="text-decoration:none;color:inherit">
        <div class="stat__label">Last GBM turnout</div>
        <div class="stat__value num">${lastGbm ? html`${lastGbm.present_count}${lastGbm.roster_size ? html`<span class="muted" style="font-size:1rem;font-weight:600"> / ${lastGbm.roster_size}</span>` : null}` : "–"}</div>
        <div class="stat__sub row" style="justify-content:space-between">${lastGbm ? `${fmtShort(tsDayISO(lastGbm.starts_at))}${lastGbm.roster_size ? ` · ${pct(lastGbm.present_count, lastGbm.roster_size)}%` : ""}` : "No GBMs marked yet"}
          <${Sparkline} values=${marked.map((e) => e.present_count)} width=${70} height=${24} label="Turnout trend this term" /></div>
      </a>` : html`<a class="card stat" href="#/projects" style="text-decoration:none;color:inherit">
        <div class="stat__label">Your projects</div>
        <div class="stat__value num">${myProjects.length}</div>
        <div class="stat__sub">${myProjects.filter((p) => stale.includes(p)).length ? "Check-in due this week" : "Up to date"}</div>
      </a>`}
    </div>

    <div class="grid grid--home">
      <div class="stack">
        ${myProjects.length ? html`<section class="card" aria-labelledby="h-mine"><div class="card__head"><h2 id="h-mine">Your projects</h2></div><div class="card__body">
          <ul style="list-style:none;margin:0;padding:0;display:grid;gap:10px">${myProjects.map((p) => {
            const last = latest[p.id];
            const due = CHECKIN_STAGES.has(p.stage) && (!last || daysBetween(last.week_of, today) >= 7);
            return html`<li key=${p.id} class="row" style="justify-content:space-between">
              <div><a href=${"#/projects/" + p.id}><strong>${p.client_name}</strong></a><div class="xs muted">${STAGE_LABEL[p.stage]}</div></div>
              <div class="row">${last ? html`<${Health} value=${last.health} />` : null}
                ${due ? html`<a class="btn btn--dark btn--sm" href=${"#/projects/" + p.id}>Post check-in</a>` : CHECKIN_STAGES.has(p.stage) ? html`<span class="pill pill--good"><${Icon} name="check" />Checked in</span>` : null}</div>
            </li>`;
          })}</ul></div></section>` : null}

        <section class="card" aria-labelledby="h-week">
          <div class="card__head"><h2 id="h-week">Due this week</h2><a href="#/tasks">All tasks</a></div>
          ${boardWeek.length ? html`<ul class="tasklist">${boardWeek.slice(0, 12).map(taskLine)}</ul>
            ${boardWeek.length > 12 ? html`<div class="card__body small"><a href="#/tasks">${boardWeek.length - 12} more</a></div>` : null}`
            : html`<div class="card__body"><${Empty} title="Nothing due this week">Open tasks due by Sunday show up here.<//></div>`}
        </section>
      </div>

      <div class="stack">
        ${ctx.isExec ? html`<section class="card" aria-labelledby="h-events"><div class="card__head"><h2 id="h-events">Coming up</h2><a href="#/turnout">Turnout</a></div><div class="card__body">
          ${upcoming.length ? html`<ul style="list-style:none;margin:0;padding:0;display:grid;gap:12px">${upcoming.map((e) => html`<li key=${e.id} class="row" style="flex-wrap:nowrap;align-items:flex-start">
            <${Icon} name="calendar" size=${18} />
            <div style="min-width:0"><a href=${"#/turnout/event/" + e.id} style="color:inherit"><strong class="small">${e.title}</strong></a><div class="xs muted">${fmtTs(e.starts_at)}${e.location ? ` · ${e.location}` : ""}</div></div>
          </li>`)}</ul>` : html`<p class="small muted">No upcoming events.</p>`}
        </div></section>` : null}

        <section class="card" aria-labelledby="h-proj"><div class="card__head"><h2 id="h-proj">Project health</h2><a href="#/projects">All projects</a></div><div class="card__body">
          ${running.length ? html`<ul style="list-style:none;margin:0;padding:0;display:grid;gap:10px">${running.map((p) => {
            const last = latest[p.id];
            return html`<li key=${p.id} class="row" style="justify-content:space-between;flex-wrap:nowrap">
              <a href=${"#/projects/" + p.id} class="small" style="color:inherit;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><strong>${p.client_name}</strong></a>
              <span class="row" style="flex-wrap:nowrap"><${Health} value=${last ? last.health : null} />${last ? html`<span class="xs muted">${fmtShort(last.week_of)}</span>` : null}</span>
            </li>`;
          })}</ul>` : html`<p class="small muted">${data.projects.length ? `${data.projects.length} client${data.projects.length === 1 ? "" : "s"} in the pipeline, none signed yet.` : "No projects this term yet."}</p>`}
        </div></section>
      </div>
    </div>
  </div>`;
}
