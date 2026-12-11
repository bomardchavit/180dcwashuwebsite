// The welcome after someone's first sign-in: a photo, a few details, interests and a banner color, then a
// short tour of the pages their account can use. Each step saves as they go. Finishing or skipping marks the
// welcome done (people.onboarded_at) so it doesn't come back; Account can replay it without changing that.
import { html, useState, useEffect, useRef, useMemo } from "../../vendor/preact-htm.module.js";
import * as api from "../api.js";
import { useApp } from "../state.js";
import { Avatar, toastError } from "../ui.js";
import { Icon } from "../icons.js";
import { ProfileCard, THEMES } from "../profile.js";
import { usePhotoFlow } from "../photo.js";
import { Cropper, PhotoDrop } from "../cropper.js";
import { confetti, burstAt, motionOn } from "../motion.js";
import { Tags } from "./account.js";
import { isAdvisor } from "../domain.js";

const SUGGESTED = ["Consulting", "Strategy", "Healthcare", "Tech", "Finance", "Nonprofits", "Education", "Startups",
  "Sustainability", "Marketing", "Data", "Social impact", "Law", "Design"];
const STEPS = ["hello", "photo", "about", "interests", "tour", "done"];
const STEP_NAME = { hello: "Welcome", photo: "Photo", about: "About you", interests: "Interests", tour: "Your hub", done: "All set" };

const firstName = (n = "") => n.trim().split(/\s+/)[0] || "there";
const stepKey = (id) => "hub.welcome." + id;

function roleIntro(ctx) {
  const t = ctx.me.role_title;
  switch (ctx.me.access) {
    case "admin": return "You're the president, so you can see and change everything here: tasks, projects, turnout, people and accounts.";
    case "exec": return `You're on the exec board${t ? ` as ${t}` : ""}. This is where the board runs the semester: tasks, client projects and GBM turnout.`;
    case "pl": return `You're a project lead${t && t !== "Project Lead" ? ` (${t})` : ""}. Your project, its check-ins and deck, and the semester's tasks all live here.`;
    case "new_member": return "Welcome to your first semester! Your new-member schedule, your GBM attendance and your project team all show up here.";
    case "member": if (isAdvisor(ctx.me)) return `You're a senior advisor, so the Directory lists you with the other advisors.${ctx.me.sees_alumni ? " You can also open the Alumni list there and help keep it up to date." : ""} The semester timeline and everyone in the club are here too.`;
    // falls through
    default: return "This is where you'll find the semester timeline, your GBM attendance, your project team and everyone in the club.";
  }
}

function tourFor(ctx) {
  const out = [];
  out.push({ href: "/", icon: "home", title: "Home", text: ctx.isMember ? (isAdvisor(ctx.me) ? "Your project and what's coming up." : "Your GBM attendance, your project and what's coming up.") : "Your tasks this week, live projects and the latest turnout at a glance." });
  out.push({ href: "/timeline", icon: "calendar", title: "Timeline", text: "Every GBM, deadline and social this semester on one chart." });
  if (ctx.isMember) out.push({ href: "/timeline", icon: "qr", title: "GBM check-in", text: "At each GBM, open the check-in page and enter the code shown on screen." });
  if (ctx.isStaff) out.push({ href: "/tasks", icon: "tasks", title: "Tasks", text: ctx.isExec ? "The board's semester to-do list. Your overdue tasks show as a red count in the menu." : "The board's semester to-do list, so you know what's coming." });
  if (ctx.isStaff) out.push({ href: "/projects", icon: "projects", title: "Projects", text: ctx.isPL ? "Your client project: weekly check-ins, the SOW and the final deck." : "Every client project: stage, check-ins, decks and scores." });
  if (ctx.isExec) out.push({ href: "/turnout", icon: "turnout", title: "Turnout", text: "Take GBM attendance and see who's close to the absence limit." });
  if (ctx.isExec) out.push({ href: "/people", icon: "people", title: "People", text: ctx.isAdmin ? "The roster, hub accounts and sign-in links." : "The roster and who's on which project." });
  out.push({ href: "/directory", icon: "directory", title: "Directory", text: "Everyone in 180 DC. Search by name, role or interest." });
  if (ctx.me.sees_alumni) out.push({ href: "/directory/alumni", icon: "user", title: "Alumni", text: "Past members for networking. Help keep it up to date." });
  out.push({ href: "/account", icon: "edit", title: "Account", text: "Change your profile, photo or password anytime." });
  return out;
}

const blank = (p) => ({
  pronouns: p.pronouns || "", class_year: p.class_year ? String(p.class_year) : "", major: p.major || "", headline: p.headline || "",
  interests: p.interests || [], theme: p.theme || "green",
});
const FIELDS = ["pronouns", "class_year", "major", "headline", "interests", "theme"];

/** replay: opened again from Account (nothing is marked on the server). onExit(path?) leaves the welcome. */
export function Welcome({ replay = false, onExit }) {
  const ctx = useApp();
  const me = ctx.me;
  const [row, setRow] = useState(null);
  const [loadErr, setLoadErr] = useState(null);
  const [step, setStep] = useState(() => {
    if (replay) return 0;
    try { const n = Number(localStorage.getItem(stepKey(me.id))); return Number.isInteger(n) && n > 0 && n < STEPS.length - 1 ? n : 0; } catch { return 0; }
  });
  const [dir, setDir] = useState(1);
  const [f, setF] = useState(null);
  const [saved, setSaved] = useState(null);
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);
  const [photo, setPhoto] = useState(me.avatar_path || null);
  const [people, setPeople] = useState([]);
  const headRef = useRef(null);
  const name = STEPS[step];

  useEffect(() => {
    document.title = "Welcome · 180 DC Hub";
    let live = true;
    api.directory().then((list) => {
      if (!live) return;
      const mine = list.find((r) => r.is_me) || { ...me };
      setRow(mine);
      setF(blank(mine));
      setSaved(blank(mine));
      setPhoto(mine.avatar_path || null);
      setPeople(list.filter((r) => !r.is_me));
    }).catch((e) => { if (live) setLoadErr(e); });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!replay) { try { localStorage.setItem(stepKey(me.id), String(step)); } catch { /* fine */ } }
    const h = headRef.current;
    if (h) h.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [step]);

  // The original and its framing, kept here so "Move and zoom" right after a save uses what was just saved.
  const [pic, setPic] = useState({ src: me.avatar_src_path || null, crop: me.avatar_crop || null });
  const flow = usePhotoFlow({
    kind: "people", id: me.id,
    current: { avatar_path: photo, avatar_src_path: pic.src, avatar_crop: pic.crop },
    persist: (patch) => api.updateMyProfile(patch),
    onDone: (patch) => { setPhoto(patch.avatar_path || null); setPic({ src: patch.avatar_src_path || null, crop: patch.avatar_crop || null }); ctx.refreshMe(); },
  });

  const markDone = async () => {
    if (replay) return;
    try { await api.finishWelcome(); localStorage.removeItem(stepKey(me.id)); } catch (e) { console.error(e); }
  };
  const leave = async (path = "/") => {
    await markDone();
    onExit(path);
  };

  const go = (n) => { setErr(null); setDir(n > step ? 1 : -1); setStep(Math.max(0, Math.min(STEPS.length - 1, n))); };

  // Save whatever changed on this step, then move on.
  const next = async (e) => {
    e && e.preventDefault();
    if (saving) return;
    setErr(null);
    if (f && saved && (name === "about" || name === "interests")) {
      const yr = f.class_year.trim();
      if (yr && !/^20[2-4]\d$/.test(yr)) { setErr("Class year should be a year like 2028."); return; }
      const patch = {};
      for (const k of FIELDS) if (JSON.stringify(f[k]) !== JSON.stringify(saved[k])) patch[k] = k === "class_year" ? yr : f[k];
      if (Object.keys(patch).length) {
        setSaving(true);
        try {
          const r = await api.updateMyProfile(patch);
          if (r) { setRow(r); setSaved(blank(r)); }
        } catch (x) {
          setSaving(false);
          setErr(x.message || "That didn't save. Check your connection and try again.");
          return;
        }
        setSaving(false);
      }
    }
    if (STEPS[step + 1] === "done") {
      await markDone();
      if (motionOn()) setTimeout(() => confetti(), 380);
    }
    go(step + 1);
  };

  const preview = useMemo(() => {
    if (!row || !f) return null;
    return { ...row, ...f, class_year: /^\d{4}$/.test(f.class_year) ? Number(f.class_year) : null, avatar_path: photo, email: null };
  }, [row, f, photo]);

  const first = firstName(me.full_name);
  const total = STEPS.length - 1; // the last screen isn't a step
  const shownStep = Math.min(step, total);

  let body;
  if (loadErr) {
    body = html`<div class="welcome__panel"><h1 ref=${headRef} tabindex="-1">Welcome, ${first}!</h1>
      <p class="welcome__lede">Your profile didn't load, so let's skip the setup for now. You can fill it in from Account anytime.</p>
      <div class="welcome__nav"><button class="btn btn--primary btn--lg" type="button" onClick=${() => leave("/")}>Open the hub</button></div></div>`;
  } else if (!f) {
    body = html`<div class="welcome__panel"><div class="skeleton skeleton--dark"><div class="skeleton__bar" style="width:60%"></div><div class="skeleton__bar"></div></div></div>`;
  } else if (name === "hello") {
    const faces = people.slice(0, 14);
    body = html`<form class="welcome__panel" onSubmit=${next}>
      <p class="welcome__kicker"><${Icon} name="sparkle" size=${16} />${replay ? "The welcome, again" : "First time here"}</p>
      <h1 ref=${headRef} tabindex="-1" class="welcome__title"><span>Welcome to the hub,</span> <span>${first}!</span></h1>
      <p class="welcome__lede">${roleIntro(ctx)}</p>
      ${me.sees_alumni && !ctx.isAdmin ? html`<p class="welcome__lede">You can also see and update the alumni list.</p>` : null}
      <p class="welcome__lede">Let's set up your profile so people in the club know who you are. It takes about a minute.</p>
      ${faces.length ? html`<div class="welcome__faces" aria-label=${`${people.length} ${people.length === 1 ? "other person is" : "other people are"} in the Directory`}>
        ${faces.map((p, i) => html`<span key=${p.id} style=${`--i:${i}`}><${Avatar} name=${p.full_name} path=${p.avatar_path} size="md" dark /></span>`)}
        <span class="welcome__faces-note">${people.length} ${people.length === 1 ? "other person is" : "others are"} in the Directory</span>
      </div>` : null}
      <div class="welcome__nav">
        <span class="welcome__notyou">Not ${first}? <button class="link-btn" type="button" onClick=${() => api.signOut()}>Sign out</button></span>
        <span class="spacer"></span>
        <button class="btn btn--primary btn--lg" type="submit">Let's go<${Icon} name="arrowRight" /></button>
      </div>
    </form>`;
  } else if (name === "photo") {
    body = html`<div class="welcome__panel">
      <p class="welcome__kicker">Step ${shownStep} of ${total - 1}</p>
      <h1 ref=${headRef} tabindex="-1" class="welcome__title">Add a photo</h1>
      <p class="welcome__lede">A face makes the Directory, task lists and project teams much easier to read. Drag it to frame it just right.</p>
      ${flow.session ? html`<div class="welcome__crop">
        <${Cropper} source=${flow.session.source} initial=${flow.session.crop} busy=${flow.busy} saveLabel="Use this photo"
          onCancel=${flow.cancel} onSave=${async (c) => { if (await flow.save(c)) setTimeout(() => burstAt(document.querySelector(".welcome__photo .avatar")), 60); }} />
      </div>` : html`<${PhotoDrop} onFile=${flow.chooseFile} disabled=${flow.loading || flow.busy} label="Choose a profile photo" class="welcome__drop">
        ${(pick) => html`<div class="welcome__photo">
          <button class="welcome__photo-btn" type="button" onClick=${pick} disabled=${flow.loading} aria-label=${photo ? "Choose a different photo" : "Choose a photo"}>
            <${Avatar} name=${me.full_name} path=${photo} size="xl" />
            <span class="welcome__photo-cam" aria-hidden="true"><${Icon} name="camera" size=${20} /></span>
          </button>
          <div class="stack" style="gap:8px">
            <p class="welcome__drop-text">${flow.loading ? "Opening your photo…" : photo ? "Looking good! You can move or zoom it, or pick another." : "Drop a photo here, or choose one from your device."}</p>
            <div class="row">
              <button class="btn btn--light" type="button" onClick=${pick} disabled=${flow.loading}><${Icon} name="upload" />${photo ? "Choose another" : "Choose a photo"}</button>
              ${photo ? html`<button class="btn btn--light" type="button" onClick=${flow.adjust} disabled=${flow.loading}><${Icon} name="crop" />Move and zoom</button>` : null}
            </div>
          </div>
        </div>`}
      <//>`}
      ${flow.session ? null : html`<div class="welcome__nav">
        <button class="btn btn--on-dark" type="button" onClick=${() => go(step - 1)}><${Icon} name="arrowLeft" />Back</button>
        <span class="spacer"></span>
        <button class="btn btn--primary btn--lg" type="button" onClick=${next} disabled=${flow.loading}>${photo ? "Next" : "Skip this step"}<${Icon} name="arrowRight" /></button>
      </div>`}
    </div>`;
  } else if (name === "about") {
    const set = (k) => (e) => setF({ ...f, [k]: e.currentTarget.value });
    body = html`<form class="welcome__panel" onSubmit=${next} novalidate>
      <p class="welcome__kicker">Step ${shownStep} of ${total - 1}</p>
      <h1 ref=${headRef} tabindex="-1" class="welcome__title">A little about you</h1>
      <p class="welcome__lede">All optional. Fill in what you're happy to share.</p>
      <div class="welcome__fields">
        <div class="field-row">
          <div class="field"><label for="wl-year">Class year</label><input class="input" id="wl-year" inputmode="numeric" placeholder="2028" value=${f.class_year} onInput=${set("class_year")} maxlength="4" /></div>
          <div class="field"><label for="wl-pronouns">Pronouns</label><input class="input" id="wl-pronouns" placeholder="she/her" value=${f.pronouns} onInput=${set("pronouns")} maxlength="40" /></div>
        </div>
        <div class="field"><label for="wl-major">Major</label><input class="input" id="wl-major" placeholder="Economics and Computer Science" value=${f.major} onInput=${set("major")} maxlength="120" /></div>
        <div class="field"><label for="wl-headline">One line about you</label><input class="input" id="wl-headline" placeholder="Interested in healthcare strategy and good coffee." value=${f.headline} onInput=${set("headline")} maxlength="120" />
          <span class="hint">${120 - f.headline.length} characters left</span></div>
      </div>
      ${err ? html`<p class="welcome__error" role="alert">${err}</p>` : null}
      <div class="welcome__nav">
        <button class="btn btn--on-dark" type="button" onClick=${() => go(step - 1)}><${Icon} name="arrowLeft" />Back</button>
        <span class="spacer"></span>
        <button class="btn btn--primary btn--lg" type="submit" disabled=${saving}>${saving ? "Saving…" : "Next"}<${Icon} name="arrowRight" /></button>
      </div>
    </form>`;
  } else if (name === "interests") {
    const has = (t) => f.interests.some((v) => v.toLowerCase() === t.toLowerCase());
    const toggle = (t) => {
      if (has(t)) setF({ ...f, interests: f.interests.filter((v) => v.toLowerCase() !== t.toLowerCase()) });
      else if (f.interests.length < 8) setF({ ...f, interests: [...f.interests, t] });
      else setErr("That's the most (8). Remove one to add another.");
    };
    body = html`<form class="welcome__panel" onSubmit=${next} novalidate>
      <p class="welcome__kicker">Step ${shownStep} of ${total - 1}</p>
      <h1 ref=${headRef} tabindex="-1" class="welcome__title">What are you into?</h1>
      <p class="welcome__lede">Pick a few, or add your own. People can search the Directory by these.</p>
      <div class="chip-picks" role="group" aria-label="Suggested interests">
        ${SUGGESTED.map((t, i) => html`<button key=${t} type="button" class="chip-pick" style=${`--i:${i}`} aria-pressed=${String(has(t))} onClick=${() => toggle(t)}>
          ${has(t) ? html`<${Icon} name="check" size=${14} />` : html`<${Icon} name="plus" size=${14} />`}${t}</button>`)}
      </div>
      <div class="welcome__fields">
        <${Tags} id="wl-tags" label="Your interests" value=${f.interests} onChange=${(v) => { setErr(null); setF({ ...f, interests: v }); }} />
        <fieldset class="field swatches"><legend class="label">Banner color</legend>
          <div class="row">${THEMES.map((t) => html`<label key=${t.value} class=${"swatch theme--" + t.value}>
            <input type="radio" name="wl-theme" value=${t.value} aria-label=${t.label} checked=${f.theme === t.value} onChange=${() => setF({ ...f, theme: t.value })} />
            <span class="swatch__chip" aria-hidden="true"></span><span class="swatch__label">${t.label}</span></label>`)}</div>
        </fieldset>
      </div>
      ${err ? html`<p class="welcome__error" role="alert">${err}</p>` : null}
      <div class="welcome__nav">
        <button class="btn btn--on-dark" type="button" onClick=${() => go(step - 1)}><${Icon} name="arrowLeft" />Back</button>
        <span class="spacer"></span>
        <button class="btn btn--primary btn--lg" type="submit" disabled=${saving}>${saving ? "Saving…" : "Next"}<${Icon} name="arrowRight" /></button>
      </div>
    </form>`;
  } else if (name === "tour") {
    const items = tourFor(ctx);
    body = html`<form class="welcome__panel welcome__panel--wide" onSubmit=${next}>
      <p class="welcome__kicker">Step ${shownStep} of ${total - 1}</p>
      <h1 ref=${headRef} tabindex="-1" class="welcome__title">Here's your hub</h1>
      <p class="welcome__lede">What's in the menu for you. You can open any of these once you're done.</p>
      <ul class="tour">
        ${items.map((it, i) => html`<li key=${it.title} class="tour__item" style=${`--i:${i}`}>
          <span class="tour__icon" aria-hidden="true"><${Icon} name=${it.icon} /></span>
          <div><strong>${it.title}</strong><p>${it.text}</p></div>
        </li>`)}
      </ul>
      <div class="welcome__nav">
        <button class="btn btn--on-dark" type="button" onClick=${() => go(step - 1)}><${Icon} name="arrowLeft" />Back</button>
        <span class="spacer"></span>
        <button class="btn btn--primary btn--lg" type="submit">Finish<${Icon} name="check" /></button>
      </div>
    </form>`;
  } else {
    body = html`<div class="welcome__panel welcome__panel--done">
      <h1 ref=${headRef} tabindex="-1" class="welcome__title">You're all set, ${first}!</h1>
      <p class="welcome__lede">This is your profile. Add a bio, hometown or LinkedIn anytime from Account.</p>
      <div class="welcome__nav">
        <button class="btn btn--on-dark" type="button" onClick=${() => onExit("/account")}>Edit my profile</button>
        <span class="spacer"></span>
        <button class="btn btn--primary btn--lg" type="button" data-autofocus onClick=${() => onExit("/")}>Open the hub<${Icon} name="arrowRight" /></button>
      </div>
    </div>`;
  }

  const showCard = preview && name !== "hello" && name !== "tour";
  return html`<div class=${"welcome welcome--" + name}>
    <div class="welcome__bg" aria-hidden="true"><i></i><i></i><i></i></div>
    <header class="welcome__top">
      <span class="logo"><img src="/assets/images/logo-globe.webp" alt="" width="28" height="29" /><span>180 DC <small>Hub</small></span></span>
      ${name !== "done" ? html`<ol class="welcome__steps" aria-label="Progress">
        ${STEPS.slice(0, -1).map((s, i) => html`<li key=${s} class=${i < step ? "is-done" : i === step ? "is-now" : ""} aria-current=${i === step ? "step" : null}>
          <span class="sr-only">${STEP_NAME[s]}${i < step ? " (done)" : ""}</span></li>`)}
      </ol>` : html`<span></span>`}
      ${name !== "done" ? html`<button class="btn btn--on-dark btn--sm" type="button" onClick=${() => leave("/")}>${replay ? "Close" : "Skip for now"}</button>` : html`<span></span>`}
    </header>
    <main class="welcome__main">
      <div class=${"welcome__stepwrap " + (dir > 0 ? "go-fwd" : "go-back")} key=${name}>${body}</div>
      ${showCard ? html`<aside class=${"welcome__card" + (name === "done" ? " is-reveal" : "")} aria-label="Your profile preview">
        <div class="welcome__card-inner tilt"><${ProfileCard} p=${preview} preview=${name !== "done"} /></div>
      </aside>` : null}
    </main>
    <p class="sr-only" aria-live="polite">${name === "done" ? "Welcome finished." : name === "hello" ? "Welcome" : `${STEP_NAME[name]}, step ${step} of ${total - 1}.`}</p>
  </div>`;
}
