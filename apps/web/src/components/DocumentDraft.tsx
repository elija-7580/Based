// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useState, useSyncExternalStore, type Ref } from "react";
import { BasedIconButton } from "@based/ui/astryx";
import { pastedSecret } from "@based/brain/secrets";
import { Icon } from "../icons.js";
import { DOCUMENT_MARK } from "../chat/sendMainTurn.js";
import { AttachmentPicker, type AttachmentOpener } from "./AttachmentPicker.js";

type Attachment = { id: number; name: string; recipient: string | undefined; text?: string; error?: string };
type State = { files: readonly Attachment[]; busy: boolean; sending: boolean; error?: string };
const empty: State = { files: [], busy: false, sending: false };
const types = ".pdf,.txt,.csv,.tsv,.md,.markdown,.docx,.xlsx,.pptx,.json,.jsonl,.js,.ts,.jsx,.tsx,.py,.rb,.rs,.go,.java,.kt,.swift,.c,.h,.cpp,.hpp,.cs,.php,.sh,.css,.html,.xml,.yml,.yaml,.sql,.toml,.mjs,.cjs,.diff,.patch";
const office = /\.(docx|xlsx|pptx)$/i;
const maxChars = 80_000;
const limits = "PDF (80 pages), text, CSV, Markdown, JSON, code · 12 MB each · DOCX, XLSX, PPTX · 8 MB each · 80,000 characters total";
const tooLong = "Choose shorter documents (up to 80,000 characters total).";
const changed = "Recipient or model changed. Switch back or reattach the document.";

export async function readDocument(file: File) {
  const extension = file.name.match(/\.[^.]+$/)?.[0]?.toLowerCase();
  if (!extension || !types.split(",").includes(extension))
    throw new Error(/\.(doc|xls|ppt|odt|ods|odp|rtf|pages|numbers|key)$/i.test(file.name)
      ? "Export this file as PDF, CSV or a modern Office document first."
      : "Unsupported file type. Choose PDF, TXT, CSV, Markdown, DOCX, XLSX, PPTX, JSON, source code, PNG or JPEG.");
  const maxMB = office.test(file.name) ? 8 : 12;
  if (file.size > maxMB * 1024 * 1024) throw new Error("Choose a document up to " + maxMB + " MB.");
  if (pastedSecret(file.name)) throw new Error("Remove credentials from the file name first.");
  let bytes: ArrayBuffer;
  try { bytes = await file.arrayBuffer(); }
  catch { throw new Error("Cannot read this file. Try a local copy."); }
  let text: string;
  if (extension === ".pdf") {
    const { pdfText } = await import("../drive/aiTools.js");
    const pdf = await pdfText(bytes, 1, 80).catch(() => { throw new Error("Cannot read this PDF. Try an unlocked copy."); });
    if (pdf.pageCount > pdf.pages.length) throw new Error("Choose a PDF of up to 80 pages.");
    text = pdf.pages.join("\n\n");
  } else if (office.test(file.name)) {
    // Use the same bounded XML reader as Mail. No macros or embedded media.
    const { attachmentText } = await import("@based/brain/mail");
    const parsed = await attachmentText({ filename: file.name, contentType: "", bytes: new Uint8Array(bytes) }, { fromPage: 1, maxPages: 80 });
    if (parsed.kind !== "text") throw new Error(parsed.kind === "none"
      ? "Cannot read this document because " + parsed.reason + ". Try exporting as PDF or CSV."
      : "Export this file as PDF or CSV first.");
    text = parsed.text;
    if (extension === ".pptx" && !text.replace(/^Slide \d+\n/gm, "").trim()) text = "";
    if (extension === ".xlsx" && text.includes("[… only the first 20000 rows of the file are shown]"))
      throw new Error("Choose a shorter workbook or export the cells you need as CSV.");
  } else {
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch { throw new Error("Save the document as UTF-8 text first."); }
  }
  if (!text.trim() || text.includes("\0")) throw new Error("No readable text. For scans, run text recognition first.");
  if (text.length > maxChars) throw new Error(tooLong);
  if (pastedSecret(text)) throw new Error("Remove credentials from the document first.");
  return text;
}

// Share pending reads and removals between Home and chat. No disk writes.
export class DocumentDraft {
  private state = empty;
  private nextID = 0;
  private reading = Promise.resolve();
  // Reserve the original text until the replacement has been read and validated.
  private originals = new WeakMap<Attachment, Attachment>();
  private listeners = new Set<() => void>();
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private update(files: readonly Attachment[], sending = false) {
    const error = files.find(file => file.error)?.error;
    this.state = !files.length ? empty : { files, busy: sending || files.some(file => !file.text && !file.error), sending, ...(error ? { error } : {}) };
    for (const listener of this.listeners) listener();
  }
  clear = () => this.update([]);
  remove(file: Attachment) {
    if (!this.state.sending) this.update(this.state.files.filter(f => f !== file));
  }
  async add(file: File, recipient: string | undefined, replace?: Attachment) {
    if (this.state.sending || (replace && !this.state.files.includes(replace))) return;
    const pending = { id: ++this.nextID, name: pastedSecret(file.name) ? "Document" : file.name, recipient };
    const original = replace?.text ? replace : replace && this.originals.get(replace);
    if (original) this.originals.set(pending, original);
    this.update(replace ? this.state.files.map(f => f === replace ? pending : f) : [...this.state.files, pending]);
    // Apply the shared text limit in selection order and unpack only one file at a time.
    this.reading = this.reading.then(() => this.read(file, pending));
    await this.reading;
  }
  private async read(file: File, pending: Attachment) {
    if (!this.state.files.includes(pending)) return;
    let result: Attachment;
    try {
      const text = await readDocument(file);
      const total = this.state.files.reduce((sum, f) =>
        f === pending ? sum : sum + ((this.originals.get(f) ?? f).text?.length ?? 0), text.length);
      if (total > maxChars) throw new Error(tooLong);
      result = { ...pending, text };
    } catch (error) {
      result = { ...pending, error: error instanceof Error ? error.message : "Cannot read this document." };
    }
    // A canceled or replaced read cannot put either content or errors back into the draft.
    if (!this.state.files.includes(pending)) return;
    const original = this.originals.get(pending);
    const resolved = result.error && original ? [original, result] : [result];
    this.update(this.state.files.flatMap(f => f === pending ? resolved : [f]));
  }
  matches(recipient: string | undefined) { return this.state.files.every(file => file.recipient === recipient); }
  async send(text: string, recipient: string | undefined, send: (body: string) => boolean | void | Promise<boolean | void>) {
    const { files, busy, error } = this.state;
    if (!files.length || busy || error) return false;
    if (!this.matches(recipient)) throw new Error(changed);
    if (text.trimStart().startsWith("/") || pastedSecret(text)) throw new Error("Use a regular message without commands or credentials.");
    const body = (text.trim() || "Summarize the attached text.") + files.map(file =>
      DOCUMENT_MARK + JSON.stringify({ name: file.name, text: file.text })).join("");
    this.update(files, true);
    let accepted = false;
    try {
      const result = await send(body);
      accepted = result !== false;
      return result;
    } finally {
      if (this.state.files === files) this.update(accepted ? [] : files);
    }
  }
}

const drafts = new WeakMap<object, DocumentDraft>();
const unused = new DocumentDraft();
export function documentsFor(scope: object) {
  let draft = drafts.get(scope);
  if (!draft) drafts.set(scope, draft = new DocumentDraft());
  return draft;
}
export function useDocumentDraft(scope?: object) {
  const draft = scope ? documentsFor(scope) : unused;
  const state = useSyncExternalStore(draft.subscribe, draft.snapshot);
  return { draft, state };
}

type Props = { draft: DocumentDraft; recipient: string | undefined; disabled: boolean };

export function DocumentPicker({ draft, recipient, disabled, add, opener }: Props & { add: (files: File[]) => void; opener?: Ref<AttachmentOpener> }) {
  return <AttachmentPicker opener={opener} draft={draft} recipient={recipient} disabled={disabled} multiple accept={types + ",image/png,image/jpeg"}
    label="Attach" icon="attach" tooltip={limits + " · PNG or JPEG · 4 pictures, 6 MB total"} onChoose={add} />;
}

function DocumentRow({ file, draft, recipient, disabled }: Props & { file: Attachment }) {
  const [preview, setPreview] = useState(false);
  const status = file.error ?? (file.recipient !== recipient ? changed : !file.text ? "Reading document…"
    : "Sends text only · " + file.text.length.toLocaleString("en-US") + " characters"
      + (/\.xlsx$/i.test(file.name) ? " · Includes hidden cells and sheets" : ""));
  return <div>
    <div className="attachment-row">
      <div className="attachment-info">
        <bdi>{file.name}</bdi>
        <span className="t-desc" role={file.error ? "alert" : "status"}>{status}</span>
      </div>
      {file.text && <BasedIconButton label={(preview ? "Hide preview of " : "Preview ") + file.name} pressed={preview}
        icon={<Icon name={preview ? "down" : "forward"} size={20} />} onClick={() => setPreview(!preview)} />}
      <AttachmentPicker draft={file} recipient={recipient} disabled={disabled} accept={types}
        label={"Replace " + file.name} icon="turnInto" tooltip={"Replace document · " + limits}
        onChoose={files => void draft.add(files[0]!, recipient, file)} />
      <BasedIconButton label={"Remove " + file.name} icon={<Icon name="close" size={20} />} disabled={disabled} onClick={() => draft.remove(file)} />
    </div>
    {preview && <pre className="attachment-preview t-desc">{file.text}</pre>}
  </div>;
}

export function DocumentNotice({ state, ...props }: Props & { state: State }) {
  return state.files.map(file => <DocumentRow {...props} key={file.id} file={file} />);
}
