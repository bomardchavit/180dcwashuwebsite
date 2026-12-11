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

console.log(`180 DC Hub access tests (${tag})`);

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

// ---------- Member accounts and the timeline ----------
// Setup: a roster member with a member account, one with a new member account, and timeline items for each audience.
const mm = ok(await admin.from("members").insert([
  { full_name: `Mo ${tag}`, email: `mo.${tag}@hub.test`, joined_on: "2020-01-01" },
  { full_name: `Nia ${tag}`, email: `nia.${tag}@hub.test`, joined_on: "2020-01-01" },
  { full_name: `Oz ${tag}`, email: `oz.${tag}@hub.test`, joined_on: "2020-01-01" },
]).select());
async function makeMemberUser(m, access) {
  const user = ok(await admin.auth.admin.createUser({ email: m.email, password: PW, email_confirm: true })).user;
  const person = ok(await admin.from("people").insert({ full_name: m.full_name, email: m.email, access, member_id: m.id, auth_user_id: user.id }).select().single());
  const client = createClient(URL_, ANON, opts);
  ok(await client.auth.signInWithPassword({ email: m.email, password: PW }));
  return { email: m.email, user, person, client, member: m };
}
const M = await makeMemberUser(mm[0], "member");
const N = await makeMemberUser(mm[1], "new_member");
ok(await admin.from("project_members").insert({ project_id: projOwn.id, member_id: M.member.id }));
const day = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
const items = ok(await admin.from("tasks").insert([
  { term_id: term, title: `T-board ${tag}`, due_on: day, audience: "board", details: null },
  { term_id: term, title: `T-everyone ${tag}`, due_on: day, audience: "everyone", details: "Public detail" },
  { term_id: term, title: `T-new ${tag}`, due_on: day, audience: "new_members", details: null },
  { term_id: term, title: `T-pls ${tag}`, due_on: day, audience: "pls", details: null },
]).select());
const evNew = ok(await admin.from("events").insert({ term_id: term, title: `E-new ${tag}`, starts_at: new Date(Date.now() + 864e5).toISOString(), counts: false, audience: "new_members" }).select().single());
const evBoard = ok(await admin.from("events").insert({ term_id: term, title: `E-board ${tag}`, starts_at: new Date(Date.now() + 864e5).toISOString(), counts: false, audience: "board" }).select().single());
const titles = async (u, as = null) => ok(await u.client.rpc("hub_timeline", { p_term: term, p_as: as })).map((r) => r.title).filter((t) => t.endsWith(tag));

for (const [who, u] of [["member", M], ["new member", N]]) {
  await test(`${who} can't read tasks, events, members, attendance, projects or check-ins directly`, async () => {
    for (const t of ["tasks", "events", "members", "attendance", "projects", "project_checkins", "project_members", "project_scores"]) {
      const r = await u.client.from(t).select("*").limit(5);
      assert.ok(r.error || r.data.length === 0, `${who} read ${t}`);
    }
    for (const v of ["event_turnout", "member_attendance"]) {
      const r = await u.client.from(v).select("*").limit(5);
      assert.ok(r.error || r.data.length === 0, `${who} read ${v}`);
    }
  });
  await test(`${who} sees only the board and themselves in people`, async () => {
    const rows = ok(await u.client.from("people").select("id, access, member_id"));
    assert.ok(rows.some((p) => p.id === u.person.id), "can't see own row");
    for (const p of rows) assert.ok(p.id === u.person.id || ["admin", "exec", "pl"].includes(p.access), `saw a ${p.access} account`);
  });
  await test(`${who} can't change their own account or anyone's`, async () => {
    const r = await u.client.from("people").update({ access: "admin" }).eq("id", u.person.id).select();
    assert.ok(r.error || r.data.length === 0);
    assert.equal(ok(await admin.from("people").select("access").eq("id", u.person.id).single()).access, u.person.access);
  });
  await test(`${who} can't add tasks, events or attendance`, async () => {
    denied(await u.client.from("tasks").insert({ term_id: term, title: "x" }));
    denied(await u.client.from("events").insert({ term_id: term, title: "x", starts_at: new Date().toISOString() }));
    denied(await u.client.from("attendance").insert({ event_id: event.id, member_id: u.member.id, status: "present" }));
  });
  await test(`${who} can't use exec or PL functions`, async () => {
    denied(await u.client.rpc("event_set_checkin", { p_event: event.id, p_open: true }));
    denied(await u.client.rpc("pl_update_project", { p_project: projOwn.id, p_sow_status: "signed" }));
    assert.equal(ok(await u.client.rpc("project_team", { p_project: projOwn.id })).length, 0);
    denied(await u.client.rpc("hub_member_accounts", { p_members: [mm[2].id], p_access: "member" }));
  });
}

await test("a member's timeline shows everyone items only", async () => {
  const t = await titles(M);
  assert.ok(t.includes(`T-everyone ${tag}`) && t.includes(`GBM ${tag}`));
  for (const hidden of [`T-board ${tag}`, `T-new ${tag}`, `T-pls ${tag}`, `E-new ${tag}`, `E-board ${tag}`]) assert.ok(!t.includes(hidden), `member saw ${hidden}`);
});
await test("a new member's timeline adds new-member items", async () => {
  const t = await titles(N);
  assert.ok(t.includes(`T-new ${tag}`) && t.includes(`E-new ${tag}`) && t.includes(`T-everyone ${tag}`));
  for (const hidden of [`T-board ${tag}`, `T-pls ${tag}`, `E-board ${tag}`]) assert.ok(!t.includes(hidden), `new member saw ${hidden}`);
});
await test("members can't preview another type or the board's items", async () => {
  for (const as of ["board", "pl", "new_member"]) {
    const t = await titles(M, as);
    assert.ok(!t.includes(`T-board ${tag}`) && !t.includes(`T-pls ${tag}`) && !t.includes(`T-new ${tag}`), `p_as=${as} leaked`);
  }
});
await test("a PL's timeline adds PL items; execs can preview each type", async () => {
  const p = await titles(P);
  assert.ok(p.includes(`T-pls ${tag}`) && !p.includes(`T-new ${tag}`) && !p.includes(`T-board ${tag}`));
  const e = await titles(E);
  assert.ok(e.includes(`T-new ${tag}`) && e.includes(`T-pls ${tag}`) && !e.includes(`T-board ${tag}`));
  assert.ok((await titles(E, "board")).includes(`T-board ${tag}`));
  assert.deepEqual((await titles(E, "member")).sort(), (await titles(M)).sort());
});
await test("the timeline never returns check-in codes, notes or owners", async () => {
  const rows = ok(await M.client.rpc("hub_timeline", { p_term: term }));
  for (const r of rows) for (const k of Object.keys(r)) assert.ok(["item_type", "id", "title", "details", "starts_at", "day", "kind", "location", "counts", "audience", "my_status"].includes(k), `extra field ${k}`);
});
await test("strangers and anon get no timeline", async () => {
  assert.equal(ok(await S.client.rpc("hub_timeline", { p_term: term })).length, 0);
  const r = await anon.rpc("hub_timeline", { p_term: term });
  assert.ok(r.error || r.data.length === 0);
});
await test("a member sees their own mark on an event, and only their own", async () => {
  ok(await admin.from("attendance").insert({ event_id: event.id, member_id: M.member.id, status: "excused" }));
  const mine = ok(await M.client.rpc("hub_timeline", { p_term: term })).find((r) => r.id === event.id);
  assert.equal(mine.my_status, "excused");
  // The other member has no mark: they show absent once attendance is finished, otherwise nothing.
  const taken = ok(await admin.from("events").select("attendance_taken").eq("id", event.id).single()).attendance_taken;
  const theirs = ok(await N.client.rpc("hub_timeline", { p_term: term })).find((r) => r.id === event.id);
  assert.equal(theirs.my_status, taken ? "absent" : null);
});
await test("my_attendance returns only the caller's record", async () => {
  const a = ok(await M.client.rpc("hub_my_attendance"));
  assert.equal(a.member_id, M.member.id);
  assert.equal(ok(await S.client.rpc("hub_my_attendance")), null);
});
await test("my_projects shows the member's team project with safe fields only", async () => {
  const rows = ok(await M.client.rpc("hub_my_projects"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, projOwn.id);
  assert.ok(rows[0].team.includes(M.member.full_name));
  assert.ok(!("notes" in rows[0]) && !("client_contact_email" in rows[0]));
  assert.equal(ok(await N.client.rpc("hub_my_projects")).length, 0);
});
await test("only the president can give accounts; it never demotes a board account", async () => {
  denied(await E.client.rpc("hub_member_accounts", { p_members: [mm[2].id], p_access: "member" }));
  const boardMember = ok(await admin.from("members").insert({ full_name: `Ex ${tag}`, email: E.email }).select().single());
  const n = ok(await A.client.rpc("hub_member_accounts", { p_members: [mm[2].id, boardMember.id], p_access: "new_member" }));
  assert.equal(n, 2);
  const oz = ok(await admin.from("people").select("access, member_id, email").eq("member_id", mm[2].id).single());
  assert.equal(oz.access, "new_member");
  const ex = ok(await admin.from("people").select("access, member_id").eq("id", E.person.id).single());
  assert.equal(ex.access, "exec");
  assert.equal(ex.member_id, boardMember.id);
  denied(await A.client.rpc("hub_member_accounts", { p_members: [mm[2].id], p_access: "exec" }));
});
await test("a former exec still on the roster becomes a member, never an exec again", async () => {
  const fm = ok(await admin.from("members").insert({ full_name: `Fx ${tag}`, email: X.email }).select().single());
  ok(await A.client.rpc("hub_member_accounts", { p_members: [fm.id], p_access: "member" }));
  const x = ok(await admin.from("people").select("access, active, member_id, role_title").eq("id", X.person.id).single());
  assert.equal(x.access, "member");
  assert.equal(x.active, true);
  assert.equal(x.member_id, fm.id);
  assert.equal(x.role_title, null);
  assert.equal(ok(await X.client.rpc("hub_is_exec")), false);
});
await test("PLs and members can't see member accounts", async () => {
  for (const [who, u] of [["PL", P], ["member", M]]) {
    const rows = ok(await u.client.from("people").select("id, access"));
    assert.ok(!rows.some((p) => (p.access === "member" || p.access === "new_member") && p.id !== u.person.id), `${who} saw member accounts`);
  }
  const ex = ok(await E.client.from("people").select("id").in("id", [M.person.id, N.person.id]));
  assert.equal(ex.length, 2, "exec should see member accounts");
});
await test("a member account set as a project's lead gets no project-lead rights", async () => {
  const pj = ok(await admin.from("projects").insert({ term_id: term, client_name: `Mlead ${tag}`, pl_id: M.person.id, stage: "active", notes: "secret" }).select().single());
  assert.equal(ok(await M.client.from("projects").select("id").eq("id", pj.id)).length, 0);
  denied(await M.client.rpc("pl_update_project", { p_project: pj.id, p_sow_status: "signed" }));
  denied(await M.client.from("project_checkins").insert({ project_id: pj.id, health: "green", body: "x" }));
  assert.equal(ok(await M.client.rpc("hub_leads_project", { p_project: pj.id })), false);
  const up = await M.client.storage.from("decks").upload(`${pj.id}/${tag}.pdf`, new Blob(["%PDF-1.4"], { type: "application/pdf" }));
  assert.ok(up.error, "member uploaded a deck");
  await admin.from("projects").delete().eq("id", pj.id);
});
await test("headcount-only and non-counting events never show a member as absent", async () => {
  const past = new Date(Date.now() - 2 * 864e5).toISOString();
  const hist = ok(await admin.from("events").insert({ term_id: term, title: `Hist ${tag}`, starts_at: past, counts: true, attendance_taken: true, historical_headcount: 20, roster_size: 30 }).select().single());
  const social = ok(await admin.from("events").insert({ term_id: term, title: `Social ${tag}`, starts_at: past, counts: false, attendance_taken: true }).select().single());
  const real = ok(await admin.from("events").insert({ term_id: term, title: `Real ${tag}`, starts_at: past, counts: true, attendance_taken: true }).select().single());
  const rows = ok(await M.client.rpc("hub_timeline", { p_term: term }));
  assert.equal(rows.find((r) => r.id === hist.id).my_status, null);
  assert.equal(rows.find((r) => r.id === social.id).my_status, null);
  assert.equal(rows.find((r) => r.id === real.id).my_status, "absent");
  await admin.from("events").delete().in("id", [hist.id, social.id, real.id]);
});

// ---------- Senior advisors and attendance ----------
// A member account with the role "Senior Advisor" is never expected at a GBM; a present mark still counts them.
const vm = ok(await admin.from("members").insert({ full_name: `Vi ${tag}`, email: `vi.${tag}@hub.test`, joined_on: "2020-01-01" }).select().single());
const V = await makeMemberUser(vm, "member");
ok(await admin.from("people").update({ role_title: "Senior Advisor" }).eq("id", V.person.id));
const yesterday = new Date(Date.now() - 864e5).toISOString();
const advEv = ok(await admin.from("events").insert({ term_id: term, title: `Adv ${tag}`, starts_at: yesterday, counts: true }).select().single());
const frozen = async (id) => ok(await admin.from("events").select("roster_size").eq("id", id).single()).roster_size;
const turnoutRow = async (id) => ok(await E.client.from("event_turnout").select("*").eq("id", id).single());
await test("the SQL advisor rule matches the hub's (Senior or Sr. Advisor/Adviser, never a board account)", async () => {
  for (const [access, role, want] of [["member", "Senior Advisor", true], ["member", "Sr. Adviser", true], ["new_member", "senior advisor (alumni)", true],
    ["exec", "Senior Advisor", false], ["pl", "Senior Advisor", false], ["member", "Advisor", false], ["member", "Senior Advisors' lead", false], [null, "Senior Advisor", true]]) {
    assert.equal(ok(await E.client.rpc("hub_is_advisor", { p_access: access, p_role: role })), want, `${access} / ${role}`);
  }
});
await test("anon can't list the senior advisors", async () => {
  const r = await anon.rpc("hub_advisor_member_ids");
  assert.ok(r.error || r.data.length === 0);
});
await test("a senior advisor has no attendance record; other members still do", async () => {
  const ids = ok(await E.client.from("member_attendance").select("member_id")).map((r) => r.member_id);
  assert.ok(!ids.includes(vm.id), "advisor is on the attendance list");
  assert.ok(ids.includes(M.member.id), "member missing from the attendance list");
  assert.equal(ok(await V.client.rpc("hub_my_attendance")), null);
  assert.equal(ok(await M.client.rpc("hub_my_attendance")).member_id, M.member.id);
});
await test("an absent senior advisor isn't in an event's roster size, and changing the role later updates it", async () => {
  ok(await admin.from("attendance").insert({ event_id: advEv.id, member_id: vm.id, status: "absent" }));
  ok(await E.client.from("events").update({ attendance_taken: true }).eq("id", advEv.id));
  // Other advisors may exist in the database, so compare sizes with and without this one's role.
  const withRole = (await turnoutRow(advEv.id)).roster_size;
  ok(await admin.from("people").update({ role_title: null }).eq("id", V.person.id));
  assert.equal((await turnoutRow(advEv.id)).roster_size, withRole + 1, "without the role they're expected again");
  ok(await admin.from("people").update({ role_title: "Senior Advisor" }).eq("id", V.person.id));
  assert.equal((await turnoutRow(advEv.id)).roster_size, withRole);
  assert.ok(withRole < await frozen(advEv.id), "absent advisor still expected");
  // Unmarked and active counts the same as absent.
  ok(await admin.from("attendance").delete().eq("event_id", advEv.id).eq("member_id", vm.id));
  assert.equal((await turnoutRow(advEv.id)).roster_size, withRole, "unmarked advisor still expected");
  ok(await admin.from("attendance").insert({ event_id: advEv.id, member_id: vm.id, status: "absent" }));
});
await test("marking a senior advisor present after attendance is finished counts them, and taking it back doesn't", async () => {
  const base = await frozen(advEv.id);
  const before = await turnoutRow(advEv.id);
  ok(await E.client.from("attendance").update({ status: "present" }).eq("event_id", advEv.id).eq("member_id", vm.id));
  const now = await turnoutRow(advEv.id);
  assert.equal(now.roster_size, before.roster_size + 1);
  assert.equal(now.present_count, before.present_count + 1);
  assert.equal(await frozen(advEv.id), base, "the frozen size doesn't move");
  ok(await E.client.from("attendance").update({ status: "excused" }).eq("event_id", advEv.id).eq("member_id", vm.id));
  const exc = await turnoutRow(advEv.id);
  assert.equal(exc.roster_size, before.roster_size);
  assert.equal(exc.excused_count, before.excused_count, "an advisor's excused mark isn't counted");
});
await test("a senior advisor's timeline shows only present marks, never absences", async () => {
  const row = async () => ok(await V.client.rpc("hub_timeline", { p_term: term })).find((r) => r.id === advEv.id);
  assert.equal((await row()).my_status, null, "excused mark hidden");
  ok(await admin.from("attendance").delete().eq("event_id", advEv.id).eq("member_id", vm.id));
  assert.equal((await row()).my_status, null, "no implicit absent");
  ok(await admin.from("attendance").insert({ event_id: advEv.id, member_id: vm.id, status: "present" }));
  assert.equal((await row()).my_status, "present");
  const mine = ok(await M.client.rpc("hub_timeline", { p_term: term })).find((r) => r.id === advEv.id);
  assert.equal(mine.my_status, "absent", "a regular member is still charged");
});
await test("an unmarked senior advisor who later leaves the roster stays out of a finished event's count", async () => {
  ok(await admin.from("attendance").delete().eq("event_id", advEv.id).eq("member_id", vm.id));
  const before = (await turnoutRow(advEv.id)).roster_size;
  ok(await admin.from("members").update({ status: "alumni" }).eq("id", vm.id));
  assert.equal((await turnoutRow(advEv.id)).roster_size, before);
});
await test("re-saving a roster row doesn't switch a turned-off member account back on", async () => {
  ok(await A.client.from("people").update({ active: false }).eq("id", N.person.id));
  ok(await E.client.from("members").update({ status: "active", class_year: 2028 }).eq("id", N.member.id));
  assert.equal(ok(await admin.from("people").select("active").eq("id", N.person.id).single()).active, false);
  ok(await A.client.from("people").update({ active: true }).eq("id", N.person.id));
});
await test("roster edits follow member accounts but never board accounts", async () => {
  ok(await E.client.from("members").update({ full_name: `Oz Renamed ${tag}`, status: "inactive" }).eq("id", mm[2].id));
  const oz = ok(await admin.from("people").select("full_name, active").eq("member_id", mm[2].id).single());
  assert.equal(oz.full_name, `Oz Renamed ${tag}`);
  assert.equal(oz.active, false);
  const exRow = ok(await admin.from("members").select("id").eq("email", E.email).single());
  ok(await E.client.from("members").update({ email: `changed.${tag}@hub.test`, status: "inactive" }).eq("id", exRow.id));
  const ex = ok(await admin.from("people").select("email, active").eq("id", E.person.id).single());
  assert.equal(ex.email, E.email);
  assert.equal(ex.active, true);
});
await test("deleting a roster member removes their member account's access", async () => {
  ok(await E.client.from("members").delete().eq("id", mm[2].id));
  const rows = ok(await admin.from("people").select("access, member_id").eq("email", mm[2].email));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].access, null);
  assert.equal(rows[0].member_id, null);
});
await test("a member account needs a roster link", async () => {
  denied(await admin.from("people").insert({ full_name: `Loose ${tag}`, email: `loose.${tag}@hub.test`, access: "member" }));
});
await test("bulk sign-in links are president-only", async () => {
  const r = await callFn("create_invites", { person_ids: [M.person.id] }, await tokenOf(E));
  assert.equal(r.status, 403);
  const ok2 = await callFn("create_invites", { person_ids: [M.person.id, N.person.id, S.user.id] }, await tokenOf(A));
  assert.equal(ok2.status, 200);
  assert.equal(ok2.body.links.length, 2);
});
await test("a member's sign-in link works and lands on a member account", async () => {
  const link = (await callFn("create_invite", { person_id: N.person.id }, await tokenOf(A))).body.link;
  const r = await callFn("redeem_invite", { code: link.split("#invite=")[1] });
  assert.equal(r.status, 200);
  assert.equal(r.body.email, N.email);
});

await test("PLs still see task owners who have no sign-in", async () => {
  const adv = ok(await admin.from("people").insert({ full_name: `Adv ${tag}`, email: `adv-${tag}@hub.test` }).select().single());
  assert.equal(ok(await P.client.from("people").select("id").eq("id", adv.id)).length, 1);
  assert.equal(ok(await M.client.from("people").select("id").eq("id", adv.id)).length, 0);
  await admin.from("people").delete().eq("id", adv.id);
});
await test("member accounts can't count the roster", async () => {
  assert.equal(ok(await M.client.rpc("hub_expected_count", { p_event: null, p_day: "2100-01-01" })), 0);
  assert.ok(ok(await E.client.rpc("hub_expected_count", { p_event: null, p_day: "2100-01-01" })) > 0);
});
await test("giving accounts leaves an existing member account's type and on/off alone", async () => {
  ok(await A.client.from("people").update({ active: false }).eq("id", N.person.id));
  ok(await A.client.rpc("hub_member_accounts", { p_members: [N.member.id], p_access: "member" }));
  const n = ok(await admin.from("people").select("access, active").eq("id", N.person.id).single());
  assert.equal(n.access, "new_member");
  assert.equal(n.active, false);
  ok(await A.client.from("people").update({ active: true }).eq("id", N.person.id));
});
await test("a roster email that another account uses gets a clear error, not a silent clash", async () => {
  const r = await E.client.from("members").update({ email: E.email }).eq("id", M.member.id);
  assert.ok(r.error && /Another hub account already uses/.test(r.error.message), r.error && r.error.message);
  assert.notEqual(r.error.code, "23505");
  const m = ok(await admin.from("members").select("email").eq("id", M.member.id).single());
  assert.notEqual(m.email, E.email);
});

await test("roster rows that share an email with an unlinked board account can still be renamed and re-imported", async () => {
  const em = `brd-${tag}@hub.test`;
  const board = ok(await admin.from("people").insert({ full_name: `Brd ${tag}`, email: em, access: "pl", active: false }).select().single());
  const row = ok(await admin.from("members").insert({ full_name: `Brd ${tag}`, email: em }).select().single());
  ok(await E.client.from("members").update({ full_name: `Brd Renamed ${tag}` }).eq("id", row.id));
  ok(await E.client.from("members").upsert([{ full_name: `Brd Again ${tag}`, email: em, status: "active" }], { onConflict: "email" }));
  assert.equal(ok(await admin.from("members").select("full_name").eq("id", row.id).single()).full_name, `Brd Again ${tag}`);
  const b = ok(await admin.from("people").select("full_name, access, member_id").eq("id", board.id).single());
  assert.equal(b.access, "pl");
  assert.equal(b.member_id, null);
  await admin.from("members").delete().eq("id", row.id);
  await admin.from("people").delete().eq("id", board.id);
});
await test("deleting a roster member switches their member account off", async () => {
  const row = ok(await admin.from("members").insert({ full_name: `Del ${tag}`, email: `del-${tag}@hub.test` }).select().single());
  ok(await A.client.rpc("hub_member_accounts", { p_members: [row.id], p_access: "member" }));
  ok(await E.client.from("members").delete().eq("id", row.id));
  const acct = ok(await admin.from("people").select("access, active, member_id").eq("email", `del-${tag}@hub.test`).single());
  assert.deepEqual([acct.access, acct.active, acct.member_id], [null, false, null]);
  assert.equal(ok(await P.client.from("people").select("id").eq("email", `del-${tag}@hub.test`)).length, 0, "PL saw a former member account");
});

// ---------- Forgot password / first sign-in by email ----------
const MAILPIT = process.env.MAILPIT_URL || process.env.INBUCKET_URL;
const resetUsers = [];
// send_reset answers right away and does its work afterwards, so wait for the email to land.
async function resetEmailTo(address, { wait = 8000 } = {}) {
  const until = Date.now() + wait;
  while (Date.now() < until) {
    const list = await (await fetch(`${MAILPIT}/api/v1/messages?limit=200`)).json();
    const hit = (list.messages || []).find((m) => (m.To || []).some((t) => t.Address.toLowerCase() === address));
    if (hit) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${hit.ID}`)).json();
      await fetch(`${MAILPIT}/api/v1/messages`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ IDs: [hit.ID] }) });
      const m = msg.HTML.match(/href="([^"]*)#reset=([0-9a-f]+)"/);
      return m ? { base: m[1], token: m[2], subject: msg.Subject } : { base: null, token: null, subject: msg.Subject };
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return null;
}
const freshClient = () => createClient(URL_, ANON, opts);

await test("send_reset refuses a malformed email", async () => {
  assert.equal((await callFn("send_reset", { email: "not-an-email" })).status, 400);
  assert.equal((await callFn("send_reset", {})).status, 400);
});
await test("send_reset answers the same for an email that isn't in the hub, and sends nothing", async () => {
  const who = `nobody.${tag}@hub.test`;
  const r = await callFn("send_reset", { email: who });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(await resetEmailTo(who, { wait: 2500 }), null, "an email was sent");
  assert.equal(sql(`select count(*) from auth.users where email = '${who}'`), "0");
});
await test("send_reset sends nothing to a former board member or a person without access", async () => {
  const gone = await makeUser("gone", "exec", { active: false });
  resetUsers.push(gone.user.id);
  const noAccess = ok(await admin.from("people").insert({ full_name: `NoAccess ${tag}`, email: `noaccess.${tag}@hub.test`, access: null }).select().single());
  for (const who of [gone.email, noAccess.email]) {
    const r = await callFn("send_reset", { email: who });
    assert.deepEqual([r.status, r.body], [200, { ok: true }]);
  }
  assert.equal(await resetEmailTo(gone.email, { wait: 2500 }), null, "former board member got an email");
  assert.equal(await resetEmailTo(noAccess.email, { wait: 500 }), null, "no-access person got an email");
  assert.equal(sql(`select count(*) from auth.users where email = '${noAccess.email}'`), "0");
});
await test("first sign-in by email: makes and links the account, then the link sets a password", async () => {
  const email = `first.${tag}@hub.test`;
  const person = ok(await admin.from("people").insert({ full_name: `First ${tag}`, email, access: "pl" }).select().single());
  const r = await callFn("send_reset", { email: `  ${email.toUpperCase()} ` });
  assert.deepEqual([r.status, r.body], [200, { ok: true }]);
  const mail = await resetEmailTo(email);
  assert.ok(mail && mail.token, "no reset email with a #reset= link");
  assert.match(mail.base, /\/hub\/$/, "link should open the hub");
  const linked = ok(await admin.from("people").select("auth_user_id").eq("id", person.id).single()).auth_user_id;
  assert.ok(linked, "account not linked");
  resetUsers.push(linked);
  const c = freshClient();
  const v = await c.auth.verifyOtp({ token_hash: mail.token, type: "recovery" });
  assert.ok(!v.error, v.error && v.error.message);
  assert.equal(v.data.user.id, linked);
  assert.equal(v.data.user.user_metadata.password_set, false, "first-timer should be asked to set a password");
  ok(await c.auth.updateUser({ password: PW + "-new", data: { password_set: true } }));
  const me = ok(await c.rpc("hub_me"));
  assert.equal(me.id, person.id);
  const again = freshClient();
  ok(await again.auth.signInWithPassword({ email, password: PW + "-new" }));
  const reuse = await freshClient().auth.verifyOtp({ token_hash: mail.token, type: "recovery" });
  assert.ok(reuse.error, "the same link worked twice");
});
await test("forgot password: the link resets an existing password and the old one stops working", async () => {
  const R = await makeUser("resetter", "pl");
  resetUsers.push(R.user.id);
  assert.equal((await callFn("send_reset", { email: R.email })).status, 200);
  const mail = await resetEmailTo(R.email);
  assert.ok(mail && mail.token, "no reset email");
  const c = freshClient();
  ok(await c.auth.verifyOtp({ token_hash: mail.token, type: "recovery" }));
  ok(await c.auth.updateUser({ password: PW + "-reset", data: { password_set: true } }));
  assert.ok((await freshClient().auth.signInWithPassword({ email: R.email, password: PW })).error, "old password still works");
  ok(await freshClient().auth.signInWithPassword({ email: R.email, password: PW + "-reset" }));
  const people = sql(`select count(*) from public.people where email = '${R.email}'`);
  assert.equal(people, "1", "reset made a second hub person");
});
await test("send_reset doesn't move a login to an email an exec changed", async () => {
  const R2 = await makeUser("mover", "exec");
  resetUsers.push(R2.user.id);
  const moved = `moved.${tag}@hub.test`;
  ok(await admin.from("people").update({ email: moved }).eq("id", R2.person.id));
  assert.equal((await callFn("send_reset", { email: moved })).status, 200);
  assert.equal(await resetEmailTo(moved, { wait: 2500 }), null, "the new address got a reset email");
  assert.equal(await resetEmailTo(R2.email, { wait: 300 }), null, "the old address got a reset email");
  assert.equal(sql(`select email from auth.users where id = '${R2.user.id}'`), R2.email, "login email was moved");
});
await test("asking twice within a few minutes keeps the first email's link working", async () => {
  const R3 = await makeUser("twice", "exec");
  resetUsers.push(R3.user.id);
  assert.equal((await callFn("send_reset", { email: R3.email })).status, 200);
  const first = await resetEmailTo(R3.email);
  assert.ok(first && first.token, "no first email");
  assert.equal((await callFn("send_reset", { email: R3.email })).status, 200);
  assert.equal(await resetEmailTo(R3.email, { wait: 2500 }), null, "a second email went out");
  ok(await freshClient().auth.verifyOtp({ token_hash: first.token, type: "recovery" }));
  // Once that link is used, asking again sends a new one right away.
  assert.equal((await callFn("send_reset", { email: R3.email })).status, 200);
  const next = await resetEmailTo(R3.email);
  assert.ok(next && next.token && next.token !== first.token, "no new email after the first link was used");
});
await test("send_reset works right after someone uses a president's sign-in link", async () => {
  const fresh = ok(await admin.from("people").insert({ full_name: `Linked ${tag}`, email: `linked.${tag}@hub.test`, access: "pl" }).select().single());
  const code = (await callFn("create_invite", { person_id: fresh.id }, await tokenOf(A))).body.link.split("#invite=")[1];
  const red = await callFn("redeem_invite", { code });
  assert.equal(red.status, 200);
  ok(await freshClient().auth.verifyOtp({ token_hash: red.body.token_hash, type: "email" }));
  resetUsers.push(ok(await admin.from("people").select("auth_user_id").eq("id", fresh.id).single()).auth_user_id);
  await new Promise((r) => setTimeout(r, 1500)); // Supabase's own limit: one email per person per second locally (60s live)
  assert.equal((await callFn("send_reset", { email: fresh.email })).status, 200);
  const mail = await resetEmailTo(fresh.email);
  assert.ok(mail && mail.token, "the reset email was held back by the sign-in link");
});

// ---------- Profiles, directory, photos and alumni ----------
{
  const img = () => new Blob([Buffer.from("RIFF0000WEBPVP8 test")], { type: "image/webp" });
  const av = (u) => u.client.storage.from("avatars");
  const dirOf = async (u) => ok(await u.client.rpc("hub_directory"));
  const Gone = await makeUser("switchedoff", "pl", { active: false });
  resetUsers.push(Gone.user.id);

  await test("everyone signed in sees the directory; emails only for execs and yourself", async () => {
    const asMember = await dirOf(M);
    const ids = asMember.map((r) => r.id);
    for (const u of [A, E, P, M, N]) assert.ok(ids.includes(u.person.id), "directory is missing someone");
    assert.ok(!ids.includes(Gone.person.id), "a switched-off account is listed");
    assert.equal(asMember.find((r) => r.id === E.person.id).email, null, "a member saw an exec's email");
    assert.equal(asMember.find((r) => r.id === N.person.id).email, null, "a member saw another member's email");
    assert.equal(asMember.find((r) => r.id === M.person.id).email, M.email, "you can't see your own email");
    assert.equal(asMember.find((r) => r.id === M.person.id).is_me, true);
    assert.equal((await dirOf(P)).find((r) => r.id === M.person.id).email, null, "a project lead saw a member's email");
    assert.equal((await dirOf(E)).find((r) => r.id === M.person.id).email, M.email, "an exec can't see emails");
    assert.equal((await dirOf(S)).length, 0, "someone without a hub account read the directory");
    assert.equal((await dirOf(Gone)).length, 0, "a switched-off account read the directory");
    denied(await anon.rpc("hub_directory"));
  });

  await test("you edit only your own profile, and only its profile fields", async () => {
    const r = ok(await M.client.rpc("hub_update_my_profile", { p: {
      headline: "  Hello  ", bio: "Bio", pronouns: "she/her", major: "Econ", class_year: "2028", hometown: "STL",
      linkedin_url: "https://www.linkedin.com/in/test-" + tag, interests: ["Golf", " ", "Chess "], theme: "sky",
      full_name: "Hacked", access: "admin", sees_alumni: true, email: "x@y.z", role_title: "President",
    } }));
    assert.equal(r.headline, "Hello");
    assert.deepEqual(r.interests, ["Golf", "Chess"]);
    assert.equal(r.class_year, 2028);
    const row = ok(await admin.from("people").select("full_name, access, sees_alumni, email, role_title, theme").eq("id", M.person.id).single());
    assert.deepEqual(row, { full_name: M.person.full_name, access: "member", sees_alumni: false, email: M.email, role_title: null, theme: "sky" });
    ok(await M.client.rpc("hub_update_my_profile", { p: { bio: "" } }));
    assert.equal(ok(await admin.from("people").select("bio, headline").eq("id", M.person.id).single()).bio, null, "an empty string didn't clear");
    // Direct writes to the people table stay with the president.
    const direct = await M.client.from("people").update({ bio: "direct" }).eq("id", M.person.id).select();
    assert.ok(direct.error || direct.data.length === 0, "a member wrote the people table directly");
    const other = await E.client.from("people").update({ bio: "x" }).eq("id", M.person.id).select();
    assert.ok(other.error || other.data.length === 0, "an exec edited someone else's profile");
    denied(await S.client.rpc("hub_update_my_profile", { p: { bio: "x" } }));
    denied(await anon.rpc("hub_update_my_profile", { p: { bio: "x" } }));
  });

  await test("profile values are checked", async () => {
    for (const bad of [
      { linkedin_url: "https://evil.example/linkedin.com/in/x" }, { linkedin_url: "javascript:alert(1)" },
      { interests: Array.from({ length: 9 }, (_, i) => "t" + i) }, { interests: ["x".repeat(31)] }, { interests: "Golf" },
      { theme: "neon" }, { bio: "x".repeat(601) }, { class_year: "soon" },
      { avatar_path: `people/${E.person.id}/a.webp` }, { avatar_path: `alumni/${M.person.id}/a.webp` },
    ]) denied(await M.client.rpc("hub_update_my_profile", { p: bad }));
    ok(await M.client.rpc("hub_update_my_profile", { p: { avatar_path: `people/${M.person.id}/a.webp` } }));
    ok(await M.client.rpc("hub_update_my_profile", { p: { avatar_path: "" } }));
  });

  await test("the president's own edits to people still work with the new checks", async () => {
    ok(await A.client.from("people").update({ role_title: "VP " + tag }).eq("id", E.person.id).select().single());
    ok(await admin.from("people").update({ role_title: "Vice President" }).eq("id", E.person.id));
  });

  await test("photos: your own folder only, readable by hub users, never overwritten", async () => {
    const mine = `people/${M.person.id}/${tag}.webp`;
    ok(await av(M).upload(mine, img(), { contentType: "image/webp" }));
    denied(await av(M).upload(mine, img(), { contentType: "image/webp", upsert: true }));
    denied(await av(M).upload(`people/${E.person.id}/${tag}.webp`, img(), { contentType: "image/webp" }));
    denied(await av(M).upload(`people/${M.person.id}/${tag}.pdf`, new Blob(["%PDF"], { type: "application/pdf" }), { contentType: "application/pdf" }));
    denied(await M.client.storage.from("decks").upload(`people/${M.person.id}/${tag}.pdf`, new Blob(["%PDF"], { type: "application/pdf" }), { contentType: "application/pdf" }));
    denied(await av(S).upload(`people/${M.person.id}/s${tag}.webp`, img(), { contentType: "image/webp" }));
    ok(await av(N).createSignedUrl(mine, 60));
    ok(await av(E).createSignedUrl(mine, 60));
    denied(await av(S).createSignedUrl(mine, 60));
    denied(await anon.storage.from("avatars").createSignedUrl(mine, 60));
    const del = await av(E).remove([mine]);
    assert.ok(del.error || del.data.length === 0, "an exec deleted someone's photo");
    assert.equal(ok(await av(M).remove([mine])).length, 1, "you can't delete your own photo");
    const byAdmin = `people/${N.person.id}/${tag}.webp`;
    ok(await av(N).upload(byAdmin, img(), { contentType: "image/webp" }));
    assert.equal(ok(await av(A).remove([byAdmin])).length, 1, "the president can't remove a photo");
  });

  await test("photo originals: only their owner can read them", async () => {
    const src = `people-src/${M.person.id}/src-${tag}.webp`;
    ok(await av(M).upload(src, img(), { contentType: "image/webp" }));
    ok(await av(M).createSignedUrl(src, 60));
    for (const u of [N, E, P, A, S]) denied(await av(u).createSignedUrl(src, 60));
    denied(await anon.storage.from("avatars").createSignedUrl(src, 60));
    denied(await av(E).upload(`people-src/${M.person.id}/e${tag}.webp`, img(), { contentType: "image/webp" }));
    denied(await av(M).upload(`people-src/${E.person.id}/m${tag}.webp`, img(), { contentType: "image/webp" }));
    const list = await av(N).list(`people-src/${M.person.id}`);
    assert.ok(list.error || list.data.length === 0, "someone else can list your originals");
    const del = await av(E).remove([src]);
    assert.ok(del.error || del.data.length === 0, "an exec deleted someone's original");
    assert.equal(ok(await av(M).remove([src])).length, 1, "you can't delete your own original");
    const notAdmin = `people-src/${N.person.id}/src-${tag}.webp`;
    ok(await av(N).upload(notAdmin, img(), { contentType: "image/webp" }));
    const adminDel = await av(A).remove([notAdmin]);
    assert.ok(adminDel.error || adminDel.data.length === 0, "the president deleted someone's original");
    assert.equal(ok(await av(N).remove([notAdmin])).length, 1);
  });

  await test("photo position and original path are checked", async () => {
    const good = { x: 0.5, y: 0.42, zoom: 2.5, rot: 90 };
    for (const bad of [
      { avatar_src_path: `people/${M.person.id}/src.webp` }, { avatar_src_path: `people-src/${E.person.id}/src.webp` },
      { avatar_src_path: `alumni/${M.person.id}/src.webp` },
      { avatar_crop: { ...good, x: 1.2 } }, { avatar_crop: { ...good, zoom: 9 } }, { avatar_crop: { ...good, zoom: 0.5 } },
      { avatar_crop: { ...good, rot: 45 } }, { avatar_crop: { ...good, x: "0.5" } }, { avatar_crop: { ...good, extra: 1 } },
      { avatar_crop: { x: 0.5, y: 0.5, zoom: 1 } }, { avatar_crop: [0.5, 0.5, 1, 0] }, { avatar_crop: "centered" },
    ]) denied(await M.client.rpc("hub_update_my_profile", { p: bad }));
    ok(await M.client.rpc("hub_update_my_profile", { p: { avatar_path: `people/${M.person.id}/a.webp`, avatar_src_path: `people-src/${M.person.id}/src.webp`, avatar_crop: good } }));
    let me = ok(await M.client.rpc("hub_me"));
    assert.equal(me.avatar_src_path, `people-src/${M.person.id}/src.webp`);
    assert.deepEqual(me.avatar_crop, good);
    ok(await M.client.rpc("hub_update_my_profile", { p: { avatar_path: "", avatar_src_path: "", avatar_crop: null } }));
    me = ok(await M.client.rpc("hub_me"));
    assert.equal(me.avatar_path, null);
    assert.equal(me.avatar_src_path, null);
    assert.equal(me.avatar_crop, null);
  });

  await test("the welcome: shown until finished, and people can only mark their own", async () => {
    ok(await admin.from("people").update({ onboarded_at: null }).in("id", [M.person.id, N.person.id]));
    assert.equal(ok(await M.client.rpc("hub_me")).onboarded, false, "a new account starts as already welcomed");
    ok(await M.client.rpc("hub_update_my_profile", { p: { onboarded: true } }));
    assert.equal(ok(await M.client.rpc("hub_me")).onboarded, true, "finishing the welcome didn't stick");
    assert.equal(ok(await N.client.rpc("hub_me")).onboarded, false, "finishing marked someone else");
    ok(await M.client.rpc("hub_update_my_profile", { p: { onboarded: false } }));
    assert.equal(ok(await M.client.rpc("hub_me")).onboarded, true, "the welcome can be reset from the page");
    await M.client.from("people").update({ onboarded_at: null }).eq("id", M.person.id);
    assert.equal(ok(await M.client.rpc("hub_me")).onboarded, true, "a member changed onboarded_at directly");
  });

  await test("alumni photos keep their original next to the photo", async () => {
    const row = ok(await A.client.from("alumni").insert({ full_name: `Alum photo ${tag}` }).select().single());
    denied(await A.client.from("alumni").update({ avatar_src_path: `people-src/${row.id}/src.webp` }).eq("id", row.id).select().single());
    denied(await A.client.from("alumni").update({ avatar_crop: { x: 0.5, y: 0.5, zoom: 12, rot: 0 } }).eq("id", row.id).select().single());
    const upd = ok(await A.client.from("alumni").update({ avatar_path: `alumni/${row.id}/a.webp`, avatar_src_path: `alumni/${row.id}/src-a.webp`, avatar_crop: { x: 0.3, y: 0.6, zoom: 1.5, rot: 0 } }).eq("id", row.id).select().single());
    assert.equal(upd.avatar_src_path, `alumni/${row.id}/src-a.webp`);
    ok(await A.client.from("alumni").delete().eq("id", row.id));
  });

  await test("alumni: the president and ticked people only; execs and members can't", async () => {
    const row = ok(await A.client.from("alumni").insert({ full_name: `Alum ${tag}`, class_year: 2025, roles: "VP", created_by: E.person.id }).select().single());
    assert.equal(row.created_by, A.person.id, "created_by wasn't forced");
    for (const [who, u] of [["exec", E], ["pl", P], ["member", M], ["new member", N], ["stranger", S], ["former", X]]) {
      const r = await u.client.from("alumni").select("id").eq("id", row.id);
      assert.ok(r.error || r.data.length === 0, `${who} read alumni`);
      const w = await u.client.from("alumni").insert({ full_name: `No ${tag}` }).select();
      assert.ok(w.error, `${who} added an alumnus`);
      const up = await u.client.from("alumni").update({ notes: "x" }).eq("id", row.id).select();
      assert.ok(up.error || up.data.length === 0, `${who} edited an alumnus`);
    }
    const ar = await anon.from("alumni").select("id");
    assert.ok(ar.error || ar.data.length === 0, "anon read alumni");
    assert.equal(ok(await M.client.rpc("hub_me")).sees_alumni, false);
    // A member can't tick themselves.
    const self = await M.client.from("people").update({ sees_alumni: true }).eq("id", M.person.id).select();
    assert.ok(self.error || self.data.length === 0, "a member gave themselves alumni access");
    ok(await A.client.from("people").update({ sees_alumni: true }).eq("id", M.person.id).select().single());
    assert.equal(ok(await M.client.rpc("hub_me")).sees_alumni, true);
    assert.equal(ok(await M.client.from("alumni").select("id").eq("id", row.id)).length, 1, "a ticked person can't read alumni");
    const mine = ok(await M.client.from("alumni").insert({ full_name: `Alum2 ${tag}`, status: "former" }).select().single());
    assert.equal(mine.created_by, M.person.id);
    const edited = ok(await M.client.from("alumni").update({ company: "Acme", verified: true, created_by: M.person.id }).eq("id", row.id).select().single());
    assert.equal(edited.created_by, A.person.id, "an edit changed who added the row");
    const pic = `alumni/${row.id}/${tag}.webp`;
    ok(await M.client.storage.from("avatars").upload(pic, img(), { contentType: "image/webp" }));
    ok(await A.client.storage.from("avatars").createSignedUrl(pic, 60));
    denied(await E.client.storage.from("avatars").createSignedUrl(pic, 60));
    denied(await N.client.storage.from("avatars").createSignedUrl(pic, 60));
    denied(await E.client.storage.from("avatars").upload(`alumni/${row.id}/e${tag}.webp`, img(), { contentType: "image/webp" }));
    ok(await M.client.from("alumni").update({ avatar_path: pic }).eq("id", row.id).select().single());
    denied(await M.client.from("alumni").update({ avatar_path: `alumni/${mine.id}/x.webp` }).eq("id", row.id));
    for (const bad of [{ linkedin_url: "http://linkedin.com/in/x" }, { last_term: "Fall 2025" }, { email: "Not An Email" }, { status: "dead" }]) {
      denied(await M.client.from("alumni").update(bad).eq("id", row.id));
    }
    assert.equal(ok(await M.client.storage.from("avatars").remove([pic])).length, 1);
    assert.equal(ok(await M.client.from("alumni").delete().in("id", [row.id, mine.id]).select()).length, 2);
    ok(await admin.from("people").update({ sees_alumni: false }).eq("id", M.person.id));
    const gone = await M.client.from("alumni").select("id");
    assert.ok(gone.error || gone.data.length === 0, "unticking didn't take alumni access away");
  });

  await test("a switched-off account loses alumni access even if ticked", async () => {
    const row = ok(await admin.from("alumni").insert({ full_name: `Off ${tag}` }).select().single());
    ok(await admin.from("people").update({ sees_alumni: true }).eq("id", Gone.person.id));
    const r = await Gone.client.from("alumni").select("id").eq("id", row.id);
    assert.ok(r.error || r.data.length === 0, "a switched-off account read alumni");
    assert.equal(ok(await admin.from("alumni").select("id").eq("id", row.id)).length, 1);
    ok(await admin.from("people").update({ sees_alumni: false }).eq("id", Gone.person.id));
    ok(await admin.from("alumni").delete().eq("id", row.id));
  });
}

// ---------- Cleanup ----------
await admin.storage.from("decks").remove([`${projOwn.id}/${tag}.pdf`]);
await admin.from("alumni").delete().like("full_name", `%${tag}%`);
await admin.from("projects").delete().in("id", [projOwn.id, projOther.id]);
await admin.from("events").delete().eq("id", event.id);
await admin.from("events").delete().like("title", `%${tag}%`);
await admin.from("members").delete().in("id", members.map((m) => m.id));
await admin.from("members").delete().like("email", `%${tag}%`);
await admin.from("tasks").delete().like("title", `%${tag}%`);
const inv = ok(await admin.from("people").select("auth_user_id").eq("id", invitee.id).single());
await admin.from("people").delete().like("full_name", `%${tag}%`);
for (const u of [A, E, P, P2, S, X, M, N, V]) await admin.auth.admin.deleteUser(u.user.id);
if (inv.auth_user_id) await admin.auth.admin.deleteUser(inv.auth_user_id);
for (const id of resetUsers) await admin.auth.admin.deleteUser(id);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
