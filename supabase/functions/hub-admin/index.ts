// hub-admin: invite links for the 180 DC Hub.
//   create_invite (president only): makes a single-use sign-in link that lasts 7 days.
//   create_invites (president only): the same for up to 200 people at once.
//   redeem_invite (anyone holding a link): turns a valid link into a one-time sign-in token.
// The service key never leaves this function. Codes are stored only as SHA-256 hashes.
import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
// Prefer the new secret key (SUPABASE_SECRET_KEYS, a JSON map by key name); fall back to the legacy
// service_role key, which Supabase is retiring.
function serverKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (keys && typeof keys.default === "string" && keys.default) return keys.default;
  } catch { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}
const SERVICE_KEY = serverKey();
const HUB_URL = Deno.env.get("HUB_URL") ?? "https://180dcwashu.com/hub/";

const ORIGINS = [
  /^https:\/\/(www\.)?180dcwashu\.com$/,
  /^https:\/\/180dcwashu[a-z0-9-]*\.vercel\.app$/,
  /^http:\/\/(localhost|127\.0\.0\.1):\d+$/,
];

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const ok = ORIGINS.some((r) => r.test(origin));
  return {
    "Access-Control-Allow-Origin": ok ? origin : "https://180dcwashu.com",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function reply(req: Request, status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function sha256Hex(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// The caller's hub profile, from their access token.
async function caller(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const jwt = auth.replace(/^Bearer\s+/i, "");
  if (!jwt || jwt.startsWith("sb_")) throw new HttpError(401, "Sign in first.");
  const { data, error } = await admin.auth.getUser(jwt);
  if (error || !data.user) throw new HttpError(401, "Your session expired. Sign in again.");
  const { data: person } = await admin.from("people")
    .select("id, access, active").eq("auth_user_id", data.user.id).maybeSingle();
  if (!person || !person.active || !person.access) throw new HttpError(403, "Your account isn't set up for the hub.");
  return person as { id: string; access: string; active: boolean };
}

async function createInvite(req: Request, body: Record<string, unknown>) {
  const me = await caller(req);
  if (me.access !== "admin") throw new HttpError(403, "Only the president can create sign-in links.");
  const personId = String(body.person_id ?? "");
  const { data: person, error } = await admin.from("people")
    .select("id, full_name, email, access, active").eq("id", personId).maybeSingle();
  if (error || !person) throw new HttpError(404, "That person isn't in the hub.");
  if (!person.active || !person.access) throw new HttpError(400, `Give ${person.full_name} hub access before making a link.`);
  if (!person.email) throw new HttpError(400, `Add ${person.full_name}'s email before making a link.`);

  const code = newCode();
  const { data: expires, error: e2 } = await admin.rpc("hub_invite_create", {
    p_person: person.id, p_code_hash: await sha256Hex(code), p_created_by: me.id,
  });
  if (e2) throw new HttpError(500, "Couldn't save the link. Try again.");
  return { link: `${HUB_URL}#invite=${code}`, expires_at: expires, email: person.email, name: person.full_name };
}

// Many links at once (president only), for giving the roster accounts. Same codes, hashing and expiry as
// create_invite; people who can't get a link are listed with the reason instead.
async function createInvites(req: Request, body: Record<string, unknown>) {
  const me = await caller(req);
  if (me.access !== "admin") throw new HttpError(403, "Only the president can create sign-in links.");
  const ids = Array.isArray(body.person_ids) ? [...new Set(body.person_ids.map(String))] : [];
  if (!ids.length) throw new HttpError(400, "Pick at least one person.");
  if (ids.length > 200) throw new HttpError(400, "Make at most 200 links at a time.");
  const { data: people, error } = await admin.from("people")
    .select("id, full_name, email, access, active").in("id", ids);
  if (error) throw new HttpError(500, "Couldn't look those people up. Try again.");

  const links: Array<Record<string, unknown>> = [];
  const skipped: Array<Record<string, unknown>> = [];
  let expires: unknown = null;
  for (const p of people ?? []) {
    if (!p.active || !p.access) { skipped.push({ name: p.full_name, reason: "No hub access" }); continue; }
    if (!p.email) { skipped.push({ name: p.full_name, reason: "No email" }); continue; }
    const code = newCode();
    const { data: exp, error: e2 } = await admin.rpc("hub_invite_create", {
      p_person: p.id, p_code_hash: await sha256Hex(code), p_created_by: me.id,
    });
    if (e2) { skipped.push({ name: p.full_name, reason: "Couldn't save the link" }); continue; }
    expires = exp;
    links.push({ person_id: p.id, name: p.full_name, email: p.email, access: p.access, link: `${HUB_URL}#invite=${code}` });
  }
  return { links, skipped, expires_at: expires };
}

async function findAuthUserByEmail(email: string) {
  // Even with member accounts the hub has a few hundred sign-ins at most, so a paged scan is cheap and has no side effects.
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new HttpError(500, "Couldn't look up the account. Try again.");
    const hit = data.users.find((u) => (u.email ?? "").toLowerCase() === email);
    if (hit) return hit;
    if (data.users.length < 200) return null;
  }
  return null;
}

async function redeemInvite(_req: Request, body: Record<string, unknown>) {
  const code = String(body.code ?? "");
  if (!/^[A-Za-z0-9_-]{30,80}$/.test(code)) throw new HttpError(400, "That link isn't valid. Ask the president for a new one.");
  const { data: rows, error } = await admin.rpc("hub_invite_redeem", { p_code_hash: await sha256Hex(code) });
  if (error) throw new HttpError(500, "Couldn't check the link. Try again.");
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) throw new HttpError(400, "This link has expired or was already used. Ask the president for a new one.");

  const email = String(row.email).toLowerCase();
  let userId: string | null = null;

  if (row.auth_user_id) {
    const { data: got } = await admin.auth.admin.getUserById(row.auth_user_id);
    if (got?.user) {
      userId = got.user.id;
      if ((got.user.email ?? "").toLowerCase() !== email) {
        const { error: ue } = await admin.auth.admin.updateUserById(userId, { email, email_confirm: true });
        if (ue) throw new HttpError(409, "That email is already used by another account.");
      }
    }
  }

  if (!userId) {
    const existing = await findAuthUserByEmail(email);
    if (existing) {
      const { data: linked } = await admin.from("people").select("id").eq("auth_user_id", existing.id).maybeSingle();
      if (linked && linked.id !== row.person_id) throw new HttpError(409, "That email belongs to another hub account.");
      if (!linked) {
        // An account someone made for this address outside the hub: remove it so no password set by
        // whoever created it survives, then start clean.
        await admin.auth.admin.deleteUser(existing.id);
      } else {
        userId = existing.id;
      }
    }
  }

  if (!userId) {
    const { data: created, error: ce } = await admin.auth.admin.createUser({
      email, email_confirm: true, user_metadata: { password_set: false },
    });
    if (ce || !created.user) throw new HttpError(500, "Couldn't create the account. Try again.");
    userId = created.user.id;
  } else {
    await admin.auth.admin.updateUserById(userId, { user_metadata: { password_set: false } });
  }

  const { error: le } = await admin.from("people").update({ auth_user_id: userId }).eq("id", row.person_id);
  if (le) throw new HttpError(500, "Couldn't link the account. Try again.");

  const { data: link, error: ge } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (ge || !link?.properties?.hashed_token) throw new HttpError(500, "Couldn't start sign-in. Try again.");
  return { token_hash: link.properties.hashed_token, email };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return reply(req, 405, { error: "Use POST." });
  if (!SERVICE_KEY) return reply(req, 500, { error: "The hub isn't configured yet." });
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { return reply(req, 400, { error: "Bad request." }); }
  try {
    switch (body.action) {
      case "create_invite": return reply(req, 200, await createInvite(req, body));
      case "create_invites": return reply(req, 200, await createInvites(req, body));
      case "redeem_invite": return reply(req, 200, await redeemInvite(req, body));
      default: return reply(req, 400, { error: "Unknown action." });
    }
  } catch (e) {
    if (e instanceof HttpError) return reply(req, e.status, { error: e.message });
    console.error(e);
    return reply(req, 500, { error: "Something went wrong. Try again." });
  }
});
