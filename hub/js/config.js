// Which Supabase project the hub talks to. Publishable keys are safe to ship to browsers:
// row-level security in the database is what protects the data.
const LOCAL = {
  url: "http://127.0.0.1:54321",
  key: "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH", // the Supabase CLI's fixed local key
  env: "local",
};

const PROD = {
  url: "https://psdbqkhafngzpslfuubq.supabase.co",
  key: "sb_publishable_-seEMLkjkZKmobU_hsVMlg_XE_CTIDs",
  env: "production",
};

const host = location.hostname;
export const CONFIG = host === "localhost" || host === "127.0.0.1" ? LOCAL : PROD;

// Where sign-in links and check-in links point.
export const HUB_URL = CONFIG.env === "local" ? `${location.origin}/hub/` : "https://180dcwashu.com/hub/";
