// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Mail“ (Elija 11.12.2026): Posteingang lesen, eine Unterhaltung öffnen, antworten, archivieren – schnell
// und mit der Tastatur. Drei Teile: Ordnerspalte (MailSidebar), Liste der Unterhaltungen, Lesefläche. Ist der Platz
// schmal, ersetzt die Lesefläche die Liste. Aller Zustand liegt im Speicher (store.ts); hier steht nur, wie er aussieht
// und welche Taste was tut (Register: shell/keymap.ts, Abschnitt „Mail“).
import { displayName, formatAddress, type MailAttachment, type MailMessage, type MailThreadSummary } from "@based/brain/mail";
import { VirtualList } from "@based/ui";
import { BasedButton, BasedConfirm, BasedDialog, BasedField, BasedIconButton, BasedSwitcher, BasedToast } from "@based/ui/astryx";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import { AccountForm } from "./AccountForm.js";
import { fileSize, fullTime, linkParts, listTime, mailDocument, prefersHtml, recipientLine, senderLine, splitQuoted } from "./body.js";
import { ComposeDialog, Composer } from "./Composer.js";
import { MailSidebar, viewLabel } from "./MailSidebar.js";
import { mailStore, type ComposeMode, type MailState, type MailStore } from "./store.js";
import "./mail.css";

/** Ab dieser Breite (in rem) stehen Liste und Lesefläche nebeneinander. */
const WIDE_REM = 56;
const SKELETON_ROWS = 7;

function tokenPx(name: string, fallback: number): number {
  if (typeof document === "undefined") return fallback;
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  return Number.isFinite(v) && v > 0 ? v : fallback;
}
/** Zeilenhöhe der Liste aus dem Token (zweimal `--space-7`), damit Virtualisierung und CSS übereinstimmen. */
const rowHeight = () => tokenPx("--space-7", 40) * 2;

const isText = (el: Element | null) => !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el as HTMLElement).isContentEditable);
const rowID = (id: string) => `mail-row-${id.replace(/[^\w-]/g, "_")}`;

export interface MailScreenProps {
  onNavigate: (r: Route) => void;
  /** Unterhaltung aus der Adresse (`#mail/<id>`): wird geöffnet, sobald Mail bereit ist. */
  threadId?: string | undefined;
  /** Die Ordnerspalte hier zeigen (Standard). Aus, sobald die App-Hülle `MailSidebar` selbst einhängt. */
  showSidebar?: boolean;
  store?: MailStore;
}

export function MailScreen({ onNavigate, threadId, showSidebar = true, store = mailStore() }: MailScreenProps) {
  const s = useSyncExternalStore(store.subscribe, store.getState);
  const root = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  useEffect(() => store.connect(), [store]);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => setWide(el.clientWidth >= WIDE_REM * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16));
    measure();
    const ro = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [s.availability, s.accounts.length]);

  // Adresse mit Unterhaltung: einmal öffnen, wenn sie noch nicht offen ist.
  const ready = s.availability === "ready" && s.accounts.length > 0;
  useEffect(() => {
    if (ready && threadId && store.getState().openId !== threadId) void store.open(threadId);
  }, [ready, threadId, store]);

  const focusRow = useCallback((id: string | undefined) => {
    if (!id) return;
    requestAnimationFrame(() => document.getElementById(rowID(id))?.focus({ preventScroll: true }));
  }, []);

  // Fokus folgt dem Zeiger, solange er in der Liste (oder nirgends) steht.
  useEffect(() => {
    const a = document.activeElement;
    if (s.cursor && (!a || a === document.body || a.closest(".mail-rows"))) focusRow(s.cursor);
  }, [s.cursor, focusRow]);

  // Lesefläche geschlossen (Esc, Zurück, archiviert): der Fokus geht zurück auf die Zeile. Geöffnet im schmalen
  // Fenster: die Lesefläche ersetzt die Liste, der Fokus geht mit.
  const wasOpen = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (wasOpen.current && !s.openId) focusRow(store.getState().cursor ?? wasOpen.current);
    else if (s.openId && s.openId !== wasOpen.current && !wide) requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".mail-reader-subject")?.focus());
    wasOpen.current = s.openId;
  }, [s.openId, wide, focusRow, store]);

  const act = useMemo(() => {
    const target = () => { const st = store.getState(); return st.cursor ?? st.openId; };
    /** Verschieben; war die Unterhaltung offen und ist Platz für beides, rückt die nächste nach. */
    const moveAway = (run: (id: string) => Promise<boolean>, which?: string) => {
      const id = which ?? target();
      if (!id) return;
      const open = store.getState().openId === id;
      void run(id);
      const next = store.getState().cursor;
      if (open && next && root.current?.dataset.layout === "wide") void store.open(next);
    };
    const step = (delta: 1 | -1) => {
      const before = store.getState();
      const id = store.moveCursor(delta);
      if (id && before.openId && id !== before.openId) void store.open(id);
    };
    const compose = (mode: ComposeMode) => {
      const st = store.getState();
      if (mode === "new") return store.compose("new");
      if (st.open) return store.compose(mode);
      const id = st.cursor;
      if (id) void store.open(id).then(() => store.compose(mode));
    };
    return {
      step,
      open: () => { const id = store.getState().cursor ?? store.moveCursor(1); if (id) void store.open(id); },
      archive: (which?: string) => moveAway((id) => store.archive(id), which),
      trash: (which?: string) => moveAway((id) => store.trash(id), which),
      unread: () => { const id = target(); if (id) void store.toggleUnread(id); },
      flag: () => { const id = target(); if (id) void store.toggleFlag(id); },
      compose,
      search: () => root.current?.querySelector<HTMLInputElement>(".mail-search input")?.focus(),
    };
  }, [store]);

  useEffect(() => {
    if (!ready) return;
    const onKey = (e: KeyboardEvent) => {
      const el = root.current;
      const t = e.target instanceof Element ? e.target : null;
      if (!el || e.defaultPrevented || e.isComposing || e.altKey) return;
      if (t && t !== document.body && !el.contains(t)) return;
      if (t?.closest("[role=dialog], [role=alertdialog], dialog, [role=menu]")) return;
      const st = store.getState();
      const mod = e.metaKey || e.ctrlKey;
      if (mod) {
        // ⌘Z nimmt das letzte Archivieren oder Löschen zurück, solange der Hinweis steht.
        if (e.key.toLowerCase() === "z" && !e.shiftKey && st.toast?.undo && !isText(t)) { e.preventDefault(); void store.undo(); }
        return;
      }
      const done = () => { e.preventDefault(); e.stopPropagation(); };
      if (isText(t)) {
        if (e.key !== "Escape") return;
        done();
        if (t?.closest(".mail-composer")) { store.closeComposer(); requestAnimationFrame(() => el.querySelector<HTMLElement>(".mail-reply button")?.focus()); }
        else { (t as HTMLElement).blur(); focusRow(st.cursor ?? st.threads[0]?.id); }
        return;
      }
      const inSide = !!t?.closest(".mail-side");
      const inReader = !!t?.closest(".mail-reader");
      const onRow = !t || t === document.body || !!t.closest("[role=option]");
      switch (e.key) {
        case "ArrowDown": case "ArrowUp":
          if (inSide || inReader || !onRow) return;
          done(); act.step(e.key === "ArrowDown" ? 1 : -1); return;
        case "j": done(); act.step(1); return;
        case "k": done(); act.step(-1); return;
        case "Enter":
          if (inSide || !onRow) return;
          done(); act.open(); return;
        case "o": done(); act.open(); return;
        case "e": done(); act.archive(); return;
        case "#": done(); act.trash(); return;
        case "Backspace": case "Delete":
          if (inSide) return;
          done(); act.trash(); return;
        case "u": done(); act.unread(); return;
        case "s": done(); act.flag(); return;
        case "r": done(); act.compose("reply"); return;
        case "a": done(); act.compose("replyAll"); return;
        case "f": done(); act.compose("forward"); return;
        case "c": done(); act.compose("new"); return;
        case "/": done(); act.search(); return;
        case "Escape":
          if (st.composing && st.composing !== "new") { done(); store.closeComposer(); }
          else if (st.openId) { done(); store.close(); }
          return;
        default:
      }
    };
    // Vor der Pfeil-Navigation der App (shell/arrowNav.ts): die Liste hat ihre eigenen Pfeile.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [ready, store, act, focusRow]);

  const toast = <BasedToast key={s.toast?.id ?? 0} open={!!s.toast} onClose={store.dismissToast} testID="mail-toast"
    action={s.toast?.undo ? <BasedButton label="Undo" variant="ghost" onClick={() => void store.undo()} /> : undefined}>{s.toast?.text}</BasedToast>;
  const dialogs = <><AccountDialog s={s} store={store} /><ComposeDialog store={store} />{toast}</>;

  if (!ready) {
    return (
      <div className="mail mail-blank" data-testid="mail-screen" data-state={s.availability === "ready" ? (s.error ? "error" : "no-account") : s.availability} ref={root}>
        <Blank s={s} store={store} onNavigate={onNavigate} />
        {dialogs}
      </div>
    );
  }

  return (
    <div className="mail" data-testid="mail-screen" data-state="ready" data-layout={wide ? "wide" : "narrow"} data-pane={s.openId ? "thread" : "list"} data-sidebar={showSidebar ? undefined : "off"} ref={root}>
      {showSidebar ? <MailSidebar store={store} /> : null}
      <ThreadList s={s} store={store} />
      <Reader s={s} store={store} wide={wide} compose={act.compose} archive={act.archive} trash={act.trash} />
      {dialogs}
    </div>
  );
}

// MARK: Zustände ohne Liste

function Blank({ s, store, onNavigate }: { s: MailState; store: MailStore; onNavigate: (r: Route) => void }) {
  if (s.availability === "loading") {
    return (
      <div className="mail-loading" role="status" aria-label="Loading mail" data-testid="mail-loading">
        <div className="mail-side" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <span key={i} className="mail-skel mail-skel-side" />)}</div>
        <div className="mail-list" aria-hidden="true"><SkeletonRows /></div>
      </div>
    );
  }
  let title: string, text: string, action: React.ReactNode;
  if (s.availability === "server-too-old") {
    title = "Update your Based server";
    text = "Your Based server is too old for mail. Update it and try again.";
    action = <BasedButton label="Try again" variant="primary" onClick={() => void store.init(true)} />;
  } else if (s.availability === "no-server" && s.localOff) {
    title = "Turn on the local server";
    text = s.error ? `The local server did not start. ${s.error}` : "Mail runs through Based's local server on this Mac, so your password and your mail stay here.";
    action = <BasedButton label={s.serverStarting ? "Starting…" : "Turn on local server"} variant="primary" busy={s.serverStarting} onClick={() => void store.startServer()} />;
  } else if (s.availability === "no-server") {
    title = "Mail needs a Based server";
    text = "Your Based server fetches and sends mail, so your password never reaches the browser's storage. Connect one under Sync & server.";
    action = <BasedButton label="Open Sync & server" variant="primary" onClick={() => onNavigate({ name: "settings", page: "sync" })} />;
  } else if (s.error) {
    title = "Mail could not be loaded";
    text = s.error;
    action = <BasedButton label="Try again" variant="primary" onClick={() => void store.init(true)} />;
  } else {
    title = "No mail account yet";
    text = "Connect Gmail, iCloud or any other account that offers IMAP. Your password is stored on your Based server only.";
    action = <BasedButton label="Add account" variant="primary" icon={<Icon name="plus" size={16} />} onClick={() => store.showAccountDialog({ mode: "add" })} />;
  }
  return (
    <section className="mail-empty" data-testid="mail-empty" aria-labelledby="mail-empty-title">
      <span className="tile mail-empty-tile"><Icon name="mail" /></span>
      <h1 className="t-heading" id="mail-empty-title">{title}</h1>
      <p className="t-desc">{text}</p>
      {action}
    </section>
  );
}

function SkeletonRows() {
  return <>{Array.from({ length: SKELETON_ROWS }, (_, i) => (
    <div key={i} className="mail-row mail-row-skeleton">
      <span className="mail-row-dot" />
      <span className="mail-row-main"><span className="mail-skel mail-skel-a" /><span className="mail-skel mail-skel-b" /><span className="mail-skel mail-skel-c" /></span>
    </div>
  ))}</>;
}

function AccountDialog({ s, store }: { s: MailState; store: MailStore }) {
  const d = s.accountDialog;
  const account = d?.mode === "edit" ? s.accounts.find((a) => a.id === d.id) : undefined;
  const [removing, setRemoving] = useState(false);
  const close = () => store.showAccountDialog(undefined);
  if (!d || (d.mode === "edit" && !account)) return null;
  return (
    <>
      <BasedDialog open={!removing} onClose={close} title={account ? `Edit ${account.name}` : "Add email account"} form width={480} testID="mail-account-dialog">
        <AccountForm key={account?.id ?? "new"} account={account} onDone={close} onCancel={close}
          extraActions={account ? <BasedButton label="Remove account" variant="danger" onClick={() => setRemoving(true)} /> : undefined} />
      </BasedDialog>
      {account ? (
        <BasedConfirm open={removing} onClose={() => setRemoving(false)} title={`Remove ${account.name}?`} actionLabel="Remove account"
          description="Based forgets this account and the mail it has loaded. Nothing is deleted at your mail provider."
          onConfirm={async () => { await store.removeAccount(account.id).catch((e: unknown) => store.notify(e instanceof Error ? e.message : String(e), "error")); close(); }} />
      ) : null}
    </>
  );
}

// MARK: Liste

function ThreadList({ s, store }: { s: MailState; store: MailStore }) {
  const height = useMemo(rowHeight, []);
  const self = useMemo(() => new Set(s.accounts.map((a) => a.email.toLowerCase())), [s.accounts]);
  const now = new Date();
  const label = viewLabel(s);
  const unread = s.threads.filter((t) => t.unread).length;
  const tabStop = s.cursor ?? s.openId ?? s.threads[0]?.id;
  const broken = s.selection.accountId ? s.accounts.find((a) => a.id === s.selection.accountId && a.state === "reconnect") : s.accounts.find((a) => a.state === "reconnect");
  const onRange = useCallback((r: { end: number }) => { const st = store.getState(); if (st.more && r.end >= st.threads.length - 4) void store.loadMore(); }, [store]);

  const row = (t: MailThreadSummary) => {
    const from = senderLine(t.participants, self);
    const time = listTime(t.date, now);
    const subject = t.subject.trim() || "(no subject)";
    return (
      <div role="option" id={rowID(t.id)} aria-selected={s.openId === t.id} tabIndex={tabStop === t.id ? 0 : -1} className="mail-row" data-testid="mail-row" data-thread={t.id} data-unread={t.unread ? "" : undefined} data-cursor={s.cursor === t.id ? "" : undefined}
        onClick={() => void store.open(t.id)} onFocus={() => store.setCursor(t.id)}>
        <span className="mail-row-dot" aria-hidden="true" />{t.unread ? <span className="sr-only">Unread. </span> : null}
        <span className="mail-row-main">
          <span className="mail-row-top">
            <span className="mail-row-from" title={from}>{from}</span>
            {t.count > 1 ? <span className="t-meta mail-row-count">{t.count}<span className="sr-only"> messages</span></span> : null}
            <time className="t-meta mail-row-time" dateTime={new Date(t.date).toISOString()}>{time}</time>
          </span>
          <span className="mail-row-subject" title={subject}>{subject}</span>
          <span className="mail-row-bottom">
            <span className="t-desc mail-row-snippet">{t.snippet}</span>
            {t.hasAttachments ? <span className="mail-row-glyph" data-glyph="attachment"><Icon name="attach" size={16} /><span className="sr-only">Has attachments</span></span> : null}
            {t.flagged ? <span className="mail-row-glyph" data-glyph="flag"><Icon name="flag" size={16} filled /><span className="sr-only">Flagged</span></span> : null}
          </span>
        </span>
      </div>
    );
  };

  return (
    <section className="mail-list" aria-label="Conversations" data-testid="mail-list">
      <header className="mail-list-head">
        <div className="mail-list-title">
          <h1 className="t-heading" title={label}>{label}</h1>
          {unread ? <p className="t-meta" data-testid="mail-unread-count">{unread} unread</p> : null}
        </div>
        <BasedButton label="Compose" icon={<Icon name="edit" size={16} />} onClick={() => store.compose("new")} />
      </header>
      <div className="mail-list-bar">
        <BasedSwitcher label="Show" value={s.selection.unreadOnly ? "unread" : "all"} onChange={(v) => store.select({ unreadOnly: v === "unread" })} items={[{ id: "all", label: "All" }, { id: "unread", label: "Unread" }]} testID="mail-filter" />
        <div className="mail-search">
          <BasedField label="Search mail" labelHidden type="search" value={s.selection.q} onChange={(q) => store.search(q)} placeholder="Search" autoComplete="off" />
        </div>
      </div>
      {s.offline ? <p className="t-desc mail-note" role="status" data-testid="mail-offline">Offline – showing the mail loaded last.</p> : null}
      {broken ? (
        <p className="t-desc mail-note" data-testid="mail-reconnect">
          <span className="mail-note-text">{broken.name} cannot connect. {broken.stateText ?? ""}</span>
          <BasedButton label="Fix" ariaLabel={`Fix ${broken.name}`} variant="ghost" onClick={() => store.showAccountDialog({ mode: "edit", id: broken.id })} />
        </p>
      ) : null}
      {s.listLoading ? (
        <div className="mail-rows" role="status" aria-label="Loading conversations" data-testid="mail-list-loading"><SkeletonRows /></div>
      ) : s.error ? (
        <div className="mail-list-empty" data-testid="mail-list-error" role="alert">
          <p className="t-label">Mail could not be loaded</p>
          <p className="t-desc">{s.error}</p>
          <BasedButton label="Try again" onClick={() => void store.refresh()} />
        </div>
      ) : s.threads.length === 0 ? (
        <div className="mail-list-empty" data-testid="mail-list-empty">
          <p className="t-label">{s.selection.q.trim() ? "No matches" : s.selection.unreadOnly ? "Nothing unread" : `Nothing in ${label}`}</p>
          <p className="t-desc">{s.selection.q.trim() ? `No conversation in ${label} matches “${s.selection.q.trim()}”.` : s.selection.unreadOnly ? `You have read everything in ${label}.` : "New mail shows up here by itself."}</p>
        </div>
      ) : (
        <>
          <VirtualList className="mail-rows" role="listbox" aria-label={`${label}, ${s.threads.length} conversations`} count={s.threads.length} rowHeight={height} rowKey={(i) => s.threads[i]!.id}
            revealIndex={s.cursor ? s.threads.findIndex((t) => t.id === s.cursor) : -1} onRangeChange={onRange} renderRow={(i) => row(s.threads[i]!)} />
          {s.more ? <div className="mail-list-more"><BasedButton label={s.loadingMore ? "Loading…" : "Load more"} variant="ghost" busy={s.loadingMore} onClick={() => void store.loadMore()} /></div> : null}
        </>
      )}
    </section>
  );
}

// MARK: Lesefläche

/** Farben und Schrift der App für den abgeschotteten Rahmen; liest neu, wenn das Theme wechselt. */
function useFrameStyle() {
  const read = () => {
    const cs = getComputedStyle(document.documentElement);
    const v = (n: string) => cs.getPropertyValue(n).trim();
    return { ink: v("--ink"), muted: v("--muted"), bg: v("--bg"), line: v("--line"), font: v("--font-ui") || "system-ui, sans-serif", dark: document.documentElement.dataset.theme === "dark" };
  };
  const [style, setStyle] = useState(read);
  useEffect(() => {
    const mo = new MutationObserver(() => setStyle(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-typeface"] });
    return () => mo.disconnect();
  }, []);
  return style;
}

function Reader({ s, store, wide, compose, archive, trash }: { s: MailState; store: MailStore; wide: boolean; compose: (m: ComposeMode) => void; archive: (id: string) => void; trash: (id: string) => void }) {
  const thread = s.open?.id === s.openId ? s.open : undefined;
  const summary = thread ?? s.threads.find((t) => t.id === s.openId);
  const self = useMemo(() => new Set(s.accounts.map((a) => a.email.toLowerCase())), [s.accounts]);
  const frame = useFrameStyle();
  const scroller = useRef<HTMLDivElement>(null);
  const composing = !!s.openId && s.composing === s.openId;
  useEffect(() => {
    if (composing) requestAnimationFrame(() => scroller.current?.querySelector(".mail-composer")?.scrollIntoView({ block: "nearest" }));
  }, [composing]);

  if (!s.openId) {
    return (
      <section className="mail-reader mail-reader-empty" aria-label="Conversation" data-testid="mail-reader-empty">
        <span className="tile mail-empty-tile"><Icon name="mail" /></span>
        <p className="t-label">No conversation selected</p>
        <p className="t-desc">Pick one from the list, or press J and K to move through it.</p>
      </section>
    );
  }
  const subject = summary?.subject.trim() || "(no subject)";
  const id = s.openId;
  const last = thread?.messages[thread.messages.length - 1];
  const many = !!last && new Set([...last.to, ...last.cc, last.from].map((a) => a.address.toLowerCase()).filter((a) => !self.has(a))).size > 1;
  const draft = s.drafts[id];
  return (
    <section className="mail-reader" aria-label="Conversation" data-testid="mail-reader">
      <header className="mail-reader-head">
        {!wide ? <BasedIconButton label="Back to the list" tooltip="Back (Esc)" icon={<Icon name="back" />} onClick={() => store.close()} testID="mail-back" /> : null}
        <h2 className="t-heading mail-reader-subject" tabIndex={-1} title={subject}>{subject}</h2>
        <div className="mail-reader-tools">
          <BasedIconButton label="Archive" tooltip="Archive (E)" icon={<Icon name="archive" />} onClick={() => archive(id)} testID="mail-archive" />
          <BasedIconButton label="Move to Trash" tooltip="Move to Trash (#)" icon={<Icon name="trash" />} onClick={() => trash(id)} testID="mail-trash" />
          <BasedIconButton label={summary?.unread ? "Mark as read" : "Mark as unread"} tooltip={`${summary?.unread ? "Mark as read" : "Mark as unread"} (U)`} icon={<Icon name="mail" filled={!!summary?.unread} />} onClick={() => void store.toggleUnread(id)} testID="mail-unread" />
          <BasedIconButton label="Flag" tooltip={`${summary?.flagged ? "Remove flag" : "Flag"} (S)`} pressed={!!summary?.flagged} icon={<Icon name="flag" filled={!!summary?.flagged} />} onClick={() => void store.toggleFlag(id)} testID="mail-flag" />
        </div>
      </header>
      <div className="mail-reader-scroll" ref={scroller}>
        {s.openError ? (
          <div className="mail-list-empty" role="alert" data-testid="mail-reader-error">
            <p className="t-label">This conversation could not be loaded</p>
            <p className="t-desc">{s.openError}</p>
            <BasedButton label="Try again" onClick={() => void store.open(id)} />
          </div>
        ) : !thread ? (
          <div className="mail-message mail-message-skeleton" role="status" aria-label="Loading conversation">
            <span className="mail-skel mail-skel-a" /><span className="mail-skel mail-skel-b" /><span className="mail-skel mail-skel-c" /><span className="mail-skel mail-skel-b" />
          </div>
        ) : (
          <>
            <ol className="mail-messages" aria-label={`${thread.messages.length} ${thread.messages.length === 1 ? "message" : "messages"}`}>
              {thread.messages.map((m, i) => (
                <Message key={m.id} m={m} startOpen={i === thread.messages.length - 1 || m.unread} self={self} images={s.images.has(m.id)} frame={frame} store={store} />
              ))}
            </ol>
            {composing ? (
              <Composer draftKey={id} store={store} onClose={() => undefined} />
            ) : (
              <div className="mail-reply" data-testid="mail-reply">
                <BasedButton label={draft?.mode === "reply" ? "Continue reply" : "Reply"} icon={<Icon name="reply" size={16} />} onClick={() => compose("reply")} />
                {many ? <BasedButton label={draft?.mode === "replyAll" ? "Continue reply" : "Reply all"} icon={<Icon name="replyAll" size={16} />} onClick={() => compose("replyAll")} /> : null}
                <BasedButton label={draft?.mode === "forward" ? "Continue forward" : "Forward"} variant="ghost" icon={<Icon name="forwardMail" size={16} />} onClick={() => compose("forward")} />
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function PlainText({ text }: { text: string }) {
  return <>{linkParts(text).map((p, i) => (p.href ? <a key={i} href={p.href} target="_blank" rel="noreferrer noopener">{p.text}</a> : p.text))}</>;
}

/** Langer Dateiname: Anfang und Endung bleiben lesbar. */
const shortName = (name: string) => (name.length <= 36 ? name : `${name.slice(0, 22)}…${name.slice(-11)}`);

function Message({ m, startOpen, self, images, frame, store }: { m: MailMessage; startOpen: boolean; self: ReadonlySet<string>; images: boolean; frame: ReturnType<typeof useFrameStyle>; store: MailStore }) {
  const [open, setOpen] = useState(startOpen);
  const [details, setDetails] = useState(false);
  const [quoted, setQuoted] = useState(false);
  const [original, setOriginal] = useState(() => prefersHtml(m));
  const [loading, setLoading] = useState<string>();
  const name = self.has(m.from.address.toLowerCase()) ? "me" : displayName(m.from);
  const parts = useMemo(() => splitQuoted(m.text), [m.text]);
  const doc = useMemo(() => (m.html && original ? mailDocument(m.html, { images, ...frame }) : undefined), [m.html, original, images, frame]);
  const files = m.attachments.filter((a) => !a.inline);

  const download = async (a: MailAttachment) => {
    if (loading) return;
    setLoading(a.id);
    try {
      const blob = await store.attachment(m.id, a.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = a.filename || "attachment";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (e) {
      store.notify(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setLoading(undefined);
    }
  };

  if (!open) {
    return (
      <li className="mail-message" data-open="false" data-testid="mail-message" onClick={() => setOpen(true)}>
        <span className="mail-message-line">
          <strong className="mail-message-from">{name}</strong>
          <span className="t-desc mail-message-snippet">{m.snippet}</span>
          <time className="t-meta mail-row-time" dateTime={new Date(m.date).toISOString()}>{listTime(m.date)}</time>
          <BasedIconButton label={`Show the message from ${name}`} tooltip="Show message" icon={<Icon name="down" />} onClick={() => setOpen(true)} />
        </span>
      </li>
    );
  }
  return (
    <li className="mail-message" data-open="true" data-testid="mail-message">
      <header className="mail-message-head">
        <span className="mail-message-line">
          <span className="mail-message-name"><strong className="mail-message-from">{name}</strong><span className="t-desc mail-message-address" title={m.from.address}>{m.from.address}</span></span>
          <time className="t-meta mail-row-time" dateTime={new Date(m.date).toISOString()}>{fullTime(m.date)}</time>
          <BasedIconButton label={`Hide the message from ${name}`} tooltip="Hide message" icon={<Icon name="up" />} onClick={() => setOpen(false)} />
        </span>
        <span className="mail-message-to">
          <span className="t-desc mail-message-recipients" title={[...m.to, ...m.cc].map((a) => a.address).join(", ")}>{recipientLine(m.to, m.cc, self) || "No recipients"}</span>
          <BasedButton label={details ? "Hide details" : "Details"} variant="ghost" onClick={() => setDetails(!details)} />
        </span>
      </header>
      {details ? (
        <dl className="mail-message-details t-desc" data-testid="mail-message-details">
          <dt>From</dt><dd>{formatAddress(m.from)}</dd>
          <dt>To</dt><dd>{m.to.map(formatAddress).join(", ") || "–"}</dd>
          {m.cc.length ? <><dt>Cc</dt><dd>{m.cc.map(formatAddress).join(", ")}</dd></> : null}
          {m.bcc.length ? <><dt>Bcc</dt><dd>{m.bcc.map(formatAddress).join(", ")}</dd></> : null}
          <dt>Date</dt><dd>{fullTime(m.date)}</dd>
        </dl>
      ) : null}
      {m.remoteImages && !images ? (
        <p className="t-desc mail-note" data-testid="mail-images-banner">
          <span className="mail-note-text">Images are hidden to protect your privacy.</span>
          <BasedButton label="Load images" variant="ghost" onClick={() => { store.allowImages(m.id); setOriginal(true); }} />
        </p>
      ) : null}
      {doc ? (
        <iframe className="mail-frame" data-testid="mail-frame" title={`Message from ${name}, original formatting`} sandbox="allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" srcDoc={doc} />
      ) : (
        <div className="mail-text" data-testid="mail-text">
          <PlainText text={parts.body} />
          {parts.quoted ? (
            <>
              <div className="mail-quote-toggle"><BasedButton label={quoted ? "Hide quoted text" : "Show quoted text"} variant="ghost" onClick={() => setQuoted(!quoted)} /></div>
              {quoted ? <blockquote className="mail-quote" data-testid="mail-quote"><PlainText text={parts.quoted} /></blockquote> : null}
            </>
          ) : null}
        </div>
      )}
      {m.html || files.length ? (
        <footer className="mail-message-foot">
          {files.map((a) => (
            <BasedButton key={a.id} label={`${shortName(a.filename || "attachment")} · ${fileSize(a.size)}`} ariaLabel={`Download ${a.filename || "attachment"}, ${fileSize(a.size)}`} icon={<Icon name="attach" size={16} />} busy={loading === a.id} onClick={() => void download(a)} />
          ))}
          {m.html ? <span className="mail-message-view"><BasedButton label={original ? "Show plain text" : "Show original formatting"} variant="ghost" onClick={() => setOriginal(!original)} /></span> : null}
        </footer>
      ) : null}
    </li>
  );
}
