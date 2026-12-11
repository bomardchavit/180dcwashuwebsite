// Profile photo cropper: drag to move, pinch / wheel / slider to zoom, rotate, keyboard too.
// A crop is stored as { x, y, zoom, rot }: x and y are the center of the frame as fractions of the rotated
// picture (0..1), zoom is 1 (the picture just covers the frame) to 8, rot is 0, 90, 180 or 270 degrees.
// The frame is the saved square (the Directory shows all of it); round photos show the circle inside it.
// The same numbers drive the on-screen stage, the previews and the saved 512px file, so what people
// see while they adjust is exactly what gets saved.
import { html, useEffect, useLayoutEffect, useRef, useState } from "../vendor/preact-htm.module.js";
import { Icon } from "./icons.js";

export const MAX_ZOOM = 8;
const SOURCE_MAX = 1600; // longest side of the copy we keep for re-adjusting later
const OUT = 512; // saved photo size
const LIMIT = 2 * 1024 * 1024; // the bucket's per-file limit

export const DEFAULT_CROP = Object.freeze({ x: 0.5, y: 0.5, zoom: 1, rot: 0 });

/** Turn a picked file into a canvas no bigger than 1600px, the right way up. Throws a friendly Error. */
export async function decodePhoto(file) {
  const okType = /^image\//.test(file.type || "") || /\.(heic|heif|jpe?g|png|webp|gif|avif)$/i.test(file.name || "");
  if (!file || !okType) throw new Error("Choose a photo (JPG, PNG, WebP or HEIC).");
  if (file.size > 25 * 1024 * 1024) throw new Error("That photo is over 25 MB. Choose a smaller one.");
  return toCanvas(await decodeBlob(file), SOURCE_MAX);
}

/** Load a stored photo (the kept original or the saved square) back into a canvas for re-adjusting. */
export async function decodeStored(blob) {
  return toCanvas(await decodeBlob(blob), SOURCE_MAX);
}

async function decodeBlob(blob) {
  try {
    return await createImageBitmap(blob, { imageOrientation: "from-image" });
  } catch {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(blob);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("This browser can't open that photo. Try a JPG or PNG.")); };
      img.src = url;
    });
  }
}

function toCanvas(img, max) {
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  if (!w || !h) throw new Error("That photo looks empty. Try another one.");
  const k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; // transparent PNGs get a white background, as JPEG would anyway
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = "high";
  g.drawImage(img, 0, 0, c.width, c.height);
  if (img.close) img.close();
  return c;
}

/** WebP where the browser can encode it (not Safari), else JPEG; stepped down until it fits the 2 MB limit. */
export async function canvasBlob(canvas) {
  const toBlob = (type, q) => new Promise((resolve) => canvas.toBlob(resolve, type, q));
  for (const q of [0.88, 0.78, 0.66, 0.5]) {
    let blob = await toBlob("image/webp", q);
    if (!blob || blob.type !== "image/webp") blob = await toBlob("image/jpeg", q);
    if (!blob) break;
    if (blob.size <= LIMIT) return blob;
  }
  throw new Error("Couldn't shrink that photo enough to save. Try another one.");
}

// ---------- Crop math ----------
const turned = (rot) => rot === 90 || rot === 270;
function dims(src, rot) {
  return turned(rot) ? { rw: src.height, rh: src.width } : { rw: src.width, rh: src.height };
}

/** Keep zoom in range and the circle fully covered by the picture. */
export function clampCrop(src, c) {
  const rot = [0, 90, 180, 270].includes(c.rot) ? c.rot : 0;
  const zoom = Math.min(MAX_ZOOM, Math.max(1, Number.isFinite(c.zoom) ? c.zoom : 1));
  const { rw, rh } = dims(src, rot);
  const side = Math.min(rw, rh) / zoom; // circle diameter in picture pixels
  const hx = side / 2 / rw, hy = side / 2 / rh;
  const clamp = (v, lo, hi) => (lo > hi ? 0.5 : Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : 0.5)));
  return { x: clamp(c.x, hx, 1 - hx), y: clamp(c.y, hy, 1 - hy), zoom, rot };
}

/** Draw the picture into a 2D context so the crop circle (diameter d, centered at cx, cy) shows crop c. */
export function drawCrop(g, src, c, d, cx, cy) {
  const { rw, rh } = dims(src, c.rot);
  const k = d / (Math.min(rw, rh) / c.zoom); // screen pixels per picture pixel
  g.save();
  g.translate(cx, cy);
  g.scale(k, k);
  g.translate(-c.x * rw, -c.y * rh);
  g.translate(rw / 2, rh / 2);
  g.rotate((c.rot * Math.PI) / 180);
  g.imageSmoothingQuality = "high";
  g.drawImage(src, -src.width / 2, -src.height / 2);
  g.restore();
}

/** The saved square: 512px (smaller if the picture itself is small), as a Blob. */
export async function renderCrop(src, crop) {
  const c = clampCrop(src, crop);
  const { rw, rh } = dims(src, c.rot);
  const native = Math.min(rw, rh) / c.zoom;
  const size = Math.max(96, Math.min(OUT, Math.round(native)));
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, size, size);
  drawCrop(g, src, c, size, size / 2, size / 2);
  return canvasBlob(canvas);
}

/** Rotate a quarter turn clockwise, keeping the same spot of the picture in the middle. */
function rotateCrop(c) {
  return { ...c, rot: (c.rot + 90) % 360, x: 1 - c.y, y: c.x };
}

/** A stored crop from the database, checked; anything odd falls back to the default. */
export function parseCrop(v) {
  if (!v || typeof v !== "object") return { ...DEFAULT_CROP };
  const n = (x, d) => (typeof x === "number" && Number.isFinite(x) ? x : d);
  return { x: n(v.x, 0.5), y: n(v.y, 0.5), zoom: n(v.zoom, 1), rot: [0, 90, 180, 270].includes(v.rot) ? v.rot : 0 };
}

// ---------- The cropper ----------
/**
 * source: a canvas from decodePhoto/decodeStored. initial: a crop. onSave(crop) may be async; busy disables it.
 * saveLabel names the action ("Save photo", "Use this photo").
 */
// With `tile`, the previews include the square Directory tile; alumni photos only ever show round.
export function Cropper({ source, initial, onSave, onCancel, busy, saveLabel = "Save photo", cancelLabel = "Cancel", tile = true, note }) {
  const previews = tile
    ? [{ px: 120, shape: "round" }, { px: 88, shape: "tile" }, { px: 28, shape: "round" }]
    : [{ px: 120, shape: "round" }, { px: 40, shape: "round" }, { px: 28, shape: "round" }];
  if (!note) note = tile ? "Your profile, your Directory tile and the sidebar. Round photos show what's inside the dashed circle." : "Round, as it shows in the list and on the card.";
  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const previewRefs = [useRef(null), useRef(null), useRef(null)];
  const [crop, setCrop] = useState(() => clampCrop(source, initial || DEFAULT_CROP));
  const [size, setSize] = useState(300);
  const [dragging, setDragging] = useState(false);
  const cropRef = useRef(crop);
  cropRef.current = crop;
  const pointers = useRef(new Map());
  const pinch = useRef(null);
  const frame = useRef(0);

  useEffect(() => { setCrop(clampCrop(source, initial || DEFAULT_CROP)); }, [source]);

  // The stage is a square that fills the space it's given, up to 340px.
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setSize(Math.max(180, Math.round(el.clientWidth)));
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(el);
    return () => ro && ro.disconnect();
  }, []);

  const d = Math.round(size * 0.82); // the frame's side on screen

  // Draw the stage and the previews (once per animation frame at most).
  useEffect(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cv = canvasRef.current;
      if (cv) {
        cv.width = size * dpr;
        cv.height = size * dpr;
        const g = cv.getContext("2d");
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, size, size);
        drawCrop(g, source, crop, d, size / 2, size / 2);
      }
      previews.forEach(({ px }, i) => {
        const p = previewRefs[i].current;
        if (!p) return;
        p.width = px * dpr;
        p.height = px * dpr;
        const g = p.getContext("2d");
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.fillStyle = "#fff";
        g.fillRect(0, 0, px, px);
        drawCrop(g, source, crop, px, px / 2, px / 2);
      });
    });
    return () => cancelAnimationFrame(frame.current);
  }, [crop, size, source]);

  const update = (fn) => setCrop((c) => clampCrop(source, fn(c)));
  // Screen pixels -> fraction of the rotated picture.
  const perPx = (c) => {
    const { rw, rh } = dims(source, c.rot);
    const k = d / (Math.min(rw, rh) / c.zoom);
    return { fx: 1 / (k * rw), fy: 1 / (k * rh) };
  };
  const moveBy = (dx, dy) => update((c) => { const { fx, fy } = perPx(c); return { ...c, x: c.x - dx * fx, y: c.y - dy * fy }; });
  const zoomTo = (z) => update((c) => ({ ...c, zoom: z }));

  const onPointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === "mouse") return;
    e.currentTarget.setPointerCapture && e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: cropRef.current.zoom };
    }
    setDragging(true);
  };
  const onPointerMove = (e) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const now = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, now);
    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.current.dist > 0) zoomTo(pinch.current.zoom * (dist / pinch.current.dist));
      // Two fingers moving together also pan, by half each finger's share.
      moveBy((now.x - prev.x) / 2, (now.y - prev.y) / 2);
    } else {
      moveBy(now.x - prev.x, now.y - prev.y);
    }
  };
  const onPointerUp = (e) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (!pointers.current.size) setDragging(false);
  };

  // Wheel and trackpad pinch zoom (needs a non-passive listener to keep the page from scrolling).
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e) => {
      e.preventDefault();
      const step = e.ctrlKey ? 0.01 : 0.0022; // trackpad pinch arrives as ctrl+wheel with small deltas
      update((c) => ({ ...c, zoom: c.zoom * Math.exp(-e.deltaY * step) }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [source, d]);

  const onKeyDown = (e) => {
    const big = e.shiftKey ? 5 : 1;
    const step = (d / 40) * big;
    const k = e.key;
    if (k === "ArrowLeft") moveBy(-step, 0);
    else if (k === "ArrowRight") moveBy(step, 0);
    else if (k === "ArrowUp") moveBy(0, -step);
    else if (k === "ArrowDown") moveBy(0, step);
    else if (k === "+" || k === "=") update((c) => ({ ...c, zoom: c.zoom * 1.12 }));
    else if (k === "-" || k === "_") update((c) => ({ ...c, zoom: c.zoom / 1.12 }));
    else if (k === "r" || k === "R") update(rotateCrop);
    else if (k === "0") setCrop(clampCrop(source, DEFAULT_CROP));
    else return;
    e.preventDefault();
  };

  // The slider runs on a log scale so 1x-2x gets as much room as 4x-8x.
  const sliderVal = Math.round((Math.log(crop.zoom) / Math.log(MAX_ZOOM)) * 1000);
  const fromSlider = (v) => Math.exp((Number(v) / 1000) * Math.log(MAX_ZOOM));
  const zoomText = `${crop.zoom.toFixed(1)}x`;
  const changed = Math.abs(crop.zoom - 1) > 0.01 || crop.rot !== 0 || Math.abs(crop.x - 0.5) > 0.005 || Math.abs(crop.y - 0.5) > 0.005;

  return html`<div class="cropper">
    <div class="cropper__main">
      <div ref=${stageRef} class=${"cropper__stage" + (dragging ? " is-dragging" : "")} tabindex="0" role="group"
        aria-roledescription="photo cropper"
        aria-label="Photo position. Drag, or use the arrow keys, to move it. Plus and minus zoom, R turns it. The square is the saved photo; round photos show the circle inside it."
        onPointerDown=${onPointerDown} onPointerMove=${onPointerMove} onPointerUp=${onPointerUp} onPointerCancel=${onPointerUp}
        onKeyDown=${onKeyDown} style=${`--d:${d}px`}>
        <canvas ref=${canvasRef} style=${`width:${size}px;height:${size}px`} aria-hidden="true"></canvas>
        <div class="cropper__mask" aria-hidden="true"></div>
        <div class="cropper__ring" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
        <div class="cropper__circle" aria-hidden="true"></div>
        <span class="cropper__hint" aria-hidden="true"><${Icon} name="move" size=${14} />Drag to move</span>
      </div>
      <div class="cropper__tools">
        <button class="icon-btn" type="button" aria-label="Zoom out" onClick=${() => update((c) => ({ ...c, zoom: c.zoom / 1.2 }))}><${Icon} name="minus" /></button>
        <input class="cropper__zoom" type="range" min="0" max="1000" step="1" value=${sliderVal} aria-label="Zoom" aria-valuetext=${zoomText}
          style=${`--p:${sliderVal / 10}%`} onInput=${(e) => zoomTo(fromSlider(e.currentTarget.value))} />
        <button class="icon-btn" type="button" aria-label="Zoom in" onClick=${() => update((c) => ({ ...c, zoom: c.zoom * 1.2 }))}><${Icon} name="plus" /></button>
        <span class="cropper__zoomtext num" aria-hidden="true">${zoomText}</span>
      </div>
      <div class="cropper__tools">
        <button class="btn btn--quiet btn--sm" type="button" onClick=${() => update(rotateCrop)}><${Icon} name="rotate" />Turn</button>
        <button class="btn btn--quiet btn--sm" type="button" disabled=${!changed} onClick=${() => setCrop(clampCrop(source, DEFAULT_CROP))}><${Icon} name="reset" />Reset</button>
      </div>
    </div>
    <div class="cropper__side">
      <p class="label">Preview</p>
      <div class="cropper__previews" aria-hidden="true">
        ${previews.map((v, i) => html`<canvas key=${v.px + v.shape} ref=${previewRefs[i]} class=${"is-" + v.shape} style=${`width:${v.px}px;height:${v.px}px`}></canvas>`)}
      </div>
      <p class="xs muted">${note}</p>
    </div>
    <div class="form-actions cropper__actions">
      <button class="btn btn--ghost" type="button" onClick=${onCancel} disabled=${busy}>${cancelLabel}</button>
      <button class="btn btn--dark" type="button" data-autofocus disabled=${busy} onClick=${() => onSave(cropRef.current)}>${busy ? "Saving…" : saveLabel}</button>
    </div>
    <span class="sr-only" aria-live="polite">Zoom ${zoomText}${crop.rot ? `, turned ${crop.rot} degrees` : ""}</span>
  </div>`;
}

/** Drag-and-drop or click-to-pick target. onFile(file) gets the first image dropped or chosen. */
export function PhotoDrop({ onFile, children, label = "Choose a photo", disabled, class: cls = "" }) {
  const input = useRef(null);
  const [over, setOver] = useState(false);
  const pick = () => !disabled && input.current && input.current.click();
  return html`<div class=${"photo-drop " + cls + (over ? " is-over" : "")}
    onDragOver=${(e) => { if (disabled) return; e.preventDefault(); setOver(true); }}
    onDragLeave=${() => setOver(false)}
    onDrop=${(e) => { e.preventDefault(); setOver(false); if (disabled) return; const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) onFile(f); }}>
    ${children(pick)}
    <input ref=${input} class="sr-only" type="file" accept="image/*" aria-label=${label} tabindex="-1"
      onChange=${(e) => { const f = e.currentTarget.files && e.currentTarget.files[0]; e.currentTarget.value = ""; if (f) onFile(f); }} />
  </div>`;
}

