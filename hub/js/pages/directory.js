// Directory: everyone with a hub account, their profiles, and (for the people allowed) the alumni list.
import { html, useState, useMemo, useEffect } from "../../vendor/preact-htm.module.js";
import * as api from "../api.js";
import { useApp, useTitle, useData, setQuery } from "../state.js";
import { Empty, Loading, Banner, Seg } from "../ui.js";
import { Icon } from "../icons.js";
import { initials } from "../util.js";
import { useAvatarUrl } from "../avatars.js";
import { onImgLoad } from "../motion.js";
import { ProfileCard, roleLine } from "../profile.js";
import { BOARD_ACCESS, isAdvisor } from "../domain.js";

const RANK = { admin: 0, exec: 1, pl: 2 };
const rank = (p) => RANK[p.access] ?? (isAdvisor(p) ? 3 : 9);
const isMemberOnly = (p) => !BOARD_ACCESS.has(p.access) && !isAdvisor(p);
const THEMES = new Set(["green", "forest", "sky", "plum", "sun", "slate"]);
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
  { value: "advisors", label: "Senior advisors" },
  { value: "members", label: "Members" },
];

function People({ tabs, route }) {
  useTitle("Directory");
  const { data, error, loading } = useData(() => api.directory(), []);
  const q = route.query.get("q") || "";
  const group = route.query.get("show") || "all";
  const tag = (route.query.get("tag") || "").trim().toLowerCase();
  const [text, setText] = useState(q);
  const search = (v) => { setText(v); setQuery({ q: v.trim() || null }); };
  // Keep the box in step when the search changes from outside it (back button, a link, a filter chip).
  useEffect(() => { setText((t) => (t.trim() === q ? t : q)); }, [q]);
  const needle = q.trim().toLowerCase();
  const list = useMemo(() => {
    if (!data) return [];
    return data.filter((p) => {
      if (group === "board" && !BOARD_ACCESS.has(p.access)) return false;
      if (group === "advisors" && !isAdvisor(p)) return false;
      if (group === "members" && !isMemberOnly(p)) return false;
      if (tag && !(p.interests || []).some((t) => t.trim().toLowerCase() === tag)) return false;
      if (!needle) return true;
      return [p.full_name, roleLine(p), p.headline, p.major, p.hometown, ...(p.interests || [])].filter(Boolean).join(" ").toLowerCase().includes(needle);
    }).sort((a, b) => (rank(a) - rank(b)) || a.full_name.localeCompare(b.full_name));
  }, [data, needle, group, tag]);
  // The interests people share most, as one-tap filters.
  const popular = useMemo(() => {
    const count = new Map();
    for (const p of data || []) for (const t of new Set((p.interests || []).map((x) => x.trim()))) {
      const k = t.toLowerCase();
      const hit = count.get(k) || { label: t, n: 0 };
      hit.n++; count.set(k, hit);
    }
    return [...count.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)).slice(0, 10);
  }, [data]);
  const me = data && data.find((p) => p.is_me);
  const meEmpty = me && !me.avatar_path && !me.headline && !me.bio;
  // With no search, "Everyone" splits into the board, the senior advisors and the members.
  const sections = group === "all" && !needle && !tag
    ? [{ key: "board", title: "Board and PLs", people: list.filter((p) => BOARD_ACCESS.has(p.access)) },
       { key: "advisors", title: "Senior advisors", people: list.filter(isAdvisor) },
       { key: "members", title: "Members", people: list.filter(isMemberOnly) }].filter((x) => x.people.length)
    : [{ key: "all", title: null, people: list }];

  return html`<div>
    <div class="page-head"><div><h1>Directory</h1><p>Everyone in 180 DC with a hub account. Open someone to see their profile.</p></div>
      ${tabs ? html`<div class="page-head__actions">${tabs}</div>` : null}</div>
    ${meEmpty ? html`<${Banner} tone="info">Your profile is empty. <a href="#/account">Add a photo and a line about you</a> so people know who you are.<//>` : null}
    <div class="filters" role="search">
      <label class="sr-only" for="dir-q">Search the directory</label>
      <input class="input" id="dir-q" type="search" placeholder="Search names, majors, interests" value=${text}
        onInput=${(e) => search(e.currentTarget.value)} />
      <${Seg} label="Show" value=${group} options=${GROUPS} onChange=${(v) => setQuery({ show: v === "all" ? null : v })} />
    </div>
    ${popular.length ? html`<div class="dir-tags" role="group" aria-label="Filter by interest">
      ${popular.map((t) => {
        const on = tag === t.label.toLowerCase();
        return html`<button type="button" class="dir-tag" key=${t.label} aria-pressed=${on ? "true" : "false"} onClick=${() => setQuery({ tag: on ? null : t.label })}>
          ${t.label}<span aria-hidden="true">${t.n}</span><span class="sr-only">, ${t.n} ${t.n === 1 ? "person" : "people"}</span></button>`;
      })}
    </div>` : null}
    ${error ? html`<${Banner} tone="bad">The directory didn't load. Refresh to try again.<//>` : null}
    ${loading && !data ? html`<${Loading} />` : data && !list.length ? html`<${Empty} title="No one matches" action=${needle || tag ? html`<button type="button" class="btn btn--ghost" onClick=${() => { setText(""); setQuery({ q: null, tag: null }); }}>Clear the filters</button>` : null}>Try a different name or interest.<//>` : html`
      <p class="sr-only" aria-live="polite">${list.length} ${list.length === 1 ? "person" : "people"} shown</p>
      ${sections.map((sec) => html`<section class="dir-section" key=${sec.key} aria-label=${sec.title || "People"}>
        ${sec.title ? html`<h2 class="dir-section__head">${sec.title}<span>${sec.people.length}</span></h2>` : null}
        <ul class="dir-grid">${sec.people.map((p) => html`<li key=${p.id}><${FaceCard} p=${p} /></li>`)}</ul>
      </section>`)}`}
  </div>`;
}

// One person: a big square photo (or their initials on their banner color), then who they are.
function FaceCard({ p }) {
  const url = useAvatarUrl(p.avatar_path || null);
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [url]);
  const photo = url && !broken;
  const theme = THEMES.has(p.theme) ? p.theme : "green";
  const year = p.class_year ? `'${String(p.class_year).slice(2)}` : "";
  return html`<a class=${"dir-card theme--" + theme} href=${"#/directory/" + p.id}>
    <span class=${"face" + (photo ? " face--photo" : "")} aria-hidden="true">
      ${photo
        ? html`<img class="face__img" src=${url} alt="" loading="lazy" decoding="async" onLoad=${onImgLoad} onError=${() => setBroken(true)} />`
        : html`<span class="face__initials">${initials(p.full_name)}</span>`}
      ${p.is_me ? html`<span class="face__you">You</span>` : null}
    </span>
    <span class="dir-card__body">
      <strong class="dir-card__name">${p.full_name}${p.is_me ? html`<span class="sr-only"> (you)</span>` : null}${p.pronouns ? html` <span class="dir-card__pron">${p.pronouns}</span>` : null}</strong>
      <span class="dir-card__role">${[roleLine(p), year].filter(Boolean).join(" · ")}</span>
      ${p.headline ? html`<span class="dir-card__headline">${p.headline}</span>` : null}
    </span>
  </a>`;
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
