// Profile photos live in the private "avatars" bucket. Pages ask for many at once (a directory, a task list),
// so requests made in the same tick are signed together and each link is reused until shortly before it expires.
import { useEffect, useState } from "../vendor/preact-htm.module.js";
import { sb } from "./api.js";

const TTL = 3600; // seconds a signed link lasts
const cache = new Map(); // path -> { url, until }
const pending = new Map(); // path -> [resolve]
let timer = null;

function fresh(path) {
  const hit = cache.get(path);
  return hit && hit.until > Date.now() ? hit.url : null;
}

async function flush() {
  timer = null;
  const batch = [...pending.entries()];
  pending.clear();
  const paths = batch.map(([p]) => p);
  let links = [];
  try {
    const { data, error } = await sb().storage.from("avatars").createSignedUrls(paths, TTL);
    if (error) throw error;
    links = data || [];
  } catch (e) {
    links = [];
  }
  const until = Date.now() + (TTL - 300) * 1000;
  const byPath = new Map(links.filter((l) => l && l.signedUrl && !l.error).map((l) => [l.path, l.signedUrl]));
  for (const [path, resolvers] of batch) {
    const url = byPath.get(path) || null;
    if (url) cache.set(path, { url, until });
    for (const r of resolvers) r(url);
  }
}

/** A signed link for an avatar path, or null when it can't be read. */
export function avatarUrl(path) {
  if (!path) return Promise.resolve(null);
  const hit = fresh(path);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve) => {
    if (!pending.has(path)) pending.set(path, []);
    pending.get(path).push(resolve);
    if (!timer) timer = setTimeout(flush, 15);
  });
}

/** Drop a path from the cache after its file is replaced or removed. */
export function forgetAvatar(path) {
  if (path) cache.delete(path);
}

export function useAvatarUrl(path) {
  const [url, setUrl] = useState(() => (path ? fresh(path) : null));
  useEffect(() => {
    let live = true;
    if (!path) { setUrl(null); return; }
    const hit = fresh(path);
    if (hit) { setUrl(hit); return; }
    setUrl(null);
    avatarUrl(path).then((u) => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [path]);
  return url;
}

// Phone photos can be huge or HEIC. Draw the picture onto a canvas, center-cropped to a square, and send a
// small WebP (JPEG where the browser can't encode WebP). Browsers that can't decode the file throw here.
export async function squareImage(file, size = 320) {
  if (!file || !/^image\//.test(file.type || "") && !/\.(heic|heif)$/i.test(file.name || "")) {
    throw new Error("Choose a photo (JPG, PNG, WebP or HEIC).");
  }
  if (file.size > 15 * 1024 * 1024) throw new Error("That photo is over 15 MB. Choose a smaller one.");
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    bitmap = await new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("This browser can't open that photo. Try a JPG or PNG.")); };
      img.src = url;
    });
  }
  const w = bitmap.width, h = bitmap.height;
  const side = Math.min(w, h);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
  if (bitmap.close) bitmap.close();
  const toBlob = (type, q) => new Promise((resolve) => canvas.toBlob(resolve, type, q));
  let blob = await toBlob("image/webp", 0.85);
  if (!blob || blob.type !== "image/webp") blob = await toBlob("image/jpeg", 0.88);
  if (!blob) throw new Error("Couldn't process that photo. Try another one.");
  return blob;
}
