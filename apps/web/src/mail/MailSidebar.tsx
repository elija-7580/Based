// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Leiste des Mail-Bereichs in der Seitenleiste der Hülle (shell/areaSidebar.tsx): bei mehreren Konten „All inboxes“
// und je Konto eine Zeile, darunter Inbox, Flagged, Drafts, Sent, Archive, Trash, unter „More“ die übrigen Ordner und
// am Ende das Konto (hinzufügen, Einstellungen, Signatur). Ungelesene als schlichte Zahl. Liest nur den Speicher.
// Ist die Leiste nicht zu sehen (⌘\, schmales Fenster, nicht aktive Hälfte), zeigt `MailScreen` Reiter und Konto-Menü.
import type { MailFolder } from "@based/brain/mail";
import { BasedNavRow } from "@based/ui/astryx";
import { useContext, useEffect, useState, useSyncExternalStore } from "react";
import { Icon, type IconName } from "../icons.js";
import { ActivePane, AreaSection, AreaSidebar, areaSlot } from "../shell/areaSidebar.js";
import type { MailState, MailStore } from "./store.js";

export const MAIL_VIEWS: readonly { id: string; label: string; icon: IconName }[] = [
  { id: "inbox", label: "Inbox", icon: "inbox" },
  { id: "flagged", label: "Flagged", icon: "flag" },
  { id: "drafts", label: "Drafts", icon: "edit" },
  { id: "sent", label: "Sent", icon: "send" },
  { id: "archive", label: "Archive", icon: "archive" },
  { id: "trash", label: "Trash", icon: "trash" },
];

/** Konto, auf das sich Ordnerpfade beziehen: das gewählte, sonst das einzige. */
export const folderAccount = (s: Pick<MailState, "accounts" | "selection">): string | undefined => s.selection.accountId ?? (s.accounts.length === 1 ? s.accounts[0]!.id : undefined);

/** Name der gewählten Ansicht („Inbox“, „Newsletters“). */
export function viewLabel(s: Pick<MailState, "folders" | "selection">): string {
  const known = MAIL_VIEWS.find((v) => v.id === s.selection.view);
  if (known) return known.label;
  if (s.selection.view === "junk") return "Junk";
  return s.folders.find((f) => f.path === s.selection.view && (!s.selection.accountId || f.accountId === s.selection.accountId))?.name ?? s.selection.view;
}

/** Zahl hinter einer Ansicht: Ungelesene, bei Drafts alle. Markierte zählen wir nicht (der Server nennt keine Zahl). */
export function viewCount(folders: readonly MailFolder[], view: string, accountId: string | undefined): number {
  if (view === "flagged") return 0;
  const mine = folders.filter((f) => (!accountId || f.accountId === accountId) && (f.role === view || f.path === view));
  return mine.reduce((n, f) => n + (view === "drafts" ? f.total : f.unread), 0);
}

/**
 * Ist die Leiste des Bereichs gerade zu sehen? Nein, wenn sie mit ⌘\ ausgeblendet ist, im schmalen Fenster (die Hülle
 * schreibt beides als `data-sidebar` auf <html>, shell/sidebarSize.ts) oder in der nicht aktiven Hälfte.
 */
export function useAreaSidebarShown(): boolean {
  const active = useContext(ActivePane);
  const slot = useSyncExternalStore(areaSlot.subscribe, areaSlot.element, () => null);
  const [folded, setFolded] = useState(() => typeof document !== "undefined" && !!document.documentElement.dataset.sidebar);
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setFolded(!!root.dataset.sidebar);
    read();
    const mo = new MutationObserver(read);
    mo.observe(root, { attributes: true, attributeFilter: ["data-sidebar"] });
    return () => mo.disconnect();
  }, []);
  return active && !!slot && !folded;
}

export function MailSidebar({ s, store }: { s: MailState; store: MailStore }) {
  const sel = s.selection;
  const several = s.accounts.length > 1;
  const account = folderAccount(s);
  const others = account ? s.folders.filter((f) => f.accountId === account && (f.role === "other" || f.role === "junk")) : [];
  const editable = sel.accountId ? s.accounts.filter((a) => a.id === sel.accountId) : s.accounts;
  const named = editable.length > 1;
  const icon = (name: IconName) => <Icon name={name} size={16} filled={false} />;
  return (
    <AreaSidebar label="Mail">
      {several ? (
        <AreaSection label="Accounts">
          <BasedNavRow label="All inboxes" icon={icon("mail")} count={s.accounts.reduce((n, a) => n + a.unread, 0)} current={!sel.accountId} onClick={() => store.select({ accountId: undefined, view: "inbox" })} testID="mail-account-all" />
          {s.accounts.map((a) => (
            <BasedNavRow key={a.id} label={a.name} icon={icon("agent")} count={a.unread} current={sel.accountId === a.id} onClick={() => store.select({ accountId: a.id, view: "inbox" })} testID="mail-account" />
          ))}
        </AreaSection>
      ) : null}
      <AreaSection label={several ? s.accounts.find((a) => a.id === sel.accountId)?.name ?? "All accounts" : "Mailboxes"}>
        {MAIL_VIEWS.map((v) => (
          <BasedNavRow key={v.id} label={v.label} icon={icon(v.icon)} count={viewCount(s.folders, v.id, sel.accountId)} current={sel.view === v.id} onClick={() => store.select({ view: v.id })} testID={`mail-view-${v.id}`} />
        ))}
      </AreaSection>
      {others.length ? (
        <AreaSection label="More">
          {others.map((f) => {
            const view = f.role === "junk" ? "junk" : f.path;
            return <BasedNavRow key={f.path} label={f.name} icon={icon("folder")} count={f.unread} current={sel.view === view} onClick={() => store.select({ accountId: f.accountId, view })} testID="mail-folder" />;
          })}
        </AreaSection>
      ) : null}
      <AreaSection label={several ? "Manage" : "Account"}>
        <BasedNavRow label="Add account" icon={icon("plus")} onClick={() => store.showAccountDialog({ mode: "add" })} testID="mail-add-account" />
        {editable.map((a) => <BasedNavRow key={`settings-${a.id}`} label={named ? `${a.name} settings` : "Account settings"} icon={icon("settings")} onClick={() => store.showAccountDialog({ mode: "edit", id: a.id })} />)}
        {editable.map((a) => <BasedNavRow key={`signature-${a.id}`} label={named ? `${a.name} signature…` : "Signature…"} icon={icon("edit")} onClick={() => store.showSignatureDialog(a.id)} />)}
      </AreaSection>
    </AreaSidebar>
  );
}
