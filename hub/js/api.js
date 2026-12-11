// Supabase client and every database call the hub makes.
// Access rules live in the database (row-level security); these calls never assume them.
import { CONFIG } from "./config.js";

let client = null;
export function sb() {
  if (!client) {
    if (!window.supabase || !window.supabase.createClient) throw new Error("The database library didn't load. Refresh the page.");
    client = window.supabase.createClient(CONFIG.url, CONFIG.key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: "hub-auth" },
    });
  }
  return client;
}

function must({ data, error }) {
  if (error) throw error;
  return data;
}
const from = (t) => sb().from(t);

// ---------------- Auth ----------------
export async function getSession() {
  return must(await sb().auth.getSession()).session;
}
export function onAuthChange(fn) {
  return sb().auth.onAuthStateChange((event, session) => fn(event, session)).data.subscription;
}
export async function redeemInvite(code) {
  const { token_hash } = await adminCall("redeem_invite", { code }, { anonymous: true });
  // Drop any other account's session first, so the link always signs in the person it was made for.
  await sb().auth.signOut({ scope: "local" });
  return must(await sb().auth.verifyOtp({ token_hash, type: "email" }));
}
// "Forgot your password or signing in for the first time?": the server emails a link if the email has hub
// access, and answers the same either way.
export async function sendReset(email) {
  return adminCall("send_reset", { email: email.trim().toLowerCase() }, { anonymous: true });
}
// The emailed link carries a one-time token; it's used only when the person presses Continue.
export async function redeemReset(token_hash) {
  await sb().auth.signOut({ scope: "local" });
  return must(await sb().auth.verifyOtp({ token_hash, type: "recovery" }));
}
// Supabase's default email template lands with the session already in the address bar.
export async function useRecoveryTokens(access_token, refresh_token) {
  await sb().auth.signOut({ scope: "local" });
  return must(await sb().auth.setSession({ access_token, refresh_token }));
}
export async function signInWithPassword(email, password) {
  return must(await sb().auth.signInWithPassword({ email: email.trim().toLowerCase(), password }));
}
export async function setPassword(password) {
  return must(await sb().auth.updateUser({ password, data: { password_set: true } }));
}
export async function signOut() {
  await sb().auth.signOut({ scope: "local" });
}
export async function getMe() {
  return must(await sb().rpc("hub_me"));
}

// Calls the hub-admin edge function. Invite redemption runs before sign-in, with the public key only.
export async function adminCall(action, payload = {}, { anonymous = false } = {}) {
  const headers = { "Content-Type": "application/json", apikey: CONFIG.key };
  if (!anonymous) {
    const session = await getSession();
    if (!session) throw new Error("Your session expired. Sign in again.");
    headers.Authorization = `Bearer ${session.access_token}`;
  }
  let res;
  try {
    res = await fetch(`${CONFIG.url}/functions/v1/hub-admin`, {
      method: "POST", headers, body: JSON.stringify({ action, ...payload }),
    });
  } catch {
    throw new Error("Can't reach the hub's server. Check your connection and try again.");
  }
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) throw new Error((body && body.error) || "Something went wrong. Try again.");
  return body;
}

// ---------------- Shared lookups ----------------
export async function loadBoot() {
  const [people, terms, settings] = await Promise.all([
    from("people").select("id, full_name, email, role_title, access, active, auth_user_id, member_id, avatar_path, sees_alumni").order("full_name"),
    from("terms").select("*").order("starts_on", { ascending: false }),
    from("settings").select("*").eq("id", 1).maybeSingle(),
  ]);
  return { people: must(people), terms: must(terms), settings: must(settings) };
}
export async function saveSettings(patch) {
  return must(await from("settings").update(patch).eq("id", 1).select().single());
}

// ---------------- Tasks ----------------
export async function listTasks(termId) {
  return must(await from("tasks").select("*").eq("term_id", termId).order("due_on", { nullsFirst: false }).order("created_at"));
}
export async function saveTask(row) {
  const { id, ...rest } = row;
  if (id) return must(await from("tasks").update(rest).eq("id", id).select().single());
  return must(await from("tasks").insert(rest).select().single());
}
export async function deleteTask(id) {
  must(await from("tasks").delete().eq("id", id));
}

// ---------------- Projects ----------------
export async function listProjects() {
  return must(await from("projects").select("*").order("client_name"));
}
export async function getProject(id) {
  return must(await from("projects").select("*").eq("id", id).maybeSingle());
}
export async function saveProject(row) {
  const { id, ...rest } = row;
  if (id) return must(await from("projects").update(rest).eq("id", id).select().single());
  return must(await from("projects").insert(rest).select().single());
}
export async function deleteProject(id) {
  must(await from("projects").delete().eq("id", id));
}
// Project leads can change only the deck and SOW fields of their own projects.
export async function plUpdateProject(id, { deckUrl, deckPath, sowUrl, sowStatus, clearDeck } = {}) {
  must(await sb().rpc("pl_update_project", {
    p_project: id, p_deck_url: deckUrl ?? null, p_deck_path: deckPath ?? null,
    p_sow_url: sowUrl ?? null, p_sow_status: sowStatus ?? null, p_clear_deck: !!clearDeck,
  }));
}
export async function listCheckins(projectIds) {
  if (!projectIds.length) return [];
  return must(await from("project_checkins").select("*").in("project_id", projectIds)
    .order("week_of", { ascending: false }).order("created_at", { ascending: false }));
}
export async function saveCheckin(row) {
  const { id, ...rest } = row;
  if (id) return must(await from("project_checkins").update(rest).eq("id", id).select().single());
  return must(await from("project_checkins").insert(rest).select().single());
}
export async function deleteCheckin(id) {
  must(await from("project_checkins").delete().eq("id", id));
}
export async function listCriteria() {
  return must(await from("rubric_criteria").select("*").order("kind").order("sort"));
}
export async function listScores(projectIds) {
  if (!projectIds.length) return [];
  return must(await from("project_scores").select("*").in("project_id", projectIds));
}
export async function setScore(projectId, criterionId, score, comment) {
  if (score == null) {
    must(await from("project_scores").delete().eq("project_id", projectId).eq("criterion_id", criterionId));
    return null;
  }
  return must(await from("project_scores").upsert(
    { project_id: projectId, criterion_id: criterionId, score, comment: comment || null },
    { onConflict: "project_id,criterion_id" },
  ).select().single());
}
export async function projectTeam(projectId) {
  return must(await sb().rpc("project_team", { p_project: projectId }));
}
export async function setTeam(projectId, memberIds, currentIds) {
  const add = memberIds.filter((id) => !currentIds.includes(id));
  const drop = currentIds.filter((id) => !memberIds.includes(id));
  if (drop.length) must(await from("project_members").delete().eq("project_id", projectId).in("member_id", drop));
  if (add.length) must(await from("project_members").insert(add.map((member_id) => ({ project_id: projectId, member_id }))));
}
export async function teamCounts() {
  const rows = must(await from("project_members").select("project_id"));
  const counts = {};
  for (const r of rows) counts[r.project_id] = (counts[r.project_id] || 0) + 1;
  return counts;
}

// Decks live in the private "decks" bucket under <project id>/.
export async function uploadDeck(projectId, file) {
  const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(-80) || "deck";
  const path = `${projectId}/${Date.now()}-${safe}`;
  must(await sb().storage.from("decks").upload(path, file, { contentType: file.type || undefined, upsert: false }));
  return path;
}
export async function deckLink(path) {
  return must(await sb().storage.from("decks").createSignedUrl(path, 300)).signedUrl;
}
export async function removeDeckFile(path) {
  must(await sb().storage.from("decks").remove([path]));
}

// ---------------- Members ----------------
export async function listMembers() {
  return must(await from("members").select("*").order("full_name"));
}
export async function saveMember(row) {
  const { id, ...rest } = row;
  if (id) return must(await from("members").update(rest).eq("id", id).select().single());
  return must(await from("members").insert(rest).select().single());
}
export async function deleteMember(id) {
  must(await from("members").delete().eq("id", id));
}
export async function importMembers(rows) {
  return must(await from("members").upsert(rows, { onConflict: "email" }).select());
}

// ---------------- Events & attendance ----------------
export async function listEvents() {
  return must(await from("events").select("*").order("starts_at"));
}
export async function getEvent(id) {
  return must(await from("events").select("*").eq("id", id).maybeSingle());
}
export async function saveEvent(row) {
  const { id, ...rest } = row;
  if (id) return must(await from("events").update(rest).eq("id", id).select().single());
  return must(await from("events").insert(rest).select().single());
}
export async function deleteEvent(id) {
  must(await from("events").delete().eq("id", id));
}
export async function eventTurnout() {
  return must(await from("event_turnout").select("*").order("starts_at"));
}
export async function memberAttendance() {
  return must(await from("member_attendance").select("*").order("full_name"));
}
// Roster ids of the senior advisors: they're listed at events but never expected.
export async function advisorMemberIds() {
  return new Set(must(await sb().rpc("hub_advisor_member_ids")) || []);
}
export async function listAttendance(eventId) {
  return must(await from("attendance").select("*").eq("event_id", eventId));
}
export async function setAttendance(eventId, rows) {
  if (!rows.length) return [];
  return must(await from("attendance").upsert(
    rows.map((r) => ({ event_id: eventId, member_id: r.member_id, status: r.status, source: "exec" })),
    { onConflict: "event_id,member_id" },
  ).select());
}
export async function clearAttendance(eventId, memberIds) {
  if (!memberIds.length) return;
  must(await from("attendance").delete().eq("event_id", eventId).in("member_id", memberIds));
}
export async function setCheckin(eventId, open) {
  return must(await sb().rpc("event_set_checkin", { p_event: eventId, p_open: open }));
}

// ---------------- People (hub accounts) ----------------
export async function savePerson(row) {
  const { id, ...rest } = row;
  if (id) return must(await from("people").update(rest).eq("id", id).select().single());
  return must(await from("people").insert(rest).select().single());
}
export async function createInvite(personId) {
  return adminCall("create_invite", { person_id: personId });
}
export async function createInvites(personIds) {
  return adminCall("create_invites", { person_ids: personIds });
}
// Gives roster members hub accounts (president only). Returns how many accounts were created or changed.
export async function giveMemberAccounts(memberIds, access) {
  return must(await sb().rpc("hub_member_accounts", { p_members: memberIds, p_access: access }));
}
export async function accountsForMembers(memberIds) {
  if (!memberIds.length) return [];
  return must(await from("people").select("id, full_name, email, access, active, auth_user_id, member_id").in("member_id", memberIds));
}
export async function setAccess(personIds, access) {
  if (!personIds.length) return [];
  return must(await from("people").update({ access }).in("id", personIds).select("id"));
}

// ---------------- Profiles and the directory ----------------
// Every active account's profile. Emails come back only for execs (and your own).
export async function directory() {
  return must(await sb().rpc("hub_directory"));
}
// Saves the caller's own profile. Only the keys given change; "" clears a field.
export async function updateMyProfile(patch) {
  return must(await sb().rpc("hub_update_my_profile", { p: patch }));
}
// Photos live in the private "avatars" bucket: people/<person id>/ or alumni/<alumni id>/. Each upload gets a
// new name, so a cached link never shows an old photo.
export async function uploadAvatar(kind, id, blob, prefix = "") {
  const ext = blob.type === "image/webp" ? "webp" : blob.type === "image/png" ? "png" : "jpg";
  const path = `${kind}/${id}/${prefix}${Date.now()}.${ext}`;
  must(await sb().storage.from("avatars").upload(path, blob, { contentType: blob.type, upsert: false }));
  return path;
}
export async function removeAvatarFile(path) {
  if (!path) return;
  must(await sb().storage.from("avatars").remove([path]));
}
export async function downloadAvatar(path) {
  return must(await sb().storage.from("avatars").download(path));
}
// Marks the first-login welcome as done (finished or skipped).
export async function finishWelcome() {
  return must(await sb().rpc("hub_update_my_profile", { p: { onboarded: true } }));
}

// ---------------- Alumni ----------------
export async function listAlumni() {
  return must(await from("alumni").select("*").order("class_year", { ascending: false, nullsFirst: false }).order("full_name"));
}
export async function saveAlumnus(row) {
  const { id, created_at, updated_at, created_by, ...rest } = row;
  if (id) return must(await from("alumni").update(rest).eq("id", id).select().single());
  return must(await from("alumni").insert(rest).select().single());
}
export async function deleteAlumnus(id) {
  must(await from("alumni").delete().eq("id", id));
}
export async function importAlumni(rows) {
  if (!rows.length) return [];
  return must(await from("alumni").insert(rows).select("id"));
}
export async function setSeesAlumni(personId, on) {
  return must(await from("people").update({ sees_alumni: on }).eq("id", personId).select("id, sees_alumni").single());
}

// ---------------- What members see ----------------
// The term's events and milestones for the caller's account type. Execs can preview another type.
export async function timeline(termId, as = null) {
  return must(await sb().rpc("hub_timeline", { p_term: termId, p_as: as }));
}
export async function myAttendance() {
  return must(await sb().rpc("hub_my_attendance"));
}
export async function myProjects() {
  return must(await sb().rpc("hub_my_projects"));
}

// ---------------- Backup ----------------
// Every row of every table. The API returns at most 1,000 rows per request, so each table is read in
// pages, ordered by its primary key so no row is skipped or repeated between pages.
const BACKUP_TABLES = {
  settings: ["id"], terms: ["id"], people: ["id"], members: ["id"], tasks: ["id"], projects: ["id"],
  project_members: ["project_id", "member_id"], project_checkins: ["id"], rubric_criteria: ["id"],
  project_scores: ["project_id", "criterion_id"], events: ["id"], attendance: ["event_id", "member_id"],
  alumni: ["id"],
};
const PAGE = 1000;
export async function exportAll() {
  const out = {
    exported_at: new Date().toISOString(),
    note: "Database rows only. Uploaded deck files and profile photos are not included: download decks from each project's Final deck card.",
  };
  for (const [t, keys] of Object.entries(BACKUP_TABLES)) {
    const rows = [];
    for (let start = 0; ; start += PAGE) {
      let q = from(t).select("*");
      for (const k of keys) q = q.order(k);
      const page = must(await q.range(start, start + PAGE - 1));
      rows.push(...page);
      if (page.length < PAGE) break;
    }
    out[t] = rows;
  }
  return out;
}
