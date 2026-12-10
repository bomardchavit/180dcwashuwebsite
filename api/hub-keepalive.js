// Vercel calls this once a day (see "crons" in vercel.json). Supabase pauses a free project after
// 7 days with no activity, so a daily ping keeps the Exec Hub's database awake all year, breaks included.
// These are the same public values as PROD in hub/js/config.js; keep the two in step.
const SUPABASE_URL = "https://psdbqkhafngzpslfuubq.supabase.co";
const SUPABASE_KEY = "sb_publishable_-seEMLkjkZKmobU_hsVMlg_XE_CTIDs";

module.exports = async (req, res) => {
  // Vercel sends this header on cron calls when a CRON_SECRET env var is set on the project.
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.authorization !== `Bearer ${secret}`) {
    res.status(401).json({ ok: false });
    return;
  }
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/hub_ping`, {
      method: "POST",
      headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" },
      body: "{}",
    });
    res.setHeader("Cache-Control", "no-store");
    res.status(r.ok ? 200 : 502).json({ ok: r.ok, status: r.status });
  } catch (e) {
    res.status(502).json({ ok: false, error: String(e && e.message || e) });
  }
};
