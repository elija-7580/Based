// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useRef, useState } from "react";
import { BasedButton, BasedDialog, BasedTextArea } from "@based/ui/astryx";
import type { StoreClient } from "../worker/client.js";
import { Icon } from "../icons.js";
import { saveCapture } from "./capture.js";
import "./capture.css";

export function CaptureDialog({ client, initial, onClose, quick = false }: {
  client: StoreClient; quick?: boolean; initial?: { text?: string; file?: File }; onClose: (page?: string) => void;
}) {
  const [file, setFile] = useState<File | undefined>(initial?.file);
  const [text, setText] = useState(initial?.text ?? "");
  const [preview, setPreview] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [id] = useState(() => crypto.randomUUID());
  const submitting = useRef(false);
  useEffect(() => {
    if (!file?.type.startsWith("image/") || file.type === "image/svg+xml") { setPreview(""); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const submit = async () => {
    if (submitting.current || (!file && !text.trim())) return;
    submitting.current = true;
    setBusy(true);
    try {
      const page = await saveCapture(client, { id, source: "inbox", at: Date.now(), text, ...(file ? { file } : {}) });
      onClose(page);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save. Your note is still here.");
      submitting.current = false;
      setBusy(false);
    }
  };
  const choose = (input: HTMLInputElement) => {
    if (input.files?.[0]) { setFile(input.files[0]); setError(""); }
    input.value = "";
  };
  return <BasedDialog open form busy={busy} onSubmit={submit} title="Save to Inbox" onClose={() => onClose()} actions={<>
    <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={() => onClose()} />
    <BasedButton label="Save to Inbox" variant="primary" {...(quick ? { keys: "Mod+Enter" } : {})} disabled={!file && !text.trim()} busy={busy} onClick={submit} />
  </>}>
    <div className="capture-fields" onPaste={(e) => {
      const image = e.clipboardData.files[0];
      if (image && !busy) { e.preventDefault(); setFile(image); setError(""); }
    }}>
      <BasedTextArea autoFocus={quick} label="Note or link" placeholder="Paste a screenshot or write a note…" rows={4} value={text} onChange={setText} />
      {preview && <img src={preview} alt="Attachment preview" />}
      {file ? <div className="capture-tools"><span>{file.name}</span><BasedButton label="Remove" variant="ghost" onClick={() => setFile(undefined)} /></div> : null}
      <div className="capture-tools">
        <input type="file" hidden ref={picker} onChange={(e) => choose(e.currentTarget)} />
        <input type="file" hidden ref={camera} capture="environment" accept="image/*" onChange={(e) => choose(e.currentTarget)} />
        <BasedButton label={file ? "Replace file" : "Choose file"} icon={<Icon name="plus" size={16} />} onClick={() => picker.current?.click()} />
        <span className="capture-camera"><BasedButton label="Take photo" onClick={() => camera.current?.click()} /></span>
      </div>
      <span className="t-desc">The original is kept on a page. You can file it from Inbox.</span>
      {error ? <p role="alert" className="t-desc">{error}</p> : null}
    </div>
  </BasedDialog>;
}
