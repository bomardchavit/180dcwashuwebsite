// Sign-in, invite and password screens.
import { html, useState, useEffect } from "../../vendor/preact-htm.module.js";
import { useApp } from "../state.js";
import * as api from "../api.js";
import { Banner, friendlyError, toast } from "../ui.js";
import { isEmail } from "../util.js";

function AuthFrame({ children }) {
  useEffect(() => { document.title = "Hub · 180 DC WashU"; }, []);
  return html`<div class="auth">
    <div class="auth__brand">
      <a class="logo" href="/"><img src="/assets/images/logo-globe.webp" alt="" width="28" height="29" /><span>180 DC <small>WashU</small></span></a>
      <div>
        <h1>The 180 DC Hub</h1>
        <p>The semester timeline, attendance and projects for 180 Degrees Consulting WashU members, project leads and the board.</p>
      </div>
    </div>
    <div class="auth__panel"><div class="auth__card">${children}</div></div>
  </div>`;
}

export function SignIn({ notice, onSignedIn }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (!isEmail(email)) { setError("Enter your WashU email."); return; }
    if (!password) { setError("Enter your password."); return; }
    setBusy(true);
    try {
      const { session } = await api.signInWithPassword(email, password);
      await onSignedIn(session);
    } catch (err) {
      const m = (err.message || "").toLowerCase();
      setError(m.includes("invalid login") ? "That email and password don't match. If you haven't set a password yet, use the sign-in link the president sent you." : friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return html`<${AuthFrame}>
    <h2>Sign in</h2>
    <p class="lede">For 180DC members, project leads and the board.</p>
    ${notice ? html`<div style="margin-bottom:16px"><${Banner} tone="warn">${notice}<//></div>` : null}
    <form onSubmit=${submit} novalidate>
      <div class="field">
        <label for="si-email">WashU email</label>
        <input class="input" id="si-email" type="email" autocomplete="username" inputmode="email" value=${email} onInput=${(e) => setEmail(e.currentTarget.value)} />
      </div>
      <div class="field">
        <label for="si-pw">Password</label>
        <input class="input" id="si-pw" type="password" autocomplete="current-password" value=${password} onInput=${(e) => setPassword(e.currentTarget.value)} />
      </div>
      ${error ? html`<p class="error-text" role="alert" style="margin-top:12px">${error}</p>` : null}
      <div style="margin-top:20px"><button class="btn btn--dark btn--block" type="submit" disabled=${busy}>${busy ? "Signing in…" : "Sign in"}</button></div>
    </form>
    <p class="auth__note">First time, or forgot your password? Ask the president for a sign-in link. Links work once and last 7 days.</p>
  <//>`;
}

export function InviteWelcome({ onContinue }) {
  return html`<${AuthFrame}>
    <h2>Welcome to the 180 DC Hub</h2>
    <p class="lede">You've been invited by the 180DC president. Continue to sign in and set your password.</p>
    <div style="margin-top:20px"><button class="btn btn--dark btn--block" type="button" onClick=${onContinue}>Continue</button></div>
    <p class="auth__note">Your link works once. If you didn't expect it, close this page.</p>
  <//>`;
}

export function Redeeming() {
  return html`<${AuthFrame}>
    <h2>Signing you in…</h2>
    <p class="lede" aria-busy="true">Checking your sign-in link.</p>
  <//>`;
}

export function PasswordForm({ onDone, submitLabel = "Save password" }) {
  const ctx = useApp();
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (pw.length < 10) { setError("Use at least 10 characters."); return; }
    if (pw !== pw2) { setError("The two passwords don't match."); return; }
    setBusy(true);
    try {
      await api.setPassword(pw);
      toast("Password saved.");
      onDone && onDone();
    } catch (err) {
      const m = (err.message || "").toLowerCase();
      const same = err.code === "same_password" || m.includes("same") || m.includes("different from the old");
      setError(m.includes("weak") || m.includes("pwned") ? "Pick a stronger password." : same ? "That's already your password. Pick a new one." : friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  return html`<form onSubmit=${submit} novalidate>
    <input class="sr-only" type="email" autocomplete="username" value=${ctx ? ctx.me.email : ""} readonly tabindex="-1" aria-hidden="true" />
    <div class="field">
      <label for="pw1">New password</label>
      <input class="input" id="pw1" type="password" autocomplete="new-password" value=${pw} onInput=${(e) => setPw(e.currentTarget.value)} aria-describedby="pw1-hint" />
      <span class="hint" id="pw1-hint">At least 10 characters.</span>
    </div>
    <div class="field">
      <label for="pw2">Type it again</label>
      <input class="input" id="pw2" type="password" autocomplete="new-password" value=${pw2} onInput=${(e) => setPw2(e.currentTarget.value)} />
    </div>
    ${error ? html`<p class="error-text" role="alert" style="margin-top:12px">${error}</p>` : null}
    <div style="margin-top:20px"><button class="btn btn--dark btn--block" type="submit" disabled=${busy}>${busy ? "Saving…" : submitLabel}</button></div>
  </form>`;
}

export function SetPassword({ onDone }) {
  return html`<${AuthFrame}>
    <h2>Welcome! Set a password</h2>
    <p class="lede">Your sign-in link only works once, so set a password to sign in next time, on any device.</p>
    <${PasswordForm} onDone=${onDone} submitLabel="Save and open the hub" />
  <//>`;
}

export function NotLinked() {
  return html`<${AuthFrame}>
    <h2>Your account isn't set up yet</h2>
    <p class="lede">You're signed in, but this account doesn't have hub access. Ask the president to check your access and send a new sign-in link.</p>
    <button class="btn btn--ghost btn--block" type="button" onClick=${() => api.signOut()}>Sign out</button>
  <//>`;
}
