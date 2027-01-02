// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import {
  MAIL_ARCHIVE_BYTES, MAIL_ARCHIVE_COUNT, MAIL_ARCHIVE_LIMIT, MAIL_IMPORT_FOLDER, mailImportDestination, splitMailArchive, withOperation,
  type ArchivedMail, type MailImportResult, type MailImportTarget, type MailThreadSummary,
} from "@based/brain/mail";
import { BasedButton, BasedCheck, BasedDialog, BasedPicker } from "@based/ui/astryx";
import { useRef, useState } from "react";
import { fileSize } from "./body.js";
import { serverAccess, type MailState, type MailStore } from "./store.js";
import "./review.css";

type Server = NonNullable<Awaited<ReturnType<typeof serverAccess>>>;
const reason = (e: unknown) => e instanceof Error ? e.message : "Please check your connection and retry.";

async function archiveRequest(server: Server, action: "import" | "export", payload: object) {
  const active = await serverAccess();
  if (active?.url !== server.url || active.token !== server.token) throw new Error("Your Based server changed. Start again.");
  const response = await fetch(server.url.replace(/\/+$/, "") + (action === "import" ? withOperation("/mail/v1/archive/import") : "/mail/v1/archive/export"), {
    method: "POST", credentials: "omit", redirect: "error", cache: "no-store",
    headers: { Authorization: "Bearer " + server.token, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(data.error ?? "Update your Based server to import and export mail.");
  }
  return response;
}

export async function previewMailFiles(files: readonly File[]): Promise<ArchivedMail[]> {
  if (files.length > MAIL_ARCHIVE_COUNT || files.reduce((n, file) => n + file.size, 0) > MAIL_ARCHIVE_BYTES) throw new Error(MAIL_ARCHIVE_LIMIT);
  const items: ArchivedMail[] = [];
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length !== file.size) throw new Error("The file changed. Please choose it again.");
    const parts: string[] = [];
    for (let i = 0; i < bytes.length; i += 8192) parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
    items.push(...splitMailArchive(parts.join("")));
    if (items.length > MAIL_ARCHIVE_COUNT) throw new Error(MAIL_ARCHIVE_LIMIT);
  }
  return items;
}

export function ImportMailDialog({ s, store, onClose }: { s: MailState; store: MailStore; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [accountId, setAccount] = useState(s.selection.accountId ?? s.accounts[0]?.id);
  const [path, setPath] = useState(MAIL_IMPORT_FOLDER);
  const [busy, setBusy] = useState<"reading" | "importing">();
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{ messages: ArchivedMail[]; server: Server }>();
  const [consent, setConsent] = useState("");
  const [result, setResult] = useState<{ summary: MailImportResult; target: MailImportTarget; view: string }>();
  const account = s.accounts.find(a => a.id === accountId);
  const folders = s.folders.filter(f => f.accountId === accountId && mailImportDestination(f));
  const folder = folders.find(f => f.path === path);
  const options = folders.map(f => ({ id: f.path, label: f.path }));
  if (!options.some(o => o.id === MAIL_IMPORT_FOLDER)) options.unshift({ id: MAIL_IMPORT_FOLDER, label: "Create “Based imports”" });
  const target = account && (folder || path === MAIL_IMPORT_FOLDER) ? { accountId: account.id, email: account.email, path, create: !folder } : undefined;
  const confirmed = !!target && consent === JSON.stringify(target);
  const messages = preview?.messages ?? [];
  const total = messages.reduce((size, message) => size + message.raw.length, 0);
  const ready = !busy && confirmed && !!preview && account?.state === "connected";

  async function choose(files: File[]) {
    setError(""); setConsent(""); setPreview(undefined); setBusy("reading");
    try {
      const server = await serverAccess();
      if (!server) throw new Error("Connect your Based server before importing.");
      const items = await previewMailFiles(files);
      setPreview({ messages: items, server });
    } catch (e) { setError(reason(e)); } finally { setBusy(undefined); }
  }

  async function upload() {
    if (!ready || !preview || !target) return;
    setBusy("importing"); setError("");
    try {
      const response = await archiveRequest(preview.server, "import", {
        ...target, confirmed: true, messages: messages.map(m => btoa(m.raw)),
      });
      const summary = await response.json() as MailImportResult;
      setResult({ target, summary, view: folder?.role === "archive" ? "archive" : path });
      setPreview(undefined);
      void store.refresh();
    } catch (e) {
      setError(reason(e) + " Check the destination before retrying. Copies already there will be skipped.");
    } finally { setBusy(undefined); setConsent(""); }
  }

  return <BasedDialog open title="Import mail" width={550} form busy={!!busy} onClose={onClose} testID="mail-import">
    {result ? <div className="mail-review">
      <p role="status">{[`${result.summary.imported} imported`, result.summary.duplicates ? `${result.summary.duplicates} duplicates skipped` : "", result.summary.remaining ? `${result.summary.remaining} unconfirmed` : ""].filter(Boolean).join(" · ")}</p>
      <p className="t-desc">{result.target.email} / {result.target.path}</p>
      {result.summary.warning && <p className="mail-form-alert" role="alert">{result.summary.warning}</p>}
      <div className="mail-review-tools">
        <BasedButton label="Done" variant="ghost" onClick={onClose} />
        <BasedButton label="Open folder" variant="primary" onClick={() => {
          store.select({ accountId: result.target.accountId, view: result.view, unreadOnly: false, q: "" });
          onClose();
        }} />
      </div>
    </div> : <div className="mail-review">
      <div className="mail-review-tools">
        <input type="file" hidden multiple ref={input} aria-label="Choose EML or MBOX files" disabled={!!busy} onChange={e => {
          if (e.target.files?.length) void choose(Array.from(e.target.files));
          e.target.value = "";
        }} />
        <span className="t-meta">{messages.length ? messages.length + " messages · " + fileSize(total) : "EML or MBOX, up to 200 messages"}</span>
        <BasedButton label={preview ? "Replace files" : "Choose files"} busy={busy === "reading"} disabled={!!busy} onClick={() => input.current?.click()} />
      </div>
      {preview && <ol className="mail-archive-list" aria-label="Message preview">
        {messages.map((m, i) => <li key={i}>
          <bdi>{m.subject || "(no subject)"}</bdi>
          <div className="t-meta"><bdi>{m.from || "Unknown sender"}</bdi> · {fileSize(m.raw.length)}</div>
        </li>)}
      </ol>}
      {!busy && <div className="mail-archive-destination">
        {s.accounts.length > 1 ? <BasedPicker label="Account" options={s.accounts.map(a => ({ id: a.id, label: a.email }))} value={accountId ?? ""}
          onChange={id => { setAccount(id); setPath(MAIL_IMPORT_FOLDER); setConsent(""); }} /> : null}
        <BasedPicker label="Folder" options={options} value={path} onChange={p => { setPath(p); setConsent(""); }} />
      </div>}
      {account?.state !== "connected" && <p role="alert">{s.accounts.length > 1 ? "Choose a connected account." : "This account cannot connect. Fix it first."}</p>}
      {preview && target && <BasedCheck label={"Upload messages and attachments to " + target.email + " / " + path}
        description="They arrive as read. Duplicates are skipped and nothing is sent."
        checked={confirmed} disabled={!!busy} onChange={enabled => setConsent(enabled ? JSON.stringify(target) : "")} />}
      {error && <p role="alert" className="mail-form-alert">{error}</p>}
      <div className="mail-review-tools">
        <BasedButton label="Cancel" variant="ghost" disabled={!!busy} onClick={onClose} />
        <BasedButton label={busy === "importing" ? "Importing…" : "Import"} busy={busy === "importing"} disabled={!ready} variant="primary" onClick={() => void upload()} />
      </div>
    </div>}
  </BasedDialog>;
}

export function ExportMailButton({ rows, store }: { rows: MailThreadSummary[]; store: MailStore }) {
  const [busy, setBusy] = useState(false);
  async function download() {
    const ids = [...new Set(rows.flatMap(row => row.messageIds))];
    if (ids.length > MAIL_ARCHIVE_COUNT) { store.notify(MAIL_ARCHIVE_LIMIT, "error"); return; }
    setBusy(true);
    try {
      const server = await serverAccess();
      if (!server) throw new Error("Connect your Based server before exporting.");
      const response = await archiveRequest(server, "export", { ids });
      if (response.headers.get("content-type")?.split(";")[0] !== "application/mbox") throw new Error("Update your Based server to export mail.");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url; link.download = "based-mail.mbox";
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) { store.notify(reason(e), "error"); } finally { setBusy(false); }
  }
  return <BasedButton label="Export MBOX" variant="ghost" busy={busy} disabled={busy} onClick={() => void download()} />;
}
