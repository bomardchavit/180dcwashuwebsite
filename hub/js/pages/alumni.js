// Alumni: past members for networking. Only the president and the people the president ticks (the senior
// advisors) can open it; they keep it up to date together.
import { html, useState, useMemo, useRef } from "../../vendor/preact-htm.module.js";
import * as api from "../api.js";
import { useApp, useTitle, useData } from "../state.js";
import { Drawer, Modal, Empty, Loading, Banner, Avatar, Seg, toast, toastError, confirmDialog, useBusy } from "../ui.js";
import { Icon } from "../icons.js";
import { parseCSV, toCSV, downloadText, isEmail, normEmail, normName, todayISO } from "../util.js";
import { squareImage, forgetAvatar } from "../avatars.js";
import { cleanLinkedIn } from "../profile.js";

export const ALUM_STATUS = { graduated: "Graduated", former: "Former member" };

function nowLine(a) {
  const job = [a.job_title, a.company].filter(Boolean).join(" at ");
  return [job, a.city].filter(Boolean).join(" · ");
}

// Graduates first (the people members most want to reach), newest class first.
const alumOrder = (a, b) => ((a.status === "graduated" ? 0 : 1) - (b.status === "graduated" ? 0 : 1))
  || ((b.class_year || 0) - (a.class_year || 0)) || a.full_name.localeCompare(b.full_name);

export function AlumniList({ tabs }) {
  useTitle("Alumni");
  const { data, error, loading, reload } = useData(async () => (await api.listAlumni()).sort(alumOrder), []);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [toCheck, setToCheck] = useState(false);
  const [editing, setEditing] = useState(null);
  const [importing, setImporting] = useState(false);
  const all = data || [];
  const drafts = all.filter((a) => !a.verified).length;
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter((a) => {
      if (status !== "all" && a.status !== status) return false;
      if (toCheck && a.verified) return false;
      if (!needle) return true;
      return [a.full_name, a.roles, a.company, a.job_title, a.city, a.industry, a.class_year && String(a.class_year)].filter(Boolean).join(" ").toLowerCase().includes(needle);
    });
  }, [all, q, status, toCheck]);

  const exportCsv = () => {
    const head = ["Name", "Status", "Class year", "Roles at 180 DC", "Last term", "Company", "Job title", "City", "Industry", "LinkedIn", "Email", "Notes", "Checked"];
    const rows = all.map((a) => [a.full_name, ALUM_STATUS[a.status], a.class_year, a.roles, a.last_term, a.company, a.job_title, a.city, a.industry, a.linkedin_url, a.email, a.notes, a.verified ? "yes" : "no"]);
    downloadText(`180dc-alumni-${todayISO()}.csv`, toCSV([head, ...rows]));
  };

  return html`<div>
    <div class="page-head"><div><h1>Alumni</h1><p>Past 180 DC members, where they are now and how to reach them.</p></div>
      <div class="page-head__actions">${tabs}</div></div>
    ${drafts ? html`<${Banner} tone="info"><strong>${drafts} of ${all.length}</strong> ${drafts === 1 ? "entry is a draft" : "entries are drafts"} that still ${drafts === 1 ? "needs" : "need"} checking. Open each one, fix anything wrong, add where they are now and tick <strong>Checked</strong>.<//>` : null}
    <div class="filters" role="search" style=${drafts ? "margin-top:14px" : ""}>
      <label class="sr-only" for="al-q">Search alumni</label>
      <input class="input" id="al-q" type="search" placeholder="Search names, companies, roles" value=${q} onInput=${(e) => setQ(e.currentTarget.value)} />
      <${Seg} label="Status" value=${status} onChange=${setStatus} options=${[{ value: "all", label: "All" }, { value: "graduated", label: "Graduated" }, { value: "former", label: "Former members" }]} />
      ${drafts ? html`<label class="check"><input type="checkbox" checked=${toCheck} onChange=${(e) => setToCheck(e.currentTarget.checked)} />Only ones to check (${drafts})</label>` : null}
      <span class="spacer"></span>
      <button class="btn btn--ghost btn--sm" type="button" onClick=${() => setImporting(true)}><${Icon} name="upload" />Import CSV</button>
      ${all.length ? html`<button class="btn btn--ghost btn--sm" type="button" onClick=${exportCsv}><${Icon} name="download" />Export</button>` : null}
      <button class="btn btn--dark btn--sm" type="button" onClick=${() => setEditing({})}><${Icon} name="plus" />Add alumnus</button>
    </div>
    ${error ? html`<${Banner} tone="bad">The alumni list didn't load. Refresh to try again.<//>` : null}
    ${loading && !data ? html`<${Loading} />` : !all.length ? html`<${Empty} title="No alumni yet" action=${html`<button class="btn btn--dark" type="button" onClick=${() => setEditing({})}>Add the first one</button>`}>Add people one at a time or import a CSV.<//>`
      : !list.length ? html`<${Empty} title="No one matches">Try a different search or filter.<//>` : html`
      <p class="sr-only" aria-live="polite">${list.length} alumni shown</p>
      <ul class="alum-list card">${list.map((a) => html`<li key=${a.id}>
        <button class="alum" type="button" onClick=${() => setEditing(a)} aria-label=${"Open " + a.full_name}>
          <${Avatar} name=${a.full_name} path=${a.avatar_path} size="md" />
          <span class="alum__main">
            <span class="row" style="gap:6px"><strong>${a.full_name}</strong>
              ${a.class_year ? html`<span class="xs muted">'${String(a.class_year).slice(2)}</span>` : null}
              ${a.status === "former" ? html`<span class="pill">Former member</span>` : null}
              ${a.verified ? null : html`<span class="pill pill--warn"><${Icon} name="edit" />Draft</span>`}</span>
            ${a.roles ? html`<span class="small muted">${a.roles}</span>` : null}
            ${nowLine(a) ? html`<span class="small">${nowLine(a)}</span>` : html`<span class="small muted">Where they are now: not added yet</span>`}
          </span>
        </button>
        ${a.linkedin_url ? html`<a class="icon-btn" href=${a.linkedin_url} target="_blank" rel="noopener noreferrer" aria-label=${a.full_name + " on LinkedIn"}><${Icon} name="external" /></a>` : html`<span></span>`}
      </li>`)}</ul>`}
    ${editing ? html`<${AlumDrawer} alum=${editing} onClose=${() => setEditing(null)} onSaved=${(row, keepOpen) => { reload(); if (keepOpen) setEditing(row); else setEditing(null); }} />` : null}
    ${importing ? html`<${AlumImport} existing=${all} onClose=${() => setImporting(false)} onDone=${() => { setImporting(false); reload(); }} />` : null}
  </div>`;
}

const EMPTY = { full_name: "", status: "graduated", class_year: "", roles: "", last_term: "", company: "", job_title: "", city: "", industry: "", linkedin_url: "", email: "", notes: "", verified: true };

function AlumDrawer({ alum, onClose, onSaved }) {
  const ctx = useApp();
  const isNew = !alum.id;
  const [f, setF] = useState(() => {
    const out = { ...EMPTY };
    for (const k of Object.keys(EMPTY)) if (alum[k] != null) out[k] = k === "class_year" ? String(alum[k]) : alum[k];
    return out;
  });
  const [photo, setPhoto] = useState(alum.avatar_path || null);
  const [err, setErr] = useState(null);
  const [busy, run] = useBusy();
  const [photoBusy, setPhotoBusy] = useState(false);
  const fileRef = useRef(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.currentTarget.value });

  const save = async (e) => {
    e && e.preventDefault();
    setErr(null);
    if (!f.full_name.trim()) { setErr("Enter their name."); return; }
    const yr = String(f.class_year).trim();
    if (yr && !/^20[1-4]\d$/.test(yr)) { setErr("Class year should be a year like 2025."); return; }
    const term = f.last_term.trim().toUpperCase().replace(/\s+/g, "");
    if (term && !/^(SP|FL)\d{4}$/.test(term)) { setErr("Last term should look like SP2026 or FL2025."); return; }
    const li = f.linkedin_url.trim() ? cleanLinkedIn(f.linkedin_url) : "";
    if (f.linkedin_url.trim() && !li) { setErr("That LinkedIn link doesn't look right. Paste the link to their profile."); return; }
    if (f.email.trim() && !isEmail(f.email)) { setErr("Check the email address."); return; }
    const clean = (v) => (String(v).trim() ? String(v).trim() : null);
    const row = {
      ...(isNew ? {} : { id: alum.id }),
      full_name: f.full_name.trim().replace(/\s+/g, " "), status: f.status, class_year: yr ? Number(yr) : null,
      roles: clean(f.roles), last_term: term || null, company: clean(f.company), job_title: clean(f.job_title), city: clean(f.city),
      industry: clean(f.industry), linkedin_url: li || null, email: f.email.trim() ? normEmail(f.email) : null, notes: clean(f.notes), verified: !!f.verified,
      ...(isNew ? { source: "Added in the hub" } : {}),
    };
    const saved = await run(() => api.saveAlumnus(row), isNew ? "Added." : "Saved.");
    if (saved && saved !== true) onSaved(saved, isNew);
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: `Delete ${alum.full_name}?`, body: "This removes them from the alumni list for everyone. It can't be undone.", confirmLabel: "Delete", danger: true }))) return;
    const ok = await run(async () => {
      await api.deleteAlumnus(alum.id);
      if (alum.avatar_path) api.removeAvatarFile(alum.avatar_path).catch(() => {});
    }, "Deleted.");
    if (ok) onSaved(null, false);
  };
  const pickPhoto = async (e) => {
    const file = e.currentTarget.files && e.currentTarget.files[0];
    e.currentTarget.value = "";
    if (!file) return;
    setPhotoBusy(true);
    const old = photo;
    try {
      const blob = await squareImage(file);
      const path = await api.uploadAvatar("alumni", alum.id, blob);
      await api.saveAlumnus({ id: alum.id, avatar_path: path });
      setPhoto(path);
      if (old) { forgetAvatar(old); api.removeAvatarFile(old).catch(() => {}); }
      onSaved({ ...alum, avatar_path: path }, true);
      toast("Photo updated.");
    } catch (x) { toastError(x, "The photo didn't upload. Try a JPG or PNG under 15 MB."); }
    setPhotoBusy(false);
  };
  const removePhoto = async () => {
    setPhotoBusy(true);
    try {
      await api.saveAlumnus({ id: alum.id, avatar_path: null });
      forgetAvatar(photo);
      api.removeAvatarFile(photo).catch(() => {});
      setPhoto(null);
      onSaved({ ...alum, avatar_path: null }, true);
    } catch (x) { toastError(x); }
    setPhotoBusy(false);
  };

  return html`<${Drawer} title=${isNew ? "Add alumnus" : alum.full_name} subtitle=${!isNew && alum.source ? "Source: " + alum.source : null} onClose=${onClose}
    footer=${html`${isNew ? null : html`<button class="btn btn--danger" type="button" disabled=${busy} onClick=${remove}>Delete</button><span class="spacer"></span>`}
      <button class="btn btn--ghost" type="button" onClick=${onClose}>Cancel</button><button class="btn btn--dark" type="submit" form="alum-form" disabled=${busy}>${busy ? "Saving…" : "Save"}</button>`}>
    <form id="alum-form" onSubmit=${save} novalidate>
      ${isNew ? null : html`<div class="photo-pick" style="margin-bottom:16px">
        <${Avatar} name=${alum.full_name} path=${photo} size="lg" />
        <div class="row">
          <button class="btn btn--ghost btn--sm" type="button" disabled=${photoBusy} onClick=${() => fileRef.current && fileRef.current.click()}><${Icon} name="upload" />${photoBusy ? "Working…" : photo ? "Change photo" : "Add a photo"}</button>
          ${photo ? html`<button class="btn btn--quiet btn--sm" type="button" disabled=${photoBusy} onClick=${removePhoto}>Remove</button>` : null}
        </div>
        <input ref=${fileRef} class="sr-only" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Choose a photo" tabindex="-1" onChange=${pickPhoto} />
      </div>`}
      ${!isNew && !alum.verified && alum.notes ? html`<${Banner} tone="info">${alum.notes}<//>` : null}
      <div class="field"><label for="al-name">Name</label><input class="input" id="al-name" data-autofocus value=${f.full_name} onInput=${set("full_name")} maxlength="120" /></div>
      <div class="field-row" style="margin-top:14px">
        <div class="field"><label for="al-status">Status</label><select class="select" id="al-status" value=${f.status} onChange=${set("status")}>
          <option value="graduated">Graduated</option><option value="former">Former member (still a student or left early)</option></select></div>
        <div class="field"><label for="al-year">Class year</label><input class="input" id="al-year" inputmode="numeric" placeholder="2025" value=${f.class_year} onInput=${set("class_year")} maxlength="4" /></div>
      </div>
      <div class="field"><label for="al-roles">Roles at 180 DC</label><input class="input" id="al-roles" placeholder="Vice President (FL2025); Project Lead (SP2025)" value=${f.roles} onInput=${set("roles")} maxlength="300" /></div>
      <div class="field"><label for="al-term">Last semester in the club</label><input class="input" id="al-term" placeholder="SP2026" value=${f.last_term} onInput=${set("last_term")} maxlength="7" /></div>
      <h3 class="label" style="margin:20px 0 0">Where they are now</h3>
      <div class="field-row" style="margin-top:10px">
        <div class="field"><label for="al-title">Job title</label><input class="input" id="al-title" placeholder="Business Analyst" value=${f.job_title} onInput=${set("job_title")} maxlength="120" /></div>
        <div class="field"><label for="al-company">Company</label><input class="input" id="al-company" placeholder="McKinsey" value=${f.company} onInput=${set("company")} maxlength="120" /></div>
      </div>
      <div class="field-row" style="margin-top:14px">
        <div class="field"><label for="al-city">City</label><input class="input" id="al-city" placeholder="New York" value=${f.city} onInput=${set("city")} maxlength="80" /></div>
        <div class="field"><label for="al-ind">Industry</label><input class="input" id="al-ind" placeholder="Consulting" value=${f.industry} onInput=${set("industry")} maxlength="60" /></div>
      </div>
      <div class="field"><label for="al-li">LinkedIn</label><input class="input" id="al-li" type="url" inputmode="url" placeholder="linkedin.com/in/their-name" value=${f.linkedin_url} onInput=${set("linkedin_url")} maxlength="200" /></div>
      <div class="field"><label for="al-email">Email</label><input class="input" id="al-email" type="email" placeholder="A personal email that works after graduation" value=${f.email} onInput=${set("email")} /></div>
      <div class="field"><label for="al-notes">Notes</label><textarea class="textarea" id="al-notes" placeholder="Happy to talk to members about recruiting" value=${f.notes} onInput=${set("notes")} maxlength="1000"></textarea></div>
      <label class="check" style="margin-top:14px"><input type="checkbox" checked=${f.verified} onChange=${(e) => setF({ ...f, verified: e.currentTarget.checked })} />Checked: these details are right</label>
      ${err ? html`<p class="error-text" role="alert" style="margin-top:12px">${err}</p>` : null}
      ${isNew ? html`<p class="xs muted" style="margin-top:12px">You can add a photo after saving.</p>` : null}
    </form>
  <//>`;
}

// ---------- CSV import ----------
const HEADERS = {
  full_name: ["name", "full name", "full_name"],
  status: ["status"],
  class_year: ["class", "class year", "class_year", "year", "grad year", "graduation year"],
  roles: ["roles", "role", "roles at 180 dc", "position", "positions"],
  last_term: ["last term", "last_term", "last semester"],
  company: ["company", "employer", "organization"],
  job_title: ["job title", "job_title", "title"],
  city: ["city", "location"],
  industry: ["industry"],
  linkedin_url: ["linkedin", "linkedin url", "linkedin_url"],
  email: ["email", "email address", "personal email"],
  notes: ["notes", "note"],
};
function mapHeaders(row) {
  const lower = row.map((h) => h.toLowerCase().replace(/\s+/g, " ").trim());
  const idx = {};
  for (const [key, names] of Object.entries(HEADERS)) {
    const i = lower.findIndex((h) => names.includes(h));
    if (i >= 0) idx[key] = i;
  }
  return idx;
}

// Rows match existing alumni by email, then by name; a match fills in the CSV's non-empty cells and
// leaves the rest alone, so importing the same file twice changes nothing.
function AlumImport({ existing, onClose, onDone }) {
  const [text, setText] = useState("");
  const [busy, run] = useBusy();
  const parsed = useMemo(() => {
    if (!text.trim()) return null;
    const rows = parseCSV(text);
    if (rows.length < 2) return { error: "Add a header row and at least one person." };
    const idx = mapHeaders(rows[0]);
    if (idx.full_name == null) return { error: "No Name column found. The first row should be headers like Name, Class year, Company." };
    const byEmail = new Map(existing.filter((a) => a.email).map((a) => [a.email, a]));
    const byName = new Map(existing.map((a) => [normName(a.full_name), a]));
    const inserts = [], updates = [], skipped = [];
    const seen = new Set();
    const matched = new Set();
    for (const r of rows.slice(1)) {
      const cell = (k) => (idx[k] != null ? (r[idx[k]] || "").trim() : "");
      const name = cell("full_name").replace(/\s+/g, " ").slice(0, 120);
      if (!name) { skipped.push(r.join(" ").slice(0, 40)); continue; }
      const out = {};
      const yr = parseInt(cell("class_year").replace(/\D/g, "").slice(-4), 10);
      if (yr >= 2015 && yr <= 2040) out.class_year = yr;
      const st = cell("status").toLowerCase();
      if (st) out.status = st.startsWith("former") || st.startsWith("left") ? "former" : "graduated";
      for (const k of ["roles", "company", "job_title", "city", "industry", "notes"]) {
        const lim = { roles: 300, company: 120, job_title: 120, city: 80, industry: 60, notes: 1000 }[k];
        if (cell(k)) out[k] = cell(k).slice(0, lim);
      }
      const term = cell("last_term").toUpperCase().replace(/\s+/g, "");
      if (/^(SP|FL)\d{4}$/.test(term)) out.last_term = term;
      const li = cleanLinkedIn(cell("linkedin_url"));
      if (li) out.linkedin_url = li;
      const em = normEmail(cell("email"));
      if (isEmail(em)) out.email = em;
      const key = out.email || normName(name);
      if (seen.has(key)) { skipped.push(name + " (listed twice)"); continue; }
      seen.add(key);
      const match = (out.email && byEmail.get(out.email)) || byName.get(normName(name));
      // One CSV row per person on the list, so a file can't overwrite the same person twice.
      if (match && matched.has(match.id)) { skipped.push(name + " (listed twice)"); continue; }
      if (match) {
        matched.add(match.id);
        const patch = {};
        for (const [k, v] of Object.entries(out)) if (match[k] !== v) patch[k] = v;
        if (Object.keys(patch).length) updates.push({ id: match.id, ...patch });
      } else inserts.push({ full_name: name, verified: false, source: "CSV import", ...out });
    }
    return { inserts, updates, skipped };
  }, [text, existing]);
  const onFile = async (e) => {
    const file = e.currentTarget.files && e.currentTarget.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toast("That file is too big.", { tone: "bad" }); return; }
    setText(await file.text());
  };
  const apply = async () => {
    const n = parsed.inserts.length + parsed.updates.length;
    const ok = await run(async () => {
      await api.importAlumni(parsed.inserts);
      for (const u of parsed.updates) await api.saveAlumnus(u);
    }, `Imported ${n} ${n === 1 ? "row" : "rows"}.`);
    if (ok) onDone();
  };
  const n = parsed && !parsed.error ? parsed.inserts.length + parsed.updates.length : 0;
  return html`<${Modal} title="Import alumni" onClose=${onClose} labelId="alum-import-title">
    <p class="small muted">Upload or paste a CSV with a Name column. Optional columns: Status, Class year, Roles, Last term, Company, Job title, City, Industry, LinkedIn, Email, Notes. People already on the list (same email, or same name) get the CSV's filled-in cells; blank cells change nothing. New rows start as drafts to check.</p>
    <div class="row" style="margin-top:12px"><label class="btn btn--ghost btn--sm" for="alimp-file"><${Icon} name="upload" />Choose CSV</label>
      <input class="sr-only" id="alimp-file" type="file" accept=".csv,.tsv,.txt,text/csv" onChange=${onFile} /></div>
    <label class="sr-only" for="alimp-text">CSV rows</label>
    <textarea class="textarea" id="alimp-text" style="margin-top:10px;min-height:120px;font-size:var(--t-xs)" placeholder=${"Name,Class year,Company,Job title\nJane Doe,2025,Deloitte,Analyst"} value=${text} onInput=${(e) => setText(e.currentTarget.value)}></textarea>
    ${parsed && parsed.error ? html`<p class="error-text" style="margin-top:10px">${parsed.error}</p>` : null}
    ${parsed && !parsed.error ? html`<p class="small" style="margin-top:10px"><strong>${parsed.inserts.length}</strong> new, <strong>${parsed.updates.length}</strong> updated${parsed.skipped.length ? html`, <strong style="color:var(--bad)">${parsed.skipped.length}</strong> skipped (no name, or listed twice)` : ""}.</p>` : null}
    <div class="form-actions">
      <button class="btn btn--ghost" type="button" onClick=${onClose}>Cancel</button>
      <button class="btn btn--dark" type="button" disabled=${busy || !n} onClick=${apply}>${busy ? "Importing…" : `Import ${n || ""}`}</button>
    </div>
  <//>`;
}
