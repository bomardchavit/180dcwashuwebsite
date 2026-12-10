// People: hub accounts and sign-in links, the member roster, and club settings.
import { html, useState, useMemo } from "../../vendor/preact-htm.module.js";
import * as api from "../api.js";
import { useApp, useData, setQuery, useTitle } from "../state.js";
import { Drawer, Modal, Empty, Loading, Banner, Avatar, Seg, toast, toastError, confirmDialog, useBusy } from "../ui.js";
import { Icon } from "../icons.js";
import { ACCESS } from "../domain.js";
import { isEmail, normEmail, firstName, fmtShort, todayISO, parseCSV, toCSV, downloadText, copyText, safeUrl, byKey } from "../util.js";

export function PeoplePage({ route }) {
  const ctx = useApp();
  useTitle("People");
  const tab = route.query.get("tab") || "members";
  const tabs = [{ value: "members", label: "Member roster" }, { value: "access", label: "Hub access" }];
  if (ctx.isAdmin) tabs.push({ value: "settings", label: "Settings" });
  return html`<div>
    <div class="page-head">
      <div><h1>People</h1><p>${tab === "access" ? "Who can sign in to the hub." : tab === "settings" ? "Attendance rules, terms and backups." : "Everyone whose GBM attendance we track."}</p></div>
      <div class="page-head__actions"><${Seg} label="Section" value=${tab} options=${tabs} onChange=${(v) => setQuery({ tab: v === "members" ? null : v })} /></div>
    </div>
    ${tab === "access" ? html`<${AccessTab} />` : tab === "settings" && ctx.isAdmin ? html`<${SettingsTab} />` : html`<${MembersTab} />`}
  </div>`;
}

// ---------------------------------------------------------------------------
function AccessTab() {
  const ctx = useApp();
  const [editing, setEditing] = useState(null);
  const [invite, setInvite] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const people = [...ctx.people].sort((a, b) => (b.active - a.active) || ((a.access ? 0 : 1) - (b.access ? 0 : 1)) || a.full_name.localeCompare(b.full_name));

  const makeLink = async (p) => {
    setBusyId(p.id);
    try {
      const res = await api.createInvite(p.id);
      setInvite({ ...res, person: p });
    } catch (e) { toastError(e); }
    setBusyId(null);
  };

  return html`<div class="stack">
    ${ctx.isAdmin ? html`<${Banner} tone="info">Add a person with their WashU email and an access level, then make a sign-in link and send it to them yourself (text, Slack or email). Each link works once and lasts 7 days; on first use they set a password. Making a new link cancels their old one, which is also how you reset a forgotten password.<//>` : null}
    <section class="card">
      <div class="card__head"><h2>Board and project leads</h2>
        ${ctx.isAdmin ? html`<button class="btn btn--dark btn--sm" type="button" onClick=${() => setEditing({})}><${Icon} name="plus" />Add person</button>` : null}</div>
      <div class="card__body table-wrap"><table class="table">
        <thead><tr><th>Name</th><th>Role</th><th>Email</th><th>Access</th><th>Signed in</th>${ctx.isAdmin ? html`<th><span class="sr-only">Actions</span></th>` : null}</tr></thead>
        <tbody>${people.map((p) => html`<tr key=${p.id} style=${p.active ? "" : "opacity:0.55"}>
          <td><span class="row" style="flex-wrap:nowrap"><${Avatar} name=${p.full_name} size="sm" /><strong>${p.full_name}</strong>${p.id === ctx.me.id ? html`<span class="xs muted">(you)</span>` : null}</span></td>
          <td class="small">${p.role_title || html`<span class="muted">–</span>`}</td>
          <td class="small">${p.email || html`<span class="muted">No email</span>`}</td>
          <td>${!p.active ? html`<span class="pill">Inactive</span>` : p.access ? html`<span class=${"pill" + (p.access === "admin" ? " pill--dark" : p.access === "exec" ? " pill--green" : " pill--info")}>${ACCESS[p.access]}</span>` : html`<span class="pill">No sign-in</span>`}</td>
          <td class="small">${p.auth_user_id ? html`<span class="row" style="gap:4px;color:var(--good)"><${Icon} name="check" size=${14} />Yes</span>` : html`<span class="muted">Not yet</span>`}</td>
          ${ctx.isAdmin ? html`<td style="text-align:right;white-space:nowrap">
            ${p.active && p.access && p.email ? html`<button class="btn btn--ghost btn--sm" type="button" disabled=${busyId === p.id} onClick=${() => makeLink(p)}><${Icon} name="key" />${busyId === p.id ? "Making…" : "Sign-in link"}</button>` : null}
            <button class="icon-btn" type="button" aria-label=${"Edit " + p.full_name} onClick=${() => setEditing(p)}><${Icon} name="edit" /></button>
          </td>` : null}
        </tr>`)}</tbody>
      </table></div>
    </section>
    ${editing ? html`<${PersonDrawer} person=${editing} onClose=${() => setEditing(null)} onSaved=${async () => { setEditing(null); await ctx.reloadBoot(); }} />` : null}
    ${invite ? html`<${InviteModal} invite=${invite} onClose=${() => setInvite(null)} />` : null}
  </div>`;
}

function InviteModal({ invite, onClose }) {
  const ctx = useApp();
  const exp = new Date(invite.expires_at);
  const expText = exp.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "America/Chicago" });
  const message = `Hi ${firstName(invite.name)}! Here's your link to the 180DC Exec Hub, where we track projects, the semester task board and GBM turnout:\n\n${invite.link}\n\nIt works once and expires ${expText}. When it opens, set a password so you can sign in at 180dcwashu.com/hub after that.\n\n${firstName(ctx.me.full_name)}`;
  const copy = async (text, what) => toast((await copyText(text)) ? `${what} copied.` : "Couldn't copy. Select the text instead.");
  return html`<${Modal} title=${`Sign-in link for ${invite.name}`} onClose=${onClose} labelId="invite-title">
    <p class="small muted">Send this to ${invite.email} yourself. Anyone with the link can use it once, so send it only to them.</p>
    <div class="linkbox" style="margin-top:12px"><code>${invite.link}</code>
      <button class="btn btn--ghost btn--sm" type="button" data-autofocus onClick=${() => copy(invite.link, "Link")}><${Icon} name="copy" />Copy</button></div>
    <p class="xs muted" style="margin-top:6px">Expires ${expText}.</p>
    <div class="field" style="margin-top:16px"><label for="invite-msg">Message you can paste</label>
      <textarea class="textarea" id="invite-msg" readonly style="min-height:150px" value=${message}></textarea></div>
    <div class="form-actions">
      <button class="btn btn--ghost" type="button" onClick=${() => copy(message, "Message")}><${Icon} name="copy" />Copy message</button>
      <button class="btn btn--dark" type="button" onClick=${onClose}>Done</button>
    </div>
  <//>`;
}

function PersonDrawer({ person, onClose, onSaved }) {
  const ctx = useApp();
  const isNew = !person.id;
  const isMe = person.id === ctx.me.id;
  const [f, setF] = useState({
    full_name: person.full_name || "", email: person.email || "", role_title: person.role_title || "",
    access: person.access || "", active: person.active ?? true,
  });
  const [err, setErr] = useState(null);
  const [busy, run] = useBusy();
  const set = (k) => (e) => setF({ ...f, [k]: e.currentTarget.value });
  const save = async (e) => {
    e && e.preventDefault();
    setErr(null);
    if (!f.full_name.trim()) { setErr("Enter their name."); return; }
    if (f.email.trim() && !isEmail(f.email)) { setErr("Check the email address."); return; }
    if (f.access && !f.email.trim()) { setErr("People with hub access need an email."); return; }
    if (isMe && (f.access !== "admin" || !f.active)) { setErr("You can't remove your own admin access. Make someone else admin first, and have them change yours."); return; }
    const row = { ...(isNew ? {} : { id: person.id }), full_name: f.full_name.trim(), email: f.email.trim() ? normEmail(f.email) : null, role_title: f.role_title.trim() || null, access: f.access || null, active: !!f.active };
    if (!isNew && person.email && row.email !== person.email && person.auth_user_id) {
      const ok = await confirmDialog({ title: "Change their email?", body: "Their next sign-in link will move their account to the new email. Their current password keeps working until then." });
      if (!ok) return;
    }
    const saved = await run(() => api.savePerson(row), isNew ? "Person added." : "Saved.");
    if (saved) onSaved(saved);
  };
  return html`<${Drawer} title=${isNew ? "Add person" : `Edit ${person.full_name}`} onClose=${onClose}
    footer=${html`<button class="btn btn--ghost" type="button" onClick=${onClose}>Cancel</button><button class="btn btn--dark" type="submit" form="person-form" disabled=${busy}>${busy ? "Saving…" : "Save"}</button>`}>
    <form id="person-form" onSubmit=${save} novalidate>
      <div class="field"><label for="pp-name">Name</label><input class="input" id="pp-name" data-autofocus value=${f.full_name} onInput=${set("full_name")} maxlength="120" /></div>
      <div class="field"><label for="pp-email">WashU email</label><input class="input" id="pp-email" type="email" value=${f.email} onInput=${set("email")} /></div>
      <div class="field"><label for="pp-role">Role</label><input class="input" id="pp-role" placeholder="VP of Projects" value=${f.role_title} onInput=${set("role_title")} maxlength="80" /></div>
      <div class="field"><label for="pp-access">Hub access</label>
        <select class="select" id="pp-access" value=${f.access} onChange=${set("access")}>
          <option value="">No sign-in</option>
          <option value="pl">Project lead: their projects' check-ins, SOW and deck</option>
          <option value="exec">Exec: everything except accounts and settings</option>
          <option value="admin">President: everything</option>
        </select></div>
      <label class="check" style="margin-top:14px"><input type="checkbox" checked=${f.active} onChange=${(e) => setF({ ...f, active: e.currentTarget.checked })} />Active (turn off when someone leaves the board; they lose access right away)</label>
      ${err ? html`<p class="error-text" role="alert" style="margin-top:12px">${err}</p>` : null}
    </form>
  <//>`;
}

// ---------------------------------------------------------------------------
function MembersTab() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("active");
  const [editing, setEditing] = useState(null);
  const [importing, setImporting] = useState(false);
  const { data: members, error, reload, setData } = useData(() => api.listMembers(), []);
  const shown = (members || []).filter((m) => (status === "all" || m.status === status) && (!q || `${m.full_name} ${m.email || ""}`.toLowerCase().includes(q.toLowerCase())));
  const exportCSV = () => {
    const rows = [["Name", "Email", "Class year", "Joined", "Status", "WUGO ID"]];
    for (const m of members) rows.push([m.full_name, m.email || "", m.class_year || "", m.joined_on, m.status, m.wugo_id || ""]);
    downloadText(`180dc-roster-${todayISO()}.csv`, toCSV(rows));
  };
  if (error && !members) return html`<${Banner} tone="bad">Couldn't load the roster. <button class="btn btn--sm btn--ghost" onClick=${reload}>Try again</button><//>`;
  if (!members) return html`<${Loading} label="Loading the roster" />`;
  const active = members.filter((m) => m.status === "active").length;
  return html`<section class="card">
    <div class="card__head"><h2>${active} active member${active === 1 ? "" : "s"}</h2>
      <div class="row">
        <button class="btn btn--ghost btn--sm" type="button" onClick=${() => setImporting(true)}><${Icon} name="upload" />Import CSV</button>
        ${members.length ? html`<button class="btn btn--ghost btn--sm" type="button" onClick=${exportCSV}><${Icon} name="download" />Export</button>` : null}
        <button class="btn btn--dark btn--sm" type="button" onClick=${() => setEditing({})}><${Icon} name="plus" />Add member</button>
      </div></div>
    <div class="card__body">
      ${!members.length ? html`<${Empty} title="No members yet" action=${html`<button class="btn btn--dark" type="button" onClick=${() => setImporting(true)}>Import the roster</button>`}>Import a CSV with name and email columns, like the attendance tracker or the new-member list.<//>` : html`
        <div class="filters">
          <label class="sr-only" for="mr-q">Search members</label>
          <input class="input input--sm" id="mr-q" type="search" placeholder="Search name or email" value=${q} onInput=${(e) => setQ(e.currentTarget.value)} />
          <label class="sr-only" for="mr-status">Status</label>
          <select class="select select--sm" id="mr-status" value=${status} onChange=${(e) => setStatus(e.currentTarget.value)}>
            <option value="active">Active</option><option value="inactive">Inactive</option><option value="alumni">Alumni</option><option value="all">Everyone</option>
          </select>
        </div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>Name</th><th>Email</th><th class="num">Class</th><th>Joined</th><th>WUGO ID</th><th>Status</th><th><span class="sr-only">Edit</span></th></tr></thead>
          <tbody>${shown.map((m) => html`<tr key=${m.id}>
            <td><strong>${m.full_name}</strong></td><td class="small">${m.email || html`<span class="muted">–</span>`}</td>
            <td class="num">${m.class_year || "–"}</td><td class="small">${fmtShort(m.joined_on)}</td>
            <td class="small">${m.wugo_id || html`<span class="muted">–</span>`}</td>
            <td><span class=${"pill" + (m.status === "active" ? " pill--good" : "")}>${m.status}</span></td>
            <td style="text-align:right"><button class="icon-btn" type="button" aria-label=${"Edit " + m.full_name} onClick=${() => setEditing(m)}><${Icon} name="edit" /></button></td>
          </tr>`)}</tbody></table></div>
        ${!shown.length ? html`<p class="small muted" style="padding:12px">No members match.</p>` : null}`}
    </div>
    ${editing ? html`<${MemberDrawer} member=${editing} onClose=${() => setEditing(null)}
      onSaved=${(saved, removed) => { setEditing(null); setData((list) => removed ? list.filter((m) => m.id !== removed) : list.some((m) => m.id === saved.id) ? list.map((m) => (m.id === saved.id ? saved : m)) : [...list, saved].sort(byKey("full_name"))); }} />` : null}
    ${importing ? html`<${ImportModal} existing=${members} onClose=${() => setImporting(false)} onDone=${() => { setImporting(false); reload(); }} />` : null}
  </section>`;
}

function MemberDrawer({ member, onClose, onSaved }) {
  const isNew = !member.id;
  const [f, setF] = useState({
    full_name: member.full_name || "", email: member.email || "", class_year: member.class_year || "",
    joined_on: member.joined_on || todayISO(), status: member.status || "active", wugo_id: member.wugo_id || "", notes: member.notes || "",
  });
  const [err, setErr] = useState(null);
  const [busy, run] = useBusy();
  const set = (k) => (e) => setF({ ...f, [k]: e.currentTarget.value });
  const save = async (e) => {
    e && e.preventDefault();
    setErr(null);
    if (!f.full_name.trim()) { setErr("Enter their name."); return; }
    if (f.email.trim() && !isEmail(f.email)) { setErr("Check the email address."); return; }
    const year = f.class_year ? parseInt(f.class_year, 10) : null;
    if (year != null && (year < 2020 || year > 2040)) { setErr("Class year should look like 2028."); return; }
    const row = { ...(isNew ? {} : { id: member.id }), full_name: f.full_name.trim(), email: f.email.trim() ? normEmail(f.email) : null, class_year: year, joined_on: f.joined_on || todayISO(), status: f.status, wugo_id: f.wugo_id.trim() || null, notes: f.notes.trim() || null };
    const saved = await run(() => api.saveMember(row), isNew ? "Member added." : "Saved.");
    if (saved) onSaved(saved);
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: `Delete ${member.full_name}?`, body: "This deletes their attendance history too. To keep their record, set them to inactive instead.", confirmLabel: "Delete", danger: true }))) return;
    const ok = await run(() => api.deleteMember(member.id), "Member deleted.");
    if (ok) onSaved(null, member.id);
  };
  return html`<${Drawer} title=${isNew ? "Add member" : `Edit ${member.full_name}`} onClose=${onClose}
    footer=${html`${!isNew ? html`<button class="btn btn--danger" type="button" onClick=${remove} disabled=${busy}><${Icon} name="trash" />Delete</button><span class="spacer"></span>` : null}
      <button class="btn btn--ghost" type="button" onClick=${onClose}>Cancel</button><button class="btn btn--dark" type="submit" form="member-form" disabled=${busy}>${busy ? "Saving…" : "Save"}</button>`}>
    <form id="member-form" onSubmit=${save} novalidate>
      <div class="field"><label for="m-name">Name</label><input class="input" id="m-name" data-autofocus value=${f.full_name} onInput=${set("full_name")} maxlength="120" /></div>
      <div class="field"><label for="m-email">WashU email</label><input class="input" id="m-email" type="email" value=${f.email} onInput=${set("email")} />
        <span class="hint">Needed for self check-in and CSV imports.</span></div>
      <div class="field-row" style="margin-top:14px">
        <div class="field"><label for="m-year">Class year</label><input class="input" id="m-year" type="number" inputmode="numeric" placeholder="2028" value=${f.class_year} onInput=${set("class_year")} /></div>
        <div class="field"><label for="m-joined">Joined</label><input class="input" id="m-joined" type="date" value=${f.joined_on} onInput=${set("joined_on")} />
          <span class="hint">Events before this date don't count against them, unless they're marked for one.</span></div>
      </div>
      <div class="field-row" style="margin-top:14px">
        <div class="field"><label for="m-status">Status</label><select class="select" id="m-status" value=${f.status} onChange=${set("status")}>
          <option value="active">Active</option><option value="inactive">Inactive</option><option value="alumni">Alumni</option></select></div>
        <div class="field"><label for="m-wugo">WUGO ID (optional)</label><input class="input" id="m-wugo" value=${f.wugo_id} onInput=${set("wugo_id")} maxlength="40" /></div>
      </div>
      <div class="field"><label for="m-notes">Notes</label><textarea class="textarea" id="m-notes" value=${f.notes} onInput=${set("notes")} maxlength="2000"></textarea></div>
      ${err ? html`<p class="error-text" role="alert" style="margin-top:12px">${err}</p>` : null}
    </form>
  <//>`;
}

const HEADERS = {
  full_name: ["name", "full name", "full_name", "member", "student"],
  first: ["first", "first name", "first_name", "preferred name"],
  last: ["last", "last name", "last_name", "surname"],
  email: ["email", "e-mail", "email address", "wustl email", "washu email"],
  class_year: ["class", "class year", "year", "grad year", "graduation year", "class_year"],
  wugo_id: ["wugo", "wugo id", "wugo_id", "student id", "id"],
};
function mapHeaders(row) {
  const lower = row.map((h) => h.toLowerCase().replace(/\s+/g, " ").trim());
  const idx = {};
  for (const [key, names] of Object.entries(HEADERS)) {
    const i = lower.findIndex((h) => names.includes(h));
    if (i >= 0) idx[key] = i;
  }
  if (idx.email == null) { const i = lower.findIndex((h) => h.includes("email")); if (i >= 0) idx.email = i; }
  if (idx.full_name == null) { const i = lower.findIndex((h) => h.includes("name") && !h.includes("first") && !h.includes("last")); if (i >= 0) idx.full_name = i; }
  return idx;
}

function ImportModal({ existing, onClose, onDone }) {
  const [text, setText] = useState("");
  const [busy, run] = useBusy();
  const parsed = useMemo(() => {
    if (!text.trim()) return null;
    const rows = parseCSV(text);
    if (!rows.length) return null;
    const idx = mapHeaders(rows[0]);
    const hasHeader = idx.email != null || idx.full_name != null || idx.first != null;
    const body = hasHeader ? rows.slice(1) : rows;
    const col = hasHeader ? idx : { full_name: 0, email: 1, class_year: 2, wugo_id: 3 };
    const known = new Set(existing.map((m) => m.email).filter(Boolean));
    const byEmail = new Map(existing.filter((m) => m.email).map((m) => [m.email, m]));
    const out = new Map();
    const skipped = [];
    for (const r of body) {
      const name = col.full_name != null ? r[col.full_name] : [r[col.first] || "", r[col.last] || ""].join(" ").trim();
      const email = col.email != null ? normEmail(r[col.email] || "") : "";
      if (!name || !isEmail(email)) { skipped.push(name || email || r.join(" ")); continue; }
      const yr = col.class_year != null ? parseInt((r[col.class_year] || "").replace(/\D/g, "").slice(-4), 10) : NaN;
      // Every row sends the same fields (the upsert writes the union of all rows' fields), so a blank
      // cell keeps what's already stored for a returning member instead of clearing it.
      const prev = byEmail.get(email);
      const wugo = col.wugo_id != null && r[col.wugo_id] ? r[col.wugo_id].trim().slice(0, 40) : "";
      out.set(email, {
        full_name: name.replace(/\s+/g, " ").slice(0, 120), email,
        class_year: yr >= 2020 && yr <= 2040 ? yr : prev ? prev.class_year : null,
        wugo_id: wugo || (prev ? prev.wugo_id : null),
        status: "active",
      });
    }
    const list = [...out.values()];
    return { list, skipped, fresh: list.filter((m) => !known.has(m.email)).length, updates: list.filter((m) => known.has(m.email)).length, hasHeader };
  }, [text, existing]);
  const onFile = async (e) => {
    const file = e.currentTarget.files && e.currentTarget.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toast("That file is too big for a roster.", { tone: "bad" }); return; }
    setText(await file.text());
  };
  const apply = async () => {
    const ok = await run(() => api.importMembers(parsed.list), `Imported ${parsed.list.length} member${parsed.list.length === 1 ? "" : "s"}.`);
    if (ok) onDone();
  };
  return html`<${Modal} title="Import members" onClose=${onClose} labelId="import-title">
    <p class="small muted">Upload a CSV or paste rows with name and email columns. Class year and WUGO ID are optional. Members already on the roster (same email) are updated, not duplicated.</p>
    <div class="row" style="margin-top:12px"><label class="btn btn--ghost btn--sm" for="imp-file"><${Icon} name="upload" />Choose CSV</label>
      <input class="sr-only" id="imp-file" type="file" accept=".csv,.tsv,.txt,text/csv" onChange=${onFile} /></div>
    <label class="sr-only" for="imp-text">CSV rows</label>
    <textarea class="textarea" id="imp-text" style="margin-top:10px;min-height:120px;font-size:var(--t-xs)" placeholder=${"Name,Email,Class year\nJane Doe,jane.doe@wustl.edu,2028"} value=${text} onInput=${(e) => setText(e.currentTarget.value)}></textarea>
    ${parsed ? html`<p class="small" style="margin-top:10px">${parsed.list.length} ready: <strong>${parsed.fresh}</strong> new, <strong>${parsed.updates}</strong> updates${parsed.skipped.length ? html`, <strong style="color:var(--bad)">${parsed.skipped.length}</strong> skipped (need a name and a valid email)` : ""}.${parsed.hasHeader ? "" : " No header row found, so columns are read as name, email, class year, WUGO ID."}</p>` : null}
    <div class="form-actions">
      <button class="btn btn--ghost" type="button" onClick=${onClose}>Cancel</button>
      <button class="btn btn--dark" type="button" disabled=${busy || !parsed || !parsed.list.length} onClick=${apply}>Import ${parsed && parsed.list.length ? parsed.list.length : ""}</button>
    </div>
  <//>`;
}

// ---------------------------------------------------------------------------
function SettingsTab() {
  const ctx = useApp();
  const s = ctx.settings || {};
  const [f, setF] = useState({ excused_allowed: s.excused_allowed ?? 2, unexcused_flag: s.unexcused_flag ?? 2, rubric_url: s.rubric_url || "" });
  const [err, setErr] = useState(null);
  const [busy, run] = useBusy();
  const [termForm, setTermForm] = useState(null);

  const save = async (e) => {
    e.preventDefault();
    setErr(null);
    const rubric = f.rubric_url.trim() ? safeUrl(f.rubric_url) : "";
    if (f.rubric_url.trim() && !rubric) { setErr("The rubric link must start with https://"); return; }
    const ok = await run(() => api.saveSettings({ excused_allowed: Number(f.excused_allowed), unexcused_flag: Number(f.unexcused_flag), rubric_url: rubric || null }), "Settings saved.");
    if (ok) ctx.reloadBoot();
  };
  const backup = async () => {
    await run(async () => {
      const data = await api.exportAll();
      downloadText(`180dc-hub-backup-${todayISO()}.json`, JSON.stringify(data, null, 2), "application/json");
    }, "Backup downloaded.");
  };
  const makeCurrent = async (t) => {
    if (!(await confirmDialog({ title: `Make ${t.name} the current term?`, body: "Tasks, projects and turnout open on the current term by default." }))) return;
    await run(async () => {
      const cur = ctx.terms.find((x) => x.is_current);
      if (cur) await api.sb().from("terms").update({ is_current: false }).eq("id", cur.id).then(({ error }) => { if (error) throw error; });
      const { error } = await api.sb().from("terms").update({ is_current: true }).eq("id", t.id);
      if (error) throw error;
      await ctx.reloadBoot();
    }, `${t.name} is now the current term.`);
  };

  return html`<div class="grid grid--2">
    <section class="card"><div class="card__head"><h2>Attendance rules</h2></div><div class="card__body">
      <form onSubmit=${save} novalidate>
        <div class="field-row">
          <div class="field"><label for="s-exc">Excused absences per term</label><input class="input" id="s-exc" type="number" min="0" max="20" value=${f.excused_allowed} onInput=${(e) => setF({ ...f, excused_allowed: e.currentTarget.value })} /></div>
          <div class="field"><label for="s-flag">Flag at this many unexcused</label><input class="input" id="s-flag" type="number" min="1" max="20" value=${f.unexcused_flag} onInput=${(e) => setF({ ...f, unexcused_flag: e.currentTarget.value })} /></div>
        </div>
        <div class="field"><label for="s-rubric">Presentation rubric link</label><input class="input" id="s-rubric" type="url" placeholder="https://docs.google.com/…" value=${f.rubric_url} onInput=${(e) => setF({ ...f, rubric_url: e.currentTarget.value })} /></div>
        ${err ? html`<p class="error-text" role="alert" style="margin-top:10px">${err}</p>` : null}
        <div class="form-actions"><button class="btn btn--dark" type="submit" disabled=${busy}>Save</button></div>
      </form>
    </div></section>

    <section class="card"><div class="card__head"><h2>Terms</h2><button class="btn btn--ghost btn--sm" type="button" onClick=${() => setTermForm({ id: "", name: "", starts_on: "", ends_on: "" })}><${Icon} name="plus" />Add term</button></div>
      <div class="card__body">
        <ul style="list-style:none;margin:0;padding:0;display:grid;gap:8px">
          ${ctx.terms.map((t) => html`<li key=${t.id} class="row small"><strong>${t.name}</strong><span class="muted">${fmtShort(t.starts_on)} to ${fmtShort(t.ends_on)}</span>
            <span class="spacer"></span>${t.is_current ? html`<span class="pill pill--green">Current</span>` : html`<button class="btn btn--quiet btn--sm" type="button" onClick=${() => makeCurrent(t)}>Make current</button>`}</li>`)}
        </ul>
        ${termForm ? html`<${TermForm} f=${termForm} setF=${setTermForm} onDone=${async () => { setTermForm(null); await ctx.reloadBoot(); }} />` : null}
      </div></section>

    <section class="card"><div class="card__head"><h2>Backup</h2></div><div class="card__body small">
      <p>The free database plan has no automatic backups. Download a copy at the end of each term and keep it in the 180DC Drive. It has every record but not uploaded deck files, so keep a copy of each final deck in the Drive too.</p>
      <button class="btn btn--ghost btn--sm" type="button" style="margin-top:12px" disabled=${busy} onClick=${backup}><${Icon} name="download" />Download backup (JSON)</button>
    </div></section>
  </div>`;
}

function TermForm({ f, setF, onDone }) {
  const [err, setErr] = useState(null);
  const [busy, run] = useBusy();
  const submit = async (e) => {
    e.preventDefault();
    const id = f.id.trim().toUpperCase();
    if (!/^(SP|FL)\d{4}$/.test(id)) { setErr("Use a code like SP2028 or FL2027."); return; }
    if (!f.name.trim() || !f.starts_on || !f.ends_on || f.ends_on <= f.starts_on) { setErr("Fill in the name and a start date before the end date."); return; }
    const ok = await run(async () => {
      const { error } = await api.sb().from("terms").insert({ id, name: f.name.trim(), starts_on: f.starts_on, ends_on: f.ends_on });
      if (error) throw error;
    }, "Term added.");
    if (ok) onDone();
  };
  return html`<form onSubmit=${submit} novalidate style="margin-top:16px;border-top:1px solid var(--line);padding-top:14px">
    <div class="field-row"><div class="field"><label for="tf-id">Code</label><input class="input input--sm" id="tf-id" placeholder="FL2027" value=${f.id} onInput=${(e) => setF({ ...f, id: e.currentTarget.value })} /></div>
      <div class="field"><label for="tf-name">Name</label><input class="input input--sm" id="tf-name" placeholder="Fall 2027" value=${f.name} onInput=${(e) => setF({ ...f, name: e.currentTarget.value })} /></div></div>
    <div class="field-row" style="margin-top:10px"><div class="field"><label for="tf-start">Starts</label><input class="input input--sm" id="tf-start" type="date" value=${f.starts_on} onInput=${(e) => setF({ ...f, starts_on: e.currentTarget.value })} /></div>
      <div class="field"><label for="tf-end">Ends</label><input class="input input--sm" id="tf-end" type="date" value=${f.ends_on} onInput=${(e) => setF({ ...f, ends_on: e.currentTarget.value })} /></div></div>
    ${err ? html`<p class="error-text" role="alert" style="margin-top:8px">${err}</p>` : null}
    <div class="form-actions" style="margin-top:12px"><button class="btn btn--ghost btn--sm" type="button" onClick=${() => setF(null)}>Cancel</button><button class="btn btn--dark btn--sm" type="submit" disabled=${busy}>Add term</button></div>
  </form>`;
}
