// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: Anhänge ansehen, ohne sie zu laden (Maßstab Apple Mail: Übersicht mit der Leertaste). Die Vorschau steht an der
// Stelle der Unterhaltung, nicht in einem Fenster; Esc führt zurück zur Nachricht. Angezeigt wird mit denselben
// Bausteinen wie in Drive (drive/FilePreview.tsx). Bilder stehen außerdem gleich unter dem Text.
import { previewKind, writeZip } from "@based/core";
import type { MailAttachment, MailMessage } from "@based/brain/mail";
import { BasedButton, BasedIconButton } from "@based/ui/astryx";
import { useEffect, useRef, useState } from "react";
import { FilePreview, useBlobURL } from "../drive/FilePreview.js";
import { Icon } from "../icons.js";
import { isGuest } from "../shell/guest.js";
import type { StoreClient } from "../worker/client.js";
import { fileSize } from "./body.js";
import type { MailStore } from "./store.js";

/** So viele Bilder bis zu dieser Größe stehen gleich in der Nachricht; der Rest wartet auf einen Klick. */
const INLINE_IMAGES = 6, INLINE_BYTES = 8 << 20;
const nameOf = (a: MailAttachment) => a.filename || "attachment";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Bytes unter diesem Namen sichern (über einen unsichtbaren Link, wie die Exporte). */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Alle Anhänge als ein ZIP; gleiche Namen bekommen eine Nummer. */
export async function saveAll(store: MailStore, m: MailMessage, files: readonly MailAttachment[], name: string) {
  const used = new Set<string>();
  const entries = [];
  for (const a of files) {
    const dot = nameOf(a).lastIndexOf("."), stem = dot > 0 ? nameOf(a).slice(0, dot) : nameOf(a), ext = dot > 0 ? nameOf(a).slice(dot) : "";
    let path = nameOf(a);
    for (let n = 2; used.has(path.toLowerCase()); n++) path = `${stem} ${n}${ext}`;
    used.add(path.toLowerCase());
    entries.push({ path, data: new Uint8Array(await (await store.attachment(m.id, a.id)).arrayBuffer()) });
  }
  saveBlob(new Blob([writeZip(entries) as BlobPart], { type: "application/zip" }), name);
}

/** Bytes eines Anhangs; `undefined`, solange geladen wird. */
function useAttachment(store: MailStore, messageId: string, id: string | undefined, attempt = 0) {
  const [data, setData] = useState<{ id: string; bytes?: ArrayBuffer; error?: string }>();
  useEffect(() => {
    if (!id) return;
    let alive = true;
    setData(undefined);
    void store.attachment(messageId, id).then((b) => b.arrayBuffer()).then((bytes) => { if (alive) setData({ id, bytes }); }, (e: unknown) => { if (alive) setData({ id, error: message(e) }); });
    return () => { alive = false; };
  }, [store, messageId, id, attempt]);
  return data?.id === id ? data : undefined;
}

function InlineImage({ store, m, a }: { store: MailStore; m: MailMessage; a: MailAttachment }) {
  const url = useBlobURL(useAttachment(store, m.id, a.id)?.bytes);
  // Der Knopf mit dem Dateinamen darunter öffnet dasselbe mit der Tastatur.
  return url ? <img className="mail-image" src={url} alt={nameOf(a)} title={nameOf(a)} draggable={false} onClick={() => store.showPreview(m.id, a.id)} data-testid="mail-image" /> : null;
}

/** Angehängte Bilder unter dem Text der Nachricht. */
export function InlineImages({ store, m, files }: { store: MailStore; m: MailMessage; files: readonly MailAttachment[] }) {
  const images = files.filter((a) => a.size <= INLINE_BYTES && previewKind(nameOf(a), a.contentType) === "image").slice(0, INLINE_IMAGES);
  return images.length ? <div className="mail-images">{images.map((a) => <InlineImage key={a.id} store={store} m={m} a={a} />)}</div> : null;
}

/** Die Vorschau an der Stelle der Unterhaltung. */
export function AttachmentPreview({ store, client, m, id }: { store: MailStore; client: StoreClient | undefined; m: MailMessage; id: string }) {
  const files = m.attachments.filter((a) => !a.inline);
  const at = files.findIndex((a) => a.id === id);
  const file = files[at];
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const data = useAttachment(store, m.id, file?.id, attempt);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { body.current?.focus({ preventScroll: true }); }, [id]);
  // Zurück zur Nachricht: der Fokus steht wieder auf dem Knopf der Datei.
  const shown = useRef(id);
  shown.current = id;
  useEffect(() => () => { requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-mail-file="${CSS.escape(shown.current)}"] button`)?.focus({ preventScroll: true })); }, []);
  if (!file) return null;
  const name = nameOf(file);
  const download = () => {
    if (data?.bytes) saveBlob(new Blob([data.bytes], { type: "application/octet-stream" }), name);
  };
  const toDrive = async () => {
    if (!client || !data?.bytes) return;
    setSaving(true);
    try {
      const asset = await client.assetPut(name, data.bytes.slice(0), file.contentType || undefined);
      await client.drive({ op: "addFile", asset: { ...asset } });
      store.notify(`Saved “${name}” to Drive`);
    } catch (e) { store.notify(`Not saved. ${message(e)}`, "error"); }
    finally { setSaving(false); }
  };
  const writable = !!client && !isGuest() && client.getState().status.state !== "readonly";
  return (
    <section className="mail-reader mail-preview" aria-label={`Attachment ${name}`} data-testid="mail-preview">
      <header className="mail-reader-bar">
        <BasedIconButton label="Back to the message" tooltip="Back to the message (Esc)" icon={<Icon name="back" />} onClick={() => store.closePreview()} testID="mail-preview-back" />
        <h2 className="t-label mail-preview-name" title={name}>{name}</h2>
        <p className="t-meta mail-preview-meta">{fileSize(file.size)}{files.length > 1 ? ` · ${at + 1} of ${files.length}` : ""}</p>
        <div className="mail-reader-tools">
          {files.length > 1 ? <>
            <BasedIconButton label="Previous attachment" tooltip="Previous (←)" icon={<Icon name="back" />} disabled={at === 0} onClick={() => store.stepPreview(-1)} testID="mail-preview-prev" />
            <BasedIconButton label="Next attachment" tooltip="Next (→)" icon={<Icon name="forward" />} disabled={at === files.length - 1} onClick={() => store.stepPreview(1)} testID="mail-preview-next" />
          </> : null}
          {writable ? <BasedButton label="Save to Drive" variant="ghost" icon={<Icon name="drive" size={16} />} disabled={!data?.bytes} busy={saving} onClick={() => void toDrive()} /> : null}
          <BasedButton label="Download" icon={<Icon name="download" size={16} />} disabled={!data?.bytes} onClick={download} />
        </div>
      </header>
      <div className="mail-preview-body drive-file-body" ref={body} tabIndex={-1}>
        {!data ? <p className="t-desc drive-file-note" role="status">Loading attachment…</p>
          : data.bytes ? <FilePreview key={file.id} file={{ name, mime: file.contentType }} bytes={data.bytes} onDownload={download} />
          : (
            <div className="mail-list-empty" role="alert">
              <p className="t-label">This attachment could not be loaded</p>
              <p className="t-desc">{data.error}</p>
              <div className="mail-empty-action"><BasedButton label="Try again" onClick={() => setAttempt((n) => n + 1)} /></div>
            </div>
          )}
      </div>
    </section>
  );
}
