// Access-rule tests for the Exec Hub, run against the LOCAL Supabase stack only.
// Usage (from the repo root, with the local stack running and functions served):
//   set -a; eval "$(npx supabase@2 status -o env)"; set +a; node tests/hub_rls.test.mjs
// It creates throwaway users and rows, checks who can see and change what, and cleans up.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";

const URL_ = process.env.API_URL;
const ANON = process.env.PUBLISHABLE_KEY || process.env.ANON_KEY;
const SERVICE = process.env.SERVICE_ROLE_KEY;
if (!URL_ || !ANON || !SERVICE) throw new Error("Run with the local stack's env: eval \"$(npx supabase@2 status -o env)\"");
if (!/127\.0\.0\.1|localhost/.test(URL_)) throw new Error("These tests only run against the local stack.");

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(URL_, SERVICE, opts);
const anon = createClient(URL_, ANON, opts);
const tag = "t" + randomBytes(3).toString("hex");
const PW = "test-password-" + tag;

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log("  ok  " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + (e && e.message ? e.message.split("\n")[0] : e)); }
}
const ok = (r) => { if (r.error) throw new Error(r.error.message); return r.data; };
const denied = (r) => assert.ok(r.error, "expected an error but the call succeeded");
const sha = (s) => createHash("sha256").update(s).digest("hex");
// The invites table isn't exposed through the API at all, so tests read it with psql in the local container.
const sql = (q) => execFileSync("docker", ["exec", "-i", "supabase_db_180dc-washu-hub", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim();

// ---------- Setup ----------
const term = ok(await admin.from("terms").select("id").eq("is_current", true).single()).id;
async function makeUser(label, access, { active = true, link = true } = {}) {
  const email = `${label}.${tag}@hub.test`;
  const user = ok(await admin.auth.admin.createUser({ email, password: PW, email_confirm: true })).user;
  let person = null;
  if (link) {
    person = ok(await admin.from("people").insert({ full_name: `${label} ${tag}`, email, access, active, auth_user_id: user.id }).select().single());
  }
  const client = createClient(URL_, ANON, opts);
  ok(await client.auth.signInWithPassword({ email, password: PW }));
  return { email, user, person, client };
}
const A = await makeUser("admin", "admin");
const E = await makeUser("exec", "exec");
const P = await makeUser("pl", "pl");
const P2 = await makeUser("pl2", "pl");
const S = await makeUser("stranger", null, { link: false });
const X = await makeUser("former", "exec", { active: false });

const members = ok(await admin.from("members").insert([
  { full_name: `Ada ${tag}`, email: `ada.${tag}@hub.test` },
  { full_name: `Ben ${tag}`, email: `ben.${tag}@hub.test` },
  { full_name: `Cy ${tag}`, email: `cy.${tag}@hub.test` },
  { full_name: `Dee ${tag}`, email: `dee.${tag}@hub.test` },
]).select());
const projOwn = ok(await admin.from("projects").insert({ term_id: term, client_name: `Own ${tag}`, pl_id: P.person.id, stage: "active" }).select().single());
const projOther = ok(await admin.from("projects").insert({ term_id: term, client_name: `Other ${tag}`, pl_id: P2.person.id, stage: "active" }).select().single());
ok(await admin.from("project_members").insert([{ project_id: projOwn.id, member_id: members[0].id }, { project_id: projOther.id, member_id: members[1].id }]));
const event = ok(await admin.from("events").insert({ term_id: term, title: `GBM ${tag}`, starts_at: new Date().toISOString(), counts: true }).select().single());

console.log(`Exec Hub access tests (${tag})`);

// ---------- Anonymous visitors ----------
for (const t of ["people", "members", "tasks", "projects", "project_checkins", "events", "attendance", "settings", "terms", "project_scores"]) {
  await test(`anon cannot read ${t}`, async () => {
    const r = await anon.from(t).select("*").limit(1);
    assert.ok(r.error || r.data.length === 0, "anon saw rows");
  });
}
await test("anon cannot insert a task", async () => denied(await anon.from("tasks").insert({ term_id: term, title: "x" })));
await test("anon cannot call hub_me", async () => {
  const r = await anon.rpc("hub_me");
  assert.ok(r.error || r.data === null);
});
await test("anon can call hub_ping", async () => assert.equal(ok(await anon.rpc("hub_ping")), "ok"));
await test("anon cannot read the views", async () => {
  for (const v of ["event_turnout", "member_attendance"]) {
    const r = await anon.from(v).select("*").limit(1);
    assert.ok(r.error || r.data.length === 0, v);
  }
});

// ---------- Signed in, but not a hub person / inactive ----------
for (const [who, u] of [["stranger", S], ["inactive exec", X]]) {
  await test(`${who} sees no people, tasks or projects`, async () => {
    for (const t of ["people", "tasks", "projects", "members"]) assert.equal(ok(await u.client.from(t).select("id")).length, 0, t);
  });
  await test(`${who} cannot add a task`, async () => denied(await u.client.from("tasks").insert({ term_id: term, title: "x" })));
  await test(`${who} gets no profile`, async () => assert.equal(ok(await u.client.rpc("hub_me")), null));
}

// ---------- Project lead ----------
await test("PL can read tasks and only the projects they lead", async () => {
  const ids = ok(await P.client.from("projects").select("id")).map((r) => r.id);
  assert.ok(ids.includes(projOwn.id), "sees their own project");
  assert.ok(!ids.includes(projOther.id), "doesn't see another project");
  ok(await P.client.from("tasks").select("id").limit(1));
});
await test("PL cannot add or change tasks", async () => {
  denied(await P.client.from("tasks").insert({ term_id: term, title: "x" }));
  const any = ok(await admin.from("tasks").select("id, title").limit(1).single());
  const r = await P.client.from("tasks").update({ title: "hacked" }).eq("id", any.id).select();
  assert.ok(r.error || r.data.length === 0);
  assert.equal(ok(await admin.from("tasks").select("title").eq("id", any.id).single()).title, any.title);
});
await test("PL cannot read members, events or attendance", async () => {
  for (const t of ["members", "events", "attendance"]) assert.equal(ok(await P.client.from(t).select("*")).length, 0, t);
});
await test("PL cannot update a project row directly (stage, legacy)", async () => {
  const r = await P.client.from("projects").update({ stage: "closed", legacy: true }).eq("id", projOwn.id).select();
  assert.ok(r.error || r.data.length === 0);
  const row = ok(await admin.from("projects").select("stage, legacy").eq("id", projOwn.id).single());
  assert.deepEqual(row, { stage: "active", legacy: false });
});
await test("PL can set SOW and deck link on their own project", async () => {
  ok(await P.client.rpc("pl_update_project", { p_project: projOwn.id, p_sow_status: "signed", p_deck_url: "https://example.com/deck" }));
  const row = ok(await admin.from("projects").select("sow_status, deck_url").eq("id", projOwn.id).single());
  assert.deepEqual(row, { sow_status: "signed", deck_url: "https://example.com/deck" });
});
await test("PL cannot update someone else's project", async () => denied(await P.client.rpc("pl_update_project", { p_project: projOther.id, p_sow_status: "signed" })));
await test("deck and SOW links must be https", async () => {
  denied(await P.client.rpc("pl_update_project", { p_project: projOwn.id, p_deck_url: "javascript:alert(1)" }));
  denied(await E.client.from("tasks").insert({ term_id: term, title: "x", link_url: "javascript:alert(1)" }));
});
await test("PL can post a check-in on their own project only", async () => {
  const c = ok(await P.client.from("project_checkins").insert({ project_id: projOwn.id, health: "green", body: "ok" }).select().single());
  assert.equal(c.author_id, P.person.id);
  denied(await P.client.from("project_checkins").insert({ project_id: projOther.id, health: "green", body: "x" }));
});
await test("PL cannot forge the check-in author", async () => {
  const c = ok(await P.client.from("project_checkins").insert({ project_id: projOwn.id, health: "yellow", body: "x", author_id: E.person.id }).select().single());
  assert.equal(c.author_id, P.person.id);
});
await test("PL can't read another project's check-ins", async () => {
  ok(await admin.from("project_checkins").insert({ project_id: projOther.id, health: "red", body: "private", author_id: E.person.id }));
  assert.equal(ok(await P.client.from("project_checkins").select("id").eq("project_id", projOther.id)).length, 0);
  assert.ok(ok(await E.client.from("project_checkins").select("id").eq("project_id", projOther.id)).length >= 1);
});
await test("PL sees only their own team", async () => {
  const own = ok(await P.client.rpc("project_team", { p_project: projOwn.id }));
  assert.equal(own.length, 1);
  assert.equal(own[0].full_name, members[0].full_name);
  assert.equal(ok(await P.client.rpc("project_team", { p_project: projOther.id })).length, 0);
});
await test("PL cannot score projects", async () => {
  const crit = ok(await admin.from("rubric_criteria").select("id").limit(1).single());
  denied(await P.client.from("project_scores").insert({ project_id: projOwn.id, criterion_id: crit.id, score: 5 }));
});
await test("PL can upload a deck to their own project folder only", async () => {
  const file = new Blob(["%PDF-1.4 test"], { type: "application/pdf" });
  ok(await P.client.storage.from("decks").upload(`${projOwn.id}/${tag}.pdf`, file, { contentType: "application/pdf" }));
  denied(await P.client.storage.from("decks").upload(`${projOther.id}/${tag}.pdf`, file, { contentType: "application/pdf" }));
  denied(await P.client.storage.from("decks").upload(`loose-${tag}.pdf`, file, { contentType: "application/pdf" }));
});
await test("deck files are private and only open for the project's people", async () => {
  denied(await anon.storage.from("decks").createSignedUrl(`${projOwn.id}/${tag}.pdf`, 60));
  denied(await P2.client.storage.from("decks").createSignedUrl(`${projOwn.id}/${tag}.pdf`, 60));
  ok(await E.client.storage.from("decks").createSignedUrl(`${projOwn.id}/${tag}.pdf`, 60));
});
await test("deck uploads reject other file types", async () => {
  denied(await E.client.storage.from("decks").upload(`${projOwn.id}/${tag}.html`, new Blob(["<script>"], { type: "text/html" }), { contentType: "text/html" }));
});

// ---------- Exec ----------
await test("exec can add, edit and delete a task", async () => {
  const t = ok(await E.client.from("tasks").insert({ term_id: term, title: `Task ${tag}`, owner_id: E.person.id }).select().single());
  assert.equal(t.created_by, E.person.id);
  const done = ok(await E.client.from("tasks").update({ status: "done" }).eq("id", t.id).select().single());
  assert.ok(done.completed_at, "completed_at set");
  ok(await E.client.from("tasks").delete().eq("id", t.id));
});
await test("exec cannot change hub accounts", async () => {
  const r = await E.client.from("people").update({ access: "admin" }).eq("id", E.person.id).select();
  assert.ok(r.error || r.data.length === 0);
  denied(await E.client.from("people").insert({ full_name: "x", access: "admin", email: `x.${tag}@hub.test` }));
  assert.equal(ok(await admin.from("people").select("access").eq("id", E.person.id).single()).access, "exec");
});
await test("exec cannot archive a project (skips the deck rule)", async () => {
  denied(await E.client.from("projects").update({ legacy: true }).eq("id", projOther.id));
  denied(await E.client.from("projects").insert({ term_id: term, client_name: `L ${tag}`, legacy: true, stage: "closed" }));
});
await test("a project cannot close without a deck", async () => {
  const r = await E.client.from("projects").update({ stage: "closed" }).eq("id", projOther.id);
  denied(r);
  assert.match(r.error.message, /deck_required/);
});
await test("a project closes once it has a deck, and the deck can't then be cleared", async () => {
  const closed = ok(await E.client.from("projects").update({ stage: "closed" }).eq("id", projOwn.id).select().single());
  assert.ok(closed.closed_at);
  denied(await P.client.rpc("pl_update_project", { p_project: projOwn.id, p_clear_deck: true }));
});
await test("exec cannot delete a project; admin can", async () => {
  const r = await E.client.from("projects").delete().eq("id", projOther.id).select();
  assert.ok(r.error || r.data.length === 0);
  assert.ok(ok(await admin.from("projects").select("id").eq("id", projOther.id)).length === 1);
});
await test("exec can score, and the scorer is recorded", async () => {
  const crit = ok(await admin.from("rubric_criteria").select("id").limit(1).single());
  const s = ok(await E.client.from("project_scores").upsert({ project_id: projOther.id, criterion_id: crit.id, score: 4, scored_by: A.person.id }).select().single());
  assert.equal(s.scored_by, E.person.id);
  denied(await E.client.from("project_scores").upsert({ project_id: projOther.id, criterion_id: crit.id, score: 9 }));
  assert.equal(ok(await P2.client.from("project_scores").select("*").eq("project_id", projOther.id)).length, 1, "PL sees own scores");
  assert.equal(ok(await P.client.from("project_scores").select("*").eq("project_id", projOther.id)).length, 0, "PL cannot see other scores");
});
await test("exec marks attendance; source can't be faked as self", async () => {
  const r = ok(await E.client.from("attendance").upsert({ event_id: event.id, member_id: members[2].id, status: "absent", source: "self" }).select().single());
  assert.equal(r.source, "exec");
  assert.equal(r.marked_by, E.person.id);
});
await test("exec cannot read invite codes", async () => {
  const r = await E.client.schema("hub_private").from("invites").select("*");
  assert.ok(r.error || r.data.length === 0);
});
await test("exec cannot call the invite functions directly", async () => {
  denied(await E.client.rpc("hub_invite_create", { p_person: E.person.id, p_code_hash: "x", p_created_by: E.person.id }));
  denied(await E.client.rpc("hub_invite_redeem", { p_code_hash: "x" }));
});

// ---------- Admin ----------
await test("admin can change access and archive projects", async () => {
  ok(await A.client.from("people").update({ role_title: "Tester" }).eq("id", E.person.id));
  ok(await A.client.from("projects").update({ legacy: true }).eq("id", projOther.id));
  ok(await A.client.from("projects").update({ legacy: false }).eq("id", projOther.id));
});

// ---------- Self check-in ----------
await test("check-in is refused while closed", async () => {
  const r = ok(await anon.rpc("check_in", { p_code: "ABCDEF", p_email: members[0].email }));
  assert.deepEqual(r, { ok: false, reason: "closed" });
});
await test("PL cannot open check-in; exec can", async () => {
  denied(await P.client.rpc("event_set_checkin", { p_event: event.id, p_open: true }));
});
const code = ok(await E.client.rpc("event_set_checkin", { p_event: event.id, p_open: true }));
await test("check-in code is 6 unambiguous characters", async () => assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/));
await test("check-in marks a roster member present as a self check-in", async () => {
  const r = ok(await anon.rpc("check_in", { p_code: code.toLowerCase(), p_email: members[0].email.toUpperCase() }));
  assert.equal(r.ok, true);
  const a = ok(await admin.from("attendance").select("*").eq("event_id", event.id).eq("member_id", members[0].id).single());
  assert.equal(a.status, "present");
  assert.equal(a.source, "self");
});
await test("check-in replies the same for an email not on the roster", async () => {
  const yes = ok(await anon.rpc("check_in", { p_code: code, p_email: members[1].email }));
  const no = ok(await anon.rpc("check_in", { p_code: code, p_email: `nobody.${tag}@hub.test` }));
  assert.deepEqual(Object.keys(no).sort(), Object.keys(yes).sort());
  assert.equal(no.ok, yes.ok);
  assert.equal(JSON.stringify(no), JSON.stringify(yes));
});
await test("check-in never overwrites an exec's mark", async () => {
  ok(await anon.rpc("check_in", { p_code: code, p_email: members[2].email }));
  const a = ok(await admin.from("attendance").select("status, source").eq("event_id", event.id).eq("member_id", members[2].id).single());
  assert.deepEqual(a, { status: "absent", source: "exec" });
});
await test("a flood of junk check-ins can't shut check-in for the room", async () => {
  ok(await admin.from("events").update({ checkin_attempts: 100000 }).eq("id", event.id));
  const r = ok(await anon.rpc("check_in", { p_code: code, p_email: members[1].email }));
  assert.equal(r.ok, true);
  const after = ok(await admin.from("events").select("checkin_attempts").eq("id", event.id).single());
  assert.equal(after.checkin_attempts, 100001);
});
await test("an event saved as already finished gets the right roster size", async () => {
  const active = ok(await admin.from("members").select("id").eq("status", "active").lte("joined_on", new Date().toISOString().slice(0, 10))).length;
  const ev = ok(await E.client.from("events").insert({ term_id: term, title: `Done ${tag}`, starts_at: new Date().toISOString(), attendance_taken: true }).select().single());
  assert.equal(ev.roster_size, active);
  ok(await admin.from("events").delete().eq("id", ev.id));
});
await test("check-in is refused outside the event's time window", async () => {
  const later = ok(await admin.from("events").insert({ term_id: term, title: `Later ${tag}`, starts_at: new Date(Date.now() + 3 * 864e5).toISOString() }).select().single());
  const c2 = ok(await E.client.rpc("event_set_checkin", { p_event: later.id, p_open: true }));
  assert.deepEqual(ok(await anon.rpc("check_in", { p_code: c2, p_email: members[0].email })), { ok: false, reason: "closed" });
  ok(await admin.from("events").delete().eq("id", later.id));
});

// ---------- Attendance math ----------
await test("an event doesn't count until attendance is finished", async () => {
  const before = ok(await E.client.from("member_attendance").select("*").eq("member_id", members[3].id).single());
  const ev = ok(await E.client.from("events").update({ attendance_taken: true }).eq("id", event.id).select().single());
  assert.ok(ev.roster_size >= 4, "roster size frozen");
  const after = ok(await E.client.from("member_attendance").select("*").eq("member_id", members[3].id).single());
  assert.equal(after.required, before.required + 1);
  assert.equal(after.unexcused, before.unexcused + 1, "unmarked counts as absent once finished");
});
await test("members who joined after an event aren't charged for it, unless they're marked for it", async () => {
  ok(await admin.from("members").update({ joined_on: "2099-01-01" }).eq("id", members[1].id));
  const marked = ok(await E.client.from("member_attendance").select("*").eq("member_id", members[1].id).single());
  assert.ok(marked.required >= 1, "a mark at an event counts even if it's before their join date");
  ok(await admin.from("attendance").delete().eq("member_id", members[1].id));
  const m = ok(await E.client.from("member_attendance").select("*").eq("member_id", members[1].id).single());
  assert.equal(m.required, 0);
});

// ---------- hub-admin edge function ----------
async function callFn(action, body, token) {
  const res = await fetch(`${URL_}/functions/v1/hub-admin`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: ANON, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ action, ...body }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const tokenOf = async (u) => (await u.client.auth.getSession()).data.session.access_token;
const invitee = ok(await admin.from("people").insert({ full_name: `New ${tag}`, email: `new.${tag}@hub.test`, access: "exec" }).select().single());
await test("only the admin can create sign-in links", async () => {
  assert.equal((await callFn("create_invite", { person_id: invitee.id }, await tokenOf(E))).status, 403);
  assert.equal((await callFn("create_invite", { person_id: invitee.id }, null)).status, 401);
  assert.equal((await callFn("create_invite", { person_id: invitee.id }, ANON)).status, 401);
});
let link = null;
await test("admin creates a 7-day link; only a hash is stored", async () => {
  const r = await callFn("create_invite", { person_id: invitee.id }, await tokenOf(A));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  link = r.body.link;
  const codeIn = link.split("#invite=")[1];
  const row = sql(`select code_hash || '|' || extract(epoch from expires_at - now()) from hub_private.invites where person_id = '${invitee.id}'`);
  const [hash, secs] = row.split("|");
  assert.equal(hash, sha(codeIn));
  assert.ok(!sql(`select row_to_json(i)::text from hub_private.invites i where person_id = '${invitee.id}'`).includes(codeIn));
  const days = Number(secs) / 86400;
  assert.ok(days > 6.9 && days < 7.1, "lasts 7 days");
});
await test("a link signs in the right person once", async () => {
  const codeIn = link.split("#invite=")[1];
  const r = await callFn("redeem_invite", { code: codeIn });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const c = createClient(URL_, ANON, opts);
  const { session } = ok(await c.auth.verifyOtp({ token_hash: r.body.token_hash, type: "email" }));
  assert.equal(session.user.email, invitee.email);
  const me = ok(await c.rpc("hub_me"));
  assert.equal(me.id, invitee.id);
  assert.equal((await callFn("redeem_invite", { code: codeIn })).status, 400, "second use refused");
});
await test("a new link cancels the old one", async () => {
  const one = (await callFn("create_invite", { person_id: invitee.id }, await tokenOf(A))).body.link.split("#invite=")[1];
  const two = (await callFn("create_invite", { person_id: invitee.id }, await tokenOf(A))).body.link.split("#invite=")[1];
  assert.equal((await callFn("redeem_invite", { code: one })).status, 400);
  assert.equal((await callFn("redeem_invite", { code: two })).status, 200);
});
await test("expired and made-up links are refused", async () => {
  const c3 = (await callFn("create_invite", { person_id: invitee.id }, await tokenOf(A))).body.link.split("#invite=")[1];
  sql(`update hub_private.invites set expires_at = now() - interval '1 second' where code_hash = '${sha(c3)}'`);
  assert.equal((await callFn("redeem_invite", { code: c3 })).status, 400);
  assert.equal((await callFn("redeem_invite", { code: randomBytes(32).toString("base64url") })).status, 400);
});
await test("a link for someone without access is refused", async () => {
  ok(await admin.from("people").update({ access: null }).eq("id", invitee.id));
  assert.equal((await callFn("create_invite", { person_id: invitee.id }, await tokenOf(A))).status, 400);
});
await test("a sign-up made outside the hub can't take over a person's email", async () => {
  // Someone registers the exec's address directly with their own password...
  const squatEmail = `squat.${tag}@hub.test`;
  const squat = ok(await admin.auth.admin.createUser({ email: squatEmail, password: "attacker-pw-123", email_confirm: true })).user;
  const target = ok(await admin.from("people").insert({ full_name: `Target ${tag}`, email: squatEmail, access: "exec" }).select().single());
  const c4 = (await callFn("create_invite", { person_id: target.id }, await tokenOf(A))).body.link.split("#invite=")[1];
  assert.equal((await callFn("redeem_invite", { code: c4 })).status, 200);
  // ...their password no longer works, and the person is linked to a fresh account.
  const tryOld = await createClient(URL_, ANON, opts).auth.signInWithPassword({ email: squatEmail, password: "attacker-pw-123" });
  assert.ok(tryOld.error, "old password still worked");
  const linked = ok(await admin.from("people").select("auth_user_id").eq("id", target.id).single());
  assert.notEqual(linked.auth_user_id, squat.id);
  await admin.from("people").delete().eq("id", target.id);
  if (linked.auth_user_id) await admin.auth.admin.deleteUser(linked.auth_user_id);
});

// ---------- Cleanup ----------
await admin.storage.from("decks").remove([`${projOwn.id}/${tag}.pdf`]);
await admin.from("projects").delete().in("id", [projOwn.id, projOther.id]);
await admin.from("events").delete().eq("id", event.id);
await admin.from("members").delete().in("id", members.map((m) => m.id));
await admin.from("tasks").delete().like("title", `%${tag}%`);
const inv = ok(await admin.from("people").select("auth_user_id").eq("id", invitee.id).single());
await admin.from("people").delete().like("full_name", `%${tag}%`);
for (const u of [A, E, P, P2, S, X]) await admin.auth.admin.deleteUser(u.user.id);
if (inv.auth_user_id) await admin.auth.admin.deleteUser(inv.auth_user_id);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
