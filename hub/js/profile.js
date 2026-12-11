// Profile pieces shared by Account (your own, with a live preview) and the Directory.
import { html } from "../vendor/preact-htm.module.js";
import { Avatar } from "./ui.js";
import { Icon } from "./icons.js";
import { ACCESS, isAdvisor } from "./domain.js";

// Banner colors a person can pick. Values match the database's check on people.theme.
export const THEMES = [
  { value: "green", label: "Sprout" },
  { value: "forest", label: "Canopy" },
  { value: "sky", label: "Sky" },
  { value: "plum", label: "Plum" },
  { value: "sun", label: "Sun" },
  { value: "slate", label: "Slate" },
];

export const LINKEDIN_RE = /^https:\/\/([a-z]{2,3}\.)?linkedin\.com\/[A-Za-z0-9_/%.~-]*$/;
// Accepts "linkedin.com/in/x", "www.linkedin.com/in/x/" or a full https link; returns "" when it isn't LinkedIn.
export function cleanLinkedIn(s = "") {
  let v = s.trim();
  if (!v) return "";
  if (!/^https?:\/\//i.test(v)) v = "https://" + v;
  v = v.replace(/^http:\/\//i, "https://").split(/[?#]/)[0];
  try {
    const u = new URL(v);
    const host = u.hostname.toLowerCase();
    if (!/^([a-z]{2,3}\.)?linkedin\.com$/.test(host)) return "";
    const out = "https://" + host + u.pathname;
    return LINKEDIN_RE.test(out) && out.length <= 200 ? out : "";
  } catch { return ""; }
}

// What sits under a name: their board role (senior advisors also get "Alumni"), or their account type for members.
export function roleLine(p) {
  if (isAdvisor(p) && !/\balumni\b/i.test(p.role_title)) return `${p.role_title} · Alumni`;
  if (p.role_title) return p.role_title;
  return ACCESS[p.access] ? ACCESS[p.access].replace(" (admin)", "") : "";
}

function facts(p) {
  const out = [];
  if (p.major) out.push(p.major);
  if (p.class_year) out.push("Class of " + p.class_year);
  if (p.hometown) out.push("From " + p.hometown);
  return out;
}

// The full profile: banner, photo, name, then the details they chose to share.
export function ProfileCard({ p, preview = false }) {
  const info = facts(p);
  return html`<article class=${"profile theme--" + (p.theme || "green")} aria-label=${preview ? "Preview of your profile" : p.full_name}>
    <div class="profile__banner" aria-hidden="true"></div>
    <div class="profile__body">
      <div class="profile__photo"><${Avatar} name=${p.full_name} path=${p.avatar_path} size="xl" /></div>
      <h2 class="profile__name">${p.full_name}${p.pronouns ? html` <span class="profile__pronouns">(${p.pronouns})</span>` : null}</h2>
      <p class="profile__role">${roleLine(p)}</p>
      ${p.headline ? html`<p class="profile__headline">${p.headline}</p>` : null}
      ${info.length ? html`<ul class="profile__facts">${info.map((t) => html`<li key=${t}>${t}</li>`)}</ul>` : null}
      ${p.bio ? html`<p class="profile__bio">${p.bio}</p>` : null}
      ${p.interests && p.interests.length ? html`<div class="profile__tags" aria-label="Interests">${p.interests.map((t) => html`<span class="tag" key=${t}>${t}</span>`)}</div>` : null}
      ${p.linkedin_url || p.email ? html`<div class="profile__links">
        ${p.linkedin_url ? html`<a class="btn btn--ghost btn--sm" href=${p.linkedin_url} target="_blank" rel="noopener noreferrer"><${Icon} name="external" />LinkedIn</a>` : null}
        ${p.email ? html`<a class="btn btn--ghost btn--sm" href=${"mailto:" + p.email}>${p.email}</a>` : null}
      </div>` : null}
      ${preview && !p.headline && !p.bio && !info.length ? html`<p class="small muted" style="margin-top:10px">Add a headline, your major or a short bio so people know who you are.</p>` : null}
    </div>
  </article>`;
}
