// Choosing, adjusting and removing a profile photo, shared by Account, the welcome steps and the alumni editor.
// Saving uploads the square everyone sees plus (for a new picture) the original, records the crop, and only
// then deletes the old files, so a failed save never leaves someone without a photo.
import { html, useState } from "../vendor/preact-htm.module.js";
import * as api from "./api.js";
import { Avatar, Modal, toast, toastError, confirmDialog } from "./ui.js";
import { Icon } from "./icons.js";
import { forgetAvatar } from "./avatars.js";
import { Cropper, PhotoDrop, decodePhoto, decodeStored, canvasBlob, renderCrop, parseCrop, clampCrop, DEFAULT_CROP } from "./cropper.js";
import { burstAt } from "./motion.js";

const round = (c) => ({ x: +c.x.toFixed(4), y: +c.y.toFixed(4), zoom: +c.zoom.toFixed(3), rot: c.rot });

/**
 * kind: "people" | "alumni"; id: the row's id; current: { avatar_path, avatar_src_path, avatar_crop };
 * persist(patch): saves { avatar_path, avatar_src_path, avatar_crop } on the row and resolves when done;
 * onDone(patch): after a save or removal (refresh the page's copy).
 */
export function usePhotoFlow({ kind, id, current, persist, onDone }) {
  const [session, setSession] = useState(null); // { source, crop, srcBlob?, keepSrc? }
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  const chooseFile = async (file) => {
    setLoading(true);
    try {
      const source = await decodePhoto(file);
      setSession({ source, crop: { ...DEFAULT_CROP }, fresh: true });
    } catch (x) { toastError(x, "That photo didn't open. Try a JPG or PNG."); }
    setLoading(false);
  };

  // Re-open the saved photo. Photos saved before originals were kept use the square itself as the original.
  const adjust = async () => {
    if (!current.avatar_path) return;
    setLoading(true);
    try {
      if (current.avatar_src_path) {
        const blob = await api.downloadAvatar(current.avatar_src_path);
        setSession({ source: await decodeStored(blob), crop: parseCrop(current.avatar_crop), keepSrc: true });
      } else {
        const blob = await api.downloadAvatar(current.avatar_path);
        setSession({ source: await decodeStored(blob), crop: { ...DEFAULT_CROP }, srcBlob: blob });
      }
    } catch (x) { toastError(x, "Your photo didn't load. Refresh and try again."); }
    setLoading(false);
  };

  const save = async (crop) => {
    if (!session) return false;
    setBusy(true);
    const made = [];
    try {
      const c = round(clampCrop(session.source, crop));
      let srcPath = session.keepSrc ? current.avatar_src_path : null;
      if (!session.keepSrc) {
        const srcBlob = session.srcBlob || await canvasBlob(session.source);
        // A person's original goes where only they can read it (people-src/); alumni originals stay with the photo.
        srcPath = await api.uploadAvatar(kind === "people" ? "people-src" : kind, id, srcBlob, "src-");
        made.push(srcPath);
      }
      const cropPath = await api.uploadAvatar(kind, id, await renderCrop(session.source, c));
      made.push(cropPath);
      const patch = { avatar_path: cropPath, avatar_src_path: srcPath, avatar_crop: c };
      await persist(patch);
      const old = [current.avatar_path, srcPath !== current.avatar_src_path ? current.avatar_src_path : null].filter(Boolean);
      for (const p of old) { forgetAvatar(p); api.removeAvatarFile(p).catch(() => {}); }
      setSession(null);
      onDone && onDone(patch);
      return true;
    } catch (x) {
      for (const p of made) api.removeAvatarFile(p).catch(() => {});
      toastError(x, "Your photo didn't save. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const remove = async ({ ask = true } = {}) => {
    if (ask && !(await confirmDialog({ title: "Remove this photo?", body: "Initials show instead.", confirmLabel: "Remove" }))) return false;
    setBusy(true);
    try {
      const patch = { avatar_path: null, avatar_src_path: null, avatar_crop: null };
      await persist(patch);
      for (const p of [current.avatar_path, current.avatar_src_path].filter(Boolean)) { forgetAvatar(p); api.removeAvatarFile(p).catch(() => {}); }
      onDone && onDone(patch);
      toast("Photo removed.");
      return true;
    } catch (x) { toastError(x); return false; }
    finally { setBusy(false); }
  };

  return { session, busy, loading, chooseFile, adjust, save, remove, cancel: () => setSession(null) };
}

/** Avatar with Add / Change / Adjust / Remove, drag-and-drop, and the cropper in a dialog. */
export function PhotoControls({ flow, name, path, size = "lg", hint = "Drag a photo here or choose one. You can move and zoom it next.", onSaved, title = "Move and zoom your photo", tile = true, note }) {
  const busy = flow.busy || flow.loading;
  const saveAndCheer = async (crop) => {
    const ok = await flow.save(crop);
    if (ok) { toast("Photo saved."); burstAt(document.querySelector(".photo-pick .avatar")); onSaved && onSaved(); }
  };
  return html`<div>
    <${PhotoDrop} onFile=${flow.chooseFile} disabled=${busy} label="Choose a photo" class="photo-pick">
      ${(pick) => html`
        <button class="photo-pick__avatar" type="button" onClick=${pick} disabled=${busy} aria-label=${path ? "Change photo" : "Add a photo"}>
          <${Avatar} name=${name} path=${path} size=${size} />
          <span class="photo-pick__cam" aria-hidden="true"><${Icon} name="camera" size=${16} /></span>
        </button>
        <div class="stack" style="gap:6px">
          <div class="row">
            <button class="btn btn--ghost btn--sm" type="button" disabled=${busy} onClick=${pick}><${Icon} name="upload" />${flow.loading ? "Opening…" : path ? "Change photo" : "Add a photo"}</button>
            ${path ? html`<button class="btn btn--ghost btn--sm" type="button" disabled=${busy} onClick=${flow.adjust}><${Icon} name="crop" />Adjust</button>` : null}
            ${path ? html`<button class="btn btn--quiet btn--sm" type="button" disabled=${busy} onClick=${() => flow.remove()}>Remove</button>` : null}
          </div>
          <span class="xs muted">${hint}</span>
        </div>`}
    <//>
    ${flow.session ? html`<${Modal} title=${title} onClose=${() => !flow.busy && flow.cancel()} labelId="crop-title" wide>
      <${Cropper} source=${flow.session.source} initial=${flow.session.crop} busy=${flow.busy} onCancel=${flow.cancel} onSave=${saveAndCheer} tile=${tile} note=${note} />
    <//>` : null}
  </div>`;
}
