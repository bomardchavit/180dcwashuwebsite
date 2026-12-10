// Account: profile summary and password change.
import { html } from "../../vendor/preact-htm.module.js";
import { useApp, useTitle } from "../state.js";
import { PasswordForm } from "./auth.js";
import { ACCESS } from "../domain.js";

export function AccountPage() {
  const ctx = useApp();
  useTitle("Account");
  return html`<div>
    <div class="page-head"><div><h1>Account</h1><p>Signed in as ${ctx.me.email}</p></div></div>
    <div class="grid grid--2">
      <section class="card"><div class="card__head"><h2>You</h2></div><div class="card__body">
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
