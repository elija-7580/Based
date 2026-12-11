// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ordnerspalte des Mail-Bereichs: bei mehreren Konten „All inboxes“ und je Konto eine Zeile, darunter Inbox, Flagged,
// Drafts, Sent, Archive, Trash und – zugeklappt unter „More“ – die übrigen Ordner. Ungelesene als schlichte Zahl.
// Eigener Baustein, der nur den Speicher liest: er zieht in die Bereichsleiste der App-Hülle um, sobald es sie gibt.
// Bis dahin stehen die Ansichten als Reiter im Kopf von `MailScreen`; mit `showSidebar` zeigt der Bereich diese Spalte.
import type { MailAccount, MailFolder } from "@based/brain/mail";
import { BasedButton, BasedMenu } from "@based/ui/astryx";
import { useEffect, useSyncExternalStore, type KeyboardEvent } from "react";
import { Icon, type IconName } from "../icons.js";
import { mailStore, type MailSelection, type MailState, type MailStore } from "./store.js";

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

const STATE_NOTE: Partial<Record<MailAccount["state"], string>> = { reconnect: "Needs attention", paused: "Paused", connecting: "Connecting…" };

/** Zeile einer Auswahlliste; Pfeile bewegen den Fokus zwischen den Zeilen aller Listen der Spalte. */
function onRowKey(e: KeyboardEvent<HTMLElement>, choose: () => void) {
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(); return; }
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
  const rows = [...(e.currentTarget.closest(".mail-side")?.querySelectorAll<HTMLElement>("[role=option]") ?? [])];
  const at = rows.indexOf(e.currentTarget);
  const next = e.key === "Home" ? rows[0] : e.key === "End" ? rows[rows.length - 1] : rows[at + (e.key === "ArrowDown" ? 1 : -1)];
  e.preventDefault();
  next?.focus();
}

// Der Name der Zeile entsteht aus ihrem Inhalt (WCAG 2.5.3): der sichtbare Text, ergänzt um Verborgenes für die Sprachausgabe.
function Row({ label, icon, count, selected, tabStop, note, alert, onChoose, testID }: { label: string; icon: IconName; count?: number; selected: boolean; tabStop: boolean; note?: string | undefined; alert?: boolean; onChoose: () => void; testID?: string }) {
  return (
    <li role="option" aria-selected={selected} tabIndex={tabStop ? 0 : -1} className="mail-side-row" data-testid={testID} title={note ? `${label} · ${note}` : label}
      onClick={onChoose} onKeyDown={(e) => onRowKey(e, onChoose)}>
      <Icon name={icon} size={20} filled={selected && icon !== "edit" && icon !== "send" && icon !== "flag"} />
      <span className="mail-side-label">{label}</span>
      {alert ? <span className="dot error-dot" aria-hidden="true" /> : null}
      {note ? <span className="sr-only">, {note}</span> : null}
      {count ? <span className="mail-side-count">{count > 999 ? "999+" : count}<span className="sr-only"> {icon === "edit" ? "drafts" : "unread"}</span></span> : null}
    </li>
  );
}

export function MailSidebar({ store = mailStore() }: { store?: MailStore }) {
  const s = useSyncExternalStore(store.subscribe, store.getState);
  useEffect(() => store.connect(), [store]);
  const sel = s.selection;
  const pick = (patch: Partial<MailSelection>) => store.select(patch);
  const several = s.accounts.length > 1;
  const account = folderAccount(s);
  const others = account ? s.folders.filter((f) => f.accountId === account && (f.role === "other" || f.role === "junk")) : [];
  const inMore = others.some((f) => (f.role === "junk" ? sel.view === "junk" : sel.view === f.path));
  const moreOpen = s.moreFolders || inMore;
  const editable = sel.accountId ? s.accounts.filter((a) => a.id === sel.accountId) : s.accounts;

  return (
    <nav className="mail-side" aria-label="Mailboxes" data-testid="mail-sidebar" data-arrow-nav="off">
      {several ? (
        <>
          <ul role="listbox" aria-label="Accounts" className="mail-side-list">
            <Row label="All inboxes" icon="mail" count={s.accounts.reduce((n, a) => n + a.unread, 0)} selected={!sel.accountId} tabStop={!sel.accountId} onChoose={() => pick({ accountId: undefined, view: "inbox" })} testID="mail-account-all" />
            {s.accounts.map((a) => (
              <Row key={a.id} label={a.name} icon="agent" count={a.unread} selected={sel.accountId === a.id} tabStop={sel.accountId === a.id} note={a.state === "connected" ? undefined : a.stateText ?? STATE_NOTE[a.state]} alert={a.state === "reconnect"}
                onChoose={() => pick({ accountId: a.id, view: "inbox" })} />
            ))}
          </ul>
          <h2 className="t-meta mail-side-group">{s.accounts.find((a) => a.id === sel.accountId)?.name ?? "All accounts"}</h2>
        </>
      ) : null}
      <ul role="listbox" aria-label="Folders" className="mail-side-list">
        {MAIL_VIEWS.map((v) => (
          <Row key={v.id} label={v.label} icon={v.icon} count={viewCount(s.folders, v.id, sel.accountId)} selected={sel.view === v.id} tabStop={sel.view === v.id || (v.id === "inbox" && !MAIL_VIEWS.some((x) => x.id === sel.view) && !moreOpen)} onChoose={() => pick({ view: v.id })} testID={`mail-view-${v.id}`} />
        ))}
      </ul>
      {others.length ? (
        <>
          <div className="mail-side-more">
            <BasedButton label={moreOpen ? "Less" : "More"} ariaLabel={moreOpen ? "Hide other folders" : "Show other folders"} variant="ghost" icon={<Icon name={moreOpen ? "up" : "down"} size={16} />} disabled={inMore} onClick={() => store.toggleMoreFolders()} />
          </div>
          {moreOpen ? (
            <ul role="listbox" aria-label="Other folders" className="mail-side-list" data-testid="mail-more-folders">
              {others.map((f) => {
                const view = f.role === "junk" ? "junk" : f.path;
                return <Row key={f.path} label={f.name} icon="folder" count={f.unread} selected={sel.view === view} tabStop={sel.view === view} onChoose={() => pick({ accountId: f.accountId, view })} />;
              })}
            </ul>
          ) : null}
        </>
      ) : null}
      <div className="mail-side-foot">
        <BasedButton label="Add account" variant="ghost" icon={<Icon name="plus" size={16} />} onClick={() => store.showAccountDialog({ mode: "add" })} />
        {editable.length === 1 ? (
          <BasedButton label="Account settings" variant="ghost" icon={<Icon name="settings" size={16} />} onClick={() => store.showAccountDialog({ mode: "edit", id: editable[0]!.id })} />
        ) : editable.length > 1 ? (
          <BasedMenu label="Account settings" variant="ghost" items={editable.map((a) => ({ label: a.name, description: a.email === a.name ? undefined : a.email, onSelect: () => store.showAccountDialog({ mode: "edit", id: a.id }) })).map((i) => (i.description ? i : { label: i.label, onSelect: i.onSelect }))} />
        ) : null}
      </div>
    </nav>
  );
}
