// BSD-304: Dialoge und Auswahlen geben beim Schließen den Fokus dorthin zurück, wo er vorher war (Knopf, Zeile) –
// sonst landet er auf <body> und die Tastatur fängt oben von vorn an. Kam der Dialog aus einem Menü (die Menüzeile
// ist danach weg), geht der Fokus an das zuletzt fokussierte Element außerhalb von Menüs – meist der Menüknopf.
// Zurückgegeben wird nur, wenn der Fokus beim Schließen „verloren“ ist (body, nichts, entfernt); wer selbst woanders
// hin fokussiert (z. B. eine neue Seite), gewinnt.
import { useEffect, useLayoutEffect, useRef } from "react";

/** Menüs, Listen und Dialoge sind „Überlagerungen“: dorthin wird nie zurückgegeben (sie sind beim Schließen weg). */
const inMenu = (el: Element) => !!el.closest("[role=menu], [role=listbox], [role=menuitem], .nf-layer, .menu, .menu-item, [role=dialog], [role=alertdialog], dialog");
let lastOutsideMenu: HTMLElement | null = null;
/** Schreibmarke des zuletzt benutzten Textfelds: ein bloßes focus() setzte sie an den Anfang, und das nächste
 *  getippte Wort landete dort. */
interface Caret { el: HTMLElement; anchor: Node; anchorOffset: number; focus: Node; focusOffset: number; at?: number }
let lastCaret: Caret | undefined;
let tracking = false;
function track(doc: Document) {
  if (tracking) return;
  tracking = true;
  doc.addEventListener("focusin", (e) => {
    const t = e.target;
    if (t instanceof HTMLElement && t !== doc.body && !inMenu(t)) lastOutsideMenu = t;
  }, true);
  doc.addEventListener("selectionchange", () => { lastCaret = caretIn(doc) ?? lastCaret; });
  // `selectionchange` kommt erst nach schnellem Tippen: beim Verlassen des Felds gilt, was dann wirklich dasteht.
  doc.addEventListener("focusout", (e) => { lastCaret = caretIn(doc, e.target) ?? lastCaret; }, true);
  // Öffnet ein Kürzel den Dialog, steht die Marke beim Tastendruck noch sicher im Text (WebKit räumt sie davor weg).
  doc.addEventListener("keydown", () => { lastCaret = caretIn(doc) ?? lastCaret; }, true);
}

function caretIn(doc: Document, el: EventTarget | null = doc.activeElement): Caret | undefined {
  const sel = doc.getSelection();
  if (!(el instanceof HTMLElement) || !el.isContentEditable || inMenu(el) || !sel?.anchorNode || !sel.focusNode || !el.contains(sel.anchorNode)) return undefined;
  return { el, anchor: sel.anchorNode, anchorOffset: sel.anchorOffset, focus: sel.focusNode, focusOffset: sel.focusOffset };
}

/** Steht die Marke dort, wo der Browser sie nach focus() hinsetzt (ganz am Anfang)? */
function atStart(el: HTMLElement): boolean {
  const sel = el.ownerDocument.getSelection();
  if (!sel?.rangeCount) return true;
  if (!sel.isCollapsed || !el.contains(sel.anchorNode)) return !el.contains(sel.anchorNode);
  const r = el.ownerDocument.createRange();
  r.selectNodeContents(el);
  r.setEnd(sel.anchorNode!, sel.anchorOffset);
  return r.toString() === "";
}

/** Zusätzlich als Zeichenzahl merken: zeichnet der Editor den Text hinter dem Dialog neu, sind die Textknoten andere. */
function withPlace(c: Caret | undefined): Caret | undefined {
  if (!c?.anchor.isConnected || !c.el.contains(c.anchor)) return c;
  const r = c.el.ownerDocument.createRange();
  r.selectNodeContents(c.el);
  r.setEnd(c.anchor, Math.min(c.anchorOffset, c.anchor.nodeType === Node.TEXT_NODE ? (c.anchor as Text).data.length : c.anchor.childNodes.length));
  return { ...c, at: r.toString().length };
}

function putCaret(c: Caret) {
  if (!atStart(c.el)) return;
  if (!c.anchor.isConnected || !c.focus.isConnected) {
    const walk = c.el.ownerDocument.createTreeWalker(c.el, NodeFilter.SHOW_TEXT);
    let left = c.at ?? 0;
    for (let n = walk.nextNode() as Text | null; n && left > 0; n = walk.nextNode() as Text | null) {
      if (left <= n.data.length) return c.el.ownerDocument.getSelection()?.collapse(n, left);
      left -= n.data.length;
    }
    return;
  }
  const len = (n: Node) => (n.nodeType === Node.TEXT_NODE ? (n as Text).data.length : n.childNodes.length);
  c.el.ownerDocument.getSelection()?.setBaseAndExtent(c.anchor, Math.min(c.anchorOffset, len(c.anchor)), c.focus, Math.min(c.focusOffset, len(c.focus)));
}
// Schon beim Laden mitlesen: sonst kennt der erste Dialog, der aus einem Menü kommt, den Menüknopf noch nicht.
if (globalThis.document) track(globalThis.document);

/**
 * Nach dem Schließen: sofort und nach dem Ausblenden (Astryx-Dialog setzt den Fokus erst dann zurück) `restore`, danach
 * die Schreibmarke. Wer inzwischen tippt oder klickt, hat seine Stelle schon.
 */
function afterClose(doc: Document, caret: Caret | undefined, restore: () => void, target?: HTMLElement | null) {
  let busy = false;
  // Steht der Fokus inzwischen woanders, gehört er dorthin: verschwindet diese Stelle (Zeile verschoben), sucht die
  // Auffangstelle der Hülle die nächste. Der verspätete zweite Versuch holte ihn sonst an den alten Ort zurück.
  let elsewhere = false;
  const landed = (e: Event) => { if (e.target instanceof HTMLElement && e.target !== target && !inMenu(e.target)) elsewhere = true; };
  if (target) doc.addEventListener("focusin", landed, true);
  // Die erste Taste nach dem Schließen schreibt schon an der alten Stelle, auch wenn der Browser die Marke gerade erst
  // an den Anfang gesetzt hat (WebKit: schnelles Weitertippen landete vor dem Text).
  const used = (e: Event) => {
    if (e.type === "keydown" && caret && doc.activeElement !== caret.el) return;
    if (e.type === "keydown" && !busy && caret) putCaret(caret);
    busy = true;
  };
  doc.addEventListener("keydown", used, true);
  doc.addEventListener("pointerdown", used, true);
  const run = () => {
    if (!elsewhere) restore();
    if (caret && !busy && doc.activeElement === caret.el) putCaret(caret);
  };
  let settled = false;
  const stop = () => {
    doc.removeEventListener("focusin", back, true);
    doc.removeEventListener("focusin", landed, true);
    doc.removeEventListener("keydown", used, true);
    doc.removeEventListener("pointerdown", used, true);
  };
  // `<dialog>` gibt den Fokus irgendwann beim Ausblenden zurück: genau dann nachsetzen, nicht erst am Ende
  const back = (e: Event) => {
    if (e.target === caret?.el) {
      queueMicrotask(run);
      if (settled) setTimeout(stop, 250);
    } else if (settled && e.target instanceof Element && !inMenu(e.target)) stop();
  };
  doc.addEventListener("focusin", back, true);
  queueMicrotask(run);
  setTimeout(() => {
    run();
    settled = true;
    // Auf einem beschäftigten Gerät kommt der Fokus erst später zurück (WebKit, gemessen fast 500 ms nach Esc): so
    // lange auf ihn warten, wie er noch nirgends angekommen ist.
    const now = doc.activeElement;
    if (caret && !busy && caret.el.isConnected && (!now || now === doc.body || inMenu(now))) setTimeout(stop, 3000);
    else stop();
  }, 250);
}

/** Für Dialoge, die den Fokus selbst zurückgeben (`<dialog>`): nur die Schreibmarke wieder an ihre Stelle setzen. */
export function useReturnCaret(open: boolean): void {
  useEffect(() => {
    const doc = globalThis.document;
    if (!open || !doc) return;
    track(doc);
    const caret = withPlace(caretIn(doc) ?? (lastCaret && lastCaret.el === lastOutsideMenu ? lastCaret : undefined));
    return () => { if (caret) afterClose(doc, caret, () => undefined); };
  }, [open]);
}

/** Merkt sich den Fokus beim Einhängen und gibt ihn beim Aushängen zurück. */
export function useReturnFocus(): void {
  const giveBack = useRef<() => void>(undefined);
  // Zurückgeben, sobald das Element weg ist, nicht erst mit den nachgelagerten Effekten: auf einem beschäftigten Gerät
  // kommt sonst erst ein Bild, und die Auffangstelle der Hülle (arrowNav.ts) setzt den Fokus auf eine Nachbarzeile
  // (WebKit: nach „New folder“ in Drive sprang j auf die zweite Datei statt auf die erste Zeile).
  useLayoutEffect(() => () => { giveBack.current?.(); giveBack.current = undefined; }, []);
  useEffect(() => {
    const doc = globalThis.document;
    if (!doc) return;
    track(doc);
    const active = doc.activeElement instanceof HTMLElement && doc.activeElement !== doc.body ? doc.activeElement : null;
    const before = active && !inMenu(active) ? active : lastOutsideMenu;
    const caret = withPlace(caretIn(doc) ?? (lastCaret?.el === before ? lastCaret : undefined));
    giveBack.current = () => afterClose(doc, caret, () => {
      // erst nach dem Aushängen prüfen (der Dialog ist dann aus dem DOM)
      const target = before?.isConnected ? before : null;
      if (!target) return;
      const now = doc.activeElement;
      if (now === null || now === doc.body || !now.isConnected) target.focus({ preventScroll: true });
    }, before);
  }, []);
}
