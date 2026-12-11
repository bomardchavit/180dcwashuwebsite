// Account: your profile (photo, details, banner color) with a live preview, and password change.
import { html, useState, useEffect, useRef } from "../../vendor/preact-htm.module.js";
import * as api from "../api.js";
import { useApp, useTitle, useData } from "../state.js";
import { Avatar, Loading, Banner, toast, toastError, confirmDialog, useBusy } from "../ui.js";
import { Icon } from "../icons.js";
import { PasswordForm } from "./auth.js";
import { ACCESS } from "../domain.js";
import { squareImage, forgetAvatar } from "../avatars.js";
import { ProfileCard, THEMES, cleanLinkedIn } from "../profile.js";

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
          <dt>Role</dt><dd>${ctx.me.role_title || "–"}</dd>
          <dt>Hub access</dt><dd>${ACCESS[ctx.me.access]}</dd>
        </dl>
        <p class="small muted" style="margin-top:14px">To change your name, role or email, ask the president.</p>
      </div></section>
      <section class="card"><div class="card__head"><h2>Change password</h2></div><div class="card__body">
        <${PasswordForm} />
      </div></section>
    </div>
  </div>`;
}

function Editor({ me, onSaved }) {
  const ctx = useApp();
  const [f, setF] = useState(() => blank(me));
  const [saved, setSaved] = useState(() => blank(me));
  const [photo, setPhoto] = useState(me.avatar_path || null);
  const [err, setErr] = useState(null);
  const [busy, run] = useBusy();
  const [photoBusy, setPhotoBusy] = useState(false);
  const fileRef = useRef(null);
  useEffect(() => { const b = blank(me); setF(b); setSaved(b); setPhoto(me.avatar_path || null); }, [me.id]);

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

  const pickPhoto = async (e) => {
    const file = e.currentTarget.files && e.currentTarget.files[0];
    e.currentTarget.value = "";
    if (!file) return;
    setPhotoBusy(true);
    const old = photo;
    try {
      const blob = await squareImage(file);
      const path = await api.uploadAvatar("people", me.id, blob);
      await api.updateMyProfile({ avatar_path: path });
      setPhoto(path);
      if (old) { forgetAvatar(old); api.removeAvatarFile(old).catch(() => {}); }
      await ctx.refreshMe();
      toast("Photo updated.");
    } catch (x) { toastError(x, "Your photo didn't upload. Try a JPG or PNG under 15 MB."); }
    setPhotoBusy(false);
  };
  const removePhoto = async () => {
    if (!(await confirmDialog({ title: "Remove your photo?", body: "Your initials show instead.", confirmLabel: "Remove" }))) return;
    setPhotoBusy(true);
    const old = photo;
    try {
      await api.updateMyProfile({ avatar_path: "" });
      setPhoto(null);
      forgetAvatar(old);
      api.removeAvatarFile(old).catch(() => {});
      await ctx.refreshMe();
      toast("Photo removed.");
    } catch (x) { toastError(x); }
    setPhotoBusy(false);
  };

  return html`<div class="profile-edit">
    <section class="card"><div class="card__head"><h2>Edit profile</h2></div><div class="card__body">
      <form id="profile-form" onSubmit=${save} novalidate>
        <div class="photo-pick">
          <${Avatar} name=${me.full_name} path=${photo} size="lg" />
          <div class="stack" style="gap:6px">
            <div class="row">
              <button class="btn btn--ghost btn--sm" type="button" disabled=${photoBusy} onClick=${() => fileRef.current && fileRef.current.click()}><${Icon} name="upload" />${photoBusy ? "Working…" : photo ? "Change photo" : "Add a photo"}</button>
              ${photo ? html`<button class="btn btn--quiet btn--sm" type="button" disabled=${photoBusy} onClick=${removePhoto}>Remove</button>` : null}
            </div>
            <span class="xs muted">We crop it to a square around the center. JPG, PNG or WebP.</span>
          </div>
          <input ref=${fileRef} class="sr-only" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Choose a profile photo" tabindex="-1" onChange=${pickPhoto} />
        </div>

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
function Tags({ value, onChange }) {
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
  return html`<div class="field"><label for="pf-tags">Interests</label>
    <div class="tags-input">
      ${value.map((t, i) => html`<span class="tag" key=${t}>${t}<button type="button" aria-label=${"Remove " + t} onClick=${() => onChange(value.filter((_, j) => j !== i))}><${Icon} name="x" size=${12} /></button></span>`)}
      <input id="pf-tags" class="tags-input__box" placeholder=${value.length ? "Add another" : "Healthcare, tennis, startups"} value=${draft} maxlength="30"
        onInput=${(e) => setDraft(e.currentTarget.value)} onKeyDown=${onKey} onBlur=${add} />
    </div>
    <span class="hint" aria-live="polite">${msg || "Press Enter after each one. Up to 8."}</span>
  </div>`;
}
