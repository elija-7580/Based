// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Mail“ (Elija 11.12.2026): Posteingang lesen, eine Unterhaltung öffnen, antworten, archivieren – schnell
// und mit der Tastatur. Konten und Ansichten stehen in der Leiste des Bereichs (MailSidebar, in der Seitenleiste der
// Hülle); die Fläche selbst ist ruhig: eine Zeile mit Ansicht, Filter und Suche (Compose steht in der Kopfzeile des Bereichs), dann die Liste mit einer Zeile je
// Unterhaltung, nach Datum gruppiert. Ist die Leiste nicht zu sehen, stehen die Ansichten als Reiter unter dem Kopf. Eine geöffnete Unterhaltung ersetzt die Liste
// (Lesespalte in der Mitte); die Liste bleibt dahinter stehen und behält Rollposition und Zeile. Aller Zustand liegt
// im Speicher (store.ts); hier steht nur, wie er aussieht und welche Taste was tut. Die gemeinsamen Listen-Tasten
// (j/k, Pfeile, Home/End, Enter, e, Esc) kommen aus shell/listKeys.ts, die eigenen stehen im Register
// (shell/keymap.ts, Bereich „Mail“). `c` und `/` gehören sonst der Hülle (Create, Suche); in Mail heißen sie „neue
// Nachricht“ und „Mail durchsuchen“: Mail verbraucht die Taste (preventDefault), dann schweigt die Hülle.
import { EmptyDesk } from "../screens/Desk.js";
import { AssignForm, AssignSource, useMayAssign } from "../components/AssignSource.js";
import { confirmLeave } from "../shell/draftGuard.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { AreaActions } from "../shell/AreaActions.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { displayName, formatAddress, mailSourceID, savedIDOf, savedView, type MailMessage, type MailThreadSummary } from "@based/brain/mail";
import { Connected } from "../components/Connected.js";
import { isGuest } from "../shell/guest.js";
import { VirtualList } from "@based/ui";
import { BasedButton, BasedConfirm, BasedDialog, BasedInlineForm, BasedEmpty, BasedField, BasedIconButton, BasedMenu, BasedNavRow, BasedSwitcher, BasedTabs, BasedToast, type BasedMenuItem, visibleKeys } from "@based/ui/astryx";
import { namedView, openMailPrompt, useViewDetail } from "../chat/viewContext.js";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, useContext, type CSSProperties } from "react";
import { useAreaView } from "../shell/areaView.js";
import { ActivePane, AreaSection, AreaSidebar } from "../shell/areaSidebar.js";
import { Icon, type IconName } from "../icons.js";
import { listKeyAction } from "../shell/listKeys.js";
import type { Navigate, Route } from "../shell/router.js";
import { DeliveryToast, ScheduledMail } from "./ScheduledMail.js";
import { GmailLabelsButton } from "./GmailLabels.js";
import { ExportMailButton, ImportMailDialog } from "./MailArchive.js";
import { ReplyReviewButton } from "./ReplyReview.js";
import { emlFilename } from "./attachments.js";
import { desktopAlerts } from "../inbox/alerts.js";
import { mailAlerts } from "./alerts.js";
import { AttachmentPreview, InlineImages, saveAll, saveBlob } from "./AttachmentPreview.js";
import { askReminder, BlockedNote, correspondent, ListNote, moveTargets, openReaderMenu, openRowMove, rowActions, readerEntries, ReminderNote } from "./MessageNotes.js";
import { whenText, type ReminderChoice } from "./remind.js";
import { AccountForm } from "./AccountForm.js";
import { fileSize, fullTime, groupByDate, linkParts, listTime, mailDocument, frameNonce, FRAME_MESSAGE, type MailDocumentOptions, prefersHtml, recipientLine, senderLine, splitQuoted } from "./body.js";
import { ComposeDialog, Composer } from "./Composer.js";
import { FLAG_TONE, openFlagMenu } from "./flagColors.js";
import { InviteNote } from "./Invite.js";
import { MessageSource, Redirect } from "./MessageExtras.js";
import { printConversation } from "./print.js";
import { MailboxDialog, MailboxForm, ownMailbox } from "./Mailbox.js";
import { NEW_DRAFT } from "./store.js";
import { SignatureDialog, useFrameStyle } from "./Signature.js";
import { SavedSearch } from "./SavedSearch.js";
import { fileIcon } from "./fileIcon.js";
import { folderAccount, MAIL_VIEWS, MailSidebar, markViews, savedHere, useAreaSidebarShown, savedOf, viewLabel, dragPayload, openForm, MAIL_DRAG } from "./MailSidebar.js";
import { mailStore, originOf, type ComposeMode, type MailState, type MailStore } from "./store.js";
import "./mail.css";
import { objectAttr, registerObjectLead } from "../shell/objects.js";
import { idleFocus } from "../shell/idleFocus.js";
import { modalOpen } from "../shell/goKeys.js";
import { useRowGestures } from "@based/ui/native";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { NativeCompose } from "../mobile/NativeCompose.js";
import { NativeMailAccount } from "../mobile/NativeMailAccount.js";
import { NativeSignature } from "../mobile/NativeMailSignature.js";
import { appShellPort } from "../desktop.js";
import { NativeSavedSearch } from "../mobile/NativeSavedSearch.js";
import { MacAccounts, shareMacAccount, shareText, useMacAccounts } from "./MacAccountsSection.js";
import { NativeMailBlank, NativeMailbox, NativeMailList, NativeThread } from "../mobile/NativeMail.js";
import { useWebDraft } from "../mobile/mailText.js";
import { nativeScreens, type NativeNote } from "../mobile/nativeScreens.js";

/** Unter dieser Breite (in rem) stehen nur die ersten Ansichten als Reiter, der Rest im Menü „More“. */
const listKeys = [{ keys: "J / K", label: "move" }, { keys: "Enter", label: "open" }, { keys: ACTION_KEYS.select, label: "select" }, { keys: ACTION_KEYS.done, label: "archive" }, { keys: ACTION_KEYS.create, label: "compose" }, { keys: ACTION_KEYS.search, label: "search" }];
const COMPACT_REM = 44;
/** Mit der Konto-Pille davor wird es früher eng. */
const COMPACT_REM_ACCOUNTS = 52;
const COMPACT_TABS = 3;
const SKELETON_ROWS = 9;

const LAYOUT_KEY = "based.mail.layout";
/** Ab dieser Breite des Bereichs (rem) passen Liste und Lesefläche nebeneinander: 50rem, damit sie bei 1280 px neben Leiste und Spalte des Bereichs (rund 51rem) noch nebeneinander stehen. */
const SPLIT_REM = 50;

function tokenPx(name: string, fallback: number): number {
  if (typeof document === "undefined") return fallback;
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  return Number.isFinite(v) && v > 0 ? v : fallback;
}
/** Zeilenhöhe der Liste aus den Tokens (`--control-lg` plus ein schmaler Abstand), damit Virtualisierung und CSS übereinstimmen. */
const rowHeight = () => tokenPx("--control-lg", 40) + tokenPx("--space-half", 2);
/** Neben der Lesefläche hat jede Unterhaltung drei Zeilen: Absender und Zeit, Betreff, Vorschau. */
const splitRowHeight = () => tokenPx("--control-lg", 40) + tokenPx("--space-5", 20) + tokenPx("--space-2", 8) + tokenPx("--space-half", 2);

const isText = (el: Element | null) => !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el as HTMLElement).isContentEditable);
const rowID = (id: string) => `mail-row-${id.replace(/[^\w-]/g, "_")}`;

import type { StoreClient } from "../worker/client.js";

const INBOX = "inbox";
/** Das gewählte Postfach für die Adresse: Ansicht oder Ordner, dahinter das Konto, wenn eines gewählt ist. */
const boxOf = (sel: { view: string; accountId?: string | undefined }) => encodeURIComponent(sel.view) + (sel.accountId ? "/" + encodeURIComponent(sel.accountId) : "");

export interface MailScreenProps {
  client?: StoreClient | undefined;
  onNavigate: Navigate;
  /** Unterhaltung aus der Adresse (`#mail/<id>`): wird geöffnet, sobald Mail bereit ist; ohne sie steht die Liste. */
  threadId?: string | undefined;
  store?: MailStore;
}

export function MailScreen({ client, onNavigate, threadId, store = mailStore() }: MailScreenProps) {
  const s = useSyncExternalStore(store.subscribe, store.getState);
  const place = useAreaView();
  const root = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  // Liste neben der Lesefläche (wie in Apple Mail) ist der Standard; „Show list only“ unter More stellt je Gerät um. Greift erst ab einer Breite, in der beides Platz hat.
  const [layout, setLayout] = useState<"list" | "split">(() => { try { return localStorage.getItem(LAYOUT_KEY) === "list" ? "list" : "split"; } catch { return "split"; } });
  const [wide, setWide] = useState(false);
  const split = layout === "split" && wide;
  const chooseLayout = useCallback((next: "list" | "split") => { setLayout(next); try { localStorage.setItem(LAYOUT_KEY, next); } catch { /* privater Modus: gilt bis zum Neuladen */ } }, []);
  // Leiste des Bereichs zu sehen: Konten und Ansichten stehen dort. Sonst (⌘\, schmales Fenster, nicht aktive Hälfte) als Reiter hier.
  const sideShown = useAreaSidebarShown();
  useEffect(() => store.connect(), [store]);
  const ready = s.availability === "ready" && s.accounts.length > 0;
  const several = s.accounts.length > 1;

  useLayoutEffect(() => {
    const el = root.current;
    // Nur die geladene Liste braucht die Breite. Der leere Bereich ändert beim
    // Einblenden der Kontoeinrichtung noch im selben Layoutdurchlauf seine Höhe.
    if (!ready || !el) return;
    const measure = () => {
      const rem = el.clientWidth / (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
      setCompact(rem < (several ? COMPACT_REM_ACCOUNTS : COMPACT_REM));
      setWide(rem >= SPLIT_REM);
    };
    measure();
    const ro = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [ready, several]);

  // Adresse → Speicher: `#mail/<id>` öffnet die Unterhaltung, `#mail` (auch über „Zurück“ des Browsers) schließt sie.
  useEffect(() => {
    if (!ready) return;
    const open = store.getState().openId;
    if (threadId && open !== threadId) void store.open(threadId);
    else if (!threadId && open) store.close();
    // Das Postfach steht auch in der Adresse; über einer Unterhaltung bleibt das gewählte stehen.
    if (!threadId && boxOf(store.getState().selection) !== (place.at ?? INBOX)) {
      const [view, accountId] = (place.at ?? INBOX).split("/").map(decodeURIComponent);
      store.select({ view: view!, accountId: accountId && store.getState().accounts.some((a) => a.id === accountId) ? accountId : undefined });
    }
  }, [ready, threadId, place.at, store]);
  // Speicher → Adresse: wer eine Unterhaltung öffnet, schließt oder weiterblättert, steht danach auf ihrer Adresse.
  const navigate = useRef(onNavigate);
  navigate.current = onNavigate;
  const box = boxOf(s.selection);
  const shown = useRef({ openId: s.openId, box });
  useEffect(() => {
    const before = shown.current;
    if (!ready || (s.openId === before.openId && box === before.box)) return;
    shown.current = { openId: s.openId, box };
    const at = box === INBOX ? undefined : box;
    if (s.openId) { if (s.openId !== threadId) navigate.current({ name: "mail", thread: s.openId }); }
    // Ein anderes Postfach ist ein neuer Schritt, das Schließen einer Unterhaltung führt auf ihre Liste zurück.
    else if (threadId && box === before.box) navigate.current({ name: "mail", ...(at ? { at } : {}) }, { up: true });
    else if (threadId || at !== place.at) place.go(at);
  }, [ready, s.openId, box, threadId, place]);

  const focusRow = useCallback((id: string | undefined) => {
    if (!id) return;
    // Steht der Fokus schon in der Zeile (auf ihr oder einem ihrer Werkzeuge), bleibt er dort. Nach einem Sprung
    // (Home, End) rendert die Liste die Zeile erst nach dem Rollen: ein paar Bilder lang warten.
    let tries = 0;
    // Bis zum nächsten Bild kann sich alles geändert haben (WebKit: Klick auf „Undo“ lässt den Fokus fallen, dann „/“):
    // ein inzwischen gewähltes Textfeld und ein inzwischen anderer Zeiger gewinnen – sonst holte die alte
    // Zeile den Fokus aus der Suche zurück und zwei Zeilen rissen ihn sich gegenseitig weg.
    const run = () => {
      const cursor = store.getState().cursor;
      const now = document.activeElement;
      if (isText(now) || (cursor && cursor !== id)) return;
      const el = document.getElementById(rowID(id));
      if (!el) { if (tries++ < 12 && cursor === id) requestAnimationFrame(run); return; }
      if (el.contains(document.activeElement)) return;
      el.focus({ preventScroll: true });
      // Direkt nach dem Schließen kann die Liste noch verborgen sein, dann nimmt die Zeile den Fokus nicht an.
      if (!el.contains(document.activeElement) && tries++ < 12) requestAnimationFrame(run);
    };
    // Gleich versuchen (steht die Zeile schon da, kommt die Auffangstelle der Hülle – shell/arrowNav.ts – nicht dazwischen
    // und fokussiert eine ältere Zeile), sonst ein paar Bilder lang warten.
    run();
  }, [store]);

  // Fokus folgt dem Zeiger, solange er in der Liste (oder nirgends) steht und die Liste zu sehen ist.

  // j/k, gedrückt während die Liste lud: sobald Zeilen dastehen, Zeiger und Fokus auf die erste. Bleibt sie leer, verfällt es.
  const wantRow = useRef(false);
  useEffect(() => {
    if (s.listLoading || !wantRow.current) return;
    wantRow.current = false;
    const first = s.threads[0]?.id;
    if (!first || s.openId) return;
    store.setCursor(first);
    focusRow(first);
  }, [s.listLoading, s.threads, s.openId, store, focusRow]);
  useEffect(() => {
    const a = document.activeElement;
    if (s.cursor && !store.getState().openId && (idleFocus(a) || a!.closest(".mail-rows"))) focusRow(s.cursor);
  }, [s.cursor, focusRow, store]);

  // Nach „Undo“ oder neuer Post ordnen sich die Zeilen neu, der Zeiger bleibt aber derselbe: ging dabei die fokussierte
  // Zeile verloren, holt sie sich den Fokus zurück, bevor die Hülle ihn auffängt (die nächste Taste landete im Suchfeld).
  const inRows = useRef(false);
  useEffect(() => {
    const note = (e: FocusEvent) => { if (e.target instanceof Element && isText(e.target)) wantRow.current = false; inRows.current = e.target instanceof Element && !!e.target.closest(".mail-rows"); };
    document.addEventListener("focusin", note, true);
    return () => document.removeEventListener("focusin", note, true);
  }, []);
  useLayoutEffect(() => {
    if (inRows.current && s.cursor && !s.openId && idleFocus(document.activeElement)) focusRow(s.cursor);
  }, [s.threads, s.cursor, s.openId, focusRow]);

  // Geschlossen (Esc, Zurück, archiviert): der Fokus geht zurück auf die Zeile. Geöffnet: die Lesefläche ersetzt die
  // Liste, der Fokus geht mit – außer er steht schon in der Lesefläche (Knopf „Next“, „Archive“).
  const wasOpen = useRef<string | undefined>(undefined);
  // Layout-Effekt: der Fokus steht auf der Zeile, bevor die Hülle den verschwundenen Fokus der Lesefläche auffängt
  useLayoutEffect(() => {
    if (wasOpen.current && !s.openId) focusRow(store.getState().cursor ?? wasOpen.current);
    else if (s.openId && s.openId !== wasOpen.current) {
      requestAnimationFrame(() => {
        const a = document.activeElement;
        if (!a?.closest(".mail-reader")) root.current?.querySelector<HTMLElement>(".mail-reader-subject")?.focus();
      });
    }
    wasOpen.current = s.openId;
  }, [s.openId, focusRow, store]);

  // Die Lesefläche nimmt die Auswahl ab (schmales Fenster, „Show list only“): Tasten und Knöpfe meinen dann dieselbe Mail, die man sieht.
  const alone = !split && !!s.openId && !!s.picked?.length;
  useLayoutEffect(() => { if (alone) store.clearPicks(); }, [alone, store]);

  const act = useMemo(() => {
    const target = () => { const st = store.getState(); return st.openId ?? st.cursor; };
    /** Verschieben; war die Unterhaltung offen, rückt die nächste nach – gibt es keine mehr, steht wieder die Liste. */
    const moveAway = (run: (id: string) => Promise<boolean>, which?: string) => {
      const id = which ?? target();
      if (!id) return;
      const open = store.getState().openId === id;
      void run(id);
      const next = store.getState().cursor;
      if (open && next && !store.getState().openId) void store.open(next);
    };
    const step = (delta: 1 | -1) => {
      const before = store.getState();
      const id = store.moveCursor(delta);
      if (id && before.openId && id !== before.openId) void store.open(id);
    };
    /**
     * Antworten, stumm schalten: gilt genau einer Unterhaltung. Sind mehrere gewählt, liegt die offene verdeckt daneben und
     * wäre das falsche Ziel (Astra E7-025).
     */
    const only = (what: string) => {
      const { picked = [] } = store.getState();
      if (picked.length > 1) { store.notify(`Select a single conversation to ${what}.`); return undefined; }
      return picked[0] ?? target();
    };
    let writing = 0;
    const compose = (mode: ComposeMode) => {
      const turn = ++writing;
      if (mode === "new") return store.compose("new");
      const id = only(mode === "forward" ? "forward it" : "reply"), st = store.getState();
      if (!id) return;
      if (st.open?.id === id && !st.picked?.length) return store.compose(mode);
      // Inzwischen eine andere Unterhaltung geöffnet oder etwas anderes zu schreiben begonnen: dann nicht dort antworten.
      void store.open(id).then(() => { const now = store.getState(); if (turn === writing && now.open?.id === id && now.composing !== NEW_DRAFT) store.compose(mode); });
    };
    /** Auf eine bestimmte Zeile (Home, End, erste Zeile); eine offene Unterhaltung wechselt mit. */
    const go = (index: number) => {
      const st = store.getState();
      const id = st.threads[index]?.id;
      if (!id) return;
      store.setCursor(id);
      if (index >= st.threads.length - 3) void store.loadMore();
      if (st.openId && id !== st.openId) void store.open(id);
    };
    /** Mehrfachauswahl: ohne bestimmte Zeile wirken Archivieren, Löschen, Gelesen und Markieren auf alle gewählten. */
    const picked = (which?: string) => (which ? undefined : store.getState().picked);
    const pickedThreads = (ids: readonly string[]) => store.getState().threads.filter((t) => ids.includes(t.id));
    return {
      step,
      go,
      open: () => { const id = store.getState().cursor ?? store.moveCursor(1); if (id) void (store.inDrafts() ? store.editDraft(id) : store.open(id)); },
      archive: (which?: string) => {
        const many = picked(which);
        if (many) void store.moveMany(many, "archive", (n) => (n === 1 ? "Archived" : `Archived ${n} conversations`));
        else moveAway((id) => store.archive(id), which);
      },
      trash: (which?: string) => {
        const many = picked(which);
        if (many) void store.moveMany(many, "trash", (n) => (n === 1 ? "Moved to Trash" : `Moved ${n} conversations to Trash`));
        else moveAway((id) => store.trash(id), which);
      },
      unread: (which?: string) => {
        const many = picked(which);
        // Ist eine der gewählten ungelesen, werden alle gelesen; sonst alle ungelesen (wie Gmail und Superhuman).
        if (many) { void store.setUnreadMany(many, !pickedThreads(many).some((t) => t.unread), true); return; }
        const id = which ?? target(); if (id) void store.toggleUnread(id);
      },
      flag: (which?: string) => {
        const many = picked(which);
        if (many) { void store.setFlaggedMany(many, pickedThreads(many).some((t) => !t.flagged), true); return; }
        const id = which ?? target(); if (id) void store.toggleFlag(id);
      },
      /** ⇧L: Farbe der Flagge wählen, am Knopf der Lesefläche, sonst an der Zeile. */
      flagColor: (at?: Element) => {
        const id = target(), many = picked(undefined), ids = many ?? (id ? [id] : []);
        const st = store.getState(), rows = ids.flatMap((x) => st.threads.find((t) => t.id === x) ?? (st.open?.id === x ? st.open : [])), one = rows.length === 1 ? rows[0] : undefined;
        const anchor = at ?? document.querySelector("[data-testid=mail-flag]") ?? (id ? document.getElementById(rowID(id)) : null);
        if (anchor && ids.length) openFlagMenu(anchor, one?.flagColor, rows.some((t) => t.flagged), (color) => void store.setFlagColor(ids, color, !!many));
      },
      junk: (which?: string) => {
        const many = picked(which), out = !!many?.every((id) => store.inJunk(id));
        if (many) void store.moveMany(many, out ? "inbox" : "junk", (n) => (n === 1 ? "Moved" : `Moved ${n} conversations`) + (out ? " to Inbox" : " to Junk"));
        else moveAway((id) => store.junk(id), which);
      },
      /** H: das Menü mit den Zeiten, am Knopf der Lesefläche oder der Auswahl, sonst an der Zeile. */
      remind: (which?: string, at?: Element) => {
        if (!store.knowsMarks()) { store.notify("Update your Based server to set reminders.", "error"); return; }
        const id = which ?? target(), many = picked(which), ids = many ?? (id ? [id] : []);
        const anchor = at ?? document.querySelector("[data-testid=mail-remind], [data-mail-remind] button") ?? (id ? document.getElementById(rowID(id)) : null);
        if (!anchor || !ids.length) return;
        askReminder(anchor, store, ids, (choice) => {
          if (many) { void store.remind(many, choice); store.clearPicks(); }
          else moveAway((x) => store.remind([x], choice), ids[0]);
        });
      },
      /** Zeit schon gewählt (iPhone-App). */
      remindAt: (id: string, choice: ReminderChoice | null) => moveAway((x) => store.remind([x], choice), id),
      mute: () => {
        const id = only("mute it"), t = store.getState().threads.find((x) => x.id === id) ?? store.getState().open;
        if (id && t && store.knowsMarks()) void store.setMuted(id, !t.muted);
      },
      /** x: Zeile mit dem Zeiger in die Auswahl nehmen oder heraus. */
      pick: () => { const id = store.getState().cursor; if (id) store.togglePick(id); },
      compose,
      search: () => {
        if (store.getState().openId) store.close();
        requestAnimationFrame(() => root.current?.querySelector<HTMLInputElement>(".mail-search input")?.focus());
      },
    };
  }, [store]);

  // Rechtsklick auf eine Zeile: dieselben Handlungen wie Tasten und Knöpfe. Auf einer gewählten Zeile gelten sie der ganzen Auswahl.
  useEffect(() => registerObjectLead("mail", (ref, el) => {
    const st = store.getState(), rows = st.picked?.includes(ref.id) ? st.threads.filter((t) => st.picked!.includes(t.id)) : st.threads.filter((t) => t.id === ref.id);
    if (!el.classList.contains("mail-row") || !root.current?.contains(el) || !rows.length) return [];
    const which = st.picked?.includes(ref.id) ? undefined : ref.id;
    return rowActions({
      s: st, store, rows, act: {
        compose: (mode) => void store.open(ref.id).then(() => { if (store.getState().openId === ref.id) store.compose(mode); }),
        archive: () => act.archive(which), trash: () => act.trash(which), unread: () => act.unread(which), flag: () => act.flag(which), junk: () => act.junk(which), remind: () => act.remind(which, el),
        move: () => openRowMove(el, moveTargets(store.getState(), store, rows)),
        flagColor: () => openFlagMenu(el, rows.length === 1 ? rows[0]!.flagColor : undefined, rows.some((t) => t.flagged), (color) => void store.setFlagColor(rows.map((t) => t.id), color)),
      },
    });
  }), [store, act]);

  // Codex-Review F08: in der geteilten Ansicht hört nur die aktive Hälfte auf die Tasten
  const paneActive = useContext(ActivePane);
  useEffect(() => {
    if (!paneActive) return;
    if (!ready) return;
    const onKey = (e: KeyboardEvent) => {
      const el = root.current;
      const t = e.target instanceof Element ? e.target : null;
      if (!el || e.defaultPrevented || e.isComposing || e.altKey) return;
      // Die Mail-Leiste der Hülle (Ordner, Konten) zählt mit: nach einem Klick auf „Archive“ gelten j, e und / weiter.
      // Auch der Kopf der Mail-Fläche (Compose, Scheduled, More): nach dem Schließen eines Dialogs steht der Fokus
      // wieder auf seinem Knopf, und j, e, c und / müssen weiter gelten – sonst ist die Tastatur dort tot.
      if (t && !idleFocus(t) && !el.contains(t) && !t.closest(".area-sidebar[aria-label=Mail]") && !el.closest(".panel")?.contains(t)) return;
      if (t?.closest("[role=dialog], [role=alertdialog], dialog, [role=menu], .page-assignment, .based-form")) return;
      // Ein Dialog ist offen, der Fokus liegt gerade auf der Seite: Esc meint den Dialog, nicht das Gespräch dahinter (M211).
      if (idleFocus(t) && modalOpen(document)) return;
      // Eine angefangene Tastenfolge der Hülle (g …, s …) geht vor: „g l“ springt in die Library statt zu markieren.
      if (document.documentElement.dataset.chord) return;
      const st = store.getState();
      if (st.accountDialog || st.signatureDialog || st.mailboxDialog || st.composing === NEW_DRAFT) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod) {
        // ⌘A wählt in der Liste alle geladenen Unterhaltungen. ⌘Z gehört der ganzen App (shell/pageUndo.ts).
        if (e.key.toLowerCase() === "a" && !e.shiftKey && !st.openId && !isText(t) && st.threads.length) { e.preventDefault(); st.threads.forEach((x) => { if (!st.picked?.includes(x.id)) store.togglePick(x.id); }); }
        // ⌘F und „/“ sind dieselbe Suche; sie schließt eine offene Unterhaltung, wenn die Liste dahinter liegt.
        else if (e.key.toLowerCase() === "f" && !e.shiftKey) { e.preventDefault(); act.search(); }
        return;
      }
      // „Redirect to“, das Link-Feld samt Knopf und die Felder einer gespeicherten Suche kennen ihre Tasten selbst (Esc schließt sie).
      if (t?.closest(".mail-redirect, .mail-saved-form, .mail-rich-link")) return;
      const done = () => { e.preventDefault(); e.stopPropagation(); };
      // Ein Anhang ist offen: Esc und Leertaste führen zurück, die Pfeile blättern; antworten oder archivieren tut hier nichts.
      if (st.preview && !isText(t)) {
        const button = !!t?.closest("button, a");
        if (e.key === "Escape" || (e.key === " " && !button)) { done(); store.closePreview(); }
        else if (e.key === "ArrowRight" || e.key === "ArrowLeft") { done(); store.stepPreview(e.key === "ArrowRight" ? 1 : -1); }
        return;
      }
      if (isText(t)) {
        if (e.key !== "Escape") return;
        // Offene Vorschläge schließen zuerst sich selbst, nicht die ganze Antwort.
        if (t?.getAttribute("aria-expanded") === "true") return;
        done();
        if (t?.closest(".mail-composer")) {
          const mode = st.composing && st.drafts[st.composing]?.mode;
          store.closeComposer();
          requestAnimationFrame(() => {
            if (store.getState().openId !== st.openId || store.getState().composing) return;
            el.querySelector<HTMLElement>(`[data-mail-compose="${mode || "reply"}"] button`)?.focus();
          });
        }
        else { (t as HTMLElement).blur(); focusRow(st.cursor ?? st.threads[0]?.id); }
        return;
      }
      const inReader = !!t?.closest(".mail-reader");
      // Ein Knopf oder Reiter mit Fokus behält Enter und die Pfeile für sich (auch die Werkzeuge in einer Zeile).
      const onControl = !!t?.closest("button, a, [role=tab]");
      const onRow = idleFocus(t) || (!!t?.closest("[role=row]") && !onControl);
      // Gemeinsame Listen-Tasten (shell/listKeys.ts). Tasten mit Namen (Pfeile, Home/End, Enter) gelten nur auf einer
      // Zeile; die Buchstaben j, k und e auch in der Lesefläche. x nimmt die Zeile in die Mehrfachauswahl (nur in der Liste).
      // Der Ordner lädt noch (eben in der Leiste gewählt): j oder k merken und nach dem Laden auf die erste Zeile gehen,
      // statt die Taste zu verschlucken und den Fokus auf dem Ordner zu lassen (Fund aus der CI von main, 22.12.2026).
      if (st.listLoading && !st.threads.length && !st.openId && (e.key === "j" || e.key === "k") && !e.metaKey && !e.ctrlKey && !e.altKey) { done(); wantRow.current = true; return; }
      const index = st.threads.findIndex((x) => x.id === (st.cursor ?? st.openId));
      const shared = e.key === "Escape" ? undefined : listKeyAction(e, index, st.threads.length);
      // Steht der Fokus außerhalb der Liste (Ordner in der Leiste, Knopf im Kopf), holt die erste Listen-Taste ihn auf
      // die Zeile: sonst bewegt j den Zeiger, aber Enter drückt weiter den Ordner oder den Knopf.
      const toList = () => { if (!st.openId && t && !idleFocus(t) && !t.closest(".mail-main")) focusRow(store.getState().cursor); };
      if (shared?.kind === "toggle") {
        if (st.openId) return;
        done(); act.pick(); toList(); return;
      }
      if (shared) {
        if (e.key.length > 1 && (inReader || !onRow)) return;
        done();
        if (shared.kind === "move") { const d = shared.index - index; if (index >= 0 && (d === 1 || d === -1)) act.step(d); else if (d !== 0) act.go(shared.index); toList(); }
        else if (shared.kind === "open") act.open();
        else if (shared.kind === "done") act.archive();
        return;
      }
      // Gehaltene Tasten blättern (oben), sie löschen, markieren oder antworten nicht reihenweise.
      if (e.repeat && ((e.key.length === 1 && e.key !== " ") || e.key === "Backspace" || e.key === "Delete")) { done(); return; }
      // Groß oder klein sagt die Umschalttaste, nicht die Feststelltaste: sonst antwortete R bei Caps Lock allen.
      switch (/^[a-z]$/i.test(e.key) ? (e.shiftKey ? e.key.toUpperCase() : e.key.toLowerCase()) : e.key) {
        case "Enter":
          if (inReader || !onRow) return;
          done(); act.open(); return;
        case "o": done(); act.open(); return;
        case "#": done(); act.trash(); return;
        case "Backspace": case "Delete": done(); act.trash(); return;
        case "u": done(); act.unread(); return;
        case "h": done(); act.remind(); return;
        case "m": done(); act.mute(); return;
        case "!": done(); act.junk(); return;
        case "l": done(); act.flag(); return; // „s“ gehört der Hülle (geteilte Ansicht)
        case "L": done(); act.flagColor(); return;
        case "p": if (st.picked?.length) { done(); store.notify("Open a single conversation to print it."); } else if (st.openId) { done(); void printConversation(store); } return; // ⌘P gehört der Suche der Hülle
        case "r": done(); act.compose("reply"); return;
        // Allen antworten ist ⇧R: A heißt auch hier „zuweisen“ (der Knopf im Kopf der Unterhaltung, shell/actionKeys.ts).
        case "R": done(); act.compose("replyAll"); return;
        case "f": done(); act.compose("forward"); return;
        // In Mail heißt „Create“ eine neue Nachricht und „Suche“ das Suchfeld der Mail: die Taste ist verbraucht, die Hülle schweigt.
        // „N“ steht am Knopf „Compose“ im Kopf; auf einer Zeile der Liste hört die Hülle es nicht (Zeilen besitzen ihre Buchstaben).
        case "c": case "n": done(); act.compose("new"); return;
        case "/": done(); act.search(); return;
        case "Escape":
          if (st.picked?.length && (!st.openId || root.current?.dataset.layout === "split")) { done(); store.clearPicks(); }
          else if (st.composing && st.composing !== "new") { done(); store.closeComposer(); }
          else if (st.openId) { done(); store.close(); }
          return;
        default:
      }
    };
    // Vor der Pfeil-Navigation der App (shell/arrowNav.ts): die Liste hat ihre eigenen Pfeile.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [ready, store, act, focusRow, paneActive]);

  const toast = s.toast?.undoUntil ? <DeliveryToast key={s.toast.id} store={store} until={s.toast.undoUntil} to={s.toast.to} /> : <BasedToast key={s.toast?.id ?? 0} open={!!s.toast} onClose={s.toast?.stays ? undefined : store.dismissToast} testID="mail-toast"
    action={s.toast?.undo ? <BasedButton label="Undo" keys={ACTION_KEYS.undo} variant="ghost" onClick={() => void store.undo()} /> : undefined}>{s.toast?.text}</BasedToast>;
  // Neue Nachricht, Konto, Signatur und Ordnername stehen anstelle der Liste, nicht in einem Fenster darüber (Elija 22.12.2026)
  const naming = s.mailboxDialog !== undefined && s.mailboxDialog.mode !== "delete";
  const quiet = useShownState(s);
  const filling = s.accountDialog !== undefined || s.signatureDialog !== undefined || naming || s.composing === NEW_DRAFT;
  const pickedThreads = s.picked?.length ? s.threads.filter((t) => s.picked!.includes(t.id)) : [];
  const dialogs = <div className="mail-fill" hidden={!filling}><AccountDialog s={s} store={store} /><SignatureDialog store={store} /><MailboxForm store={store} /><ComposeDialog store={store} client={client} /></div>;
  const windows = <>
    <MailboxDialog store={store} />
    {s.partialSend && <BasedDialog open title="Sent to some recipients" onClose={store.dismissPartialSend} testID="mail-partial-send"
      actions={<BasedButton label="Done" variant="primary" onClick={store.dismissPartialSend} />}>
      <p>The mail server rejected these addresses and accepted the rest. If you resend, send only to the addresses below.</p>
      <div style={{ overflowWrap: "anywhere", userSelect: "text" }}>
        {s.partialSend.rejected.map((address, i) => <div key={i}>{address}</div>)}
      </div>
      {s.partialSend.taskOpen && <p>The linked task is still open.</p>}
    </BasedDialog>}
  </>;

  // In der iPhone-App zeichnet iOS Liste, Unterhaltung, Schreiben, Konto und Signatur. Entwürfe mit Bildern oder fremdem HTML stehen weiter hier.
  const phone = useIsPhone(), shell = phone && nativeScreens();
  const webDraft = useWebDraft(shell ? s.composing : undefined, s.composing ? s.drafts[s.composing] : undefined);
  const native = shell && !webDraft;
  const sheets = !native ? null : <>
    {s.composing ? <NativeCompose key={s.composing + ":" + (s.drafts[s.composing]?.uid ?? "")} draftKey={s.composing} store={store} client={client} /> : null}
    {s.accountDialog ? <NativeMailAccount dialog={s.accountDialog} accounts={s.accounts} store={store} /> : null}
    {s.signatureDialog !== undefined ? <NativeSignature store={store} /> : null}
    {s.savedForm ? <NativeSavedSearch key={s.savedForm.id ?? "new"} input={s.savedForm} s={s} store={store} /> : null}
    {s.mailboxDialog && s.mailboxDialog.mode !== "delete" ? <NativeMailbox dialog={s.mailboxDialog} store={store} /> : null}
  </>;

  const previewed = s.preview && s.open?.messages.find((m) => m.id === s.preview!.messageId);

  if (!ready) {
    return (
      <div className={"mail mail-blank" + (s.availability === "loading" ? "" : " content")} data-testid="mail-screen" data-state={s.availability === "ready" ? (s.error ? "error" : "no-account") : s.availability} ref={root}>
        {native ? sheets : dialogs}
        <div className="form-behind" hidden={filling && !native}><Blank s={s} store={store} onNavigate={onNavigate} native={native} /></div>
        {toast}{windows}
      </div>
    );
  }

  if (native) return (
    <div className="mail" data-testid="mail-screen" data-state="ready" data-pane={s.openId ? "thread" : "list"} ref={root}>
      {s.openId ? <Reader client={client} s={s} quiet={quiet} store={store} act={act} covered={false} native /> : <ThreadList client={client} s={s} store={store} act={act} compact tabs={false} split={false} layout={undefined} onLayout={chooseLayout} native />}
      {sheets}
      {toast}{windows}
    </div>
  );

  return (
    <div className="mail" data-testid="mail-screen" data-state="ready" data-pane={s.openId ? "thread" : "list"} data-layout={split ? "split" : "list"} ref={root}>
      {s.openId ? <AreaKeys testID="mail-keys" hints={[{ keys: "Esc", label: "back" }, { keys: "J / K", label: "move" }, { keys: ACTION_KEYS.search, label: "search" }]} />
        : !s.threads.length ? <AreaKeys testID="mail-keys" hints={[{ keys: ACTION_KEYS.create, label: "compose" }, { keys: ACTION_KEYS.search, label: "search" }]} />
        : !s.picked?.length ? <AreaKeys testID="mail-keys" hints={listKeys} /> : null}
      <MailSidebar s={quiet} store={store} />
      {dialogs}
      <div className="mail-main" data-list-keys="open done select" hidden={filling}>
        <ThreadList client={client} s={quiet} store={store} act={act} compact={compact || split} tabs={!sideShown} split={split} layout={wide ? layout : undefined} onLayout={chooseLayout} />
        {split && pickedThreads.length ? (
          // Wie in Apple Mail: sind mehrere gewählt, steht rechts die Auswahl mit ihren Aktionen statt einer einzelnen Mail.
          <section className="mail-reader mail-reader-none mail-reader-picked" aria-label="Selection" data-testid="mail-reader-picked">
            <BasedEmpty title={pickedThreads.length === 1 ? "1 conversation selected" : `${pickedThreads.length} conversations selected`} description="What you do now applies to all of them. One Undo brings them back." />
            <PickedBar s={s} store={store} act={act} rows={pickedThreads} pane />
          </section>
        ) : null}
        {split && !s.openId && !pickedThreads.length ? <section className="mail-reader mail-reader-none" aria-label="Conversation" data-testid="mail-reader-none"><BasedEmpty title="No conversation selected" description="Choose one from the list." /></section> : null}
        {s.openId && !(split && pickedThreads.length) ? <Reader client={client} s={s} quiet={quiet} store={store} act={act} covered={!!previewed} /> : null}
        {s.openId && s.preview && previewed ? <AttachmentPreview store={store} client={client} m={previewed} id={s.preview.attachmentId} /> : null}
      </div>
      {toast}{windows}
    </div>
  );
}

const WRITING: readonly (keyof MailState)[] = ["drafts", "sending", "sendError"];
/**
 * Der Zustand, den Leiste, Liste und Nachrichten zeigen: beim Schreiben ändert jede Taste nur den Entwurf, dann bleibt
 * dieses Objekt dasselbe und nur das Schreibfeld zeichnet neu. Wer daraus einen Entwurf braucht, nimmt den vollen Zustand.
 */
function useShownState(s: MailState): MailState {
  const kept = useRef(s);
  const old = kept.current;
  const changed = old === s ? [] : (Object.keys({ ...old, ...s }) as (keyof MailState)[]).filter((k) => old[k] !== s[k]);
  if (old !== s && !(changed.length && changed.every((k) => WRITING.includes(k)))) kept.current = s;
  return kept.current;
}

type Actions = {
  step: (delta: 1 | -1) => void;
  go: (index: number) => void;
  archive: (id?: string) => void;
  trash: (id?: string) => void;
  unread: (id?: string) => void;
  remindAt: (id: string, choice: ReminderChoice | null) => void;
  flag: (id?: string) => void;
  flagColor: (at?: Element) => void;
  junk: (id?: string) => void;
  remind: (id?: string, at?: Element) => void;
  pick: () => void;
  compose: (mode: ComposeMode) => void;
};

// MARK: Zustände ohne Liste

function Blank({ s, store, onNavigate, native }: { s: MailState; store: MailStore; onNavigate: (r: Route) => void; native: boolean }) {
  const [stranded] = useMacAccounts(), [sharing, setSharing] = useState(false);
  if (native && s.availability === "loading") return <NativeMailBlank title="" text="" button="" loading run={() => undefined} />;
  if (s.availability === "loading") {
    return (
      <div className="mail-main" role="status" aria-label="Loading mail" data-testid="mail-loading">
        <div className="mail-list" aria-hidden="true">
          <div className="mail-head"><span className="mail-skel mail-skel-title" /></div>
          <div className="mail-bar"><span className="mail-skel mail-skel-bar" /></div>
          <div className="mail-rows mail-rows-loading"><SkeletonRows /></div>
        </div>
      </div>
    );
  }
  // 14.12.2026: gleicher Aufbau wie jeder Bereich ohne Inhalt – eigene Leiste, Kopf „Mail“, darunter der Leerzustand
  // (BasedEmpty) mit dem einen nächsten Schritt; nicht mehr eine Meldung allein mitten im Fenster.
  let title: string, text: string, action: { label: string; onClick: () => void; variant?: "primary" };
  if (s.availability === "server-too-old") {
    title = "Update your Based server";
    text = "Your Based server is too old for mail.";
    action = { label: "Try again", variant: "primary", onClick: () => void store.init(true) };
  } else if (s.availability === "no-server" && s.localOff) {
    title = "Turn on the local server";
    text = s.error ? `The local server did not start. ${s.error}` : "Mail runs through Based's local server on this Mac, so your password and your mail stay here.";
    action = { label: s.serverStarting ? "Starting…" : "Turn on local server", variant: "primary", onClick: () => { if (!s.serverStarting) void store.startServer(); } };
  } else if (s.availability === "no-server") {
    title = "Mail needs a Based server";
    text = "Connect a server before adding an account. The Mac app can run one locally.";
    action = { label: "Open Sync & server", variant: "primary", onClick: () => onNavigate({ name: "settings", page: "sync" }) };
  } else if (s.error) {
    title = "Mail could not be loaded";
    text = s.error;
    action = { label: "Try again", variant: "primary", onClick: () => void store.init(true) };
  } else if (stranded) {
    title = "Your mail account is only on this Mac";
    text = shareText(stranded, store);
    action = { label: sharing ? "Connecting…" : "Use on all devices", variant: "primary", onClick: () => { if (!sharing) { setSharing(true); void shareMacAccount(stranded, store).finally(() => setSharing(false)); } } };
  } else {
    title = "No mail account yet";
    text = "Connect Gmail or IMAP. Your server encrypts your sign-in details.";
    action = { label: "Add account", variant: "primary", onClick: () => store.showAccountDialog({ mode: "add" }) };
  }
  if (native) return <NativeMailBlank title={title} text={text} button={action.label} loading={false} run={action.onClick} />;
  return (
    <>
      <AreaSidebar label="Mail">
        <AreaSection label="Accounts">
          {s.availability === "ready" && !s.error
            ? <BasedNavRow label="New account" icon={<Icon name="plus" size={16} />} onClick={() => store.showAccountDialog({ mode: "add" })} testID="mail-setup-nav" />
            : <BasedNavRow label="Sync & server" icon={<Icon name="settings" size={16} />} onClick={() => onNavigate({ name: "settings", page: "sync" })} testID="mail-setup-nav" />}
        </AreaSection>
        <MacAccounts store={store} />
      </AreaSidebar>
      <div className="column mail-setup">
        <BasedEmpty {...(!s.error && s.availability !== "server-too-old" ? { figure: <EmptyDesk area="mail" /> } : { icon: <Icon name="mail" /> })} title={title} description={text} action={action} testID="mail-empty" />
      </div>
    </>
  );
}

/** Platzhalter in der Form der Zeilen: Punktspalte, Absender, Betreff mit Vorschau, Zeit. */
function SkeletonRows() {
  return <>{Array.from({ length: SKELETON_ROWS }, (_, i) => (
    <div key={i} className="mail-row mail-row-skeleton" data-testid="mail-row-skeleton">
      <span className="mail-row-dot" />
      <span className="mail-row-from"><span className="mail-skel" data-w={i % 3} /></span>
      <span className="mail-row-line"><span className="mail-skel" data-w={(i + 1) % 3} /></span>
      <span className="mail-row-end"><span className="mail-skel mail-skel-time" /></span>
    </div>
  ))}</>;
}

function AccountDialog({ s, store }: { s: MailState; store: MailStore }) {
  const d = s.accountDialog;
  const account = d?.mode === "edit" ? s.accounts.find((a) => a.id === d.id) : undefined;
  const [removing, setRemoving] = useState(false);
  // Ein spätes „gespeichert“ schließt nur das eigene Formular.
  const close = () => { if (store.getState().accountDialog === d) store.showAccountDialog(undefined); };
  if (!d || (d.mode === "edit" && !account)) return null;
  return (
    <>
      <BasedInlineForm guard onClose={close} title={account ? `Edit ${account.name}` : "Add email account"} testID="mail-account-dialog">
        <AccountForm key={account?.id ?? "new"} account={account} onDone={(m) => { close(); if (m) store.notify(m); }} onCancel={close}
          {...(account ? { onSignature: () => void confirmLeave().then((ok) => { if (ok) { close(); store.showSignatureDialog(account.id); } }) } : {})}
          extraActions={account ? <BasedButton label="Remove account" variant="danger" onClick={() => setRemoving(true)} /> : undefined} />
      </BasedInlineForm>
      {account ? (
        <BasedConfirm open={removing} onClose={() => setRemoving(false)} title={`Remove ${account.name}?`} actionLabel="Remove account"
          description="This deletes scheduled messages and local copies for this account. Mail at your provider stays intact."
          onConfirm={async () => { await store.removeAccount(account.id).catch((e: unknown) => store.notify(e instanceof Error ? e.message : String(e), "error")); close(); }} />
      ) : null}
    </>
  );
}

// MARK: Liste

/** Leere Liste: ein ruhiges Zeichen, eine Zeile, ein Satz. */
function ListEmpty({ s, label }: { s: MailState; label: string }) {
  const q = s.selection.q.trim();
  let icon: IconName = "mail", title = `Nothing in ${label}`, text = "";
  if (q) { icon = "search"; title = "No matches"; text = s.searching ? `Still searching older mail in ${label}…` : `No conversation in ${label} matches “${q}”, on the mail server either.`; }
  else if (s.selection.unreadOnly) { icon = "check"; title = "Nothing unread"; }
  else if (s.selection.view === "inbox") { icon = "check"; title = "You're all caught up"; text = "New mail shows up here by itself."; }
  else if (s.selection.view === "reminders") { icon = "history"; title = "No reminders"; text = "Press H on a conversation to bring it back later."; }
  else if (s.selection.view === "vip") { icon = "star"; text = "Mail from people you add to VIP shows up here."; }
  else if (savedIDOf(s.selection.view)) { icon = "search"; title = "Nothing matches yet"; text = "Mail that matches this search shows up here."; }
  else if (s.selection.view === "flagged") text = "Press L to flag a conversation.";
  if (icon === "check" && !s.selection.unreadOnly) return <div className="mail-list-empty"><BasedEmpty testID="mail-list-empty" figure={<EmptyDesk area="inbox" />} title={title} {...(text ? { description: text } : {})} /></div>;
  return (
    <div className="mail-list-empty" data-testid="mail-list-empty">
      <span className="tile mail-empty-tile"><Icon name={icon} /></span>
      <p className="t-label">{title}</p>
      {text ? <p className="t-desc">{text}</p> : null}
    </div>
  );
}

function MoveMenu({ s, store, rows }: { s: MailState; store: MailStore; rows: MailThreadSummary[] }) {
  const items: BasedMenuItem[] = moveTargets(s, store, rows).map(({ label, run }) => ({ label, onSelect: run }));
  return items.length ? <BasedMenu label="Move to" items={items} variant="ghost" /> : null;
}

/**
 * HTML-Mail im abgeschotteten Rahmen, in voller Höhe: die Mail rollt mit der Lesefläche, nie in sich (Elijá, 24.12.2026).
 * Der Rahmen hat einen fremden Ursprung (kein `allow-same-origin`) und führt nur das eine Skript aus `mailDocument` aus
 * (CSP mit Zufallswert je Dokument); es meldet Höhe und Tasten. In WebKit feuern Hörer der App in einem Rahmen ohne
 * `allow-scripts` nicht (gemessen 24.12.2026), deshalb dieser Weg statt `allow-same-origin`.
 */
const FRAME_MAX = 60_000;
const FRAME_GROW_STEPS = 6;
function MailFrame({ title, html, options }: { title: string; html: string; options: Omit<MailDocumentOptions, "nonce"> }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number>();
  // Jedes Dokument bekommt einen eigenen Rahmen (`key`): Kommt ein neues `srcdoc`, solange das vorige noch lädt (die Bilder
  // sind sofort da), bleibt Chromium sonst beim alten stehen, und die Mail zeigt keine Bilder (24.12.2026).
  const { nonce, doc } = useMemo(() => { const nonce = frameNonce(); return { nonce, doc: mailDocument(html, { ...options, nonce }) }; }, [html, options]);
  const grown = useRef({ height: 0, steps: 0, width: 0 });
  useEffect(() => { grown.current = { height: 0, steps: 0, width: 0 }; }, [doc]);
  useEffect(() => {
    const heard = (e: MessageEvent) => {
      const frame = ref.current;
      const d = e.data as { source?: unknown; type?: unknown; height?: unknown; width?: unknown; settled?: unknown; key?: unknown; code?: unknown; shiftKey?: unknown; altKey?: unknown; ctrlKey?: unknown; metaKey?: unknown; repeat?: unknown } | null;
      if (!frame || e.source !== frame.contentWindow || !d || d.source !== FRAME_MESSAGE) return;
      if (d.type === "height" && typeof d.height === "number" && d.height > 0) {
        // Höhen in vh hängen an der Höhe des Rahmens: jede Antwort macht den Inhalt wieder höher. Nach einigen Schritten
        // in Folge, die nur wachsen, bleibt die Höhe deshalb stehen; ein geladenes Bild oder eine neue Breite zählt neu.
        const next = Math.min(Math.ceil(d.height), FRAME_MAX);
        const now = grown.current;
        const width = typeof d.width === "number" ? d.width : now.width;
        const resized = width !== now.width;
        now.width = width;
        if (next === now.height) return;
        if (d.settled === true || resized || next < now.height) now.steps = 0;
        else if (now.height && ++now.steps > FRAME_GROW_STEPS) return;
        now.height = next;
        setHeight(next);
      }
      // Dieselbe Taste noch einmal an der Stelle des Rahmens: dort hört die Lesefläche wie bei jedem anderen Element.
      else if ((d.type === "keydown" || d.type === "keyup") && typeof d.key === "string") frame.dispatchEvent(new KeyboardEvent(d.type, {
        key: d.key, code: typeof d.code === "string" ? d.code : "", shiftKey: d.shiftKey === true, altKey: d.altKey === true, ctrlKey: d.ctrlKey === true, metaKey: d.metaKey === true, repeat: d.repeat === true, bubbles: true, cancelable: true,
      }));
    };
    window.addEventListener("message", heard);
    return () => window.removeEventListener("message", heard);
  }, []);
  return <iframe key={nonce} ref={ref} className="mail-frame" data-testid="mail-frame" data-fit={height ? "" : undefined} title={title} style={height ? { height } : undefined}
    sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" srcDoc={doc} />;
}

/** Sammelaktionen für die Mehrfachauswahl: dieselben Tasten wie für eine Zeile, ein Undo für alle. */
function PickedBar({ s, store, act, rows, pane = false }: { s: MailState; store: MailStore; act: Actions; rows: MailThreadSummary[]; /** An der Stelle der Mail (Liste neben der Lesefläche): zwei mittige Reihen statt einer Leiste. */ pane?: boolean }) {
  return (
    <div className="mail-picked" role="toolbar" aria-label="Selected conversations" data-testid="mail-picked" data-pane={pane ? "" : undefined}>
      {pane ? null : <span className="t-label mail-picked-text" role="status">{rows.length} selected</span>}
      <span className="mail-picked-group">
        <BasedButton label="Archive" keys={ACTION_KEYS.done} onClick={() => act.archive()} />
        <BasedButton label="Trash" keys={ACTION_KEYS.remove} variant="ghost" onClick={() => act.trash()} />
        <BasedButton label={rows.some((t) => t.unread) ? "Mark read" : "Mark unread"} keys="U" variant="ghost" onClick={() => act.unread()} />
        <BasedButton label={rows.some((t) => !t.flagged) ? "Flag" : "Remove flag"} keys="L" variant="ghost" onClick={() => act.flag()} />
        {store.knowsMarks() ? <span data-mail-remind=""><BasedButton label="Remind me" keys="H" variant="ghost" onClick={() => act.remind()} /></span> : null}
      </span>
      <span className="mail-picked-group">
        <MoveMenu s={s} store={store} rows={rows} />
        <GmailLabelsButton s={s} store={store} rows={rows} />
        <ExportMailButton store={store} rows={rows} />
        <span className="mail-picked-clear"><BasedButton label="Clear" keys="Esc" variant="ghost" onClick={() => store.clearPicks()} /></span>
      </span>
    </div>
  );
}

/** Eine Zeile der Liste. Eigene Komponente mit festen Eigenschaften: der Zeiger, eine Auswahl oder die Maus zeichnen nur die Zeilen neu, die es betrifft. */
const MailRow = memo(function MailRow({ t, from, time, remindAt, noReply, cursor, stop, picked, tools, onHover, store, act }: { t: MailThreadSummary; from: string; time: string;
  /** Wartet noch: wann sie wiederkommt. */ remindAt: string | undefined; noReply: boolean; cursor: boolean; /** Tab landet auf dieser Zeile. */ stop: boolean; picked: boolean;
  /** Maus oder Zeiger stehen hier. */ tools: boolean; onHover: (id: string) => void; store: MailStore; act: Actions }) {
  const subject = t.subject.trim() || "(no subject)";
  return (
    <div role="row" id={rowID(t.id)} aria-selected={cursor} tabIndex={stop ? 0 : -1} className="mail-row" data-testid="mail-row" data-thread={t.id} data-object={objectAttr("mail", t.id)} data-unread={t.unread ? "" : undefined} data-cursor={cursor ? "" : undefined} data-picked={picked ? "" : undefined}
      draggable onDragStart={(e) => { e.dataTransfer.setData(MAIL_DRAG, dragPayload(t.id, t.accountId, new Set(store.getState().picked ?? []), store.getState().threads)); e.dataTransfer.effectAllowed = "move"; }}
      onClick={(e) => {
        // ⌘-Klick nimmt in die Auswahl, ⇧-Klick wählt bis hierher; ein Klick ohne Taste öffnet (wie in Gmail und Superhuman).
        if (e.metaKey || e.ctrlKey) { e.preventDefault(); store.togglePick(t.id); store.setCursor(t.id); return; }
        if (e.shiftKey) { e.preventDefault(); window.getSelection()?.removeAllRanges(); store.pickRange(t.id); store.setCursor(t.id); return; }
        void store.open(t.id);
      }} onDoubleClick={() => { if (store.inDrafts()) void store.editDraft(t.id); }} onFocus={() => store.setCursor(t.id)} onMouseEnter={() => onHover(t.id)}>
      <span role="gridcell" className="mail-row-select" onClick={e => e.stopPropagation()}>
        <span className="mail-row-dot" aria-hidden="true" />
        <BasedIconButton label={(picked ? "Deselect " : "Select ") + (t.subject || "conversation")} pressed={picked}
          tooltip="Select conversation (X)" icon={<span className="mail-check" data-on={picked ? "" : undefined} aria-hidden="true">{picked ? <Icon name="check" size={16} /> : null}</span>}
          onClick={() => { store.togglePick(t.id); store.setCursor(t.id); }} testID="mail-row-select" />
      </span>
      <span role="gridcell" className="mail-row-from">
        {picked ? <span className="sr-only">Selected. </span> : null}
        {t.unread ? <span className="sr-only">Unread. </span> : null}
        <span className="mail-row-names" title={from}>{from}</span>
        {t.count > 1 ? <span className="t-meta mail-row-count">{t.count}<span className="sr-only"> messages</span></span> : null}
      </span>
      <span role="gridcell" className="mail-row-line">
        <span className="mail-row-text">
          <span className="mail-row-subject" title={subject}>{subject}</span>
          <span className="mail-row-snippet">{noReply ? `No reply yet${t.snippet ? " · " : ""}` : null}{t.snippet}</span>
        </span>
        {t.hasAttachments ? <span className="mail-row-glyph" data-glyph="attachment"><Icon name="attach" size={16} /><span className="sr-only">Has attachments</span></span> : null}
        {t.reminder ? <span className="mail-row-glyph" data-glyph="reminder" title={remindAt ? `Reminder ${remindAt}` : noReply ? "No reply yet" : "Reminder is due"}><Icon name="history" size={16} /><span className="sr-only">{remindAt ? "Has a reminder" : noReply ? null : "Reminder is due"}</span></span> : null}
        {t.muted ? <span className="mail-row-glyph" data-glyph="muted" title="Muted"><Icon name="bellOff" size={16} /><span className="sr-only">Muted</span></span> : null}
        {t.flagged ? <span className="mail-row-glyph" data-glyph="flag" data-color={t.flagColor} style={t.flagColor ? { color: FLAG_TONE[t.flagColor] } : undefined}><Icon name="flag" size={16} filled /><span className="sr-only">Flagged{t.flagColor ? `, ${t.flagColor}` : ""}</span></span> : null}
      </span>
      <span role="gridcell" className="mail-row-end">
        <time className="t-meta mail-row-time" dateTime={new Date(t.date).toISOString()}>{time}</time>
        {tools ? (
          // Werkzeuge der Zeile: stehen auf dem Platz der Zeit, die Zeile wird dadurch nicht breiter. Ein Klick darauf öffnet nicht.
          <span className="mail-row-actions" data-testid="mail-row-actions" onClick={(e) => e.stopPropagation()}>
            <BasedIconButton label="Archive" tooltip="Archive (E)" keys={ACTION_KEYS.done} icon={<Icon name="archive" />} onClick={() => act.archive(t.id)} testID="mail-row-archive" />
            <BasedIconButton label="Move to Trash" tooltip={`Move to Trash (${visibleKeys(ACTION_KEYS.remove)})`} keys={ACTION_KEYS.remove} icon={<Icon name="trash" />} onClick={() => act.trash(t.id)} testID="mail-row-trash" />
            <BasedIconButton label={t.unread ? "Mark as read" : "Mark as unread"} tooltip={`${t.unread ? "Mark as read" : "Mark as unread"} (U)`} keys="U" icon={<Icon name="mail" filled={t.unread} />} onClick={() => act.unread(t.id)} testID="mail-row-unread" />
            <BasedIconButton label={t.flagged ? "Remove flag" : "Flag"} tooltip={`${t.flagged ? "Remove flag" : "Flag"} (L)`} keys="L" pressed={t.flagged} icon={<Icon name="flag" filled={t.flagged} />} onClick={() => act.flag(t.id)} testID="mail-row-flag" />
          </span>
        ) : null}
      </span>
    </div>
  );
});

const ThreadList = memo(function ThreadList({ client, s, store, act, compact, tabs, split, layout, onLayout, native = false }: { /** iOS zeichnet die Liste. */ native?: boolean; client?: StoreClient; s: MailState; store: MailStore; act: Actions; compact: boolean; tabs: boolean; split: boolean; layout: "list" | "split" | undefined; onLayout: (next: "list" | "split") => void }) {
  const height = useMemo(() => (split ? splitRowHeight() : rowHeight()), [split]);
  const self = useMemo(() => new Set(s.accounts.map((a) => a.email.toLowerCase())), [s.accounts]);
  const [hover, setHover] = useState<string>();
  const now = new Date();
  const day = now.toDateString();
  const sel = s.selection;
  // Woran Based noch erinnert, steht nach der Zeit der Erinnerung – ohne Überschriften, die Zeit steht in der Zeile.
  const items = useMemo(() => (sel.view === "reminders" ? s.threads.map((thread) => ({ kind: "thread" as const, thread })) : groupByDate(s.threads, new Date())), [s.threads, day, sel.view]);
  const label = viewLabel(s);
  // Dieselbe Zahl wie in der Leiste (Abnahme D2: Kopf „9 unread“, Leiste „30“): der Ordner zählt, nicht nur die
  // geladenen 50 Zeilen. In der Suche, bei „Flagged“ und „Drafts“ nennt der Server keine passende Zahl.
  const loadedUnread = s.threads.filter((t) => t.unread).length;
  const folderUnread = sel.q || sel.unreadOnly || ["flagged", "vip", "reminders"].includes(sel.view) || savedIDOf(sel.view) || sel.view === "drafts" ? 0
    : s.folders.filter((f) => (!sel.accountId || f.accountId === sel.accountId) && (f.role === sel.view || f.path === sel.view)).reduce((n, f) => n + f.unread, 0);
  const unread = Math.max(loadedUnread, folderUnread);
  const tabStop = s.cursor ?? s.threads[0]?.id;
  const picked = useMemo(() => new Set(s.picked ?? []), [s.picked]);
  const pickedRows = s.threads.filter((t) => picked.has(t.id));
  const [importing, setImporting] = useState(false);
  const [scheduled, setScheduled] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const reviewable = s.accounts.length > 0;
  const alerting = useSyncExternalStore(desktopAlerts.subscribe, desktopAlerts.get);
  const alertMode = useSyncExternalStore(mailAlerts.subscribe, mailAlerts.get);
  const notifying = alerting && alertMode !== "off";
  const following = s.accounts.filter((a) => a.followUps !== undefined && (!sel.accountId || a.id === sel.accountId));
  const suggesting = following.some((a) => a.followUps);
  const tools: BasedMenuItem[] = [
    // Zuerst, was nicht von geladenen Daten abhängt: kommt beim Laden ein Eintrag dazu, rutscht dieser nicht unter dem Zeiger weg.
    ...(layout ? [layout === "split"
      ? { label: "Show list only", description: "A message takes the whole area", onSelect: () => onLayout("list") }
      : { label: "Show list next to message", description: "Read without leaving the list", onSelect: () => onLayout("split") }] : []),
    ...(!desktopAlerts.supported() || desktopAlerts.blocked() ? [] : notifying ? [
      { label: "Turn off notifications", description: alertMode === "vip" ? "On for VIPs" : "On for all new mail", onSelect: () => mailAlerts.set("off") },
      alertMode === "vip" ? { label: "Notify me about all new mail", onSelect: () => mailAlerts.set("all") } : { label: "Notify me about VIPs only", onSelect: () => mailAlerts.set("vip") },
    ] : [{ label: "Turn on notifications", description: "New mail while Based is in the background", onSelect: () => { mailAlerts.set("all"); void desktopAlerts.set(true).then((on) => { if (!on) store.notify(appShellPort() ? "Notifications are blocked for Based. Allow them in Settings." : "Notifications are blocked for Based in this browser.", "error"); }); } }]),
    ...(following.length ? [{ label: suggesting ? "Turn off follow-up suggestions" : "Suggest follow-ups", description: suggesting ? "On for questions without a reply" : "When no one answers a question in 3 days", onSelect: () => void store.suggestFollowUps(following.map((a) => a.id), !suggesting) }] : []),
    ...(store.canFetchImages() ? [s.imageMode === "auto"
      ? { label: "Ask before loading images", description: "Now: images load through your Based server", onSelect: () => store.setImageMode("ask") }
      : { label: "Load images automatically", description: "Through your Based server, senders do not see you", onSelect: () => store.setImageMode("auto") }] : []),
    { label: "Import mail…", description: "EML or MBOX", onSelect: () => setImporting(true) },
    ...(s.threads.length ? [{ label: "Select loaded conversations", description: String(s.threads.length), onSelect: () => store.pickLoaded() }] : []),
  ];
  const several = s.accounts.length > 1;
  const broken = sel.accountId ? s.accounts.find((a) => a.id === sel.accountId && a.state === "reconnect") : s.accounts.find((a) => a.state === "reconnect");
  const issues = s.deliveryIssues?.filter((e) => !sel.accountId || e.accountId === sel.accountId) ?? [];
  const issue = issues[0], moreIssues = issues.length - 1;
  // Unter allen Konten gehört dazu, von wem: zwei gescheiterte Mails können sonst gleich aussehen.
  const issueFrom = issue && several && !sel.accountId ? s.accounts.find((a) => a.id === issue.accountId)?.email : undefined;
  const onRange = useCallback((r: { end: number }) => { const st = store.getState(); if (st.more && r.end >= st.threads.length - 4) void store.loadMore(); }, [store]);

  // Reiter: sechs Ansichten; ist es eng, die ersten drei und der Rest im Menü „More“ – dort stehen auch die übrigen
  // Ordner des Kontos und, solange es nur ein Konto gibt, „Add account“ und „Account settings“.
  const shownViews = compact ? MAIL_VIEWS.slice(0, COMPACT_TABS) : MAIL_VIEWS;
  const account = folderAccount(s);
  const others = account ? s.folders.filter((f) => f.accountId === account && (f.role === "other" || f.role === "junk")) : [];
  const accountItems: BasedMenuItem[] = [
    { label: "Add account", onSelect: () => openForm(store, { accountDialog: { mode: "add" } }) },
    ...s.accounts.map((a) => ({ label: several ? `${a.name} settings` : "Account settings", onSelect: () => openForm(store, { accountDialog: { mode: "edit", id: a.id } }) })),
    ...s.accounts.map((a) => ({ label: several ? `${a.name} signature…` : "Signature…", onSelect: () => openForm(store, { signatureDialog: a.id }) })),
  ];
  // Eigene Ordner: anlegen im Konto der Ansicht; umbenennen und löschen nur, wenn gerade ein eigener Ordner gewählt ist.
  const own = ownMailbox(s);
  const mailboxItems: BasedMenuItem[] = [
    ...(account ? [{ label: "New mailbox…", onSelect: () => store.showMailboxDialog({ mode: "new", accountId: account }) }] : []),
    ...(own ? [
      { label: "Rename mailbox…", onSelect: () => store.showMailboxDialog({ mode: "rename", accountId: own.accountId, path: own.path, name: own.name, total: own.total }) },
      { label: "Delete mailbox…", danger: true, onSelect: () => store.showMailboxDialog({ mode: "delete", accountId: own.accountId, path: own.path, name: own.name, total: own.total }) },
    ] : []),
  ];
  const moreItems: BasedMenuItem[] = [
    ...(compact ? MAIL_VIEWS.slice(COMPACT_TABS).map((v) => ({ label: v.label, onSelect: () => store.select({ view: v.id }) })) : []),
    ...markViews(s).map((v) => ({ label: v.label, ...(v.count ? { description: String(v.count) } : {}), onSelect: () => store.select({ view: v.id }) })),
    ...savedHere(s).map((x) => ({ label: x.name, ...(x.unread ? { description: String(x.unread) } : {}), onSelect: () => store.select({ view: savedView(x.id) }) })),
    {},
    ...others.map((f) => ({ label: f.name, onSelect: () => store.select({ accountId: f.accountId, view: f.role === "junk" ? "junk" : f.path }) })),
    {},
    ...mailboxItems,
    {},
    ...tools,
    {},
    ...(several ? [] : accountItems),
  ];
  const hasMore = moreItems.some((i) => i.label !== undefined);
  const inTabs = shownViews.some((v) => v.id === sel.view);
  const current = s.accounts.find((a) => a.id === sel.accountId);
  const note = (a: MailState["accounts"][number]) => (a.state === "reconnect" ? "Needs attention" : a.state === "paused" ? "Paused" : a.unread ? `${a.unread} unread` : a.email === a.name ? undefined : a.email);
  const pickAccounts: BasedMenuItem[] = [
    { label: "All accounts", onSelect: () => store.select({ accountId: undefined, view: "inbox" }) },
    ...s.accounts.map((a) => { const description = note(a); return { label: a.name, ...(description ? { description } : {}), onSelect: () => store.select({ accountId: a.id, view: "inbox" }) }; }),
    {},
    ...accountItems,
  ];

  // Sent und Drafts: der Absender ist immer man selbst, also stehen dort die Empfänger (Abnahme D, Runde 2).
  const outgoing = s.folders.some((f) => (f.role === "sent" || f.role === "drafts") && (f.role === sel.view || (f.path === sel.view && f.accountId === sel.accountId)));
  const row = (t: MailThreadSummary) => {
    // Eine gesendete Mail ohne Antwort steht im Posteingang nur als Erinnerung: auch dort zählt, an wen sie ging.
    const noReply = !!t.reminder?.due && t.reminder.kind !== "later";
    const from = (outgoing || (noReply && t.messageIds.length === 0)) && t.recipients ? (t.recipients.length ? "To: " + senderLine(t.recipients, self) : "(no recipient)") : senderLine(t.participants, self);
    const time = sel.view === "reminders" && t.reminder ? whenText(t.reminder.at, now).replace(/^./, (c) => c.toUpperCase()) : listTime(t.sortAt ?? t.date, now);
    return <MailRow t={t} from={from} time={time} remindAt={t.reminder && !t.reminder.due ? whenText(t.reminder.at, now) : undefined} noReply={noReply} cursor={s.cursor === t.id} stop={tabStop === t.id} picked={picked.has(t.id)} tools={hover === t.id || s.cursor === t.id} onHover={setHover} store={store} act={act} />;
  };
  const item = (i: number) => {
    const it = items[i]!;
    return it.kind === "group" ? <div role="row" className="mail-group" data-testid="mail-group"><span role="gridcell" className="t-meta">{it.label}</span></div> : row(it.thread);
  };
  const cursorAt = s.cursor ? items.findIndex((it) => it.kind === "thread" && it.thread.id === s.cursor) : -1;

  // Am Telefon wie in Apple Mail: links wischen archiviert (im Archiv: Papierkorb), rechts wischen ändert gelesen/ungelesen.
  const phone = useIsPhone();
  const listRoot = useRef<HTMLElement>(null);
  useRowGestures(listRoot, phone ? { row: ".mail-row[data-thread]", at: (el) => {
    const t = s.threads.find((x) => x.id === el.dataset.thread);
    if (!t) return undefined;
    const away = sel.view === "archive" || sel.view === "junk";
    return {
      left: sel.view === "trash" ? undefined : away ? { label: "Trash", tone: "danger", leaves: true, run: () => act.trash(t.id) } : { label: "Archive", tone: "done", leaves: true, run: () => act.archive(t.id) },
      right: { label: t.unread ? "Read" : "Unread", run: () => act.unread(t.id) },
    };
  } } : undefined);

  if (native) {
    const saved = savedOf(s), q = sel.q.trim();
    const notes: NativeNote[] = [
      ...(broken ? [{ id: "broken", symbol: "exclamationmark.triangle", danger: true as const, lines: [`${broken.name} cannot connect. ${broken.stateText ?? ""}`.trim()], buttons: [{ id: "retry", label: s.retrying === broken.id ? "Connecting…" : "Retry", ...(s.retrying === broken.id ? { disabled: true as const } : {}) }, { id: "fix", label: "Fix" }] }] : []),
      ...(issue ? [{ id: "issue", symbol: "exclamationmark.triangle", danger: true as const, title: (issue.state === "failed" ? "Not sent: " : "May not have been sent: ") + (issue.subject || "No subject"),
        lines: [(issueFrom ? `From ${issueFrom}. ` : "") + (issue.state === "failed" ? (issue.reason ?? "").replace(/^Not sent\. /, "") : "Check Sent before sending it again.") + (moreIssues > 0 ? ` ${moreIssues} more in Scheduled.` : "")].filter((x) => x.trim()),
        buttons: [...(issue.state === "failed" ? [{ id: "retry", label: "Retry" }, { id: "edit", label: "Edit" }] : []), { id: "dismiss", label: "Dismiss" }] }] : []),
      ...(saved ? [{ id: "saved", symbol: "magnifyingglass", lines: [`Searches all mail for ${saved.q}.`], buttons: [{ id: "edit", label: "Edit" }] }] : s.saved !== undefined && q ? [{ id: "save", symbol: "magnifyingglass", lines: ["Keep this search as a mailbox, or sort new mail with it."], buttons: [{ id: "save", label: "Save search" }] }] : []),
    ];
    const onNote = (id: string, button: string) => {
      if (id === "broken" && broken) { if (button === "fix") store.showAccountDialog({ mode: "edit", id: broken.id }); else void store.retryAccount(broken.id); }
      else if (id === "issue" && issue) void (button === "retry" ? store.retryDelivery(issue.id) : button === "edit" ? store.editDelivery(issue.id) : store.dismissDelivery(issue.id));
      else if (id === "saved" && saved) { const { unread: _, ...input } = saved; store.showSavedForm(input); }
      else if (id === "save") store.showSavedForm({ name: "", q, ...(sel.accountId ? { accountId: sel.accountId } : {}) });
    };
    return <>
      <NativeMailList s={s} store={store} acts={{ ...act, remind: act.remindAt }} items={[...mailboxItems, ...tools.filter((t) => !t.label?.startsWith("Select loaded")), ...accountItems]} notes={notes}
        scheduled={store.deliveryApi() && s.accounts.some((a) => a.delivery) ? s.accounts.reduce((n, a) => n + (a.delivery?.pending ?? 0), 0) : undefined}
        onNote={onNote} onScheduled={() => setScheduled(true)} onReviews={() => setReviewing(true)} origin={originOf(sel)} />
      {scheduled ? <ScheduledMail store={store} open onOpen={setScheduled} quiet drawn /> : null}
      {reviewing ? <ReplyReviewButton store={store} client={client} open onOpen={setReviewing} quiet drawn /> : null}
      {importing ? <ImportMailDialog s={s} store={store} onClose={() => setImporting(false)} /> : null}
    </>;
  }

  return (
    <section ref={listRoot} className="mail-list" aria-label="Conversations" data-testid="mail-list" {...(split ? { style: { "--mail-row": `${height - tokenPx("--space-half", 2)}px` } as CSSProperties } : {})} aria-hidden={s.openId && !split ? true : undefined}>
      <header className="mail-head">
        <div className="mail-head-title">
          <h2 className="t-label" title={label}>{label}</h2>
          {/* Neben der Lesefläche nennt der Kopf die Anzahl der Gewählten, ohne die Liste zu verschieben; die Aktionen stehen rechts. */}
          {split && pickedRows.length ? <p className="t-meta mail-head-picked" role="status" data-testid="mail-picked-count">{pickedRows.length} selected</p> : unread ? <p className="t-meta" data-testid="mail-unread-count">{unread} unread</p> : null}
          {s.offline ? <p className="t-meta mail-head-note" role="status" data-testid="mail-offline">Offline – showing the mail loaded last</p> : null}
        </div>
        <span className="mail-bar-filter">
          <BasedSwitcher label="Show" value={sel.unreadOnly ? "unread" : "all"} onChange={(v) => store.select({ unreadOnly: v === "unread" })} items={[{ id: "all", label: "All" }, { id: "unread", label: "Unread" }]} testID="mail-filter" />
        </span>
        <div className="mail-search">
          <BasedField label="Search mail" labelHidden type="search" value={sel.q} onChange={(q) => store.search(q)} placeholder="Search or from:…" autoComplete="off" />
        </div>
        <AreaActions main={{ label: "Compose", icon: <Icon name="edit" size={16} />, onClick: () => store.compose("new") }} more={tabs ? undefined : [
          ...(store.deliveryApi() && s.accounts.some((a) => a.delivery) ? [{ label: "Scheduled…", description: "Mail that goes out later", onSelect: () => setScheduled(true) }] : []),
          ...(reviewable ? [{ label: "Review replies…", description: "Drafts agents prepared for you", onSelect: () => setReviewing(true) }] : []),
          {},
          ...mailboxItems,
          {},
          ...tools,
        ]}>
          {/* Nur was gerade wartet, steht als Knopf in der Zeile; sonst sind beide Listen im Menü. */}
          <ScheduledMail store={store} open={scheduled} onOpen={setScheduled} quiet={!tabs} />
          <ReplyReviewButton store={store} client={client} open={reviewing} onOpen={setReviewing} quiet={!tabs} />
        </AreaActions>
      </header>
      {tabs ? (
        <div className="mail-bar">
          {several ? <span className="mail-bar-account" data-testid="mail-account-menu"><BasedMenu label={current?.name ?? "All accounts"} items={pickAccounts} /></span> : null}
          <span className="mail-bar-tabs" data-testid="mail-views"><BasedTabs label="Mailboxes" tabs={shownViews} value={sel.view} onChange={(view) => store.select({ view })} /></span>
          {hasMore ? <span className="mail-bar-more" data-testid="mail-more" data-current={inTabs ? undefined : ""}><BasedMenu label={inTabs ? "More" : label} variant="ghost" items={moreItems} /></span> : null}
        </div>
      ) : null}
      {importing && <ImportMailDialog s={s} store={store} onClose={() => setImporting(false)} />}
      <SavedSearch key={s.savedForm?.id ?? (s.savedForm ? "new" : sel.view)} s={s} store={store} />
      {sel.q && !s.savedForm && <div className="mail-search-help">
        <span className="t-meta">Searches all of {label}, older mail too · from: · to: · subject: · has:attachment · is:unread · before:2026-01-31 · invoice OR receipt · -newsletter</span>
      </div>}
      {broken ? (
        <p className="t-desc mail-note" data-testid="mail-reconnect">
          <span className="mail-note-text">{broken.name} cannot connect. {broken.stateText ?? ""}</span>
          <BasedButton label={s.retrying === broken.id ? "Connecting…" : "Retry"} ariaLabel={`Retry ${broken.name}`} busy={s.retrying === broken.id} onClick={() => void store.retryAccount(broken.id)} />
          <BasedButton label="Fix" ariaLabel={`Fix ${broken.name}`} variant="ghost" onClick={() => store.showAccountDialog({ mode: "edit", id: broken.id })} />
        </p>
      ) : null}
      {issue ? (
        // Abnahme D2: was nach den Sekunden zum Abbrechen nicht hinausging, steht hier – nicht nur als Zahl im Kopf.
        <p className="t-desc mail-note" role="alert" data-testid="mail-delivery-issue" data-state={issue.state}>
          <span className="mail-note-text">
            {issue.state === "failed" ? "Not sent: " : "May not have been sent: "}“{issue.subject || "No subject"}”{issue.first ? ` to ${issue.first}` : ""}{issue.recipients > 1 ? ` +${issue.recipients - 1}` : ""}{issueFrom ? ` from ${issueFrom}` : ""}.
            {" "}{issue.state === "failed" ? (issue.reason ?? "").replace(/^Not sent\. /, "") : "Check Sent before sending it again."}
            {moreIssues ? ` ${moreIssues} more in Scheduled.` : ""}
          </span>
          {issue.state === "failed" ? <BasedButton label="Retry" onClick={() => void store.retryDelivery(issue.id)} /> : null}
          {issue.state === "failed" ? <BasedButton label="Edit" variant="ghost" onClick={() => void store.editDelivery(issue.id)} /> : null}
          <BasedButton label="Dismiss" variant="ghost" onClick={() => void store.dismissDelivery(issue.id)} />
        </p>
      ) : null}
      {s.searching ? <p className="t-meta mail-searching" role="status" data-testid="mail-searching">Searching older mail on the mail server…</p> : null}
      {s.listLoading ? (
        <div className="mail-rows mail-rows-loading" role="status" aria-label="Loading conversations" data-testid="mail-list-loading"><SkeletonRows /></div>
      ) : s.error ? (
        <div className="mail-list-empty" data-testid="mail-list-error" role="alert">
          <span className="tile mail-empty-tile"><Icon name="mail" /></span>
          <p className="t-label">Mail could not be loaded</p>
          <p className="t-desc">{s.error}</p>
          <div className="mail-empty-action"><BasedButton label="Try again" onClick={() => void store.refresh()} /></div>
        </div>
      ) : s.threads.length === 0 ? (
        <ListEmpty s={s} label={label} />
      ) : (
        <>
          {/* Aktionen einer Auswahl stehen über der Liste, nie darunter (elements.md). Neben der Lesefläche stehen sie
              rechts an der Stelle der Mail, wo Platz für ihre Namen ist. */}
          {pickedRows.length && !split ? <PickedBar s={s} store={store} act={act} rows={pickedRows} /> : null}
          <div className="mail-rows-wrap" onMouseLeave={() => setHover(undefined)}>
            <VirtualList className="mail-rows" role="grid" data-list-keys="open done select" data-arrow-nav="off" aria-label={`${label}, ${s.threads.length} conversations`} count={items.length} rowHeight={height} trimTop={split && items[0]?.kind === "group" ? height - tokenPx("--control-md", 32) : 0} rowKey={(i) => { const it = items[i]!; return it.kind === "group" ? `group-${it.label}` : it.thread.id; }}
              revealIndex={cursorAt} onRangeChange={onRange} renderRow={item} />
          </div>
          <footer className="mail-foot">
            {s.more ? <BasedButton label={s.loadingMore ? "Loading…" : "Load more"} variant="ghost" busy={s.loadingMore} onClick={() => void store.loadMore()} /> : null}
          </footer>
        </>
      )}
    </section>
  );
});

// MARK: Lesefläche

function Reader({ client, s, quiet, store, act, covered, native = false }: { /** iOS zeichnet die Unterhaltung. */ native?: boolean; /** Ohne die Entwürfe (`useShownState`). */ quiet: MailState; /** Ein Anhang steht davor; die Unterhaltung behält dahinter ihren Stand. */ covered: boolean; client?: StoreClient | undefined; s: MailState; store: MailStore; act: Actions }) {
  const thread = s.open?.id === s.openId ? s.open : undefined;
  const summary = thread ?? s.threads.find((t) => t.id === s.openId);
  const self = useMemo(() => new Set(s.accounts.map((a) => a.email.toLowerCase())), [s.accounts]);
  const frame = useFrameStyle();
  const scroller = useRef<HTMLDivElement>(null);
  const composing = !!s.openId && s.composing === s.openId;
  const [redirecting, setRedirecting] = useState<string>();
  useEffect(() => {
    if (composing) requestAnimationFrame(() => scroller.current?.querySelector(".mail-composer")?.scrollIntoView({ block: "nearest" }));
  }, [composing]);
  // Eine andere Unterhaltung beginnt oben, ohne das Formular der vorigen.
  useEffect(() => { setRedirecting(undefined); }, [s.openId]);
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [s.openId]);

  const [ask, setAsk] = useState({ link: 0, task: 0 });
  // „T“ legt eine Aufgabe aus der offenen Unterhaltung an (Tastenhinweis am Knopf), nebeneinander nur in der aktiven Hälfte.
  const paneActive = useContext(ActivePane);
  useEffect(() => {
    if (!paneActive) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== "t" || isText(t) || document.documentElement.dataset.chord) return;
      if (t?.closest("[role=dialog], [role=alertdialog], dialog, [role=menu], .page-assignment") || !document.querySelector("[data-testid=mail-task]")) return;
      e.preventDefault();
      setAsk((a) => ({ ...a, task: a.task + 1 }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paneActive]);
  // Abnahme D4: verbinden und Aufgabe anlegen sind Knöpfe an der Unterhaltung, nicht nur ein Rechtsklick.
  const canLink = !!client && !!thread && !isGuest() && client.getState().status.state !== "readonly";
  const via = useMemo(() => (thread ? {
    link: async (targetID: string) => { const r = await store.linkThread(thread.accountId, thread.id, targetID); return { ok: true as const, existed: r.existed }; },
    task: (title: string, taskSet: string, fields?: import("./store.js").MailTaskFields) => store.taskFromThread(thread.accountId, thread.id, title, taskSet, fields),
    taskTitle: thread.subject.trim().replace(/^((re|aw|fwd?|wg):\s*)+/i, ""),
  } : undefined), [store, thread?.accountId, thread?.id, thread?.subject]);
  // Der Chat nennt die offene Mail beim Betreff („Looking at“), nicht nur „Mail conversation“.
  const openSubject = summary?.subject.trim() || "(no subject)";
  useViewDetail("mail", summary && s.openId ? `mail:${summary.id}` : undefined, namedView("Mail", openSubject),
    summary ? openMailPrompt(summary.id) : "");
  const mayAssign = useMayAssign(client), [assigning, setAssigning] = useState<string>();
  const id = s.openId;
  if (!id) return null;
  const subject = summary?.subject.trim() || "(no subject)";
  const at = s.threads.findIndex((t) => t.id === id);
  const last = thread && store.answerable(thread.messages);
  const drafts = thread?.messages.filter((m) => store.canReview(m)) ?? [], saved = drafts.at(-1);
  const many = !!last && new Set([...last.to, ...last.cc, last.from].map((a) => a.address.toLowerCase()).filter((a) => !self.has(a))).size > 1;
  const draft = s.drafts[id];
  // Ein Entwurf wird geschrieben, nicht beantwortet.
  const onlyDrafts = !!thread?.messages.length && thread.messages.every((m) => store.isDraft(m));
  // Eine angefangene Antwort an alle braucht ihren Knopf, auch wenn die letzte Nachricht nur einen Absender hat.
  const toAll = many || store.unfinished(id, "replyAll");
  const marks = store.knowsMarks();
  const received = thread?.messages.filter((m) => !self.has(m.from.address.toLowerCase())).at(-1);
  const redirected = thread?.messages.find((m) => m.id === redirecting);
  if (native) {
    const continues = (mode: ComposeMode, word: string, other: string) => (store.unfinished(id, mode) ? "Continue " + word : other);
    const menu: BasedMenuItem[] = [
      ...(thread ? readerEntries({ store, thread, from: correspondent(thread.messages, self), inJunk: store.inJunk(id), onJunk: () => act.junk(id), onPrint: () => void printConversation(store), onRedirect: undefined }) : [])
        .flatMap((e): BasedMenuItem[] => ("run" in e && e.run ? [{ label: e.label, ...(e.danger ? { danger: true } : {}), onSelect: () => { void e.run!(); } }] : "separator" in e ? [{}] : [])),
      ...drafts.slice(0, -1).map((m) => ({ label: `Continue draft from ${fullTime(m.date)}`, onSelect: () => store.reviewCopy(m) })),
      ...(thread && mayAssign ? [{}, { label: "Assign to agent…", onSelect: () => setAssigning(id) }] : []),
    ];
    return <>
      <NativeThread key={id} s={s} store={store} client={client} thread={thread} title={subject} frame={frame} acts={{ ...act, remind: act.remindAt }} menu={menu}
        buttons={[
          ...(saved ? [{ id: "review", label: "Edit draft", primary: true as const }] : []),
          { id: "reply", label: continues("reply", "reply", "Reply"), symbol: "arrowshape.turn.up.left" }, ...(toAll ? [{ id: "replyAll", label: continues("replyAll", "reply all", "Reply all"), symbol: "arrowshape.turn.up.left.2" }] : []),
          { id: "forward", label: continues("forward", "forward", "Forward"), symbol: "arrowshape.turn.up.right" },
        ]} onButton={(b) => { if (b === "review") { if (saved) store.reviewCopy(saved); } else act.compose(b as ComposeMode); }} />
      {canLink && client && via && thread ? <Connected key={mailSourceID(thread.accountId, thread.id)} client={client} id={mailSourceID(thread.accountId, thread.id)} title={subject} via={via} drawn /> : null}
      {client && thread && assigning === id ? <BasedDialog open onClose={() => setAssigning(undefined)} title="Assign to agent">
        <AssignForm client={client} source={{ type: "mail", accountID: thread.accountId, id: thread.id, store }} close={() => setAssigning(undefined)} />
      </BasedDialog> : null}
    </>;
  }
  return (
    <section className="mail-reader" aria-label="Conversation" data-testid="mail-reader" inert={covered} data-covered={covered ? "" : undefined}>
      <header className="mail-reader-bar">
        <BasedIconButton label="Back to the list" tooltip="Back (Esc)" keys="Esc" icon={<Icon name="back" />} onClick={() => store.close()} testID="mail-back" />
        {at >= 0 ? <p className="t-meta mail-reader-pos" data-testid="mail-position">{at + 1} of {s.threads.length}{s.more ? "+" : ""}</p> : null}
        <BasedIconButton label="Previous conversation" tooltip="Previous (K)" keys="K" icon={<Icon name="up" />} disabled={at <= 0} onClick={button => { button.focus({ preventScroll: true }); act.step(-1); }} testID="mail-prev" />
        <BasedIconButton label="Next conversation" tooltip="Next (J)" keys="J" icon={<Icon name="down" />} disabled={at < 0 || at >= s.threads.length - 1} onClick={button => { button.focus({ preventScroll: true }); act.step(1); }} testID="mail-next" />
        <div className="mail-reader-tools">
          {summary && <GmailLabelsButton key={id} s={s} store={store} rows={[summary]} />}
          {canLink ? <BasedIconButton label="Link to a person, page or task" tooltip="Link to… (⌥⌘L)" icon={<Icon name="link" />} onClick={() => setAsk((a) => ({ ...a, link: a.link + 1 }))} testID="mail-link" /> : null}
          {canLink ? <BasedIconButton label="New task from this conversation" tooltip="New task (T)" keys="T" icon={<Icon name="tasks" />} onClick={() => setAsk((a) => ({ ...a, task: a.task + 1 }))} testID="mail-task" /> : null}
          {marks ? <BasedIconButton label="Remind me" tooltip="Remind me (H)" keys="H" pressed={!!summary?.reminder} icon={<Icon name="history" />} menu={{ expanded: false }} onClick={() => act.remind(id)} testID="mail-remind" /> : null}
          <BasedIconButton label="Archive" tooltip="Archive (E)" keys={ACTION_KEYS.done} icon={<Icon name="archive" />} onClick={() => act.archive(id)} testID="mail-archive" />
          <BasedIconButton label="Move to Trash" tooltip={`Move to Trash (${visibleKeys(ACTION_KEYS.remove)})`} keys={ACTION_KEYS.remove} icon={<Icon name="trash" />} onClick={() => act.trash(id)} testID="mail-trash" />
          <BasedIconButton label={summary?.unread ? "Mark as read" : "Mark as unread"} tooltip={`${summary?.unread ? "Mark as read" : "Mark as unread"} (U)`} keys="U" icon={<Icon name="mail" filled={!!summary?.unread} />} onClick={() => void store.toggleUnread(id)} testID="mail-unread" />
          <BasedIconButton label="Flag" tooltip={`${summary?.flagged ? "Remove flag" : "Flag"} (L)`} keys="L" pressed={!!summary?.flagged} icon={<span className="mail-flag-icon" style={summary?.flagColor ? { color: FLAG_TONE[summary.flagColor] } : undefined}><Icon name="flag" filled={!!summary?.flagged} /></span>} onClick={() => void store.toggleFlag(id)} testID="mail-flag" />
          {thread ? <BasedIconButton label="More actions" tooltip="More" keys={ACTION_KEYS.more} icon={<Icon name="more" />} menu={{ expanded: false }} testID="mail-reader-more"
            onClick={(at) => openReaderMenu(at, { store, thread, from: correspondent(thread.messages, self), inJunk: store.inJunk(id), onJunk: () => act.junk(id),
              onFlagColor: () => act.flagColor(at), onPrint: () => void printConversation(store), onRedirect: received && store.knowsMarks() ? () => setRedirecting(received.id) : undefined })} /> : null}
        </div>
      </header>
      <div className="mail-reader-scroll" ref={scroller}>
        <div className="mail-reader-col">
          <div className="mail-reader-head">
            <h2 className="mail-reader-subject" tabIndex={-1} title={subject}>{subject}</h2>
            {saved ? <BasedButton label="Edit draft" variant="primary" icon={<Icon name="edit" size={16} />} onClick={() => store.reviewCopy(saved)} testID="mail-edit-draft" /> : null}
            {client && thread && <AssignSource key={thread.id} client={client} source={{ type: "mail", accountID: thread.accountId, id: thread.id, store }} variant="secondary" keys={ACTION_KEYS.assign} />}
          </div>
          {onlyDrafts && !saved ? (
            <p className="t-desc mail-note" data-testid="mail-draft-locked">
              <span className="mail-note-text">This draft can’t be edited in Based: a recipient’s address is not complete, or its attachments are missing. Open it in the app it was written in.</span>
            </p>
          ) : null}
          {thread?.reminder ? <ReminderNote id={id} reminder={thread.reminder} store={store} onFollowUp={() => act.compose("replyAll")} /> : null}
          {s.openError ? (
            <div className="mail-list-empty" role="alert" data-testid="mail-reader-error">
              <p className="t-label">This conversation could not be loaded</p>
              <p className="t-desc">{s.openError}</p>
              <div className="mail-empty-action"><BasedButton label="Try again" onClick={() => void store.open(id)} /></div>
            </div>
          ) : !thread ? (
            <div className="mail-message mail-message-skeleton" data-open="true" role="status" aria-label="Loading conversation">
              <span className="mail-skel" data-w="0" /><span className="mail-skel" data-w="2" /><span className="mail-skel" data-w="1" /><span className="mail-skel" data-w="2" />
            </div>
          ) : (
            <>
              <ol className="mail-messages" aria-label={`${thread.messages.length} ${thread.messages.length === 1 ? "message" : "messages"}`}>
                {thread.messages.map((m, i) => (
                  <Message key={m.id} s={quiet} m={m} startOpen={i === thread.messages.length - 1 || m.unread} self={self} images={s.images.has(m.id) || !!store.sender(m.from.address)?.images} inline={s.fetched.get(m.id)} auto={s.imageMode === "auto"} proxy={store.canFetchImages()} frame={frame} store={store} client={client} resume={m !== saved && drafts.includes(m)} />
                ))}
              </ol>
              {redirected ? <Redirect key={redirected.id} m={redirected} store={store} client={client} onClose={() => { setRedirecting(undefined); requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-testid=mail-reader-more]")?.focus()); }} /> : null}
              {composing ? (
                <Composer key={draft?.uid} client={client} draftKey={id} store={store} onClose={() => undefined} />
              ) : (
                <div className="mail-reply" data-testid="mail-reply">
                  {onlyDrafts ? null : <span data-mail-compose="reply"><BasedButton label={store.unfinished(id, "reply") ? "Continue reply" : "Reply"} keys="R" icon={<Icon name="reply" size={16} />} onClick={() => act.compose("reply")} /></span>}
                  {toAll && !onlyDrafts ? <span data-mail-compose="replyAll"><BasedButton label={store.unfinished(id, "replyAll") ? "Continue reply all" : "Reply all"} keys="Shift+R" icon={<Icon name="replyAll" size={16} />} onClick={() => act.compose("replyAll")} /></span> : null}
                  <span data-mail-compose="forward"><BasedButton label={store.unfinished(id, "forward") ? "Continue forward" : "Forward"} variant="ghost" keys="F" icon={<Icon name="forwardMail" size={16} />} onClick={() => act.compose("forward")} /></span>
                  {summary && at >= 0 && <MoveMenu s={s} store={store} rows={[summary]} />}
                </div>
              )}
              {canLink && client && via ? (
                <div className="mail-connected" data-testid="mail-connected">
                  <Connected key={mailSourceID(thread.accountId, thread.id)} client={client} id={mailSourceID(thread.accountId, thread.id)} title={subject} via={via} ask={ask}
                    quiet />
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function PlainText({ text }: { text: string }) {
  return <>{linkParts(text).map((p, i) => (p.href ? <a key={i} href={p.href} target="_blank" rel="noreferrer noopener">{p.text}</a> : p.text))}</>;
}

/** Langer Dateiname: Anfang und Endung bleiben lesbar. */
const shortName = (name: string) => (name.length <= 36 ? name : `${name.slice(0, 22)}…${name.slice(-11)}`);

const Message = memo(function Message({ m, startOpen, self, images: allowed, inline, auto, proxy, frame, store, client, resume }: { /** Ein älterer Entwurf neben dem jüngsten, den „Continue draft“ unten meint. */ resume: boolean; client?: StoreClient | undefined; /** Zeichnet mit, wenn sich etwas anderes als ein Entwurf ändert: Hinweise und Bilder fragen den Speicher direkt. */ s: MailState; m: MailMessage; startOpen: boolean; self: ReadonlySet<string>;
  /** Für diese Nachricht oder diesen Absender erlaubt. */ images: boolean; /** Vom Based-Server geholte Bilder. */ inline: Readonly<Record<string, string>> | undefined;
  /** Bilder laden von selbst (über den Server). */ auto: boolean; /** Der Server kann Bilder holen. */ proxy: boolean; frame: ReturnType<typeof useFrameStyle>; store: MailStore }) {
  const [open, setOpen] = useState(startOpen);
  const [details, setDetails] = useState(false);
  const [source, setSource] = useState(false);
  const [quoted, setQuoted] = useState(false);
  const [original, setOriginal] = useState(() => prefersHtml(m));
  const [loading, setLoading] = useState<string>();
  const name = self.has(m.from.address.toLowerCase()) ? "me" : displayName(m.from);
  const parts = useMemo(() => splitQuoted(m.text), [m.text]);
  // Kann der Server die Bilder holen, fragt das Gerät nie selbst beim Absender an: erlaubte Bilder kommen dann auch
  // über den Server. Nur mit einem älteren Server lädt der Rahmen sie nach „Load images“ direkt.
  const viaServer = proxy && !!m.remoteImages && !!m.html && (auto || allowed);
  const images = allowed && !proxy;
  // Nur für aufgeklappte Nachrichten, und je Nachricht einmal: `fetchImages` merkt sich auch ein leeres Ergebnis.
  useEffect(() => { if (open && viaServer && !inline && m.html) void store.fetchImages(m.id, m.html); }, [open, viaServer, inline, m.id, m.html, store]);
  const shown = useMemo(() => ({ images, inline, ...frame }), [images, inline, frame]);
  const doc = !!m.html && original;
  const files = m.attachments.filter((a) => !a.inline);

  const download = async (what: "source" | "all") => {
    if (loading) return;
    setLoading(what);
    try {
      if (what === "source") saveBlob(await store.attachment(m.id), emlFilename(m.subject));
      else await saveAll(store, m, files, emlFilename(m.subject).replace(/\.eml$/, ".zip"));
    } catch (e) {
      store.notify(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setLoading(undefined);
    }
  };

  // Frühere Nachricht: eine ruhige Zeile – Absender, Anfang des Texts, Datum.
  if (!open) {
    return (
      <li className="mail-message" data-open="false" data-testid="mail-message" onClick={() => setOpen(true)}>
        <span className="mail-message-from" title={name}>{name}</span>
        <span className="mail-message-snippet" title={m.snippet}>{m.snippet}</span>
        <time className="t-meta mail-message-time" dateTime={new Date(m.date).toISOString()}>{listTime(m.date)}</time>
        <BasedIconButton label={`Show the message from ${name}`} tooltip="Show message" icon={<Icon name="down" />} onClick={() => setOpen(true)} />
      </li>
    );
  }
  return (
    <li className="mail-message" data-open="true" data-testid="mail-message">
      <header className="mail-message-head">
        <span className="mail-message-line">
          <span className="mail-message-name"><strong className="mail-message-from" title={name}>{name}</strong><span className="t-desc mail-message-address" title={m.from.address}>{m.from.address}</span></span>
          <time className="t-meta mail-message-time" dateTime={new Date(m.date).toISOString()}>{fullTime(m.date)}</time>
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
          <dt className="mail-original-label">Original</dt><dd className="mail-original"><BasedButton variant="ghost" label="Download .eml" icon={<Icon name="download" size={16} />}
            busy={loading === "source"} onClick={() => void download("source")} />
            <BasedButton variant="ghost" label={source ? "Hide source" : "Show source"} onClick={() => setSource(!source)} /></dd>
        </dl>
      ) : null}
      {details && source ? <MessageSource m={m} store={store} /> : null}
      <InviteNote m={m} store={store} client={client} />
      {resume ? <p className="t-desc mail-note" data-testid="mail-older-draft"><span className="mail-note-text">This draft has not been sent.</span><BasedButton label="Continue this draft" onClick={() => store.reviewCopy(m)} /></p> : null}
      <BlockedNote m={m} store={store} />
      <ListNote m={m} store={store} />
      {m.remoteImages && !images && !viaServer ? (
        <p className="t-desc mail-note" data-testid="mail-images-banner">
          <span className="mail-note-text">Images from the web are not loaded, so the sender cannot see that you opened this mail.</span>
          {store.knowsMarks() && name !== "me" ? <BasedButton label="Always for this sender" variant="ghost" onClick={() => { setOriginal(true); void store.setSender(m.from.address, { images: true, name }); }} /> : null}
          <BasedButton label="Load images" variant="ghost" onClick={() => { store.allowImages(m.id); setOriginal(true); }} />
        </p>
      ) : null}
      {doc ? (
        <MailFrame title={`Message from ${name}, original formatting`} html={m.html!} options={shown} />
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
      <InlineImages store={store} m={m} files={files} />
      {m.html || files.length ? (
        <footer className="mail-message-foot">
          {files.map((a) => (
            <span key={a.id} data-mail-file={a.id}><BasedButton label={`${shortName(a.filename || "attachment")} · ${fileSize(a.size)}`} ariaLabel={`Open ${a.filename || "attachment"}, ${fileSize(a.size)}`} icon={<Icon name={fileIcon(a.filename || "", a.contentType)} size={16} />} onClick={() => store.showPreview(m.id, a.id)} /></span>
          ))}
          {files.length > 1 ? <BasedButton label="Save all" variant="ghost" icon={<Icon name="download" size={16} />} busy={loading === "all"} onClick={() => void download("all")} /> : null}
          {m.html ? <span className="mail-message-view"><BasedButton label={original ? "Show plain text" : "Show original formatting"} variant="ghost" onClick={() => setOriginal(!original)} /></span> : null}
        </footer>
      ) : null}
    </li>
  );
});
