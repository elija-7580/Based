// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eigene Ordner verwalten (Maßstab Apple Mail: „New Mailbox…“, „Rename Mailbox…“, „Delete Mailbox…“). Ein Feld auf der
// Seite für Anlegen und Umbenennen (kein Fenster, Elija 22.12.2026), eine Rückfrage fürs Löschen, die sagt, was auf dem Mailserver verschwindet.
// Feste Ordner des Kontos (Inbox, Sent, Drafts, Archive, Trash, Junk) bietet niemand hier an; der Server lehnt sie ab.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MailFolder } from "@based/brain/mail";
import { BasedButton, BasedConfirm, BasedField, BasedInlineForm } from "@based/ui/astryx";
import { mailStore, type MailboxDialog as Dialog, type MailState, type MailStore } from "./store.js";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Der gewählte Ordner, wenn man ihn selbst angelegt hat (nur die lassen sich umbenennen und löschen). */
export function ownMailbox(s: Pick<MailState, "folders" | "selection">): MailFolder | undefined {
  const { view, accountId } = s.selection;
  return s.folders.find((f) => f.role === "other" && f.path === view && (!accountId || f.accountId === accountId));
}

/** Satz der Rückfrage: nennt, wie viel verschwindet, und dass es auf dem Mailserver geschieht. */
export function deleteWarning(total: number): string {
  if (total <= 0) return "The mailbox is empty. It is removed on the mail server, so it disappears on all your devices.";
  return `${total === 1 ? "The message in it is" : `All ${total} messages in it are`} deleted on the mail server, on all your devices. This cannot be undone.`;
}

function NameForm({ dialog, store, onClose }: { dialog: Exclude<Dialog, { mode: "delete" }>; store: MailStore; onClose: () => void }) {
  const renaming = dialog.mode === "rename";
  const [name, setName] = useState(renaming ? dialog.name : "");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { const el = input.current; if (!el) return; el.focus(); el.select(); }, []);
  // Nach einer Meldung am Feld steht der Zeiger wieder darin: weitertippen oder Esc gehen sofort (WebKit ließ den Fokus fallen).
  useEffect(() => { if (error) input.current?.focus(); }, [error]);
  const submit = async () => {
    if (busy) return;
    const next = name.trim();
    if (!next) { setError("Give the mailbox a name."); return; }
    if (renaming && next === dialog.name) { onClose(); return; }
    setBusy(true);
    try {
      if (renaming) await store.renameMailbox(dialog.accountId, dialog.path, next);
      else await store.createMailbox(dialog.accountId, next);
      onClose();
    } catch (e) { setError(message(e)); setBusy(false); }
  };
  return (
    <BasedInlineForm guard={false} onClose={onClose} title={renaming ? "Rename mailbox" : "New mailbox"} busy={busy} onSubmit={() => void submit()} testID="mail-mailbox-dialog"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} /><BasedButton label={renaming ? "Rename" : "Create"} variant="primary" busy={busy} onClick={() => void submit()} /></>}>
      <BasedField label="Name" value={name} onChange={(v) => { setName(v); setError(undefined); }} placeholder="Invoices" onEnter={() => void submit()} inputRef={input} autoFocus
        {...(error ? { error } : { hint: renaming ? "The messages stay in it." : "Created on the mail server, so it shows up on all your devices." })} />
    </BasedInlineForm>
  );
}

/** Anlegen und Umbenennen stehen anstelle der Liste (`.mail-fill`). */
export function MailboxForm({ store = mailStore() }: { store?: MailStore }) {
  const s = useSyncExternalStore(store.subscribe, store.getState);
  const d = s.mailboxDialog;
  if (!d || d.mode === "delete") return null;
  return <NameForm key={`${d.mode}-${d.accountId}`} dialog={d} store={store} onClose={() => store.showMailboxDialog(undefined)} />;
}

/** Rückfrage zu `mailboxDialog` (Löschen). Scheitert das Löschen, bleibt die Rückfrage zu und ein Hinweis sagt, warum. */
export function MailboxDialog({ store = mailStore() }: { store?: MailStore }) {
  const s = useSyncExternalStore(store.subscribe, store.getState);
  const d = s.mailboxDialog;
  if (!d || d.mode !== "delete") return null;
  const close = () => store.showMailboxDialog(undefined);
  return (
    <BasedConfirm open onClose={close} title={`Delete “${d.name}”?`} description={deleteWarning(d.total)} actionLabel="Delete mailbox"
      onConfirm={async () => { try { await store.deleteMailbox(d.accountId, d.path); } catch (e) { store.notify(`“${d.name}” could not be deleted. ${message(e)}`, "error"); } }} />
  );
}
