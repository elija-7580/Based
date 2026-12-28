// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { pastedFile } from "./pastedFile.js";
import { useEffect, useRef, useState } from "react";
import { BasedButton, BasedDialog, BasedInlineForm, BasedTextArea } from "@based/ui/astryx";
import type { StoreClient } from "../worker/client.js";
import { Icon } from "../icons.js";
import { saveCapture } from "./capture.js";
import { useDraftOwner } from "../shell/draftGuard.js";
import { composerDraft } from "../shell/composerDraft.js";
import "./capture.css";

/** `inline`: schreibt auf der Seite, dort wo sie geöffnet wurde (Home, Inbox). Sonst als Fläche am Rand (⌘K) oder Blatt (Telefon). */
export function CaptureDialog({ client, initial, inline, onClose: closed }: {
  client: StoreClient; inline?: boolean; initial?: { text?: string; file?: File }; /** `next`: eine Datei, die beim Speichern dazukam und die nächste Idee wird. */ onClose: (page?: string, next?: File) => void;
}) {
  const [file, setFile] = useState<File | undefined>(initial?.file);
  // Eine begonnene Idee wartet, bis sie gesichert oder verworfen ist. Kommt der Text von außen, bleibt sie unberührt liegen.
  const [kept] = useState(() => composerDraft(initial?.text ? undefined : "idea"));
  const [begun] = useState(() => kept.read());
  const [text, setTyped] = useState(initial?.text || begun);
  const setText = (next: string) => { setTyped(next); kept.write(next); };
  const onClose = (page?: string, after?: File) => { kept.write(""); closed(page, after); };
  const [preview, setPreview] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [id] = useState(() => crypto.randomUUID());
  const submitting = useRef(false);
  // Eine Datei, die bei offenem Formular auf die Inbox gezogen wird, hängt sich hier an; der Text bleibt.
  const given = initial?.file;
  /** Während des Speicherns abgelegt: gehört nicht mehr zu dieser Idee und darf nicht mit ihr verschwinden (Astra, E1-005). */
  const next = useRef<File>(undefined);
  const attach = (f: File) => { if (submitting.current) { next.current = f; return; } setFile(f); setError(""); };
  useEffect(() => { if (given && given !== file) attach(given); }, [given]);
  useEffect(() => {
    if (!file?.type.startsWith("image/") || file.type === "image/svg+xml") { setPreview(""); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  // Zurück und jeder andere Weg hinaus fragen (Prüfung 26.12.2026, C01-1). Auf der Seite fragt das Formular selbst nach
  // dem Text; eine angehängte Datei kennt es nicht.
  const changed = text !== (initial?.text ?? "") && !!text.trim();
  useDraftOwner({
    label: "New idea", dirty: () => !submitting.current && (inline ? !!file && !changed : !!file || changed),
    save: () => submit(), discard: () => onClose(),
  });
  const submit = async (): Promise<boolean> => {
    if (submitting.current || (!file && !text.trim())) return false;
    submitting.current = true;
    setBusy(true);
    try {
      const page = await saveCapture(client, { id, source: "inbox", at: Date.now(), text, ...(file ? { file } : {}) });
      onClose(page, next.current);
      return true;
    } catch (e) {
      const late = next.current;
      next.current = undefined;
      submitting.current = false;
      if (late && !file) setFile(late);
      setError((e instanceof Error ? e.message : "Could not save. Your note is still here.") + (late && file ? ` “${late.name}” was not added. Save this first, then drop it again.` : ""));
      setBusy(false);
      return false;
    }
  };
  const choose = (input: HTMLInputElement) => {
    if (input.files?.[0]) attach(input.files[0]);
    input.value = "";
  };
  const pick = <BasedButton label={file ? "Replace file" : "Choose file"} icon={<Icon name="plus" size={16} />} disabled={busy} onClick={() => picker.current?.click()} />;
  const actions = <>
    {inline ? <span className="capture-pick">{pick}</span> : null}
    <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={() => onClose()} />
    <BasedButton label="Save to Inbox" variant="primary" keys="Mod+Enter" disabled={!file && !text.trim()} busy={busy} onClick={submit} />
  </>;
  const fields = <div className={inline ? "capture-fields form-stacked" : "capture-fields"} onPaste={(e) => {
      const image = pastedFile(e.clipboardData);
      if (image && !busy) { e.preventDefault(); attach(image); }
    }}>
      <BasedTextArea autoFocus label="Note or link" placeholder="Paste a screenshot or write a note…" rows={inline ? 3 : 4} disabled={busy} value={text} onChange={setText} />
      {preview && <img src={preview} alt="Attachment preview" />}
      {file ? <div className="capture-tools"><span>{file.name}</span><BasedButton label="Remove" variant="ghost" onClick={() => setFile(undefined)} /></div> : null}
      <div className={inline ? undefined : "capture-tools"} hidden={inline}>
        <input type="file" hidden ref={picker} onChange={(e) => choose(e.currentTarget)} />
        <input type="file" hidden ref={camera} capture="environment" accept="image/*" onChange={(e) => choose(e.currentTarget)} />
        {inline ? null : pick}
        <span className="capture-camera"><BasedButton label="Take photo" onClick={() => camera.current?.click()} /></span>
      </div>
      {inline ? null : <span className="t-desc">The original is kept on a page. You can file it from Inbox.</span>}
      {error ? <p role="alert" className="t-desc">{error}</p> : null}
    </div>;
  const same = { title: "New idea", busy, onSubmit: submit, onClose: () => onClose(), actions, children: fields };
  return inline ? <BasedInlineForm {...same} restored={!!begun} testID="capture-inline" /> : <BasedDialog open form {...same} />;
}
