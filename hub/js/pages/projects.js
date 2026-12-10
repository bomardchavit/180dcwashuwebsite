// Project tracker: one card per client, and a detail page with check-ins, scores, team and deck.
import { html, useState, useMemo, useRef } from "../../vendor/preact-htm.module.js";
import * as api from "../api.js";
import { useApp, useData, setQuery, navigate, useTitle } from "../state.js";
import { Drawer, Modal, Empty, Loading, Banner, PersonChip, Health, HEALTH_LABEL, Seg, toast, toastError, confirmDialog, useBusy } from "../ui.js";
import { Icon } from "../icons.js";
import { STAGES, STAGE_LABEL, STAGE_INDEX, STAGE_GROUPS, CHECKIN_STAGES, SOW_STATUS, SOW_LABEL, SOW_TONE, CLIENT_TYPES, HEALTH } from "../domain.js";
import { todayISO, weekStart, daysBetween, fmtDay, fmtShort, fmtTs, safeUrl, isEmail, normEmail } from "../util.js";

const STALE_DAYS = 7;

function latestByProject(checkins) {
  const m = {};
  for (const c of checkins) if (!m[c.project_id]) m[c.project_id] = c; // list is newest first
  return m;
}
function avgScores(scores, criteria, projectId, kind) {
  const ids = new Set(criteria.filter((c) => c.kind === kind).map((c) => c.id));
  const list = scores.filter((s) => s.project_id === projectId && ids.has(s.criterion_id));
  if (!list.length) return null;
  return { avg: list.reduce((a, s) => a + s.score, 0) / list.length, n: list.length, of: ids.size };
}
function needsCheckin(p, latest, today) {
  if (!CHECKIN_STAGES.has(p.stage)) return false;
  return !latest || daysBetween(latest.week_of, today) >= STALE_DAYS;
}
function hasDeck(p) { return !!(p.deck_url || p.deck_path); }

function StageBar({ stage }) {
  const i = stage === "lost" ? -1 : STAGE_INDEX[stage];
  return html`<div class="stagebar" role="img" aria-label=${`Stage: ${STAGE_LABEL[stage]}${i >= 0 ? `, step ${i + 1} of ${STAGES.length}` : ""}`}>
    ${STAGES.map((s, k) => html`<span key=${s.value} class=${k <= i ? "on" : ""}></span>`)}
  </div>`;
}
function SowPill({ status }) {
  const tone = SOW_TONE[status];
  return html`<span class=${"pill" + (tone ? " pill--" + tone : "")}>${status === "signed" ? html`<${Icon} name="check" />` : null}SOW: ${SOW_LABEL[status]}</span>`;
}
function DeckPill({ p }) {
  return hasDeck(p)
    ? html`<span class="pill pill--good"><${Icon} name="file" />Deck in</span>`
    : html`<span class="pill">No deck yet</span>`;
}
function ScoreText({ s, label }) {
  return s ? html`<span class="xs"><strong class="num">${s.avg.toFixed(1)}</strong><span class="muted"> / 5 ${label}</span></span>` : null;
}

// ---------------------------------------------------------------------------
export function ProjectsPage({ route }) {
  const ctx = useApp();
  useTitle("Projects");
  const q = route.query;
  const termFilter = q.get("term") || (ctx.term ? ctx.term.id : "all");
  const view = q.get("view") || "cards";
  const [creating, setCreating] = useState(false);
  const today = todayISO();

  const { data, error, reload } = useData(async () => {
    const projects = await api.listProjects();
    const ids = projects.map((p) => p.id);
    const [checkins, scores, criteria, teams] = await Promise.all([
      api.listCheckins(ids), api.listScores(ids), api.listCriteria(), api.teamCounts(),
    ]);
    return { projects, checkins, scores, criteria, teams };
  }, []);

  const shown = useMemo(() => {
    if (!data) return [];
    return data.projects.filter((p) => termFilter === "all" || p.term_id === termFilter);
  }, [data, termFilter]);
  const latest = useMemo(() => (data ? latestByProject(data.checkins) : {}), [data]);

  const termsWithProjects = data ? ctx.terms.filter((t) => t.id === (ctx.term && ctx.term.id) || data.projects.some((p) => p.term_id === t.id)) : ctx.terms;
  const mine = shown.filter((p) => p.pl_id === ctx.me.id);
  const stale = shown.filter((p) => needsCheckin(p, latest[p.id], today)).length;
  const running = shown.filter((p) => CHECKIN_STAGES.has(p.stage)).length;

  const cardProps = data ? { ctx, latest, scores: data.scores, criteria: data.criteria, teams: data.teams, today } : null;

  let content;
  if (error && !data) content = html`<${Banner} tone="bad">Couldn't load projects. <button class="btn btn--sm btn--ghost" onClick=${reload}>Try again</button><//>`;
  else if (!data) content = html`<${Loading} label="Loading projects" />`;
  else if (!shown.length) content = html`<${Empty} title="No projects for this term yet"
      action=${ctx.isExec ? html`<button class="btn btn--dark" onClick=${() => setCreating(true)}>Add a client</button>` : null}>
      Add each client as soon as you start talking to them, so the pipeline shows who's signed.<//>`;
  else if (view === "table") content = html`<${ProjectTable} projects=${shown} ...${cardProps} />`;
  else {
    const groups = [...STAGE_GROUPS, { key: "lost", label: "Lost", stages: ["lost"] }];
    content = html`<div class="stack">
      ${!ctx.isExec && mine.length ? html`<${Banner} tone="info">You lead ${mine.map((p) => p.client_name).join(" and ")}. Post a check-in each week and add the final deck before presentations.<//>` : null}
      ${groups.map((g) => {
        const list = shown.filter((p) => g.stages.includes(p.stage)).sort((a, b) => STAGE_INDEX[b.stage] - STAGE_INDEX[a.stage] || a.client_name.localeCompare(b.client_name));
        if (!list.length) return null;
        return html`<section key=${g.key} aria-labelledby=${"pg-" + g.key}>
          <div class="week__head"><h3 id=${"pg-" + g.key}>${g.label}</h3><span class="muted">${list.length}</span></div>
          <div class="grid grid--3">${list.map((p) => html`<${ProjectCard} key=${p.id} p=${p} ...${cardProps} />`)}</div>
        </section>`;
      })}
    </div>`;
  }

  return html`<div>
    <div class="page-head">
      <div><h1>Projects</h1>
        <p>${data ? `${shown.length} client${shown.length === 1 ? "" : "s"}${running ? `, ${running} in progress` : ""}${stale ? ` · ${stale} need a check-in` : ""}` : ""}</p></div>
      <div class="page-head__actions">
        <${Seg} label="View" value=${view} options=${[{ value: "cards", label: "Cards" }, { value: "table", label: "Table" }]} onChange=${(v) => setQuery({ view: v === "cards" ? null : v })} />
        ${ctx.isExec ? html`<button class="btn btn--dark" type="button" onClick=${() => setCreating(true)}><${Icon} name="plus" />New client</button>` : null}
      </div>
    </div>
    <div class="filters">
      <label class="sr-only" for="pf-term">Term</label>
      <select class="select select--sm" id="pf-term" value=${termFilter} onChange=${(e) => setQuery({ term: e.currentTarget.value === (ctx.term && ctx.term.id) ? null : e.currentTarget.value })}>
        ${termsWithProjects.map((t) => html`<option value=${t.id}>${t.name}</option>`)}
        <option value="all">All terms</option>
      </select>
    </div>
    ${content}
    ${creating ? html`<${ProjectDrawer} project=${{ term_id: termFilter !== "all" ? termFilter : ctx.term && ctx.term.id }} onClose=${() => setCreating(false)}
      onSaved=${(p) => { setCreating(false); navigate("/projects/" + p.id); }} />` : null}
  </div>`;
}

function ProjectCard({ p, ctx, latest, scores, criteria, teams, today }) {
  const last = latest[p.id];
  const stale = needsCheckin(p, last, today);
  const mid = avgScores(scores, criteria, p.id, "midterm");
  const fin = avgScores(scores, criteria, p.id, "final");
  const pl = ctx.peopleById[p.pl_id];
  return html`<a class="card bcard" href=${"#/projects/" + p.id} style="margin:0;padding:16px 18px;text-decoration:none;color:inherit">
    <div class="row" style="justify-content:space-between;align-items:flex-start;flex-wrap:nowrap">
      <div style="min-width:0">
        <div style="font-weight:700;font-size:var(--t-md)">${p.client_name}</div>
        <div class="xs muted">${STAGE_LABEL[p.stage]}${p.client_type ? ` · ${p.client_type}` : ""}${p.legacy ? " · archive" : ""}</div>
      </div>
      ${p.pl_id === ctx.me.id ? html`<span class="pill pill--green">You lead</span>` : null}
    </div>
    <${StageBar} stage=${p.stage} />
    <div class="row small" style="margin-top:12px;justify-content:space-between">
      <${PersonChip} person=${pl} fallback="No PL yet" />
      ${teams[p.id] ? html`<span class="xs muted">${teams[p.id]} on team</span>` : null}
    </div>
    <div class="row" style="margin-top:10px">
      ${CHECKIN_STAGES.has(p.stage) || last ? html`<${Health} value=${last ? last.health : null} />` : null}
      ${last ? html`<span class="xs muted">${fmtShort(last.week_of)}</span>` : null}
      ${stale ? html`<span class="pill pill--warn"><${Icon} name="clock" />Check-in due</span>` : null}
    </div>
    <div class="row" style="margin-top:10px">
      <${SowPill} status=${p.sow_status} />
      ${(STAGE_INDEX[p.stage] ?? -1) >= STAGE_INDEX.sow_signed || hasDeck(p) ? html`<${DeckPill} p=${p} />` : null}
    </div>
    ${mid || fin ? html`<div class="row" style="margin-top:10px;gap:14px"><${ScoreText} s=${mid} label="midterm" /><${ScoreText} s=${fin} label="final" /></div>` : null}
  </a>`;
}

function ProjectTable({ projects, ctx, latest, scores, criteria, teams, today }) {
  const [sort, setSort] = useState({ key: "stage", dir: -1 });
  const rows = projects.map((p) => ({
    p, pl: ctx.peopleById[p.pl_id], last: latest[p.id],
    mid: avgScores(scores, criteria, p.id, "midterm"), fin: avgScores(scores, criteria, p.id, "final"),
  }));
  const val = (r) => ({
    client: r.p.client_name.toLowerCase(), stage: STAGE_INDEX[r.p.stage] ?? -1, pl: r.pl ? r.pl.full_name : "~",
    checkin: r.last ? r.last.week_of : "", mid: r.mid ? r.mid.avg : -1, fin: r.fin ? r.fin.avg : -1,
  })[sort.key];
  rows.sort((a, b) => (val(a) < val(b) ? -1 : val(a) > val(b) ? 1 : 0) * sort.dir);
  const th = (key, label, cls = "") => html`<th class=${cls} aria-sort=${sort.key === key ? (sort.dir > 0 ? "ascending" : "descending") : "none"}>
    <button type="button" onClick=${() => setSort({ key, dir: sort.key === key ? -sort.dir : 1 })}>${label}${sort.key === key ? html`<${Icon} name="sort" size=${12} />` : null}</button></th>`;
  return html`<div class="card table-wrap"><table class="table">
    <thead><tr>${th("client", "Client")}${th("stage", "Stage")}${th("pl", "PL")}<th>Team</th>${th("checkin", "Last check-in")}<th>SOW</th><th>Deck</th>${th("mid", "Midterm", "num")}${th("fin", "Final", "num")}</tr></thead>
    <tbody>${rows.map(({ p, pl, last, mid, fin }) => html`<tr key=${p.id}>
      <td><a href=${"#/projects/" + p.id}><strong>${p.client_name}</strong></a></td>
      <td>${STAGE_LABEL[p.stage]}</td>
      <td>${pl ? pl.full_name : html`<span class="muted">–</span>`}</td>
      <td class="num">${teams[p.id] || "–"}</td>
      <td>${last ? html`<span class="row" style="flex-wrap:nowrap"><${Health} value=${last.health} /><span class="xs muted">${fmtShort(last.week_of)}</span></span>` : needsCheckin(p, null, today) ? html`<span class="pill pill--warn">None yet</span>` : html`<span class="muted">–</span>`}</td>
      <td>${SOW_LABEL[p.sow_status]}</td>
      <td>${hasDeck(p) ? html`<span class="pill pill--good"><${Icon} name="check" />In</span>` : html`<span class="muted">–</span>`}</td>
      <td class="num">${mid ? mid.avg.toFixed(1) : "–"}</td>
      <td class="num">${fin ? fin.avg.toFixed(1) : "–"}</td>
    </tr>`)}</tbody>
  </table></div>`;
}

// ---------------------------------------------------------------------------
export function ProjectPage({ id }) {
  const ctx = useApp();
  const today = todayISO();
  const [editing, setEditing] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  const { data, error, reload, setData } = useData(async () => {
    const project = await api.getProject(id);
    if (!project) return { project: null };
    const [checkins, criteria, scores, team] = await Promise.all([
      api.listCheckins([id]), api.listCriteria(), api.listScores([id]), api.projectTeam(id),
    ]);
    return { project, checkins, criteria, scores, team };
  }, [id]);
  useTitle(data && data.project ? data.project.client_name : "Project");

  if (error && !data) return html`<${Banner} tone="bad">Couldn't load this project. <button class="btn btn--sm btn--ghost" onClick=${reload}>Try again</button><//>`;
  if (!data) return html`<${Loading} label="Loading project" />`;
  const p = data.project;
  if (!p) return html`<${Empty} title="Project not found" action=${html`<a class="btn btn--ghost" href="#/projects">All projects</a>`}>It may have been deleted.<//>`;

  const leads = p.pl_id === ctx.me.id;
  const canCheckin = ctx.isExec || leads;
  const term = ctx.terms.find((t) => t.id === p.term_id);
  const setProject = (np) => setData((d) => ({ ...d, project: np }));

  const changeStage = async (stage) => {
    if (stage === "closed" && !hasDeck(p) && !p.legacy) { toast("Add the final deck before closing this project.", { tone: "bad" }); return; }
    try {
      const saved = await api.saveProject({ id: p.id, stage });
      setProject(saved);
      toast(`Moved to ${STAGE_LABEL[stage]}.`);
    } catch (e) { toastError(e); }
  };

  return html`<div>
    <a href="#/projects" class="row small" style="gap:4px;margin-bottom:10px;text-decoration:none"><${Icon} name="arrowLeft" size=${14} />All projects</a>
    <div class="page-head">
      <div>
        <h1>${p.client_name}</h1>
        <p>${term ? term.name : p.term_id} · ${STAGE_LABEL[p.stage]}${p.client_type ? ` · ${p.client_type}` : ""}${p.legacy ? " · archive" : ""}</p>
      </div>
      <div class="page-head__actions">
        ${ctx.isExec ? html`<button class="btn btn--ghost" type="button" onClick=${() => setEditing(true)}><${Icon} name="edit" />Edit</button>` : null}
        ${ctx.isExec && p.stage !== "closed" ? html`<button class="btn btn--dark" type="button" aria-disabled=${String(!hasDeck(p))}
            title=${hasDeck(p) ? "" : "Add the final deck first"} onClick=${() => changeStage("closed")}><${Icon} name="lock" />Close project</button>` : null}
        ${ctx.isExec && p.stage === "closed" && !p.legacy ? html`<button class="btn btn--ghost" type="button" onClick=${() => changeStage("final")}>Reopen</button>` : null}
      </div>
    </div>
    ${p.stage !== "closed" && !hasDeck(p) && (p.stage === "final" || p.stage === "midterm") ? html`<div style="margin-bottom:16px"><${Banner} tone="warn">This project can't close until its final deck is uploaded or linked below.<//></div>` : null}

    <div class="pdetail">
      <div class="stack">
        <${CheckinsCard} project=${p} checkins=${data.checkins} canWrite=${canCheckin && p.stage !== "closed" && p.stage !== "lost"} today=${today}
          onChange=${(list) => setData((d) => ({ ...d, checkins: list }))} />
      </div>
      <div class="stack">
        <section class="card" aria-labelledby="pd-details"><div class="card__head"><h2 id="pd-details">Details</h2></div><div class="card__body">
          ${ctx.isExec ? html`<div class="field" style="margin-bottom:14px"><label for="pd-stage">Stage</label>
            <select class="select" id="pd-stage" value=${p.stage} onChange=${(e) => { const v = e.currentTarget.value; e.currentTarget.value = p.stage; changeStage(v); }}>
              ${STAGES.map((s) => html`<option value=${s.value} disabled=${s.value === "closed" && !hasDeck(p) && !p.legacy}>${s.label}${s.value === "closed" && !hasDeck(p) && !p.legacy ? " (needs deck)" : ""}</option>`)}
              <option value="lost">Lost</option>
            </select></div>` : html`<${StageBar} stage=${p.stage} />`}
          <dl class="kv" style="margin-top:10px">
            <dt>Project lead</dt><dd><${PersonChip} person=${ctx.peopleById[p.pl_id]} fallback="Not assigned" /></dd>
            <dt>SOW</dt><dd><${SowBlock} p=${p} canEdit=${ctx.isExec || leads} onSaved=${setProject} /></dd>
            <dt>Client contact</dt><dd>${p.client_contact_name || p.client_contact_email ? html`${p.client_contact_name || ""}${p.client_contact_email ? html`${p.client_contact_name ? html`<br/>` : null}<a href=${"mailto:" + p.client_contact_email}>${p.client_contact_email}</a>` : null}` : html`<span class="muted">–</span>`}</dd>
            ${p.summary ? html`<dt>Scope</dt><dd style="white-space:pre-wrap">${p.summary}</dd>` : null}
            ${p.notes ? html`<dt>Notes</dt><dd style="white-space:pre-wrap">${p.notes}</dd>` : null}
            ${p.closed_at ? html`<dt>Closed</dt><dd>${fmtTs(p.closed_at)}</dd>` : null}
          </dl>
        </div></section>

        <${DeckCard} p=${p} canEdit=${ctx.isExec || leads} onSaved=${setProject} />

        <section class="card" aria-labelledby="pd-team"><div class="card__head"><h2 id="pd-team">Team</h2>
          ${ctx.isExec ? html`<button class="btn btn--sm btn--ghost" type="button" onClick=${() => setTeamOpen(true)}><${Icon} name="edit" />Edit team</button>` : null}</div>
          <div class="card__body">
            ${data.team.length ? html`<ul style="list-style:none;margin:0;padding:0;display:grid;gap:8px">
              ${data.team.map((m) => html`<li key=${m.member_id} class="row small"><${PersonChip} person=${m} />${m.class_year ? html`<span class="xs muted">'${String(m.class_year).slice(2)}</span>` : null}
                ${m.email ? html`<a class="xs" href=${"mailto:" + m.email} style="margin-left:auto">${m.email}</a>` : null}</li>`)}
            </ul>` : html`<p class="small muted">${ctx.isExec ? "No consultants assigned yet." : "Your team isn't set in the hub yet. Ask the VP of Projects."}</p>`}
          </div></section>

        <${ScoresCard} p=${p} criteria=${data.criteria} scores=${data.scores} canScore=${ctx.isExec}
          onChange=${(scores) => setData((d) => ({ ...d, scores }))} />
      </div>
    </div>

    ${editing ? html`<${ProjectDrawer} project=${p} onClose=${() => setEditing(false)}
      onSaved=${(np, removed) => { setEditing(false); if (removed) navigate("/projects"); else setProject(np); }} />` : null}
    ${teamOpen ? html`<${TeamModal} project=${p} team=${data.team} onClose=${() => setTeamOpen(false)}
      onSaved=${() => { setTeamOpen(false); reload(); }} />` : null}
  </div>`;
}

function CheckinsCard({ project, checkins, canWrite, today, onChange }) {
  const ctx = useApp();
  const blank = { week_of: weekStart(today), health: "", body: "", blockers: "" };
  const [f, setF] = useState(blank);
  const [editId, setEditId] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, run] = useBusy();
  const thisWeek = checkins.find((c) => c.week_of >= weekStart(today));
  const expected = CHECKIN_STAGES.has(project.stage);

  const submit = async (e) => {
    e.preventDefault();
    setErr(null);
    if (!f.health) { setErr("Pick how the project is going."); return; }
    if (!f.body.trim()) { setErr("Write a short update."); return; }
    const row = { ...(editId ? { id: editId } : { project_id: project.id }), week_of: f.week_of || weekStart(today), health: f.health, body: f.body.trim(), blockers: f.blockers.trim() || null };
    const saved = await run(() => api.saveCheckin(row), editId ? "Check-in updated." : "Check-in posted.");
    if (saved) {
      const list = editId ? checkins.map((c) => (c.id === saved.id ? saved : c)) : [saved, ...checkins];
      onChange(list.sort((a, b) => (a.week_of < b.week_of ? 1 : a.week_of > b.week_of ? -1 : 0)));
      setF(blank); setEditId(null);
    }
  };
  const remove = async (c) => {
    if (!(await confirmDialog({ title: "Delete this check-in?", body: `The update for the week of ${fmtShort(c.week_of)} will be removed.`, confirmLabel: "Delete", danger: true }))) return;
    const ok = await run(() => api.deleteCheckin(c.id), "Check-in deleted.");
    if (ok) onChange(checkins.filter((x) => x.id !== c.id));
  };

  return html`<section class="card" aria-labelledby="pd-checkins">
    <div class="card__head"><h2 id="pd-checkins">Weekly check-ins</h2>
      ${expected ? thisWeek ? html`<span class="pill pill--good"><${Icon} name="check" />This week's is in</span>` : html`<span class="pill pill--warn"><${Icon} name="clock" />Due this week</span>` : null}</div>
    <div class="card__body">
      ${canWrite ? html`<form onSubmit=${submit} novalidate style="margin-bottom:22px">
        <fieldset style="border:0;padding:0;margin:0">
          <legend class="label" style="margin-bottom:8px">${editId ? "Edit check-in" : "How is the project going?"}</legend>
          <div class="seg" role="radiogroup" aria-label="Project health">
            ${HEALTH.map((h) => html`<button key=${h.value} type="button" role="radio" aria-checked=${String(f.health === h.value)} aria-pressed=${String(f.health === h.value)}
              onClick=${() => setF({ ...f, health: h.value })}><span class=${"health health--" + h.value}><i aria-hidden="true"></i>${h.label}</span></button>`)}
          </div>
        </fieldset>
        <div class="field" style="margin-top:14px"><label for="ci-body">Update</label>
          <textarea class="textarea" id="ci-body" placeholder="What the team did this week, client meetings, what's next" value=${f.body} onInput=${(e) => setF({ ...f, body: e.currentTarget.value })} maxlength="4000"></textarea></div>
        <div class="field-row" style="margin-top:14px">
          <div class="field"><label for="ci-blockers">Blockers (optional)</label>
            <input class="input" id="ci-blockers" value=${f.blockers} onInput=${(e) => setF({ ...f, blockers: e.currentTarget.value })} maxlength="2000" /></div>
          <div class="field"><label for="ci-week">Week of</label>
            <input class="input" id="ci-week" type="date" value=${f.week_of} onInput=${(e) => setF({ ...f, week_of: e.currentTarget.value })} /></div>
        </div>
        ${err ? html`<p class="error-text" role="alert" style="margin-top:10px">${err}</p>` : null}
        <div class="form-actions" style="margin-top:14px">
          ${editId ? html`<button class="btn btn--ghost" type="button" onClick=${() => { setEditId(null); setF(blank); }}>Cancel</button>` : null}
          <button class="btn btn--dark" type="submit" disabled=${busy}>${busy ? "Saving…" : editId ? "Save check-in" : "Post check-in"}</button>
        </div>
      </form>` : null}
      ${checkins.length ? html`<ol class="timeline">
        ${checkins.map((c) => {
          const author = ctx.peopleById[c.author_id];
          const mineOrExec = ctx.isExec || c.author_id === ctx.me.id;
          return html`<li key=${c.id}>
            <${Health} value=${c.health} dot />
            <div class="timeline__date">Week of ${fmtShort(c.week_of)} · <span class=${"health--" + c.health}>${HEALTH_LABEL[c.health]}</span> · ${author ? author.full_name : "Someone"}</div>
            <div class="timeline__text">${c.body}</div>
            ${c.blockers ? html`<div class="timeline__blockers"><strong>Blocker:</strong> ${c.blockers}</div>` : null}
            ${mineOrExec ? html`<div class="row" style="margin-top:4px;gap:2px">
              <button class="btn btn--quiet btn--sm" type="button" onClick=${() => { setEditId(c.id); setF({ week_of: c.week_of, health: c.health, body: c.body, blockers: c.blockers || "" }); document.getElementById("ci-body") && document.getElementById("ci-body").focus(); }}>Edit</button>
              <button class="btn btn--quiet btn--sm" type="button" onClick=${() => remove(c)}>Delete</button>
            </div>` : null}
          </li>`;
        })}
      </ol>` : html`<p class="small muted">No check-ins yet.${expected ? " The project lead posts one each week." : ""}</p>`}
    </div>
  </section>`;
}

function SowBlock({ p, canEdit, onSaved }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState(p.sow_status);
  const [url, setUrl] = useState(p.sow_url || "");
  const [err, setErr] = useState(null);
  const [busy, run] = useBusy();
  const link = safeUrl(p.sow_url || "");
  const save = async (e) => {
    e.preventDefault();
    const clean = url.trim() ? safeUrl(url) : "";
    if (url.trim() && !clean) { setErr("Links must start with https://"); return; }
    const ok = await run(async () => {
      await api.plUpdateProject(p.id, { sowStatus: status, sowUrl: clean });
      return api.getProject(p.id);
    }, "SOW saved.");
    if (ok) { onSaved(ok); setOpen(false); }
  };
  return html`<div>
    <div class="row"><${SowPill} status=${p.sow_status} />${link ? html`<a class="xs" href=${link} target="_blank" rel="noopener noreferrer">Open SOW</a>` : null}
      ${canEdit && !open ? html`<button class="btn btn--quiet btn--sm" type="button" onClick=${() => { setStatus(p.sow_status); setUrl(p.sow_url || ""); setErr(null); setOpen(true); }}>Update</button>` : null}</div>
    ${open ? html`<form onSubmit=${save} novalidate style="margin-top:10px;display:grid;gap:8px">
      <label class="sr-only" for="sow-status">SOW status</label>
      <select class="select select--sm" id="sow-status" value=${status} onChange=${(e) => setStatus(e.currentTarget.value)}>
        ${SOW_STATUS.map((s) => html`<option value=${s.value}>${s.label}</option>`)}</select>
      <label class="sr-only" for="sow-url">SOW link</label>
      <input class="input input--sm" id="sow-url" type="url" placeholder="https:// link to the SOW" value=${url} onInput=${(e) => setUrl(e.currentTarget.value)} />
      ${err ? html`<p class="error-text">${err}</p>` : null}
      <div class="row"><button class="btn btn--dark btn--sm" type="submit" disabled=${busy}>Save</button><button class="btn btn--quiet btn--sm" type="button" onClick=${() => setOpen(false)}>Cancel</button></div>
    </form>` : null}
  </div>`;
}

function DeckCard({ p, canEdit, onSaved }) {
  const ctx = useApp();
  const fileRef = useRef(null);
  const [linkMode, setLinkMode] = useState(false);
  const [url, setUrl] = useState("");
  const [err, setErr] = useState(null);
  const [busy, run] = useBusy();
  const [progress, setProgress] = useState(null);
  const extLink = safeUrl(p.deck_url || "");

  const refresh = async () => onSaved(await api.getProject(p.id));
  const onFile = async (e) => {
    const file = e.currentTarget.files && e.currentTarget.files[0];
    e.currentTarget.value = "";
    if (!file) return;
    setErr(null);
    if (file.size > 50 * 1024 * 1024) { setErr("That file is over 50 MB. Export a smaller PDF, or paste a Google Drive link instead."); return; }
    if (!/\.(pdf|pptx?|key)$/i.test(file.name) || /\.key$/i.test(file.name)) { setErr("Upload a PDF or PowerPoint file, or paste a link."); return; }
    const old = p.deck_path;
    setProgress(`Uploading ${file.name}…`);
    const ok = await run(async () => {
      const path = await api.uploadDeck(p.id, file);
      await api.plUpdateProject(p.id, { deckPath: path });
      if (old && ctx.isExec) { try { await api.removeDeckFile(old); } catch { /* old file stays; harmless */ } }
      await refresh();
    }, "Deck uploaded.");
    setProgress(null);
    return ok;
  };
  const saveLink = async (e) => {
    e.preventDefault();
    const clean = safeUrl(url);
    if (!clean) { setErr("Paste a link that starts with https://"); return; }
    const ok = await run(async () => { await api.plUpdateProject(p.id, { deckUrl: clean }); await refresh(); }, "Deck link saved.");
    if (ok) { setLinkMode(false); setUrl(""); }
  };
  const openFile = async () => {
    const w = window.open("", "_blank");
    if (w) w.opener = null;
    const ok = await run(async () => {
      const signed = await api.deckLink(p.deck_path);
      if (w && !w.closed) w.location.href = signed; else location.href = signed;
      return true;
    });
    if (!ok && w && !w.closed) w.close();
  };
  const clear = async () => {
    if (p.stage === "closed") { toast("Reopen the project before removing its deck.", { tone: "bad" }); return; }
    if (!(await confirmDialog({ title: "Remove the final deck?", body: "The project will need a deck again before it can close.", confirmLabel: "Remove", danger: true }))) return;
    const old = p.deck_path;
    await run(async () => {
      await api.plUpdateProject(p.id, { clearDeck: true });
      if (old && ctx.isExec) { try { await api.removeDeckFile(old); } catch { /* ignore */ } }
      await refresh();
    }, "Deck removed.");
  };
  const fileName = p.deck_path ? p.deck_path.split("/").pop().replace(/^\d+-/, "") : "";

  return html`<section class="card" aria-labelledby="pd-deck"><div class="card__head"><h2 id="pd-deck">Final deck</h2></div><div class="card__body">
    ${hasDeck(p) ? html`<div class="deck deck--ok">
      <${Icon} name="file" />
      <div style="min-width:0;flex:1">
        <strong class="small">${p.deck_path ? fileName : "Linked deck"}</strong>
        <div class="xs muted">${p.deck_path && p.deck_url ? "File uploaded, and a link saved" : p.deck_path ? "Stored in the hub" : "External link"}</div>
      </div>
      <div class="row" style="gap:4px">
        ${p.deck_path ? html`<button class="btn btn--ghost btn--sm" type="button" onClick=${openFile} disabled=${busy}><${Icon} name="external" />Open</button>` : null}
        ${extLink ? html`<a class="btn btn--ghost btn--sm" href=${extLink} target="_blank" rel="noopener noreferrer"><${Icon} name="external" />${p.deck_path ? "Link" : "Open"}</a>` : null}
      </div>
    </div>` : html`<div class="deck"><${Icon} name="upload" /><div class="small"><strong>No final deck yet</strong><div class="xs muted">PDF or PowerPoint up to 50 MB, or a link to the deck.</div></div></div>`}
    ${progress ? html`<p class="small muted" aria-live="polite" style="margin-top:8px">${progress}</p>` : null}
    ${canEdit ? html`<div class="row" style="margin-top:12px">
      <input ref=${fileRef} type="file" accept=".pdf,.ppt,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.ms-powerpoint" class="sr-only" id="deck-file" onChange=${onFile} />
      <button class="btn btn--dark btn--sm" type="button" disabled=${busy} onClick=${() => fileRef.current && fileRef.current.click()}><${Icon} name="upload" />${p.deck_path ? "Replace file" : "Upload file"}</button>
      <button class="btn btn--ghost btn--sm" type="button" onClick=${() => { setLinkMode(!linkMode); setErr(null); }}><${Icon} name="link" />${p.deck_url ? "Change link" : "Paste a link"}</button>
      ${hasDeck(p) ? html`<button class="btn btn--quiet btn--sm" type="button" onClick=${clear} disabled=${busy}>Remove</button>` : null}
    </div>` : null}
    ${linkMode ? html`<form onSubmit=${saveLink} novalidate class="row" style="margin-top:10px;flex-wrap:nowrap">
      <label class="sr-only" for="deck-url">Deck link</label>
      <input class="input input--sm" id="deck-url" type="url" placeholder="https://docs.google.com/…" value=${url} onInput=${(e) => setUrl(e.currentTarget.value)} data-autofocus />
      <button class="btn btn--dark btn--sm" type="submit" disabled=${busy}>Save</button>
    </form>` : null}
    ${err ? html`<p class="error-text" role="alert" style="margin-top:8px">${err}</p>` : null}
  </div></section>`;
}

function ScoresCard({ p, criteria, scores, canScore, onChange }) {
  const ctx = useApp();
  const [kind, setKind] = useState(p.stage === "final" || p.stage === "closed" ? "final" : "midterm");
  const [busyId, setBusyId] = useState(null);
  const list = criteria.filter((c) => c.kind === kind);
  const byCrit = Object.fromEntries(scores.filter((s) => s.project_id === p.id).map((s) => [s.criterion_id, s]));
  const avg = avgScores(scores, criteria, p.id, kind);
  const rubric = safeUrl((ctx.settings && ctx.settings.rubric_url) || "");

  const pick = async (c, score) => {
    const current = byCrit[c.id];
    const next = current && current.score === score ? null : score;
    setBusyId(c.id);
    try {
      const saved = await api.setScore(p.id, c.id, next, current ? current.comment : null);
      const rest = scores.filter((s) => !(s.project_id === p.id && s.criterion_id === c.id));
      onChange(saved ? [...rest, saved] : rest);
    } catch (e) { toastError(e); }
    setBusyId(null);
  };
  const comment = async (c, text) => {
    const current = byCrit[c.id];
    if (!current || (current.comment || "") === text.trim()) return;
    try {
      const saved = await api.setScore(p.id, c.id, current.score, text.trim());
      onChange([...scores.filter((s) => !(s.project_id === p.id && s.criterion_id === c.id)), saved]);
      toast("Comment saved.");
    } catch (e) { toastError(e); }
  };

  return html`<section class="card" aria-labelledby="pd-scores"><div class="card__head"><h2 id="pd-scores">Rubric scores</h2>
    <${Seg} label="Presentation" value=${kind} options=${[{ value: "midterm", label: "Midterm" }, { value: "final", label: "Final" }]} onChange=${setKind} /></div>
    <div class="card__body">
      ${avg ? html`<p style="margin-bottom:12px"><span class="hero-fig num" style="font-size:2rem">${avg.avg.toFixed(1)}</span><span class="muted"> / 5 average, ${avg.n} of ${avg.of} scored</span></p>` : html`<p class="small muted" style="margin-bottom:12px">Not scored yet.</p>`}
      ${list.length ? html`<div class="score-grid">
        ${list.map((c) => {
          const s = byCrit[c.id];
          return html`<div class="label" id=${"crit-" + c.id}>${c.label}${s && s.scored_by && ctx.peopleById[s.scored_by] ? html`<small>Scored by ${ctx.peopleById[s.scored_by].full_name}</small>` : null}</div>
            ${canScore ? html`<div class="scorepick" role="group" aria-labelledby=${"crit-" + c.id}>
              ${[1, 2, 3, 4, 5].map((n) => html`<button key=${n} type="button" aria-pressed=${String(!!s && s.score === n)} disabled=${busyId === c.id}
                aria-label=${`${n} of 5`} onClick=${() => pick(c, n)}>${n}</button>`)}
            </div>` : html`<strong class="num">${s ? `${s.score} / 5` : "–"}</strong>`}
            ${canScore && s ? html`<input class="input input--sm" style="grid-column:1 / -1" aria-label=${`Comment on ${c.label}`} placeholder="Comment for the PL (optional)"
              value=${s.comment || ""} onBlur=${(e) => comment(c, e.currentTarget.value)} maxlength="2000" />` : !canScore && s && s.comment ? html`<p class="small muted" style="grid-column:1 / -1">${s.comment}</p>` : null}`;
        })}
      </div>` : html`<p class="small muted">No rubric criteria set.</p>`}
      ${rubric ? html`<p class="xs" style="margin-top:14px"><a href=${rubric} target="_blank" rel="noopener noreferrer">Open the full rubric</a></p>` : null}
      ${canScore ? html`<p class="xs muted" style="margin-top:10px">Click a score again to clear it. Scores are shared with this project's lead.</p>` : null}
    </div></section>`;
}

function ProjectDrawer({ project, onClose, onSaved }) {
  const ctx = useApp();
  const isNew = !project.id;
  const [f, setF] = useState({
    client_name: project.client_name || "", client_type: project.client_type || "", term_id: project.term_id || (ctx.term && ctx.term.id) || "",
    pl_id: project.pl_id || "", stage: project.stage || "lead", sow_status: project.sow_status || "none", sow_url: project.sow_url || "",
    client_contact_name: project.client_contact_name || "", client_contact_email: project.client_contact_email || "",
    summary: project.summary || "", notes: project.notes || "",
  });
  const [err, setErr] = useState(null);
  const [busy, run] = useBusy();
  const set = (k) => (e) => setF({ ...f, [k]: e.currentTarget.value });
  // Only board accounts can lead a project; a member account picked here would get no PL rights.
  const leads = ctx.people.filter((x) => x.active && ["admin", "exec", "pl"].includes(x.access));

  const save = async (e) => {
    e && e.preventDefault();
    setErr(null);
    if (!f.client_name.trim()) { setErr("Enter the client's name."); return; }
    const sow = f.sow_url.trim() ? safeUrl(f.sow_url) : "";
    if (f.sow_url.trim() && !sow) { setErr("The SOW link must start with https://"); return; }
    if (f.client_contact_email.trim() && !isEmail(f.client_contact_email)) { setErr("Check the client contact's email."); return; }
    if (f.stage === "closed" && !hasDeck(project) && !project.legacy) { setErr("Add the final deck before closing this project."); return; }
    const row = {
      ...(isNew ? {} : { id: project.id }),
      client_name: f.client_name.trim(), client_type: f.client_type || null, term_id: f.term_id,
      pl_id: f.pl_id || null, stage: f.stage, sow_status: f.sow_status, sow_url: sow || null,
      client_contact_name: f.client_contact_name.trim() || null, client_contact_email: f.client_contact_email.trim() ? normEmail(f.client_contact_email) : null,
      summary: f.summary.trim() || null, notes: f.notes.trim() || null,
    };
    const saved = await run(() => api.saveProject(row), isNew ? "Client added." : "Project saved.");
    if (saved) onSaved(saved);
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: `Delete ${project.client_name}?`, body: "This deletes the project with its check-ins, scores and team list. It can't be undone.", confirmLabel: "Delete project", danger: true }))) return;
    const ok = await run(async () => {
      if (project.deck_path) { try { await api.removeDeckFile(project.deck_path); } catch { /* ignore */ } }
      await api.deleteProject(project.id);
    }, "Project deleted.");
    if (ok) onSaved(null, true);
  };

  return html`<${Drawer} title=${isNew ? "New client" : `Edit ${project.client_name}`} onClose=${onClose}
    footer=${html`${!isNew && ctx.isAdmin ? html`<button class="btn btn--danger" type="button" onClick=${remove} disabled=${busy}><${Icon} name="trash" />Delete</button><span class="spacer"></span>` : null}
      <button class="btn btn--ghost" type="button" onClick=${onClose}>Cancel</button>
      <button class="btn btn--dark" type="submit" form="project-form" disabled=${busy}>${busy ? "Saving…" : isNew ? "Add client" : "Save"}</button>`}>
    <form id="project-form" onSubmit=${save} novalidate>
      <div class="field"><label for="p-name">Client</label><input class="input" id="p-name" data-autofocus value=${f.client_name} onInput=${set("client_name")} maxlength="160" /></div>
      <div class="field-row" style="margin-top:14px">
        <div class="field"><label for="p-type">Type</label>
          <select class="select" id="p-type" value=${f.client_type} onChange=${set("client_type")}><option value="">Not set</option>${CLIENT_TYPES.map((t) => html`<option value=${t}>${t[0].toUpperCase() + t.slice(1)}</option>`)}</select></div>
        <div class="field"><label for="p-term">Term</label>
          <select class="select" id="p-term" value=${f.term_id} onChange=${set("term_id")}>${ctx.terms.map((t) => html`<option value=${t.id}>${t.name}</option>`)}</select></div>
      </div>
      <div class="field-row" style="margin-top:14px">
        <div class="field"><label for="p-pl">Project lead</label>
          <select class="select" id="p-pl" value=${f.pl_id} onChange=${set("pl_id")}><option value="">Not assigned</option>${leads.map((x) => html`<option value=${x.id}>${x.full_name}</option>`)}</select>
          <span class="hint">Leads need hub access to post check-ins. Add them on the People page.</span></div>
        <div class="field"><label for="p-stage">Stage</label>
          <select class="select" id="p-stage" value=${f.stage} onChange=${set("stage")}>${STAGES.map((s) => html`<option value=${s.value}>${s.label}</option>`)}<option value="lost">Lost</option></select></div>
      </div>
      <div class="field-row" style="margin-top:14px">
        <div class="field"><label for="p-sow">SOW status</label>
          <select class="select" id="p-sow" value=${f.sow_status} onChange=${set("sow_status")}>${SOW_STATUS.map((s) => html`<option value=${s.value}>${s.label}</option>`)}</select></div>
        <div class="field"><label for="p-sowurl">SOW link</label><input class="input" id="p-sowurl" type="url" placeholder="https://" value=${f.sow_url} onInput=${set("sow_url")} /></div>
      </div>
      <div class="field-row" style="margin-top:14px">
        <div class="field"><label for="p-cname">Client contact</label><input class="input" id="p-cname" value=${f.client_contact_name} onInput=${set("client_contact_name")} maxlength="120" /></div>
        <div class="field"><label for="p-cemail">Contact email</label><input class="input" id="p-cemail" type="email" value=${f.client_contact_email} onInput=${set("client_contact_email")} /></div>
      </div>
      <div class="field"><label for="p-summary">Scope</label><textarea class="textarea" id="p-summary" placeholder="The problem the team is solving" value=${f.summary} onInput=${set("summary")} maxlength="4000"></textarea></div>
      <div class="field"><label for="p-notes">Exec notes</label><textarea class="textarea" id="p-notes" value=${f.notes} onInput=${set("notes")} maxlength="4000"></textarea>
        <span class="hint">The project's lead can see these notes.</span></div>
      ${err ? html`<p class="error-text" role="alert" style="margin-top:12px">${err}</p>` : null}
    </form>
  <//>`;
}

function TeamModal({ project, team, onClose, onSaved }) {
  const { data: members, error } = useData(() => api.listMembers(), []);
  const current = team.map((m) => m.member_id);
  const [picked, setPicked] = useState(current);
  const [q, setQ] = useState("");
  const [busy, run] = useBusy();
  const list = (members || []).filter((m) => m.status === "active" && (!q || m.full_name.toLowerCase().includes(q.toLowerCase())));
  const save = async () => {
    const ok = await run(() => api.setTeam(project.id, picked, current), "Team saved.");
    if (ok) onSaved();
  };
  return html`<${Modal} title=${`${project.client_name} team`} onClose=${onClose} labelId="team-title">
    <p class="small muted" style="margin-bottom:12px">${picked.length} selected. The project lead is set in Edit.</p>
    <label class="sr-only" for="team-q">Search members</label>
    <input class="input input--sm" id="team-q" type="search" placeholder="Search members" value=${q} onInput=${(e) => setQ(e.currentTarget.value)} data-autofocus />
    <div style="max-height:320px;overflow-y:auto;margin-top:10px;display:grid;gap:6px">
      ${error ? html`<p class="error-text">Couldn't load members.</p>` : !members ? html`<${Loading} />` : !list.length ? html`<p class="small muted">No members match. Add members on the People page.</p>`
        : list.map((m) => html`<label class="check" key=${m.id}><input type="checkbox" checked=${picked.includes(m.id)}
            onChange=${(e) => setPicked(e.currentTarget.checked ? [...picked, m.id] : picked.filter((x) => x !== m.id))} />${m.full_name}${m.class_year ? html`<span class="xs muted">'${String(m.class_year).slice(2)}</span>` : null}</label>`)}
    </div>
    <div class="form-actions">
      <button class="btn btn--ghost" type="button" onClick=${onClose}>Cancel</button>
      <button class="btn btn--dark" type="button" onClick=${save} disabled=${busy}>Save team</button>
    </div>
  <//>`;
}
