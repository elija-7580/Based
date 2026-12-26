// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: gespeicherte Suchen (Maßstab Apple Mail: „Intelligente Postfächer“ und „Regeln“). Aus einer Suche wird mit einem
// Namen eine Ansicht in der Leiste; dort steht auch, was mit neuer Mail geschieht, die dazu passt. Anlegen und Ändern
// geschehen über der Liste, nichts öffnet ein Fenster.
import type { MailSavedAction, MailSavedInput } from "@based/brain/mail";
import { BasedButton, BasedCheck, BasedField, BasedPicker } from "@based/ui/astryx";
import { useState } from "react";
import { savedOf } from "./MailSidebar.js";
import type { MailState, MailStore } from "./store.js";

/** Eigene Ordner gehören zu einem Konto: das der Suche, das der Ansicht oder das einzige. */
const accountOf = (s: MailState, input: MailSavedInput) => input.accountId ?? s.selection.accountId ?? (s.accounts.length === 1 ? s.accounts[0]!.id : undefined);

/** „Archived, marked as read“ – was mit neuer Mail geschieht. */
export function savedActionText(apply: MailSavedAction | undefined, folder: (path: string) => string): string {
  const did = [
    apply?.to === "archive" ? "archived" : apply?.to === "trash" ? "moved to Trash" : apply?.to === "junk" ? "moved to Junk" : apply?.to ? `moved to ${folder(apply.to)}` : undefined,
    apply?.read ? "marked as read" : undefined, apply?.flag ? "flagged" : undefined,
  ].filter((x) => x !== undefined);
  return did.length ? `New mail is ${did.length > 1 ? `${did.slice(0, -1).join(", ")} and ${did.at(-1)}` : did[0]}.` : "";
}

/** Felder und Prüfung der gespeicherten Suche: im Browser über der Liste, in der iPhone-App als Blatt (mobile/NativeSavedSearch.tsx). */
export function useSavedForm(input: MailSavedInput, s: MailState, store: MailStore) {
  const [name, setName] = useState(input.name);
  const [q, setQ] = useState(input.q);
  const [apply, setApply] = useState<MailSavedAction>(input.apply ?? {});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const account = accountOf(s, input);
  const folders = s.folders.filter((f) => f.accountId === account && f.role === "other");
  const save = async () => {
    if (busy) return;
    if (!q.trim()) { setError("Enter something to search for."); return; }
    setBusy(true);
    const own = folders.some((f) => f.path === apply.to);
    const accountId = input.accountId ?? (own ? account : undefined);
    try { await store.saveSearch({ ...(input.id ? { id: input.id } : {}), name: name.trim() || q.trim(), q: q.trim(), ...(accountId ? { accountId } : {}), apply }); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  const places = [{ id: "", label: "Stays in Inbox" }, { id: "archive", label: "Archive" }, ...folders.map((f) => ({ id: f.path, label: f.name })), { id: "junk", label: "Junk" }, { id: "trash", label: "Trash" }];
  return { name, setName, q, setQ: (v: string) => { setQ(v); setError(undefined); }, apply, setApply, error, busy, places, save };
}

function Form({ input, s, store }: { input: MailSavedInput; s: MailState; store: MailStore }) {
  const { name, setName, q, setQ, apply, setApply, error, busy, places, save } = useSavedForm(input, s, store);
  const close = () => {
    store.showSavedForm(undefined);
    // Zurück zu dem Knopf, der die Felder geöffnet hat.
    requestAnimationFrame(() => document.querySelector<HTMLElement>(".mail-saved button")?.focus());
  };
  return (
    <div className="mail-saved-form" role="group" aria-label={input.id ? "Edit saved search" : "Save search"} data-testid="mail-saved-form"
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); close(); } }}>
      <BasedField label="Name" value={name} onChange={setName} placeholder={q || "Invoices"} onEnter={() => void save()} disabled={busy} autoFocus />
      <BasedField label="Search for" value={q} onChange={setQ} placeholder="from:bank OR invoice" onEnter={() => void save()} disabled={busy} error={error} />
      <div className="mail-saved-rule" role="group" aria-label="When new mail matches">
        <BasedPicker label="New mail" value={apply.to ?? ""} defaultValue="" testID="mail-saved-to" onChange={(to) => setApply({ ...apply, to: to || undefined })} options={places} />
        <BasedCheck label="Mark as read" checked={!!apply.read} onChange={(read) => setApply({ ...apply, read })} disabled={busy} />
        <BasedCheck label="Flag" checked={!!apply.flag} onChange={(flag) => setApply({ ...apply, flag })} disabled={busy} />
      </div>
      <div className="mail-saved-actions">
        {input.id ? <span className="mail-saved-delete"><BasedButton label="Delete" variant="ghost" disabled={busy} onClick={() => void store.deleteSearch(input.id!)} /></span> : null}
        <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={close} />
        <BasedButton label="Save" variant="primary" busy={busy} onClick={() => void save()} />
      </div>
    </div>
  );
}

/** Zeile über der Liste: bei einer Suche „Save search“, in einer gespeicherten Suche, wonach sie sucht und was sie tut. */
export function SavedSearch({ s, store }: { s: MailState; store: MailStore }) {
  if (s.saved === undefined) return null;
  if (s.savedForm) return <Form input={s.savedForm} s={s} store={store} />;
  const saved = savedOf(s);
  if (saved) {
    const does = savedActionText(saved.apply, (path) => s.folders.find((f) => f.path === path && f.accountId === saved.accountId)?.name ?? path);
    return (
      <div className="mail-saved" data-testid="mail-saved-note">
        <p className="t-desc mail-saved-text">Searches all mail for {saved.q}. {does}</p>
        <BasedButton label="Edit" ariaLabel={`Edit ${saved.name}`} variant="ghost" onClick={() => { const { unread: _, ...input } = saved; store.showSavedForm(input); }} />
      </div>
    );
  }
  const q = s.selection.q.trim();
  if (!q) return null;
  return (
    <div className="mail-saved">
      <p className="t-desc mail-saved-text">Keep this search in the sidebar, or sort new mail with it.</p>
      <BasedButton label="Save search" onClick={() => store.showSavedForm({ name: "", q, ...(s.selection.accountId ? { accountId: s.selection.accountId } : {}) })} />
    </div>
  );
}
