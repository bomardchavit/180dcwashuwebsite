// Public GBM check-in page. Talks to one database function (check_in), which only accepts
// entries while an exec has check-in open, and replies the same way for any email.
import { CONFIG } from "./config.js";

const $ = (id) => document.getElementById(id);
const form = $("checkin-form");
const code = $("ci-code");
const email = $("ci-email");
const error = $("ci-error");
const submit = $("ci-submit");
const STORE = "hub-checkin-email";

const params = new URLSearchParams(location.search);
const fromUrl = (params.get("code") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
if (fromUrl) code.value = fromUrl;
try { email.value = localStorage.getItem(STORE) || ""; } catch { /* private mode */ }
(code.value ? email : code).focus();

code.addEventListener("input", () => {
  const v = code.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  if (v !== code.value) code.value = v;
});

function showError(msg) {
  error.textContent = msg;
  error.hidden = !msg;
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  showError("");
  const c = code.value.trim().toUpperCase();
  const m = email.value.trim().toLowerCase();
  if (c.length !== 6) { showError("The code on the screen has 6 characters."); code.focus(); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m)) { showError("Enter your WashU email."); email.focus(); return; }
  submit.disabled = true;
  submit.textContent = "Checking in…";
  try {
    const res = await fetch(`${CONFIG.url}/rest/v1/rpc/check_in`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: CONFIG.key },
      body: JSON.stringify({ p_code: c, p_email: m }),
    });
    if (!res.ok) throw new Error("http " + res.status);
    const out = await res.json();
    if (out.ok) {
      try { localStorage.setItem(STORE, m); } catch { /* ignore */ }
      $("ci-done-text").textContent = `If ${m} is on the 180DC roster, you're checked in for ${out.event}. If an exec already marked your attendance tonight, their mark stands, so tell them if it's wrong. See you next time!`;
      $("checkin-form-view").hidden = true;
      $("checkin-done-view").hidden = false;
      $("ci-done-title").focus();
    } else {
      showError("That code isn't open right now. Check the code on the screen, or ask an exec.");
    }
  } catch {
    showError("Couldn't reach 180DC's check-in. Check your connection and try again.");
  } finally {
    submit.disabled = false;
    submit.textContent = "Check in";
  }
});

$("ci-again").addEventListener("click", () => {
  $("checkin-done-view").hidden = true;
  $("checkin-form-view").hidden = false;
  email.focus();
  email.select();
});
