// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useRef, useSyncExternalStore } from "react";
import { BasedButton, BasedIconButton } from "@based/ui/astryx";
import { pastedSecret } from "@based/brain/secrets";
import { Icon } from "../icons.js";
import { DOCUMENT_MARK } from "../chat/sendMainTurn.js";

type Attachment = { name: string; text: string; recipient: string };
type State = { busy?: boolean; error?: string; file?: Attachment };
const empty: State = {};
const types = ".pdf,.txt,.csv,.md";

export async function readDocument(file: File) {
  if (!/\.(pdf|txt|md|csv)$/i.test(file.name)) throw new Error("Choose a PDF, TXT, Markdown or CSV file.");
  if (file.size > 12 * 1024 * 1024) throw new Error("Choose a document up to 12 MB.");
  const bytes = await file.arrayBuffer();
  let text: string;
  if (/\.pdf$/i.test(file.name)) {
    const { pdfText } = await import("../drive/aiTools.js");
    const pdf = await pdfText(bytes, 1, 80).catch(() => { throw new Error("Cannot read this PDF. Try an unlocked copy."); });
    if (pdf.pageCount > pdf.pages.length) throw new Error("Choose a PDF of up to 80 pages.");
    text = pdf.pages.join("\n\n");
  } else {
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch { throw new Error("Save the document as UTF-8 text first."); }
  }
  if (!text.trim() || text.includes("\0")) throw new Error("No readable text. For scans, run text recognition first.");
  if (text.length > 80000) throw new Error("Choose a shorter document (up to 80,000 characters).");
  if (pastedSecret(text) || pastedSecret(file.name)) throw new Error("Remove credentials from the document first.");
  return text;
}

// Share pending reads and removals between Home and chat. No disk writes.
export class DocumentDraft {
  private state = empty;
  private listeners = new Set<() => void>();
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private update(next: State) {
    this.state = next;
    for (const listener of this.listeners) listener();
  }
  clear = () => this.update(empty);
  async add(file: File, recipient: string) {
    if (this.state.busy || this.state.file) return;
    const pending = { busy: true };
    this.update(pending);
    try {
      const text = await readDocument(file);
      if (this.state === pending) this.update({ file: { text, name: file.name, recipient } });
    } catch (error) {
      if (this.state === pending) this.update({ error: error instanceof Error ? error.message : "Cannot read this document." });
    }
  }
  async send(text: string, recipient: string | undefined, send: (body: string) => boolean | void | Promise<boolean | void>) {
    const file = this.state.file;
    if (!file || this.state.busy) return false;
    if (recipient !== file.recipient) throw new Error("Recipient changed. Remove and attach the document again.");
    if (text.trimStart().startsWith("/") || pastedSecret(text)) throw new Error("Use a regular message without commands or credentials.");
    const result = await send(text + DOCUMENT_MARK + JSON.stringify({ name: file.name, text: file.text }));
    if (result !== false && this.state.file === file) this.clear();
    return result;
  }
}

const drafts = new WeakMap<object, DocumentDraft>();
const unused = new DocumentDraft();
export function useDocumentDraft(client?: object) {
  if (client && !drafts.has(client)) drafts.set(client, new DocumentDraft());
  const draft = client ? drafts.get(client)! : unused;
  const state = useSyncExternalStore(draft.subscribe, draft.snapshot);
  return { draft, state };
}

export function DocumentPicker({ draft, recipient, disabled }: { draft: DocumentDraft; recipient: string; disabled: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const original = useRef<string>(undefined);
  return <>
    <BasedIconButton label="Attach document" tooltip="PDF, TXT, CSV or Markdown · 12 MB · 80 pages · 80,000 characters" icon={<Icon name="attach" size={18} />} disabled={disabled}
      onClick={() => { original.current = recipient; input.current?.click(); }} />
    <input ref={input} hidden type="file" accept={types} disabled={disabled} onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (file && !disabled && original.current === recipient) void draft.add(file, recipient);
    }} />
  </>;
}

export function DocumentNotice({ state, draft }: { state: State; draft: DocumentDraft }) {
  if (state === empty) return null;
  return <div className="thread-actions" role="status">
    <span className="t-desc">{state.file ? state.file.name + " · Sends text only · " + state.file.text.length.toLocaleString() + " characters · Include a message to send" : state.error ?? "Reading document…"}</span>
    <BasedButton label={state.busy ? "Cancel" : state.error ? "Dismiss" : "Remove document"} variant="ghost" onClick={draft.clear} />
  </div>;
}
