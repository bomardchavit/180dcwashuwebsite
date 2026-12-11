// 180 DC Hub entry: sign-in flow, app shell and routes.
import { html, render, useEffect, useState, useMemo, useCallback, useErrorBoundary, useRef } from "../vendor/preact-htm.module.js";
import * as api from "./api.js";
import { Ctx, useApp, useRoute, navigate, parseHash } from "./state.js";
import { Toasts, ConfirmHost, Avatar, Loading, Empty, toastError } from "./ui.js";
import { Icon } from "./icons.js";
import { ACCESS } from "./domain.js";
import { todayISO } from "./util.js";
import { SignIn, SetPassword, NotLinked, Redeeming, InviteWelcome, ResetWelcome } from "./pages/auth.js";
import { HomePage } from "./pages/home.js";
import { TasksPage } from "./pages/tasks.js";
import { ProjectsPage, ProjectPage } from "./pages/projects.js";
import { TurnoutPage, EventPage } from "./pages/turnout.js";
import { PeoplePage } from "./pages/people.js";
import { TimelinePage } from "./pages/timeline.js";
import { AccountPage } from "./pages/account.js";
import { DirectoryPage } from "./pages/directory.js";
import { Welcome } from "./pages/welcome.js";
import { startReveal, pageEnter, installPointerFx, useGlider, motionPref, setMotionPref } from "./motion.js";

setMotionPref(motionPref());
installPointerFx();

// Links from the president (#invite=CODE) and from reset emails (#reset=TOKEN) leave the address bar right
// away and wait in this tab's session storage until the person presses Continue. Using them only on a click
// means email link scanners that open pages can't use them up.
const LINK_KEY = "hub.link";
const LINK_RE = /(?:^#|[&?])(invite|reset)=([A-Za-z0-9_-]+)/;
// Where the person is now, with the query (#/tasks?who=me), so the welcome can bring them back to it.
function here() {
  const { path, query } = parseHash();
  const qs = query.toString();
  return path + (qs ? "?" + qs : "");
}

function clearHash() {
  history.replaceState(null, "", location.pathname + "#/");
}
function takeLink() {
  const h = location.hash;
  const m = h.match(LINK_RE);
  if (m) {
    clearHash();
    const link = { kind: m[1], code: m[2] };
    try { sessionStorage.setItem(LINK_KEY, JSON.stringify(link)); } catch { /* still works for this page view */ }
    return link;
  }
  if (!h.startsWith("#/")) {
    // Supabase's default recovery email lands with the session (or an error) in the address bar.
    const q = new URLSearchParams(h.replace(/^#/, ""));
    if (q.get("type") === "recovery" && q.get("access_token") && q.get("refresh_token")) {
      clearHash();
      return { kind: "tokens", access_token: q.get("access_token"), refresh_token: q.get("refresh_token") };
    }
    if (q.has("error_code") || q.has("error")) {
      clearHash();
      return { kind: "error" };
    }
  }
  try {
    const saved = JSON.parse(sessionStorage.getItem(LINK_KEY) || "null");
    if (saved && (saved.kind === "invite" || saved.kind === "reset") && typeof saved.code === "string") return saved;
  } catch { /* ignore */ }
  return null;
}
function forgetLink() {
  try { sessionStorage.removeItem(LINK_KEY); } catch { /* ignore */ }
}
// A link pasted into a tab that already has the hub open only changes the hash, so start over.
window.addEventListener("hashchange", () => {
  if (LINK_RE.test(location.hash) || /(?:^#|&)type=recovery(?:&|$)/.test(location.hash)) location.reload();
});

const EXPIRED_RESET = "That link has expired or was already used. Request a new one below.";

function App() {
  const [phase, setPhase] = useState("boot");
  const [boot, setBoot] = useState(null);
  const [notice, setNotice] = useState(null);
  const [overdue, setOverdue] = useState(0);
  const [link, setLink] = useState(null);
  const [pwMode, setPwMode] = useState("first");
  const [welcome, setWelcome] = useState(null); // null, or { replay, landing }
  const redeeming = useRef(false);
  // First sign-in (or any sign-in until they finish or skip it): the welcome steps. Older databases don't
  // send "onboarded", which counts as done.
  const needsWelcome = (me) => me && me.onboarded === false;

  // newPassword: they came from a reset email, so they choose a new password before the hub opens.
  const loadProfile = useCallback(async (session, { newPassword = false } = {}) => {
    const me = await api.getMe();
    if (!me) { setPhase("nolink"); return; }
    const data = await api.loadBoot();
    const term = data.terms.find((t) => t.is_current) || data.terms[0] || null;
    setBoot({ me, session, ...data, term });
    const firstTime = session.user.user_metadata && session.user.user_metadata.password_set === false;
    setPwMode(firstTime ? "first" : "reset");
    if (!(firstTime || newPassword) && needsWelcome(me)) setWelcome({ replay: false, landing: here() });
    setPhase(firstTime || newPassword ? "setpw" : "ready");
  }, []);

  useEffect(() => {
    let sub = null;
    (async () => {
      try {
        const found = takeLink();
        if (found && (found.kind === "invite" || found.kind === "reset")) {
          setLink(found);
          setPhase(found.kind);
        } else if (found && found.kind === "tokens") {
          // Kept in memory only, and used only when the person presses Continue.
          setLink(found);
          setPhase("reset");
        } else if (found && found.kind === "error") {
          setNotice(EXPIRED_RESET);
          setPhase("signin");
        } else {
          const session = await api.getSession();
          if (session) await loadProfile(session); else setPhase("signin");
        }
        sub = api.onAuthChange((event) => {
          if (event === "SIGNED_OUT" && !redeeming.current) { setBoot(null); setWelcome(null); setPhase("signin"); }
        });
      } catch (e) {
        console.error(e);
        setNotice(e.message);
        setPhase("error");
      }
    })();
    return () => sub && sub.unsubscribe();
  }, []);

  const refreshCounts = useCallback(async () => {
    if (!boot || !boot.term || !["admin", "exec", "pl"].includes(boot.me.access)) return;
    try {
      const tasks = await api.listTasks(boot.term.id);
      const today = todayISO();
      setOverdue(tasks.filter((t) => t.status !== "done" && t.due_on && t.due_on < today && (t.owner_id === boot.me.id || (t.co_owner_ids || []).includes(boot.me.id))).length);
    } catch { /* the badge is optional */ }
  }, [boot]);
  useEffect(() => { if (phase === "ready") refreshCounts(); }, [phase, refreshCounts]);

  // After a profile photo changes, so the sidebar and every avatar of you update.
  const refreshMe = useCallback(async () => {
    try {
      const [me, data] = await Promise.all([api.getMe(), api.loadBoot()]);
      setBoot((b) => ({ ...b, ...data, me: me || b.me, term: data.terms.find((t) => t.is_current) || data.terms[0] || null }));
    } catch (e) { toastError(e); }
  }, []);

  const reloadBoot = useCallback(async () => {
    try {
      const data = await api.loadBoot();
      setBoot((b) => ({ ...b, ...data, term: data.terms.find((t) => t.is_current) || data.terms[0] || null }));
    } catch (e) { toastError(e); }
  }, []);

  const ctx = useMemo(() => {
    if (!boot) return null;
    const peopleById = Object.fromEntries(boot.people.map((p) => [p.id, p]));
    const access = boot.me.access;
    return {
      ...boot,
      peopleById,
      isExec: access === "admin" || access === "exec",
      isAdmin: access === "admin",
      isPL: access === "pl",
      isStaff: access === "admin" || access === "exec" || access === "pl",
      isMember: access === "member" || access === "new_member",
      isNewMember: access === "new_member",
      reloadBoot,
      refreshMe,
      refreshCounts,
      overdue,
      openWelcome: () => setWelcome({ replay: true, landing: here() }),
    };
  }, [boot, overdue, reloadBoot, refreshMe, refreshCounts]);

  const exitWelcome = (path) => {
    const w = welcome;
    setWelcome(null);
    refreshMe();
    const back = w && w.landing ? w.landing : "/";
    navigate(path && path !== "/" ? path : back, { replace: true });
  };

  const redeem = async () => {
    const isReset = link.kind === "reset" || link.kind === "tokens";
    setPhase("redeem");
    redeeming.current = true;
    try {
      const { session } = link.kind === "tokens" ? await api.useRecoveryTokens(link.access_token, link.refresh_token)
        : isReset ? await api.redeemReset(link.code) : await api.redeemInvite(link.code);
      forgetLink();
      setLink(null);
      await loadProfile(session, { newPassword: isReset });
    } catch (e) {
      forgetLink();
      setLink(null);
      setNotice(isReset ? EXPIRED_RESET : (e.message || "That link didn't work. Ask the president for a new one."));
      setPhase("signin");
    } finally {
      redeeming.current = false;
    }
  };

  const onSignedIn = async (session) => {
    setNotice(null);
    setPhase("boot");
    try { await loadProfile(session); } catch (e) { toastError(e); setPhase("signin"); }
  };

  let body;
  if (phase === "boot") body = html`<div class="boot" aria-busy="true"><div class="boot__logo"><img src="/assets/images/logo-globe.webp" alt="" width="44" height="46" /></div><span class="sr-only">Loading the hub</span></div>`;
  else if (phase === "invite") body = html`<${InviteWelcome} onContinue=${redeem} />`;
  else if (phase === "reset") body = html`<${ResetWelcome} onContinue=${redeem} />`;
  else if (phase === "redeem") body = html`<${Redeeming} />`;
  else if (phase === "signin") body = html`<${SignIn} notice=${notice} onSignedIn=${onSignedIn} />`;
  else if (phase === "nolink") body = html`<${NotLinked} />`;
  else if (phase === "setpw") body = html`<${Ctx.Provider} value=${ctx}><${SetPassword} reset=${pwMode === "reset"} onDone=${() => {
    if (needsWelcome(boot && boot.me)) setWelcome({ replay: false, landing: "/" });
    setPhase("ready");
  }} /><//>`;
  else if (phase === "error") body = html`<div class="boot"><${Empty} title="The hub couldn't start">${notice || "Refresh the page to try again."}<//></div>`;
  else if (welcome) body = html`<${Ctx.Provider} value=${ctx}><${Welcome} replay=${welcome.replay} onExit=${exitWelcome} /><//>`;
  else body = html`<${Ctx.Provider} value=${ctx}><${Shell} /><//>`;

  return html`${body}<${Toasts} /><${ConfirmHost} />`;
}

function navFor(ctx) {
  const items = [
    { href: "/", label: "Home", icon: "home" },
    { href: "/timeline", label: "Timeline", icon: "calendar" },
  ];
  if (ctx.isStaff) {
    items.push({ href: "/tasks", label: "Tasks", icon: "tasks", count: ctx.overdue });
    items.push({ href: "/projects", label: "Projects", icon: "projects" });
  }
  if (ctx.isExec) {
    items.push({ href: "/turnout", label: "Turnout", icon: "turnout" });
    items.push({ href: "/people", label: "People", icon: "people" });
  }
  items.push({ href: "/directory", label: "Directory", icon: "directory" });
  return items;
}

function Shell() {
  const ctx = useApp();
  const route = useRoute();
  const section = "/" + (route.parts[0] || "");
  const items = navFor(ctx);
  const signOut = async () => { await api.signOut(); };

  const [navBox, glide] = useGlider('.side__link[aria-current="page"]', [section, items.length]);
  const [tabBox, tabGlide] = useGlider('a[aria-current="page"]', [section, items.length], "x");

  useEffect(() => { window.scrollTo(0, 0); }, [route.path]);
  useEffect(() => {
    const main = document.getElementById("main");
    if (main) main.focus({ preventScroll: true });
  }, [section]);
  useEffect(() => { startReveal(document.getElementById("main")); }, []);
  useEffect(() => { pageEnter(document.getElementById("main")); }, [route.path]);

  return html`<div class="shell">
    <a class="skip-link" href="#main" onClick=${(e) => { e.preventDefault(); document.getElementById("main").focus(); }}>Skip to content</a>
    <aside class="side" aria-label="Hub navigation">
      <a class="logo" href="#/"><img src="/assets/images/logo-globe.webp" alt="" width="28" height="29" /><span>180 DC <small>Hub</small></span></a>
      <nav class="side__nav" ref=${navBox}>
        <span class="side__glider" aria-hidden="true" style=${glide}></span>
        ${items.map((it) => html`<a key=${it.href} class="side__link" href=${"#" + it.href} aria-current=${section === it.href ? "page" : null}>
          <${Icon} name=${it.icon} /><span>${it.label}</span>
          ${it.count ? html`<span class="side__count" aria-label=${`${it.count} of your tasks overdue`}>${it.count}</span>` : null}
        </a>`)}
      </nav>
      <div class="side__foot">
        <div class="side__me"><${Avatar} name=${ctx.me.full_name} path=${ctx.me.avatar_path} dark /><div><strong>${ctx.me.full_name}</strong><span>${ctx.me.role_title || ACCESS[ctx.me.access]}</span></div></div>
        <div class="side__actions">
          <a href="#/account">Account</a>
          <button type="button" onClick=${signOut}>Sign out</button>
          <a href="/" target="_blank" rel="noopener">Public site</a>
        </div>
      </div>
    </aside>
    <header class="topbar">
      <a class="logo" href="#/"><span>180 DC <small>Hub</small></span></a>
      <div class="row"><button type="button" onClick=${() => navigate("/account")}>Account</button><button type="button" onClick=${signOut}>Sign out</button></div>
    </header>
    <main class="main" id="main" tabindex="-1">
      <${Boundary} resetKey=${route.path}><${Routes} route=${route} /><//>
    </main>
    <nav class="tabs-bottom" style=${`--n:${items.length}`} aria-label="Hub navigation" ref=${tabBox}>
      <span class="tabs-bottom__glider" aria-hidden="true" style=${tabGlide}></span>
      ${items.map((it) => html`<a key=${it.href} href=${"#" + it.href} aria-current=${section === it.href ? "page" : null}><${Icon} name=${it.icon} /><span>${it.label}${it.count ? ` (${it.count})` : ""}</span></a>`)}
    </nav>
  </div>`;
}

// One page failing shows a message instead of blanking the whole hub; moving to another page clears it.
function Boundary({ resetKey, children }) {
  const [error, reset] = useErrorBoundary((e) => console.error(e));
  useEffect(() => { if (error) reset(); }, [resetKey]);
  if (error) {
    return html`<${Empty} title="This page hit a problem" action=${html`<button class="btn btn--ghost" type="button" onClick=${() => location.reload()}>Reload</button>`}>
      Reload to try again. If it keeps happening, tell the president which page and what you clicked.<//>`;
  }
  return children;
}

function Routes({ route }) {
  const ctx = useApp();
  const [a, b, c] = route.parts;
  if (!a) return html`<${HomePage} />`;
  if (a === "timeline") return html`<${TimelinePage} route=${route} />`;
  if (a === "account") return html`<${AccountPage} />`;
  if (a === "directory") return html`<${DirectoryPage} route=${route} />`;
  if (a === "alumni") { navigate("/directory/alumni", { replace: true }); return null; }
  const boardOnly = ["tasks", "projects"].includes(a) ? !ctx.isStaff : ["turnout", "people"].includes(a) ? !ctx.isExec : false;
  if (boardOnly) {
    document.title = "For the board · 180 DC Hub";
    return html`<${Empty} title="This page is for the board" action=${html`<a class="btn btn--ghost" href="#/timeline">Open the timeline</a>`}>
      ${ctx.isStaff ? "Turnout and the roster are open to the exec board." : "Your timeline, attendance and project are on Home and Timeline."}<//>`;
  }
  if (a === "tasks") return html`<${TasksPage} route=${route} />`;
  if (a === "projects" && b) return html`<${ProjectPage} id=${b} />`;
  if (a === "projects") return html`<${ProjectsPage} route=${route} />`;
  if (a === "turnout" && b === "event" && c) return html`<${EventPage} id=${c} />`;
  if (a === "turnout") return html`<${TurnoutPage} route=${route} />`;
  if (a === "people") return html`<${PeoplePage} route=${route} />`;
  return html`<${Empty} title="Page not found" action=${html`<a class="btn btn--ghost" href="#/">Go home</a>`}>That link doesn't match a page in the hub.<//>`;
}

render(html`<${App} />`, document.getElementById("app"));
