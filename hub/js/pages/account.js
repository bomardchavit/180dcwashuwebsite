// Account: your profile (photo, details, banner color) with a live preview, and password change.
import { html, useState, useEffect, useRef } from "../../vendor/preact-htm.module.js";
import * as api from "../api.js";
import { useApp, useTitle, useData } from "../state.js";
import { Loading, Banner, Seg, useBusy } from "../ui.js";
import { Icon } from "../icons.js";
import { PasswordForm } from "./auth.js";
import { ACCESS } from "../domain.js";
import { ProfileCard, THEMES, cleanLinkedIn, roleLine } from "../profile.js";
import { usePhotoFlow, PhotoControls } from "../photo.js";
import { motionPref, setMotionPref } from "../motion.js";

const FIELDS = ["pronouns", "headline", "major", "class_year", "hometown", "linkedin_url", "bio", "theme", "interests"];
const blank = (p) => ({
  pronouns: p.pronouns || "", headline: p.headline || "", major: p.major || "", class_year: p.class_year ? String(p.class_year) : "",
  hometown: p.hometown || "", linkedin_url: p.linkedin_url || "", bio: p.bio || "", theme: p.theme || "green", interests: p.interests || [],
});

export function AccountPage() {
  const ctx = useApp();
  useTitle("Account");
  const { data, error, loading, setData } = useData(async () => (await api.directory()).find((r) => r.is_me) || null, []);
  return html`<div>
    <div class="page-head"><div><h1>Your profile</h1><p>Signed in as ${ctx.me.email}. Everyone in the hub can see your profile in the Directory${ctx.isMember ? "; only the board sees your email" : ", and members can see your email so they can reach you"}.</p></div></div>
    ${error ? html`<${Banner} tone="bad">Your profile didn't load. Refresh to try again.<//>` : null}
    ${loading && !data ? html`<${Loading} />` : data ? html`<${Editor} me=${data} onSaved=${(row) => setData(row)} />` : null}
    <div class="grid grid--2" style="margin-top:16px">
      <section class="card"><div class="card__head"><h2>Account</h2></div><div class="card__body">
        <dl class="kv">
          <dt>Name</dt><dd>${ctx.me.full_name}</dd>
          <dt>Role</dt><dd>${ctx.me.role_title ? roleLine(ctx.me) : "–"}</dd>
          <dt>Hub access</dt><dd>${ACCESS[ctx.me.access]}</dd>
        </dl>
        <p class="small muted" style="margin-top:14px">To change your name, role or email, ask the president.</p>
      </div></section>
      <section class="card"><div class="card__head"><h2>Change password</h2></div><div class="card__body">
        <${PasswordForm} />
      </div></section>
      <${Preferences} />
    </div>
  </div>`;
}

function Preferences() {
  const ctx = useApp();
  const [motion, setMotion] = useState(motionPref);
  return html`<section class="card"><div class="card__head"><h2>Animations and welcome</h2></div><div class="card__body">
    <p class="small muted" style="margin-bottom:10px">Turn animations off if motion bothers you. If your device is set to reduce motion, they stay off.</p>
    <${Seg} label="Animations" value=${motion} onChange=${(v) => { setMotion(v); setMotionPref(v); }}
      options=${[{ value: "on", label: "Animations on" }, { value: "off", label: "Animations off" }]} />
    <p class="small muted" style="margin:16px 0 10px">Missed something when you first signed in? Go through the welcome steps again.</p>
    <button class="btn btn--ghost btn--sm" type="button" onClick=${ctx.openWelcome}><${Icon} name="sparkle" />Replay the welcome</button>
  </div></section>`;
}

function Editor({ me, onSaved }) {
  const ctx = useApp();
  const [f, setF] = useState(() => blank(me));
  const [saved, setSaved] = useState(() => blank(me));
  const [photo, setPhoto] = useState(me.avatar_path || null);
  const [err, setErr] = useState(null);
  const [busy, run] = useBusy();
  // The original and its framing (only the signed-in profile has them, not the Directory row), kept here
  // so Adjust right after a save uses what was just saved.
  const fromMe = () => ({ src: ctx.me.avatar_src_path || null, crop: ctx.me.avatar_crop || null });
  const [pic, setPic] = useState(fromMe);
  useEffect(() => { const b = blank(me); setF(b); setSaved(b); setPhoto(me.avatar_path || null); setPic(fromMe()); }, [me.id]);
  // The signed-in profile can be out of date (a photo changed on another device): fetch it again, and take
  // its original once it matches the photo shown here.
  useEffect(() => { ctx.refreshMe(); }, []);
  useEffect(() => { if ((ctx.me.avatar_path || null) === photo) setPic(fromMe()); }, [ctx.me.avatar_path, ctx.me.avatar_src_path, ctx.me.avatar_crop]);
  const flow = usePhotoFlow({
    kind: "people", id: me.id,
    current: { avatar_path: photo, avatar_src_path: pic.src, avatar_crop: pic.crop },
    persist: (patch) => api.updateMyProfile(patch),
    onDone: (patch) => { setPhoto(patch.avatar_path || null); setPic({ src: patch.avatar_src_path || null, crop: patch.avatar_crop || null }); ctx.refreshMe(); },
  });

  const set = (k) => (e) => setF({ ...f, [k]: e.currentTarget.value });
  const dirty = FIELDS.some((k) => JSON.stringify(f[k]) !== JSON.stringify(saved[k]));
  const preview = { ...me, ...f, class_year: /^\d{4}$/.test(f.class_year) ? Number(f.class_year) : me.class_year, avatar_path: photo,
    linkedin_url: cleanLinkedIn(f.linkedin_url) || null, email: null };

  // Warn before leaving with unsaved edits.
  useEffect(() => {
    if (!dirty) return;
    const on = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", on);
    return () => window.removeEventListener("beforeunload", on);
  }, [dirty]);

  const save = async (e) => {
    e && e.preventDefault();
    setErr(null);
    const li = f.linkedin_url.trim() ? cleanLinkedIn(f.linkedin_url) : "";
    if (f.linkedin_url.trim() && !li) { setErr("That LinkedIn link doesn't look right. Paste the link to your profile, like linkedin.com/in/your-name."); return; }
    const yr = f.class_year.trim();
    if (yr && !/^20[2-4]\d$/.test(yr)) { setErr("Class year should be a year like 2028."); return; }
    const patch = {};
    for (const k of FIELDS) if (JSON.stringify(f[k]) !== JSON.stringify(saved[k])) patch[k] = k === "linkedin_url" ? li : f[k];
    const row = await run(() => api.updateMyProfile(patch), "Profile saved.");
    if (row && row !== true) {
      const b = blank(row);
      setF(b); setSaved(b); onSaved(row);
      ctx.reloadBoot();
    }
  };

  return html`<div class="profile-edit">
    <section class="card"><div class="card__head"><h2>Edit profile</h2></div><div class="card__body">
      <form id="profile-form" onSubmit=${save} novalidate>
        <${PhotoControls} flow=${flow} name=${me.full_name} path=${photo} />

        <div class="field-row" style="margin-top:18px">
          <div class="field"><label for="pf-pronouns">Pronouns <span class="muted">(optional)</span></label><input class="input" id="pf-pronouns" placeholder="she/her" value=${f.pronouns} onInput=${set("pronouns")} maxlength="40" /></div>
          <div class="field"><label for="pf-year">Class year</label><input class="input" id="pf-year" inputmode="numeric" placeholder="2028" value=${f.class_year} onInput=${set("class_year")} maxlength="4" /></div>
        </div>
        <div class="field"><label for="pf-headline">Headline</label><input class="input" id="pf-headline" placeholder="Econ + CS. Interested in healthcare strategy." value=${f.headline} onInput=${set("headline")} maxlength="120" /></div>
        <div class="field-row" style="margin-top:14px">
          <div class="field"><label for="pf-major">Major</label><input class="input" id="pf-major" placeholder="Economics" value=${f.major} onInput=${set("major")} maxlength="120" /></div>
          <div class="field"><label for="pf-home">Hometown</label><input class="input" id="pf-home" placeholder="Chicago, IL" value=${f.hometown} onInput=${set("hometown")} maxlength="80" /></div>
        </div>
        <div class="field"><label for="pf-li">LinkedIn</label><input class="input" id="pf-li" type="url" inputmode="url" placeholder="linkedin.com/in/your-name" value=${f.linkedin_url} onInput=${set("linkedin_url")} maxlength="200" /></div>
        <div class="field"><label for="pf-bio">About you</label>
          <textarea class="textarea" id="pf-bio" placeholder="What you're working on, what you'd love to help with, a fun fact." value=${f.bio} onInput=${set("bio")} maxlength="600"></textarea>
          <span class="hint" aria-live="polite">${600 - f.bio.length} characters left</span></div>
        <${Tags} value=${f.interests} onChange=${(v) => setF({ ...f, interests: v })} />
        <fieldset class="field swatches"><legend class="label">Banner color</legend>
          <div class="row">${THEMES.map((t) => html`<label key=${t.value} class=${"swatch theme--" + t.value}>
            <input type="radio" name="pf-theme" value=${t.value} aria-label=${t.label} checked=${f.theme === t.value} onChange=${() => setF({ ...f, theme: t.value })} />
            <span class="swatch__chip" aria-hidden="true"></span><span class="swatch__label">${t.label}</span></label>`)}</div>
        </fieldset>
        ${err ? html`<p class="error-text" role="alert" style="margin-top:12px">${err}</p>` : null}
        <div class="form-actions">
          ${dirty ? html`<button class="btn btn--ghost" type="button" onClick=${() => { setF(saved); setErr(null); }}>Undo changes</button>` : null}
          <button class="btn btn--dark" type="submit" disabled=${busy || !dirty}>${busy ? "Saving…" : dirty ? "Save profile" : "Saved"}</button>
        </div>
      </form>
    </div></section>
    <div class="profile-edit__preview">
      <p class="label" style="margin:0 0 8px">How others see you</p>
      <${ProfileCard} p=${preview} preview />
    </div>
  </div>`;
}

// Up to 8 short interests. Enter or comma adds one; Backspace in an empty box removes the last.
export function Tags({ value, onChange, id = "pf-tags", label = "Interests" }) {
  const [draft, setDraft] = useState("");
  const [msg, setMsg] = useState("");
  const add = () => {
    const t = draft.replace(/,/g, " ").replace(/\s+/g, " ").trim().slice(0, 30);
    if (!t) return;
    if (value.some((v) => v.toLowerCase() === t.toLowerCase())) { setDraft(""); return; }
    if (value.length >= 8) { setMsg("That's the most (8). Remove one to add another."); return; }
    onChange([...value, t]);
    setDraft("");
    setMsg("");
  };
  const onKey = (e) => {
    if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); }
    else if (e.key === "Backspace" && !draft && value.length) onChange(value.slice(0, -1));
  };
  return html`<div class="field"><label for=${id}>${label}</label>
    <div class="tags-input">
      ${value.map((t, i) => html`<span class="tag" key=${t}>${t}<button type="button" aria-label=${"Remove " + t} onClick=${() => onChange(value.filter((_, j) => j !== i))}><${Icon} name="x" size=${12} /></button></span>`)}
      <input id=${id} class="tags-input__box" placeholder=${value.length ? "Add another" : "Healthcare, tennis, startups"} value=${draft} maxlength="30"
        onInput=${(e) => setDraft(e.currentTarget.value)} onKeyDown=${onKey} onBlur=${add} />
    </div>
    <span class="hint" aria-live="polite">${msg || "Press Enter after each one. Up to 8."}</span>
  </div>`;
}
