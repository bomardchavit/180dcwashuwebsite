// Directory: everyone with a hub account, their profiles, and (for the people allowed) the alumni list.
import { html, useState, useMemo } from "../../vendor/preact-htm.module.js";
import * as api from "../api.js";
import { useApp, useTitle, useData, setQuery } from "../state.js";
import { Avatar, Empty, Loading, Banner, Seg } from "../ui.js";
import { Icon } from "../icons.js";
import { ProfileCard, roleLine } from "../profile.js";
import { BOARD_ACCESS } from "../domain.js";
import { AlumniList } from "./alumni.js";

export function DirectoryPage({ route }) {
  const ctx = useApp();
  const sub = route.parts[1] || null;
  const canAlumni = !!ctx.me.sees_alumni;
  const isAlumni = sub === "alumni";
  const tabs = canAlumni ? html`<${Seg} label="Show" value=${isAlumni ? "alumni" : "members"} onChange=${(v) => { location.hash = v === "alumni" ? "#/directory/alumni" : "#/directory"; }}
    options=${[{ value: "members", label: "Current members" }, { value: "alumni", label: "Alumni" }]} />` : null;

  if (isAlumni) {
    if (!canAlumni) return html`<${Empty} title="The alumni list is for the senior advisors" action=${html`<a class="btn btn--ghost" href="#/directory">Open the directory</a>`}>Ask the president if you need it.<//>`;
    return html`<${AlumniList} tabs=${tabs} />`;
  }
  if (sub) return html`<${ProfilePage} id=${sub} />`;
  return html`<${People} tabs=${tabs} route=${route} />`;
}

const GROUPS = [
  { value: "all", label: "Everyone" },
  { value: "board", label: "Board and PLs" },
  { value: "members", label: "Members" },
];

function People({ tabs, route }) {
  useTitle("Directory");
  const { data, error, loading } = useData(() => api.directory(), []);
  const q = route.query.get("q") || "";
  const group = route.query.get("show") || "all";
  const [text, setText] = useState(q);
  const list = useMemo(() => {
    if (!data) return [];
    const needle = q.trim().toLowerCase();
    return data.filter((p) => {
      if (group === "board" && !BOARD_ACCESS.has(p.access)) return false;
      if (group === "members" && BOARD_ACCESS.has(p.access)) return false;
      if (!needle) return true;
      return [p.full_name, p.role_title, p.headline, p.major, p.hometown, ...(p.interests || [])].filter(Boolean).join(" ").toLowerCase().includes(needle);
    }).sort((a, b) => (BOARD_ACCESS.has(b.access) - BOARD_ACCESS.has(a.access)) || a.full_name.localeCompare(b.full_name));
  }, [data, q, group]);
  const me = data && data.find((p) => p.is_me);
  const meEmpty = me && !me.avatar_path && !me.headline && !me.bio;

  return html`<div>
    <div class="page-head"><div><h1>Directory</h1><p>Everyone in 180 DC with a hub account. Open someone to see their profile.</p></div>
      ${tabs ? html`<div class="page-head__actions">${tabs}</div>` : null}</div>
    ${meEmpty ? html`<${Banner} tone="info">Your profile is empty. <a href="#/account">Add a photo and a line about you</a> so people know who you are.<//>` : null}
    <div class="filters" role="search">
      <label class="sr-only" for="dir-q">Search the directory</label>
      <input class="input" id="dir-q" type="search" placeholder="Search names, majors, interests" value=${text}
        onInput=${(e) => { setText(e.currentTarget.value); setQuery({ q: e.currentTarget.value.trim() || null }); }} />
      <${Seg} label="Show" value=${group} options=${GROUPS} onChange=${(v) => setQuery({ show: v === "all" ? null : v })} />
    </div>
    ${error ? html`<${Banner} tone="bad">The directory didn't load. Refresh to try again.<//>` : null}
    ${loading && !data ? html`<${Loading} />` : data && !list.length ? html`<${Empty} title="No one matches">Try a different name or interest.<//>` : html`
      <p class="sr-only" aria-live="polite">${list.length} people shown</p>
      <ul class="dir-grid">${list.map((p) => html`<li key=${p.id}><a class=${"dir-card theme--" + (p.theme || "green")} href=${"#/directory/" + p.id}>
        <span class="dir-card__band" aria-hidden="true"></span>
        <${Avatar} name=${p.full_name} path=${p.avatar_path} size="md" />
        <span class="dir-card__text">
          <strong>${p.full_name}${p.is_me ? html` <span class="xs muted">(you)</span>` : null}</strong>
          <span class="xs muted">${roleLine(p)}${p.class_year ? ` · '${String(p.class_year).slice(2)}` : ""}</span>
          ${p.headline ? html`<span class="small dir-card__headline">${p.headline}</span>` : null}
        </span>
      </a></li>`)}</ul>`}
  </div>`;
}

function ProfilePage({ id }) {
  const { data, error, loading } = useData(() => api.directory(), [id]);
  const p = data && data.find((r) => r.id === id);
  useTitle(p ? p.full_name : "Profile");
  return html`<div>
    <div class="page-head"><div><a class="back-link" href="#/directory"><${Icon} name="back" size=${14} />Directory</a></div>
      ${p && p.is_me ? html`<div class="page-head__actions"><a class="btn btn--ghost btn--sm" href="#/account"><${Icon} name="edit" />Edit your profile</a></div>` : null}</div>
    ${error ? html`<${Banner} tone="bad">This profile didn't load. Refresh to try again.<//>` : null}
    ${loading && !data ? html`<${Loading} />` : data && !p ? html`<${Empty} title="Profile not found" action=${html`<a class="btn btn--ghost" href="#/directory">Back to the directory</a>`}>They may have left the hub.<//>` : p ? html`<div class="profile-solo"><${ProfileCard} p=${p} /></div>` : null}
  </div>`;
}
