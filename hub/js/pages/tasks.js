// Semester task board: week, owner and status views of the term plan.
import { html, useState, useMemo } from "../../vendor/preact-htm.module.js";
import * as api from "../api.js";
import { useApp, useData, setQuery, useTitle } from "../state.js";
import { Drawer, Empty, Loading, Banner, Avatar, PersonChip, Seg, toast, toastError, confirmDialog, useBusy } from "../ui.js";
import { Icon } from "../icons.js";
import { burstAt } from "../motion.js";
import { TASK_STATUS, TASK_STATUS_LABEL, CATEGORIES, AUDIENCES, AUDIENCE_LABEL, MEMBER_ACCESS } from "../domain.js";
import { todayISO, weekStart, addDays, fmtRange, fmtDay, relDue, safeUrl, byKey, groupBy } from "../util.js";

const VIEWS = [
  { value: "week", label: "By week" },
  { value: "owner", label: "By owner" },
  { value: "board", label: "Board" },
];

function isOwner(t, id) {
  return t.owner_id === id || (t.co_owner_ids || []).includes(id);
}

export function TasksPage({ route }) {
  const ctx = useApp();
  useTitle("Tasks");
  const q = route.query;
  const termId = q.get("term") || (ctx.term && ctx.term.id);
  const view = q.get("view") || "week";
  const who = q.get("who") || "";
  const cat = q.get("cat") || "";
  const show = q.get("show") || "open";
  const search = q.get("q") || "";
  const [editing, setEditing] = useState(null);

  const { data: tasks, error, loading, reload, setData } = useData(() => (termId ? api.listTasks(termId) : Promise.resolve([])), [termId]);
  const today = todayISO();
  const term = ctx.terms.find((t) => t.id === termId);

  const filtered = useMemo(() => {
    if (!tasks) return [];
    const s = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (show === "open" && t.status === "done") return false;
      if (show === "done" && t.status !== "done") return false;
      if (cat && t.category !== cat) return false;
      if (who === "me" && !isOwner(t, ctx.me.id)) return false;
      if (who && who !== "me" && !isOwner(t, who)) return false;
      if (s && !(`${t.title} ${t.details || ""}`.toLowerCase().includes(s))) return false;
      return true;
    });
  }, [tasks, search, show, cat, who, ctx.me.id]);

  const stats = useMemo(() => {
    const list = tasks || [];
    const open = list.filter((t) => t.status !== "done");
    return {
      open: open.length,
      overdue: open.filter((t) => t.due_on && t.due_on < today).length,
      week: open.filter((t) => t.due_on && t.due_on >= today && t.due_on <= addDays(weekStart(today), 6)).length,
      done: list.length - open.length,
      total: list.length,
    };
  }, [tasks, today]);

  // Save with an optimistic update; reload from the server if it fails.
  const patchTask = async (task, patch, okMsg) => {
    setData((list) => list.map((t) => (t.id === task.id ? { ...t, ...patch } : t)));
    try {
      const saved = await api.saveTask({ id: task.id, ...patch });
      setData((list) => list.map((t) => (t.id === saved.id ? saved : t)));
      if (okMsg) toast(okMsg, { action: { label: "Undo", run: () => patchTask(saved, { status: task.status }) } });
      ctx.refreshCounts();
    } catch (e) {
      toastError(e);
      reload();
    }
  };
  const toggleDone = (t) => patchTask(t, { status: t.status === "done" ? "todo" : "done" }, t.status === "done" ? "Marked not done." : "Done! Nice work.");

  const owners = ctx.people.filter((p) => p.active && (p.access === "admin" || p.access === "exec"));
  const rowProps = { ctx, today, onOpen: setEditing, onToggle: toggleDone };

  let content;
  if (!termId) content = html`<${Empty} title="No term set up">Ask the president to add a term.<//>`;
  else if (error && !tasks) content = html`<${Banner} tone="bad">Couldn't load tasks. <button class="btn btn--sm btn--ghost" onClick=${reload}>Try again</button><//>`;
  else if (!tasks) content = html`<${Loading} label="Loading tasks" />`;
  else if (!filtered.length) content = html`<${Empty} title=${tasks.length ? "No tasks match these filters" : "No tasks yet"}
      action=${tasks.length ? html`<button class="btn btn--ghost" onClick=${() => setQuery({ who: null, cat: null, q: null, show: null })}>Clear filters</button>` : ctx.isExec ? html`<button class="btn btn--dark" onClick=${() => setEditing({})}>Add the first task</button>` : null}>
      ${tasks.length ? "Try a different owner, category or search." : "Tasks for this term will show up here."}<//>`;
  else if (view === "owner") content = html`<${OwnerView} tasks=${filtered} owners=${owners} ...${rowProps} />`;
  else if (view === "board") content = html`<${BoardView} tasks=${filtered} ctx=${ctx} today=${today} onOpen=${setEditing} onMove=${(t, status) => patchTask(t, { status }, `Moved to ${TASK_STATUS_LABEL[status]}.`)} showDone=${show !== "open"} />`;
  else content = html`<${WeekView} tasks=${filtered} ...${rowProps} />`;

  return html`<div>
    <div class="page-head">
      <div>
        <h1>Tasks</h1>
        <p>${term ? term.name : ""}${tasks ? ` · ${stats.open} open${stats.overdue ? `, ${stats.overdue} overdue` : ""}, ${stats.week} due this week · ${stats.done} of ${stats.total} done` : ""}</p>
      </div>
      <div class="page-head__actions">
        <${Seg} label="View" value=${view} options=${VIEWS} onChange=${(v) => setQuery({ view: v === "week" ? null : v })} />
        ${ctx.isExec ? html`<button class="btn btn--dark" type="button" onClick=${() => setEditing({})}><${Icon} name="plus" />New task</button>` : null}
      </div>
    </div>

    <div class="filters" role="search">
      <label class="sr-only" for="tf-q">Search tasks</label>
      <input class="input input--sm" id="tf-q" type="search" placeholder="Search tasks" value=${search} onInput=${(e) => setQuery({ q: e.currentTarget.value })} />
      <label class="sr-only" for="tf-who">Owner</label>
      <select class="select select--sm" id="tf-who" value=${who} onChange=${(e) => setQuery({ who: e.currentTarget.value })}>
        <option value="">Everyone</option>
        <option value="me">My tasks</option>
        ${owners.filter((p) => p.id !== ctx.me.id).map((p) => html`<option value=${p.id}>${p.full_name}</option>`)}
      </select>
      <label class="sr-only" for="tf-cat">Category</label>
      <select class="select select--sm" id="tf-cat" value=${cat} onChange=${(e) => setQuery({ cat: e.currentTarget.value })}>
        <option value="">All categories</option>
        ${CATEGORIES.map((c) => html`<option value=${c}>${c}</option>`)}
      </select>
      <label class="sr-only" for="tf-show">Status</label>
      <select class="select select--sm" id="tf-show" value=${show} onChange=${(e) => setQuery({ show: e.currentTarget.value === "open" ? null : e.currentTarget.value })}>
        <option value="open">Open tasks</option>
        <option value="all">Open and done</option>
        <option value="done">Done only</option>
      </select>
      ${ctx.terms.length > 1 ? html`<label class="sr-only" for="tf-term">Term</label>
        <select class="select select--sm" id="tf-term" value=${termId} onChange=${(e) => setQuery({ term: e.currentTarget.value === (ctx.term && ctx.term.id) ? null : e.currentTarget.value })}>
          ${ctx.terms.map((t) => html`<option value=${t.id}>${t.name}</option>`)}
        </select>` : null}
    </div>

    ${content}

    ${editing ? html`<${TaskDrawer} task=${editing} termId=${termId} owners=${owners} onClose=${() => setEditing(null)}
      onSaved=${(saved, removed) => {
        setData((list) => removed ? list.filter((t) => t.id !== removed) : list.some((t) => t.id === saved.id) ? list.map((t) => (t.id === saved.id ? saved : t)) : [...list, saved]);
        setEditing(null);
        ctx.refreshCounts();
      }} />` : null}
  </div>`;
}

function TaskRow({ task, ctx, today, onOpen, onToggle }) {
  const owner = ctx.peopleById[task.owner_id];
  const co = (task.co_owner_ids || []).map((id) => ctx.peopleById[id]).filter(Boolean);
  const due = relDue(task.due_on, today);
  const done = task.status === "done";
  const cls = "task" + (done ? " task--done" : task.status === "doing" ? " task--doing" : task.status === "blocked" ? " task--blocked" : "");
  const link = safeUrl(task.link_url || "");
  return html`<li class=${cls}>
    <button class="task__check" type="button" aria-pressed=${String(done)} disabled=${!ctx.isExec}
      aria-label=${done ? `Mark "${task.title}" not done` : `Mark "${task.title}" done`} onClick=${(e) => { if (!done) burstAt(e.currentTarget); onToggle(task); }}>
      <${Icon} name="check" />
    </button>
    <div class="task__main" role="button" tabindex="0" onClick=${() => onOpen(task)} onKeyDown=${(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(task); } }}>
      <div class="task__title">${task.title}</div>
      <div class="task__meta">
        ${!done ? html`<span class=${due.tone ? `task__due--${due.tone}` : ""}>${due.text}</span>` : html`<span>Done</span>`}
        <span class="pill">${task.category}</span>
        ${task.status === "doing" ? html`<span class="pill pill--info"><${Icon} name="clock" />Doing</span>` : null}
        ${task.status === "blocked" ? html`<span class="pill pill--bad"><${Icon} name="alert" />Blocked</span>` : null}
        ${link ? html`<span class="row" style="gap:3px"><${Icon} name="link" size=${12} />Link</span>` : null}
        ${task.audience && task.audience !== "board" ? html`<span class="row" style="gap:3px" title="Shown on the timeline"><${Icon} name="calendar" size=${12} />Timeline: ${AUDIENCE_LABEL[task.audience]}</span>` : null}
      </div>
    </div>
    <div class="task__side">
      ${co.length ? html`<span class="avatars" title=${"With " + co.map((p) => p.full_name).join(", ")}>${co.slice(0, 3).map((p) => html`<${Avatar} key=${p.id} name=${p.full_name} path=${p.avatar_path} size="sm" />`)}</span>` : null}
      ${owner ? html`<span title=${owner.full_name}><${Avatar} name=${owner.full_name} path=${owner.avatar_path} /></span>` : html`<span class="pill">No owner</span>`}
      <span class="sr-only">Owner: ${owner ? owner.full_name : "none"}</span>
    </div>
  </li>`;
}

function WeekView({ tasks, ctx, today, onOpen, onToggle }) {
  const thisWeek = weekStart(today);
  const overdue = tasks.filter((t) => t.status !== "done" && t.due_on && t.due_on < thisWeek).sort(byKey("due_on"));
  const rest = tasks.filter((t) => !overdue.includes(t));
  const dated = groupBy(rest.filter((t) => t.due_on), (t) => weekStart(t.due_on));
  const weeks = [...dated.keys()].sort();
  const undated = rest.filter((t) => !t.due_on);
  const rowProps = { ctx, today, onOpen, onToggle };
  const sortTasks = (list) => [...list].sort((a, b) => (a.status === "done") - (b.status === "done") || (a.due_on < b.due_on ? -1 : a.due_on > b.due_on ? 1 : 0));

  return html`<div>
    ${overdue.length ? html`<section class="week" aria-labelledby="wk-overdue">
      <div class="week__head"><h3 id="wk-overdue" style="color:var(--bad)">Overdue</h3><span class="muted">${overdue.length} from earlier weeks</span></div>
      <ul class="card tasklist">${overdue.map((t) => html`<${TaskRow} key=${t.id} task=${t} ...${rowProps} />`)}</ul>
    </section>` : null}
    ${weeks.map((wk) => {
      const list = sortTasks(dated.get(wk));
      const isNow = wk === thisWeek;
      const done = list.filter((t) => t.status === "done").length;
      return html`<section key=${wk} class=${"week" + (isNow ? " week--now" : "")} aria-labelledby=${"wk-" + wk} id=${isNow ? "this-week" : null}>
        <div class="week__head"><h3 id=${"wk-" + wk}>${fmtRange(wk, addDays(wk, 6))}</h3><span class="muted">${list.length} task${list.length === 1 ? "" : "s"}${done ? `, ${done} done` : ""}</span></div>
        <ul class="card tasklist">${list.map((t) => html`<${TaskRow} key=${t.id} task=${t} ...${rowProps} />`)}</ul>
      </section>`;
    })}
    ${undated.length ? html`<section class="week" aria-labelledby="wk-none">
      <div class="week__head"><h3 id="wk-none">No due date</h3></div>
      <ul class="card tasklist">${undated.map((t) => html`<${TaskRow} key=${t.id} task=${t} ...${rowProps} />`)}</ul>
    </section>` : null}
  </div>`;
}

function OwnerView({ tasks, owners, ctx, today, onOpen, onToggle }) {
  const blocks = owners.map((p) => ({ person: p, list: tasks.filter((t) => isOwner(t, p.id)).sort(byKey("due_on")) }))
    .filter((b) => b.list.length);
  const ownerIds = new Set(owners.map((p) => p.id));
  const others = tasks.filter((t) => !t.owner_id || !ownerIds.has(t.owner_id)).filter((t) => !(t.co_owner_ids || []).some((id) => ownerIds.has(id)));
  // Put the signed-in person first.
  blocks.sort((a, b) => (b.person.id === ctx.me.id) - (a.person.id === ctx.me.id));
  return html`<div>
    ${blocks.map(({ person, list }) => {
      const open = list.filter((t) => t.status !== "done");
      const late = open.filter((t) => t.due_on && t.due_on < today).length;
      return html`<section key=${person.id} class="card owner-block" aria-labelledby=${"ob-" + person.id}>
        <div class="owner-block__head"><${Avatar} name=${person.full_name} path=${person.avatar_path} />
          <div><h3 id=${"ob-" + person.id}>${person.full_name}${person.id === ctx.me.id ? " (you)" : ""}</h3><span class="muted">${person.role_title || ""}</span></div>
          <span class="spacer"></span>
          <span class="muted small">${open.length} open</span>
          ${late ? html`<span class="pill pill--bad"><${Icon} name="alert" />${late} overdue</span>` : null}
        </div>
        <ul class="tasklist">${list.map((t) => html`<${TaskRow} key=${t.id} task=${t} ctx=${ctx} today=${today} onOpen=${onOpen} onToggle=${onToggle} />`)}</ul>
      </section>`;
    })}
    ${others.length ? html`<section class="card owner-block"><div class="owner-block__head"><h3>Unassigned or outside the board</h3></div>
      <ul class="tasklist">${others.map((t) => html`<${TaskRow} key=${t.id} task=${t} ctx=${ctx} today=${today} onOpen=${onOpen} onToggle=${onToggle} />`)}</ul></section>` : null}
  </div>`;
}

function BoardView({ tasks, ctx, today, onOpen, onMove, showDone }) {
  const [over, setOver] = useState(null);
  const cols = TASK_STATUS.filter((s) => showDone || s.value !== "done");
  const byId = Object.fromEntries(tasks.map((t) => [t.id, t]));
  return html`<div class="board" style=${`--cols:${cols.length}`}>
    ${cols.map((col) => {
      const list = tasks.filter((t) => t.status === col.value).sort(byKey("due_on"));
      return html`<section key=${col.value} class=${"board__col" + (over === col.value ? " board__col--over" : "")} aria-label=${col.label}
        onDragOver=${(e) => { if (ctx.isExec) { e.preventDefault(); setOver(col.value); } }}
        onDragLeave=${() => setOver(null)}
        onDrop=${(e) => { e.preventDefault(); setOver(null); const t = byId[e.dataTransfer.getData("text/plain")]; if (t && t.status !== col.value) onMove(t, col.value); }}>
        <h3>${col.label}<span class="pill">${list.length}</span></h3>
        ${list.map((t) => {
          const owner = ctx.peopleById[t.owner_id];
          const due = relDue(t.due_on, today);
          return html`<button key=${t.id} type="button" class="bcard" draggable=${ctx.isExec ? "true" : "false"}
            onDragStart=${(e) => { e.dataTransfer.setData("text/plain", t.id); e.dataTransfer.effectAllowed = "move"; }}
            onClick=${() => onOpen(t)}>
            <div class="bcard__title">${t.title}</div>
            <div class="bcard__meta">
              ${owner ? html`<${Avatar} name=${owner.full_name} path=${owner.avatar_path} size="sm" />` : null}
              ${t.status !== "done" ? html`<span class=${"xs " + (due.tone ? `task__due--${due.tone}` : "muted")}>${due.text}</span>` : null}
              <span class="pill">${t.category}</span>
            </div>
          </button>`;
        })}
        ${!list.length ? html`<p class="xs muted" style="padding:6px">Nothing here.</p>` : null}
      </section>`;
    })}
  </div>
  ${ctx.isExec ? html`<p class="xs muted" style="margin-top:8px">Drag cards between columns, or open a card to change its status.</p>` : null}`;
}

function TaskDrawer({ task, termId, owners, onClose, onSaved }) {
  const ctx = useApp();
  const isNew = !task.id;
  const canEdit = ctx.isExec;
  const [f, setF] = useState({
    title: task.title || "",
    details: task.details || "",
    owner_id: task.owner_id || (isNew ? ctx.me.id : ""),
    co_owner_ids: task.co_owner_ids || [],
    due_on: task.due_on || "",
    category: task.category || "Operations",
    status: task.status || "todo",
    link_url: task.link_url || "",
    audience: task.audience || "board",
  });
  const [err, setErr] = useState(null);
  const [busy, run] = useBusy();
  const set = (k) => (e) => setF({ ...f, [k]: e.currentTarget.value });

  const save = async (e) => {
    e && e.preventDefault();
    setErr(null);
    if (!f.title.trim()) { setErr("Give the task a title."); return; }
    const link = f.link_url.trim() ? safeUrl(f.link_url) : "";
    if (f.link_url.trim() && !link) { setErr("Links must start with https://"); return; }
    if (f.audience !== "board" && !f.due_on) { setErr("Add a due date to show this task on the timeline."); return; }
    const row = {
      ...(isNew ? { term_id: termId } : { id: task.id }),
      title: f.title.trim(), details: f.details.trim() || null, owner_id: f.owner_id || null,
      co_owner_ids: f.co_owner_ids.filter((id) => id !== f.owner_id), due_on: f.due_on || null,
      category: f.category, status: f.status, link_url: link || null, audience: f.audience,
    };
    const saved = await run(() => api.saveTask(row), isNew ? "Task added." : "Task saved.");
    if (saved) onSaved(saved);
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: "Delete this task?", body: `"${task.title}" will be removed for everyone.`, confirmLabel: "Delete", danger: true }))) return;
    const ok = await run(() => api.deleteTask(task.id), "Task deleted.");
    if (ok) onSaved(null, task.id);
  };

  if (!canEdit) {
    const owner = ctx.peopleById[task.owner_id];
    const link = safeUrl(task.link_url || "");
    return html`<${Drawer} title=${task.title} subtitle=${task.category} onClose=${onClose}>
      <dl class="kv">
        <dt>Owner</dt><dd><${PersonChip} person=${owner} /></dd>
        <dt>Due</dt><dd>${task.due_on ? fmtDay(task.due_on) : "No date"}</dd>
        <dt>Status</dt><dd>${TASK_STATUS_LABEL[task.status]}</dd>
        <dt>Timeline</dt><dd>${task.audience && task.audience !== "board" ? AUDIENCE_LABEL[task.audience] : "Board only"}</dd>
        ${link ? html`<dt>Link</dt><dd><a href=${link} target="_blank" rel="noopener noreferrer">Open link</a></dd>` : null}
      </dl>
      ${task.details ? html`<p style="margin-top:16px;white-space:pre-wrap">${task.details}</p>` : null}
    <//>`;
  }

  const link = safeUrl(f.link_url || "");
  return html`<${Drawer} title=${isNew ? "New task" : "Edit task"} onClose=${onClose}
    footer=${html`${!isNew ? html`<button class="btn btn--danger" type="button" onClick=${remove} disabled=${busy}><${Icon} name="trash" />Delete</button><span class="spacer"></span>` : null}
      <button class="btn btn--ghost" type="button" onClick=${onClose}>Cancel</button>
      <button class="btn btn--dark" type="submit" form="task-form" disabled=${busy}>${busy ? "Saving…" : isNew ? "Add task" : "Save"}</button>`}>
    <form id="task-form" onSubmit=${save} novalidate>
      <div class="field"><label for="t-title">Title</label>
        <input class="input" id="t-title" data-autofocus value=${f.title} onInput=${set("title")} maxlength="200" /></div>
      <div class="field-row" style="margin-top:14px">
        <div class="field"><label for="t-owner">Owner</label>
          <select class="select" id="t-owner" value=${f.owner_id} onChange=${set("owner_id")}>
            <option value="">No owner</option>
            ${ctx.people.filter((p) => p.active && !MEMBER_ACCESS.has(p.access)).map((p) => html`<option value=${p.id}>${p.full_name}</option>`)}
          </select></div>
        <div class="field"><label for="t-due">Due</label>
          <input class="input" id="t-due" type="date" value=${f.due_on} onInput=${set("due_on")} /></div>
      </div>
      <div class="field-row" style="margin-top:14px">
        <div class="field"><label for="t-status">Status</label>
          <select class="select" id="t-status" value=${f.status} onChange=${set("status")}>
            ${TASK_STATUS.map((s) => html`<option value=${s.value}>${s.label}</option>`)}
          </select></div>
        <div class="field"><label for="t-cat">Category</label>
          <select class="select" id="t-cat" value=${f.category} onChange=${set("category")}>
            ${CATEGORIES.map((c) => html`<option value=${c}>${c}</option>`)}
          </select></div>
      </div>
      <fieldset class="field" style="border:0;padding:0;margin:14px 0 0">
        <legend class="label" style="margin-bottom:6px">Also on it</legend>
        <div class="row" style="gap:6px 14px">
          ${owners.filter((p) => p.id !== f.owner_id).map((p) => html`<label class="check" key=${p.id}>
            <input type="checkbox" checked=${f.co_owner_ids.includes(p.id)}
              onChange=${(e) => setF({ ...f, co_owner_ids: e.currentTarget.checked ? [...f.co_owner_ids, p.id] : f.co_owner_ids.filter((x) => x !== p.id) })} />${p.full_name}</label>`)}
        </div>
      </fieldset>
      <div class="field"><label for="t-aud">Show on the timeline</label>
        <select class="select" id="t-aud" value=${f.audience} onChange=${set("audience")}>
          ${AUDIENCES.map((a) => html`<option value=${a.value}>${a.value === "board" ? "No, keep it on the board" : `Yes, for ${a.label.toLowerCase()}`}</option>`)}
        </select>
        <span class="hint">${f.audience === "board" ? "Only the board sees this task." : "They see the title, due date, category and details, not the owner or status. Needs a due date."}</span></div>
      <div class="field"><label for="t-details">Details</label>
        <textarea class="textarea" id="t-details" value=${f.details} onInput=${set("details")} maxlength="4000"></textarea></div>
      <div class="field"><label for="t-link">Link (optional)</label>
        <input class="input" id="t-link" type="url" inputmode="url" placeholder="https://" value=${f.link_url} onInput=${set("link_url")} />
        ${link ? html`<a class="hint" href=${link} target="_blank" rel="noopener noreferrer">Open link</a>` : null}</div>
      ${err ? html`<p class="error-text" role="alert" style="margin-top:12px">${err}</p>` : null}
      ${!isNew && task.completed_at ? html`<p class="xs muted" style="margin-top:14px">Completed ${new Date(task.completed_at).toLocaleDateString()}</p>` : null}
    </form>
  <//>`;
}
