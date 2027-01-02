// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Leiste des Mail-Bereichs in der Seitenleiste der Hülle (shell/areaSidebar.tsx): bei mehreren Konten „All inboxes“
// und je Konto eine Zeile, darunter Inbox, Flagged, Drafts, Sent, Archive, Trash, unter „More“ die übrigen Ordner (mit „+“ für einen neuen).
// Einstellungen und Signatur stehen im Menü des Kontos (Rechtsklick, ⇧F10 oder ⋯ an seiner Zeile; bei einem Konto im Kopf der
// Postfächer). Ungelesene als schlichte Zahl. Liest nur den Speicher.
// Ist die Leiste nicht zu sehen (⌘\, schmales Fenster, nicht aktive Hälfte), zeigt `MailScreen` Reiter und Konto-Menü.
import { memo, useState } from "react";
import { savedIDOf, savedView, type MailAccount, type MailFolder, type MailSavedSearch } from "@based/brain/mail";
import { BasedIconButton, BasedNavRow, type BasedNavRowDrop } from "@based/ui/astryx";
import { showMenu } from "@based/ui/native";
import { Icon, type IconName } from "../icons.js";
import { AreaPlace, AreaSection, AreaSidebar } from "../shell/areaSidebar.js";
import { confirmLeave } from "../shell/draftGuard.js";
import { MacAccounts } from "./MacAccountsSection.js";
import type { MailSelection, MailState, MailStore } from "./store.js";

export const MAIL_VIEWS: readonly { id: string; label: string; icon: IconName }[] = [
  { id: "inbox", label: "Inbox", icon: "inbox" },
  { id: "flagged", label: "Flagged", icon: "flag" },
  { id: "drafts", label: "Drafts", icon: "edit" },
  { id: "sent", label: "Sent", icon: "send" },
  { id: "archive", label: "Archive", icon: "archive" },
  { id: "trash", label: "Trash", icon: "trash" },
];

/** Ansichten, die erst erscheinen, wenn es etwas zu zeigen gibt: Erinnerungen und VIP. */
export function markViews(s: Pick<MailState, "accounts" | "senders" | "selection">): { id: string; label: string; icon: IconName; count: number }[] {
  const waiting = s.accounts.filter((a) => !s.selection.accountId || a.id === s.selection.accountId).reduce((n, a) => n + (a.reminders ?? 0), 0);
  return [
    ...(waiting || s.selection.view === "reminders" ? [{ id: "reminders", label: "Reminders", icon: "history" as const, count: waiting }] : []),
    ...(s.senders.some((x) => x.vip) || s.selection.view === "vip" ? [{ id: "vip", label: "VIP", icon: "star" as const, count: 0 }] : []),
  ];
}

/** Gespeicherte Suchen, die zum gewählten Konto passen. */
export const savedHere = (s: Pick<MailState, "saved" | "selection">): readonly MailSavedSearch[] =>
  (s.saved ?? []).filter((x) => !x.accountId || !s.selection.accountId || x.accountId === s.selection.accountId);
/** Die gerade gezeigte gespeicherte Suche. */
export const savedOf = (s: Pick<MailState, "saved" | "selection">): MailSavedSearch | undefined => { const id = savedIDOf(s.selection.view); return id ? s.saved?.find((x) => x.id === id) : undefined; };

/** Konto, auf das sich Ordnerpfade beziehen: das gewählte, sonst das einzige. */
export const folderAccount = (s: Pick<MailState, "accounts" | "selection">): string | undefined => s.selection.accountId ?? (s.accounts.length === 1 ? s.accounts[0]!.id : undefined);

/** Name der gewählten Ansicht („Inbox“, „Newsletters“). */
export function viewLabel(s: Pick<MailState, "folders" | "selection" | "saved">): string {
  const known = MAIL_VIEWS.find((v) => v.id === s.selection.view);
  if (known) return known.label;
  if (s.selection.view === "junk") return "Junk";
  if (s.selection.view === "reminders") return "Reminders";
  if (s.selection.view === "vip") return "VIP";
  if (savedIDOf(s.selection.view)) return savedOf(s)?.name ?? "Saved search";
  return s.folders.find((f) => f.path === s.selection.view && (!s.selection.accountId || f.accountId === s.selection.accountId))?.name ?? s.selection.view;
}

/** Zahl hinter einer Ansicht: Ungelesene, bei Drafts alle. Markierte zählen wir nicht (der Server nennt keine Zahl). */
export function viewCount(folders: readonly MailFolder[], view: string, accountId: string | undefined): number {
  if (view === "flagged") return 0;
  const mine = folders.filter((f) => (!accountId || f.accountId === accountId) && (f.role === view || f.path === view));
  return mine.reduce((n, f) => n + (view === "drafts" ? f.total : f.unread), 0);
}

/** Typ der Daten beim Ziehen von Unterhaltungen (nur Kennungen, kein Betreff, kein Inhalt). */
export const MAIL_DRAG = "application/x-based-mail";
/** Ansichten, in die man ziehen kann. Flagged ist kein Ordner; Drafts und Sent füllt nur das Konto selbst. */
const DROP_VIEWS = new Set(["inbox", "archive", "trash"]);

/** Was beim Ziehen mitgeht: die Auswahl, wenn die gezogene Zeile dazugehört, sonst nur sie. `others`: Konten, die sonst noch dabei sind. */
export function dragPayload(id: string, accountId: string, picked: ReadonlySet<string>, rows: readonly { id: string; accountId: string }[]): string {
  const taken = picked.has(id) ? rows.filter((r) => picked.has(r.id)) : [{ id, accountId }];
  const others = [...new Set(taken.map((r) => r.accountId))].filter((a) => a !== accountId);
  return JSON.stringify({ accountId, ids: taken.map((r) => r.id), ...(others.length ? { others } : {}) });
}

/** Liest die Daten wieder; alles Unerwartete (fremde Quelle, kaputtes JSON) ergibt nichts. */
export function readDrag(raw: string): { accountId: string; ids: string[]; others?: string[] } | undefined {
  try {
    const v = JSON.parse(raw) as { accountId?: unknown; ids?: unknown; others?: unknown };
    if (typeof v.accountId !== "string" || !Array.isArray(v.ids) || !v.ids.length || !v.ids.every((x) => typeof x === "string")) return undefined;
    const others = Array.isArray(v.others) ? v.others.filter((x) => typeof x === "string") : [];
    return { accountId: v.accountId, ids: v.ids as string[], ...(others.length ? { others } : {}) };
  } catch { return undefined; }
}

/** Konto, Signatur oder Ordnername öffnen. Steht dort schon ein Formular mit Änderungen, fragt es erst (Astra E7-010). */
export function openForm(store: MailStore, form: Parameters<MailStore["showForm"]>[0]) {
  const now = store.getState();
  if (JSON.stringify([now.accountDialog, now.signatureDialog, now.mailboxDialog]) === JSON.stringify([form.accountDialog, form.signatureDialog, form.mailboxDialog])) return;
  if (!now.accountDialog && now.signatureDialog === undefined && !now.mailboxDialog) { store.showForm(form); return; }
  void confirmLeave().then((ok) => { if (ok) store.showForm(form); });
}

/** Seit 13.12.2026 in shell/areaSidebar.tsx (gilt für alle Bereiche); hier weiter angeboten für bestehende Importe. */
export { useAreaHead, useAreaSidebarShown } from "../shell/areaSidebar.js";

const addAccount = (store: MailStore) => openForm(store, { accountDialog: { mode: "add" } });

/** Alles, was zu einem Konto gehört, am Konto selbst: als ⋯ und beim Rechtsklick auf seine Zeile. `only`: das einzige Konto. */
function useAccountMenu(store: MailStore, a: MailAccount, only: boolean) {
  const [open, setOpen] = useState(false);
  const show = (at: HTMLElement | { x: number; y: number }) => {
    setOpen(true);
    showMenu([
      { label: "Account settings", icon: "settings", run: () => openForm(store, { accountDialog: { mode: "edit", id: a.id } }) },
      { label: "Signature…", icon: "edit", run: () => openForm(store, { signatureDialog: a.id }) },
      ...(only ? [{ separator: true as const }, { label: "Add account", icon: "plus", run: () => addAccount(store) }] : []),
    ], at, { label: a.name, onClose: () => setOpen(false) });
  };
  const button = <BasedIconButton label={`Options for ${a.name}`} tooltip="Account options" icon={<Icon name="more" size={16} />} menu={{ expanded: open }} testID="mail-account-options" onClick={show} />;
  return { open, show, button };
}

function AccountRow({ a, store, current, onClick }: { a: MailAccount; store: MailStore; current: boolean; onClick: () => void }) {
  const menu = useAccountMenu(store, a, false);
  return (
    <div className="mail-account" data-open={menu.open ? "" : undefined} onContextMenu={(e) => { e.preventDefault(); menu.show({ x: e.clientX, y: e.clientY }); }}>
      <BasedNavRow label={a.name} icon={<Icon name="agent" size={16} filled={false} />} count={a.unread} current={current} onClick={onClick} testID="mail-account" />
      <span className="mail-account-more">{menu.button}</span>
    </div>
  );
}

const OnlyAccount = ({ a, store }: { a: MailAccount; store: MailStore }) => useAccountMenu(store, a, true).button;

export const MailSidebar = memo(function MailSidebar({ s, store }: { s: MailState; store: MailStore }) {
  const sel = s.selection;
  const several = s.accounts.length > 1;
  const account = folderAccount(s);
  const others = account ? s.folders.filter((f) => f.accountId === account && (f.role === "other" || f.role === "junk")) : [];
  const only = several ? undefined : s.accounts[0];
  const icon = (name: IconName) => <Icon name={name} size={16} filled={false} />;
  // Ziehen in einen Ordner (wie in Apple Mail): Ziel ist eine Rolle (inbox, archive, trash, junk) oder der Pfad eines
  // eigenen Ordners. Ein eigener Ordner nimmt nur Mails seines Kontos; „Undo“ im Hinweis holt sie zurück.
  const drop = (to: string, label: string, accountId?: string): BasedNavRowDrop => ({
    accepts: (types) => types.includes(MAIL_DRAG),
    onDrop: (data) => {
      const d = readDrag(data.getData(MAIL_DRAG));
      if (!d) return;
      // Nie still nur einen Teil der Auswahl verschieben: gemischt geht nur in die gemeinsamen Postfächer.
      if (accountId && d.others) { store.notify(`${label} belongs to one account. Select only conversations from that account.`, "error"); return; }
      if (accountId && d.accountId !== accountId) { store.notify(`${label} belongs to another account.`, "error"); return; }
      store.clearPicks();
      void store.moveMany(d.ids, to, (n) => `Moved ${n} to ${label}`);
    },
  });
  // Ein Ordner schließt ein offenes Formular; stehen dort Änderungen, fragt es erst.
  const go = (patch: Partial<MailSelection>) => {
    const { accountDialog, signatureDialog, mailboxDialog } = store.getState();
    if (!accountDialog && signatureDialog === undefined && !mailboxDialog) { store.select(patch); return; }
    void confirmLeave().then((ok) => { if (ok) store.select(patch); });
  };
  return (<>
    <AreaPlace name={viewLabel(s)} />
    <AreaSidebar label="Mail">
      {several ? (
        <div className="mail-accounts">
          <AreaSection label="Accounts" action={<BasedIconButton label="Add account" icon={<Icon name="plus" size={16} />} onClick={() => addAccount(store)} testID="mail-add-account" />}>
            <BasedNavRow label="All inboxes" icon={icon("mail")} count={s.accounts.reduce((n, a) => n + a.unread, 0)} current={!sel.accountId} onClick={() => go({ accountId: undefined, view: "inbox" })} testID="mail-account-all" />
            {s.accounts.map((a) => (
              <AccountRow key={a.id} a={a} store={store} current={sel.accountId === a.id} onClick={() => go({ accountId: a.id, view: "inbox" })} />
            ))}
          </AreaSection>
        </div>
      ) : null}
      <AreaSection label={several ? s.accounts.find((a) => a.id === sel.accountId)?.name ?? "All accounts" : only?.name || "Mailboxes"} action={only ? <OnlyAccount a={only} store={store} /> : undefined}>
        {MAIL_VIEWS.map((v) => (
          <BasedNavRow key={v.id} label={v.label} icon={icon(v.icon)} count={viewCount(s.folders, v.id, sel.accountId)} current={sel.view === v.id} onClick={() => go({ view: v.id })} testID={`mail-view-${v.id}`} drop={DROP_VIEWS.has(v.id) ? drop(v.id, v.label) : undefined} />
        ))}
        {markViews(s).map((v) => (
          <BasedNavRow key={v.id} label={v.label} icon={icon(v.icon)} count={v.count} current={sel.view === v.id} onClick={() => go({ view: v.id })} testID={`mail-view-${v.id}`} />
        ))}
      </AreaSection>
      {savedHere(s).length ? (
        <AreaSection label="Saved searches">
          {savedHere(s).map((x) => (
            <BasedNavRow key={x.id} label={x.name} icon={icon("search")} count={x.unread ?? 0} current={sel.view === savedView(x.id)} onClick={() => go({ view: savedView(x.id) })} testID="mail-saved" />
          ))}
        </AreaSection>
      ) : null}
      {others.length || account ? (
        <AreaSection label="More" action={account ? <BasedIconButton label="New mailbox" icon={<Icon name="plus" size={16} />} onClick={() => openForm(store, { mailboxDialog: { mode: "new", accountId: account } })} testID="mail-new-mailbox" /> : undefined}>
          {others.map((f) => {
            const view = f.role === "junk" ? "junk" : f.path;
            return <BasedNavRow key={f.path} label={f.name} icon={icon("folder")} count={f.unread} current={sel.view === view} onClick={() => go({ accountId: f.accountId, view })} testID="mail-folder" drop={drop(view, f.name, f.accountId)} />;
          })}
        </AreaSection>
      ) : null}
      <MacAccounts store={store} />
    </AreaSidebar>
  </>);
});
