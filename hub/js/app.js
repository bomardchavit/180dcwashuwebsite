// 180 DC Hub entry: sign-in flow, app shell and routes.
import { html, render, useEffect, useState, useMemo, useCallback, useErrorBoundary, useRef } from "../vendor/preact-htm.module.js";
import * as api from "./api.js";
import { Ctx, useApp, useRoute, navigate } from "./state.js";
import { Toasts, ConfirmHost, Avatar, Loading, Empty, toastError } from "./ui.js";
import { Icon } from "./icons.js";
import { ACCESS } from "./domain.js";
import { todayISO } from "./util.js";
import { SignIn, SetPassword, NotLinked, Redeeming, InviteWelcome } from "./pages/auth.js";
import { HomePage } from "./pages/home.js";
import { TasksPage } from "./pages/tasks.js";
import { ProjectsPage, ProjectPage } from "./pages/projects.js";
import { TurnoutPage, EventPage } from "./pages/turnout.js";
import { PeoplePage } from "./pages/people.js";
import { TimelinePage } from "./pages/timeline.js";
import { AccountPage } from "./pages/account.js";

// The code leaves the address bar right away; it waits in this tab's session storage until the person
// presses Continue. Using it only on a click means email link scanners that open pages can't use it up.
const INVITE_KEY = "hub.invite";
function takeInviteCode() {
  const m = location.hash.match(/(?:^#|[&?])invite=([A-Za-z0-9_-]+)/);
  if (m) {
    history.replaceState(null, "", location.pathname + "#/");
    try { sessionStorage.setItem(INVITE_KEY, m[1]); } catch { /* still works for this page view */ }
    return m[1];
  }
  try { return sessionStorage.getItem(INVITE_KEY); } catch { return null; }
}
function forgetInviteCode() {
  try { sessionStorage.removeItem(INVITE_KEY); } catch { /* ignore */ }
}
// A sign-in link pasted into a tab that already has the hub open only changes the hash, so start over.
window.addEventListener("hashchange", () => {
  if (/(?:^#|[&?])invite=/.test(location.hash)) location.reload();
});

function App() {
  const [phase, setPhase] = useState("boot");
  const [boot, setBoot] = useState(null);
  const [notice, setNotice] = useState(null);
  const [overdue, setOverdue] = useState(0);
  const [inviteCode, setInviteCode] = useState(null);
  const redeeming = useRef(false);

  const loadProfile = useCallback(async (session) => {
    const me = await api.getMe();
    if (!me) { setPhase("nolink"); return; }
    const data = await api.loadBoot();
    const term = data.terms.find((t) => t.is_current) || data.terms[0] || null;
    setBoot({ me, session, ...data, term });
    setPhase(session.user.user_metadata && session.user.user_metadata.password_set === false ? "setpw" : "ready");
  }, []);

  useEffect(() => {
    let sub = null;
    (async () => {
      try {
        const code = takeInviteCode();
        if (code) {
          setInviteCode(code);
          setPhase("invite");
        } else {
          const session = await api.getSession();
          if (session) await loadProfile(session); else setPhase("signin");
        }
        sub = api.onAuthChange((event) => {
          if (event === "SIGNED_OUT" && !redeeming.current) { setBoot(null); setPhase("signin"); }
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
      refreshCounts,
      overdue,
    };
  }, [boot, overdue, reloadBoot, refreshCounts]);

  const redeem = async () => {
    setPhase("redeem");
    redeeming.current = true;
    try {
      const { session } = await api.redeemInvite(inviteCode);
      forgetInviteCode();
      setInviteCode(null);
      await loadProfile(session);
    } catch (e) {
      forgetInviteCode();
      setInviteCode(null);
      setNotice(e.message || "That link didn't work. Ask the president for a new one.");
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
  if (phase === "boot") body = html`<div class="boot" aria-busy="true"><div class="boot__dot"></div><span class="sr-only">Loading the hub</span></div>`;
  else if (phase === "invite") body = html`<${InviteWelcome} onContinue=${redeem} />`;
  else if (phase === "redeem") body = html`<${Redeeming} />`;
  else if (phase === "signin") body = html`<${SignIn} notice=${notice} onSignedIn=${onSignedIn} />`;
  else if (phase === "nolink") body = html`<${NotLinked} />`;
  else if (phase === "setpw") body = html`<${Ctx.Provider} value=${ctx}><${SetPassword} first onDone=${() => setPhase("ready")} /><//>`;
  else if (phase === "error") body = html`<div class="boot"><${Empty} title="The hub couldn't start">${notice || "Refresh the page to try again."}<//></div>`;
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
  return items;
}

function Shell() {
  const ctx = useApp();
  const route = useRoute();
  const section = "/" + (route.parts[0] || "");
  const items = navFor(ctx);
  const signOut = async () => { await api.signOut(); };

  useEffect(() => { window.scrollTo(0, 0); }, [route.path]);
  useEffect(() => {
    const main = document.getElementById("main");
    if (main) main.focus({ preventScroll: true });
  }, [section]);

  return html`<div class="shell">
    <a class="skip-link" href="#main" onClick=${(e) => { e.preventDefault(); document.getElementById("main").focus(); }}>Skip to content</a>
    <aside class="side" aria-label="Hub navigation">
      <a class="logo" href="#/"><img src="/assets/images/logo-globe.webp" alt="" width="28" height="29" /><span>180 DC <small>Hub</small></span></a>
      <nav class="side__nav">
        ${items.map((it) => html`<a key=${it.href} class="side__link" href=${"#" + it.href} aria-current=${section === it.href ? "page" : null}>
          <${Icon} name=${it.icon} /><span>${it.label}</span>
          ${it.count ? html`<span class="side__count" aria-label=${`${it.count} of your tasks overdue`}>${it.count}</span>` : null}
        </a>`)}
      </nav>
      <div class="side__foot">
        <div class="side__me"><${Avatar} name=${ctx.me.full_name} dark /><div><strong>${ctx.me.full_name}</strong><span>${ctx.me.role_title || ACCESS[ctx.me.access]}</span></div></div>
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
    <nav class="tabs-bottom" style=${`--n:${items.length}`} aria-label="Hub navigation">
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
