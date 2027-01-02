// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Freigabe (docs/design/elements.md, Abschnitt 4): der eine Baustein für „ein Agent will etwas tun und wartet auf
// dich“ – im Chat, auf der Lauf-Seite, bei Aufträgen. Ein Satz, dann Deny (D), Always allow (Shift+Y) und Allow (Y)
// mit sichtbaren Tastenkappen. Die Tasten gelten für die älteste offene Freigabe, die zu sehen ist; nur sie zeigt
// die Kappen, damit klar ist, was Y trifft. Nach der Antwort bleibt ein kurzer Beleg stehen („Allowed“), bis der
// Aufrufer die Freigabe entfernt. Vorbild: die Freigabe-Hinweise von Multica (Verhalten, kein Code).
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ACTION_KEYS } from "../actionKeys.js";
import { openOverlay } from "../native/openOverlay.js";
import { StatusCircle, type CircleState } from "../StatusCircle.js";
import { BasedButton } from "./index.js";

export type BasedApprovalChoice = "allow" | "always" | "deny";
export interface BasedApprovalProps {
  /** Ein Satz: wer will was („Researcher wants to create a page “Launch”.“). */
  text: ReactNode;
  onAnswer: (choice: BasedApprovalChoice) => void | Promise<unknown>;
  /** „Always allow“ anbieten (legt eine Regel an). Standard: ja. */
  always?: boolean;
  /** Beschriftung für „Deny“ (z. B. „No“). */
  denyLabel?: string;
  /** Statt Deny und Allow ein anderer Knopf („Answer“, „Review in Inbox“): die Zeile nimmt dann keine Tasten an. */
  action?: ReactNode;
  /** `false`: Allow wartet noch auf eine Prüfung (Empfänger einer Mail), auch per Taste. Deny geht immer. */
  checked?: boolean;
  /** `true`: gerade keine Antwort annehmen, auch kein Deny (die Liste ist eben unter dem Zeiger nachgerückt). */
  hold?: boolean;
  testID?: string;
  /** Einzelheiten zwischen Wunsch und Knöpfen: erst wer was will, dann worum es geht, dann die Antwort (wie am iPhone). */
  details?: ReactNode;
}

/** Zwei Zeilen für `text`: oben, was geschieht, darunter der Zusammenhang. Der Titel öffnet die Einzelheiten; mit `wrap` bricht er um, statt das Ziel abzuschneiden. */
export function BasedApprovalText({ title, detail, wrap, onOpen }: { title: string; detail?: string | undefined; wrap?: boolean; onOpen: () => void }) {
  return <span className="based-approval-lines" data-wrap={wrap ? "" : undefined}>
    <button type="button" className="based-approval-title" title={title} onClick={onOpen}>{title}</button>
    {detail ? <span className="based-approval-detail" title={detail}>{detail}</span> : null}
  </span>;
}

const CIRCLE: Record<BasedApprovalChoice, CircleState> = { allow: "done", always: "done", deny: "failed" };
const RECEIPT: Record<BasedApprovalChoice, string> = { allow: "Allowed", always: "Always allowed", deny: "Denied" };

// Offene Freigaben in der Reihenfolge, in der sie erschienen, mit Wunsch und Knöpfen; die erste, von der man
// eins davon sieht, hat die Tasten. Entschieden wird im Moment der Taste: Im Verlauf eines Chats kann eine Freigabe weggerollt sein, und
// Y oder D trifft nie etwas, das man gerade nicht sieht. Stehen Einzelheiten zwischen Wunsch und Knöpfen, zählen nur die Knöpfe:
// Wer erst den Satz sieht, kennt noch nicht, was er erlaubt (2. 1. 2027). Kein IntersectionObserver: In WebKit zeichnete seine späte
// Meldung die Freigabe neu, während sie noch wuchs, und der Verlauf blieb nicht am Ende stehen (26.12.2026).
let open: { id: string; wish: HTMLElement | null; buttons: HTMLElement | null }[] = [];
let shown: string | undefined;
const listeners = new Set<() => void>();

/** Liegt die Mitte im Fenster und in jeder rollenden Fläche darum? Rein bis auf das Lesen der Maße. */
export function inSight(el: HTMLElement | null): boolean {
  if (!el) return false;
  const box = el.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
  if (!box.width || !box.height || x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (getComputedStyle(p).overflow === "visible") continue;
    const clip = p.getBoundingClientRect();
    if (x < clip.left || x > clip.right || y < clip.top || y > clip.bottom) return false;
  }
  return true;
}
const answerable = ({ wish, buttons }: (typeof open)[number]) => inSight(buttons) || (!wish?.closest("[data-details]") && inSight(wish));
const holder = () => open.find(answerable)?.id;
/** Welche Freigabe die Kappen zeigt. Steht keine im Bild, keine. */
const refresh = () => { const next = holder(); if (next === shown) return; shown = next; listeners.forEach((l) => l()); };
let queued = 0;
const later = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; refresh(); }); };
const watch = (on: boolean) => {
  const turn = on ? "addEventListener" : "removeEventListener";
  document[turn]("scroll", later, { capture: true, passive: true });
  window[turn]("resize", later);
};
const enter = (id: string, wish: HTMLElement | null, buttons: HTMLElement | null) => { if (!open.length) watch(true); open = [...open, { id, wish, buttons }]; refresh(); };
const leave = (id: string) => { open = open.filter((o) => o.id !== id); if (!open.length) watch(false); refresh(); };
const store = {
  subscribe: (l: () => void) => { listeners.add(l); return () => listeners.delete(l); },
  first: () => shown,
};
/** So lange nach einer Antwort per Taste gilt keine weitere: ein doppeltes Y soll nicht die nächste, nachgerückte Freigabe treffen. */
const PAUSE = 1000;
let answeredAt = -Infinity;
const ARMING = 500;

/**
 * Wird Allow erst nach einer Prüfung frei, wartet es noch einen Moment: Ein Klick oder eine Taste, die gerade unterwegs
 * war, soll nicht freigeben, was eben erst erschien (wie `BasedReviewCard` am iPhone).
 */
export function useChecked(checked: boolean): boolean {
  const [ready, setReady] = useState(checked);
  useEffect(() => {
    if (!checked) { setReady(false); return; }
    const t = setTimeout(() => setReady(true), ARMING);
    return () => clearTimeout(t);
  }, [checked]);
  return checked && ready;
}
/** Nur für Tests: alle offenen Freigaben vergessen. */
export function resetApprovalKeys() { if (open.length) watch(false); open = []; answeredAt = -Infinity; refresh(); }

/** Ob eine Taste dem Eingabefeld, Menü, Dialog oder der Tabelle (`grid`, verschachtelt `treegrid`) gehört, worin sie gedrückt wurde. */
export function ownsKeys(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  return el.isContentEditable || !!el.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='menu'], [role='dialog'], [role='alertdialog'], [role$='grid']");
}

/** Liegt ein modaler Dialog über der Freigabe? Dann trifft Y oder D etwas, das man gerade nicht sieht. */
export function behindModal(el: Element | null, doc: Pick<Document, "querySelectorAll">): boolean {
  const modal = globalThis.CSS?.supports?.("selector(:modal)") ? "dialog:modal" : "dialog[open]";
  return Array.from(doc.querySelectorAll(modal + ", [role=dialog][aria-modal=true]")).some((d) => !el || !d.contains(el));
}

/** Ist ein Menü oder eine Auswahl offen (auch „More“ der Leiste, `data-key-layer`, und die eigenen Ebenen aus native/layer.ts)? Nicht am Fokus ablesen: WebKit setzt ihn erst nach dem Öffnen hinein, bis dahin liegt er am Knopf. */
export const behindMenu = (doc: Pick<Document, "querySelector" | "querySelectorAll">): boolean => !!openOverlay(doc, "[role=menu], [popover] [role=listbox], [data-key-layer], .nf-layer");

/** Welche Antwort eine Taste meint (ohne Mod/Alt), sonst `undefined`. */
export function approvalKey(e: Pick<KeyboardEvent, "key" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey"> & { repeat?: boolean }, always: boolean): BasedApprovalChoice | undefined {
  // Gehalten ist nicht noch einmal gedrückt: sonst beantwortet ein langes Y auch die nächste Freigabe.
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return undefined;
  const k = e.key.toLowerCase();
  // Y wie „yes“: A heißt in jedem Bereich „zuweisen“ (actionKeys.ts).
  if (k === ACTION_KEYS.allow.toLowerCase()) return e.shiftKey ? (always ? "always" : undefined) : "allow";
  if (k === ACTION_KEYS.deny.toLowerCase() && !e.shiftKey) return "deny";
  return undefined;
}

export function BasedApproval({ text, onAnswer, always = true, denyLabel = "Deny", action, checked = true, hold = false, details, testID }: BasedApprovalProps) {
  const id = useId();
  const hasAction = !!action, hasDetails = !!details;
  const root = useRef<HTMLDivElement>(null), wish = useRef<HTMLSpanElement>(null), buttons = useRef<HTMLSpanElement>(null);
  const [done, setDone] = useState<BasedApprovalChoice>();
  const [busy, setBusy] = useState(false);
  const active = useSyncExternalStore(store.subscribe, store.first, store.first) === id;

  const free = useChecked(checked);

  // Vor dem Zeichnen, wie die Taste darunter: Sonst steht Deny schon da, und ein D gleich danach ginge verloren (WebKit, 28.12.2026).
  useLayoutEffect(() => {
    if (done || hasAction) return;
    enter(id, wish.current, buttons.current);
    return () => leave(id);
  }, [id, done, hasAction]);
  // Einzelheiten können nachkommen (Telefonliste): Die Reihenfolge bleibt, nur wer die Tasten hat, entscheidet sich neu.
  useLayoutEffect(refresh, [hasDetails]);

  const answer = (c: BasedApprovalChoice) => {
    if (busy || done || hold || (!free && c !== "deny")) return;
    setBusy(true);
    Promise.resolve(onAnswer(c)).then(() => setDone(c), () => setBusy(false));
  };

  // Vor dem Zeichnen angemeldet: Ist Allow zu sehen, gilt auch Y schon.
  useLayoutEffect(() => {
    if (done || hasAction) return;
    const onKey = (e: KeyboardEvent) => {
      // mitten in einer Tastenfolge der Hülle (g d = „Go to Calendar“) gehört die Taste ihr; gehaltene Taste antwortet nicht
      if (e.defaultPrevented || e.isComposing || e.repeat || document.documentElement.dataset.chord || ownsKeys(e.target) || behindModal(root.current, document) || behindMenu(document)) return;
      const c = approvalKey(e, always);
      if (!c || holder() !== id) return;
      e.preventDefault();
      // Wartet Allow noch auf die Prüfung, war das keine Antwort: das nächste Y zählt.
      if (!free && c !== "deny") return;
      // Uhr der Seite statt `timeStamp` des Ereignisses: der läuft nicht in jedem Browser verlässlich mit.
      const now = performance.now();
      if (now - answeredAt < PAUSE) return;
      answeredAt = now;
      answer(c);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  return (
    <div ref={root} className="based-approval" role="group" aria-label={hasAction ? "Needs you" : "Approval needed"} data-testid={testID} data-details={details ? "" : undefined} data-answer={done} data-keys={active && !done ? "" : undefined}>
      <span className="based-approval-dot" aria-hidden="true"><StatusCircle state={done ? CIRCLE[done] : "needs"} /></span>
      <span ref={wish} className="based-approval-text">{text}</span>
      {details ? <div className="based-approval-details">{details}</div> : null}
      {done ? (
        <span className="based-approval-receipt" role="status">{RECEIPT[done]}</span>
      ) : action ? <span className="based-approval-actions">{action}</span> : (
        <span ref={buttons} className="based-approval-actions">
          <BasedButton label={denyLabel} {...(active ? { keys: ACTION_KEYS.deny } : {})} disabled={busy || hold} onClick={() => answer("deny")} />
          {always ? <BasedButton label="Always allow" {...(active ? { keys: ACTION_KEYS.allowAlways } : {})} disabled={busy || hold || !free} onClick={() => answer("always")} /> : null}
          {/* Blau ist nur die Freigabe, auf die Y zielt: eine Entscheidung nach der anderen (Astra, 26.12.2026, Befund 46). */}
          <BasedButton label="Allow" variant={active ? "primary" : "secondary"} {...(active ? { keys: ACTION_KEYS.allow } : {})} busy={busy} disabled={hold || !free} onClick={() => answer("allow")} />
        </span>
      )}
    </div>
  );
}
