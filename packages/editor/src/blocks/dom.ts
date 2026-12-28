// ADR 0016 (E2): RichText ↔ DOM eines Textfelds. Das DOM eines Blocks wird nur aus dem Modell geschrieben
// (renderRich), nie per React-Kinder; Offsets (UTF-16) und DOM-Positionen werden hier ineinander umgerechnet.
// Atomare Läufe (Erwähnung, Gleichung) sind `contenteditable=false`-Elemente mit `data-atom`; sie zählen so viele
// Zeichen wie ihr Text im Modell (`data-len`), auch wenn sie etwas anderes anzeigen (aktueller Seitentitel).
import { menuIconMarkup, type MenuIconName } from "../ui/menuIcons.js";
import { blockCommands as cmd, plainText, sanitizeURL, type RichText } from "@based/core";

type Run = cmd.Run;

/** BSD-407 Teil 3: was eine Seiten-Erwähnung zeigt (wie im alten Editor: Icon, Titel, „in Trash“/„deleted“). */
export interface MentionInfo {
  title?: string | undefined;
  /** Fertiges Zeichen: Emoji – oder SVG-Markup (Phosphor-Icon bzw. Linien-Icon Seite/Datenbank, `svg: true`). */
  icon?: { text: string; svg?: boolean } | undefined;
  trashed?: boolean | undefined;
  missing?: boolean | undefined;
}

export interface AtomRenderer {
  /** Text einer Seiten-Erwähnung (Titel); ohne: „Untitled“. */
  pageTitle?: (id: string) => string | undefined;
  /** Icon, Titel und Zustand einer Seiten-Erwähnung; hat Vorrang vor `pageTitle`. */
  page?: (id: string) => MentionInfo | undefined;
  /** Etappe 3: Titel einer erwähnten Adresse `based://<art>/<id>` (Aufgabe, Person, Call …); ohne: der gespeicherte Text. */
  object?: (link: string) => { title: string } | undefined;
  /** BSD-407: Inline-Gleichung als HTML (KaTeX der Hülle); ohne oder solange nicht geladen: der TeX-Text. */
  equationHTML?: (tex: string) => string | undefined;
}

const MARK_CLASSES: Record<string, string> = { b: "bx2-b", i: "bx2-i", u: "bx2-u", s: "bx2-s", c: "bx2-c" };

/** Wert einer Erwähnung (Swift-Enum `{ page: { _0: … } }`). */
function mentionValue(m: Record<string, unknown>, kind: string): unknown {
  const v = m[kind] as { _0?: unknown } | string | undefined;
  return typeof v === "object" && v !== null ? v._0 : v;
}

function runElement(doc: Document, r: Run, atoms: AtomRenderer): Node {
  if (r.mention !== undefined || r.eq !== undefined) {
    const el = doc.createElement("span");
    el.contentEditable = "false";
    el.dataset.atom = "";
    el.dataset.len = String(r.t.length);
    if (r.eq !== undefined) {
      el.className = "bx2-eq";
      el.dataset.tex = r.eq;
      const html = atoms.equationHTML?.(r.eq);
      if (html) el.innerHTML = html;
      else el.textContent = r.eq;
    } else {
      const m = r.mention as Record<string, unknown>;
      el.className = "bx2-mention";
      const page = mentionValue(m, "page");
      const date = mentionValue(m, "date");
      if (typeof page === "string") {
        el.dataset.page = page;
        fillMention(el, atoms, r.t);
      } else if (date && typeof date === "object" && typeof (date as { start?: unknown }).start === "number") {
        // BSD-407 Teil 6.4: Datum immer aus dem Wert (Bereich, Uhrzeit), Erinnerung als Glocke
        const v = date as { start: number; end?: number; includeTime?: boolean; remind?: boolean };
        el.dataset.date = "";
        el.textContent = "@" + formatDateValue(v);
        if (v.remind) {
          el.dataset.remind = "true";
          const bell = doc.createElement("span");
          bell.className = "bx2-mention-remind";
          bell.setAttribute("role", "img");
          bell.setAttribute("aria-label", "Reminder set");
          bell.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 15.5V11a6 6 0 0 0-12 0v4.5L4.5 18h15zM10 20.5a2 2 0 0 0 4 0"/></svg>';
          el.append(bell);
        }
      } else if (typeof mentionValue(m, "link") === "string" && (mentionValue(m, "link") as string).startsWith("based://")) {
        // Etappe 3 (12.12.2026): Erwähnung eines Dings außerhalb der Seiten, gespeichert als Link-Erwähnung
        el.dataset.object = mentionValue(m, "link") as string;
        fillObjectMention(el, atoms, r.t);
      } else el.textContent = r.t || "•";
    }
    return el;
  }
  const t = r.t;
  const m = r.m as Record<string, unknown>;
  const classes = Object.keys(MARK_CLASSES).filter((k) => m[k]).map((k) => MARK_CLASSES[k]!);
  if (typeof m.color === "string" && m.color !== "default") classes.push("bx2-color-" + m.color);
  if (classes.length === 0 && typeof m.link !== "string") return doc.createTextNode(t);
  const el = typeof m.link === "string" ? doc.createElement("a") : doc.createElement("span");
  if (el instanceof HTMLAnchorElement) {
    el.href = sanitizeURL(m.link as string);
    // Nach außen in ein neues Fenster (Mac-App: der Browser), nie an die Stelle von Based. Links in die App bleiben hier.
    if (!staysInApp(el)) el.target = "_blank";
    el.rel = "noopener noreferrer";
  }
  if (classes.length) el.className = classes.join(" ");
  el.textContent = t;
  return el;
}

/** Zeigt der Link auf Based selbst (Seite, Block)? */
export const staysInApp = (a: HTMLAnchorElement): boolean => {
  const here = a.ownerDocument.location;
  return !!here && a.href.split("#")[0] === here.href.split("#")[0];
};

/** Ein getippter Link: „example.com“ meint https, „ada@example.com“ eine Mailadresse. */
export function typedLink(value: string): string {
  const v = value.trim();
  if (!v || /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(v) || /^[#/]/.test(v)) return v;
  return /^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(v) ? "mailto:" + v : "https://" + v;
}

/** Einem Link folgen, als wäre er angeklickt (im Text setzt ein Klick sonst nur die Schreibmarke). */
export function followLink(doc: Document, href: string) {
  const a = doc.createElement("a");
  a.href = sanitizeURL(href);
  a.rel = "noopener noreferrer";
  if (!staysInApp(a)) a.target = "_blank";
  doc.body.append(a);
  a.click();
  a.remove();
}

const SWIFT_EPOCH_MS = 978307200 * 1000;
/** Anzeige einer Datums-Erwähnung („Nov 14, 2026“, mit Uhrzeit, Bereich mit „→“) wie im alten Editor. */
export function formatDateValue(v: { start: number; end?: number; includeTime?: boolean }): string {
  const opts: Intl.DateTimeFormatOptions = v.includeTime
    ? { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }
    : { year: "numeric", month: "short", day: "numeric" };
  const f = (s: number) => new Date(SWIFT_EPOCH_MS + s * 1000).toLocaleString("en-US", opts);
  return v.end !== undefined ? `${f(v.start)} → ${f(v.end)}` : f(v.start);
}

/** Linien-Icon je Art einer Adresse `based://<art>/…`. */
const OBJECT_ICON: Record<string, MenuIconName> = {
  task: "todo", project: "board", person: "person", company: "company", call: "phone", mail: "mail", event: "calendar",
  file: "file", folder: "folder", agent: "agent", squad: "agent", run: "agent", routine: "sync", plan: "board", chat: "text",
};

/** Icon im @-Menü für eine Adresse (dieselbe Zuordnung wie in der Erwähnung). */
export const objectMenuIcon = (link: string): MenuIconName => OBJECT_ICON[/^based:\/\/([a-z][a-z0-9-]*)\//.exec(link)?.[1] ?? ""] ?? "link";

/** Inneres einer Erwähnung eines Dings (Etappe 3): Icon der Art, Titel aus der Hülle oder der gespeicherte Text. */
export function fillObjectMention(el: HTMLElement, atoms: AtomRenderer, text = el.dataset.text ?? ""): void {
  const link = el.dataset.object;
  if (!link) return;
  el.tabIndex = 0;
  el.setAttribute("role", "link");
  el.dataset.text = text;
  const type = /^based:\/\/([a-z][a-z0-9-]*)\//.exec(link)?.[1] ?? "";
  el.dataset.objectType = type;
  const doc = el.ownerDocument;
  const icon = doc.createElement("span");
  icon.className = "bx2-mention-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.innerHTML = menuIconMarkup(OBJECT_ICON[type] ?? "link");
  const name = doc.createElement("span");
  name.className = "bx2-mention-title";
  name.textContent = atoms.object?.(link)?.title || text.replace(/^@/, "") || "Untitled";
  el.replaceChildren(icon, name);
}

/** Inneres einer Seiten-Erwähnung zeichnen (auch nachträglich, wenn sich Titel, Icon oder Papierkorb ändern). */
export function fillMention(el: HTMLElement, atoms: AtomRenderer, text = el.dataset.text ?? ""): void {
  const id = el.dataset.page;
  if (!id) return;
  el.dataset.text = text;
  const info = atoms.page?.(id);
  const title = info?.title || atoms.pageTitle?.(id) || text || "Untitled";
  const doc = el.ownerDocument;
  const icon = doc.createElement("span");
  icon.className = "bx2-mention-icon";
  icon.setAttribute("aria-hidden", "true");
  if (info?.icon?.svg) icon.innerHTML = info.icon.text;
  else if (info?.icon) icon.textContent = info.icon.text;
  else icon.innerHTML = menuIconMarkup("page"); // BSD-347: Linien-Icon statt Emoji
  const name = doc.createElement("span");
  name.className = "bx2-mention-title";
  name.textContent = title;
  const parts: Node[] = [icon, name];
  if (info?.missing || info?.trashed) {
    const flag = doc.createElement("span");
    flag.className = "bx2-mention-flag";
    flag.textContent = info.missing ? "deleted" : "in Trash";
    parts.push(flag);
  }
  if (info?.trashed) el.dataset.trashed = "true";
  else delete el.dataset.trashed;
  el.tabIndex = info?.missing ? -1 : 0;
  if (info?.missing) el.removeAttribute("role");
  else el.setAttribute("role", "link");
  if (info?.missing) el.dataset.missing = "true";
  else delete el.dataset.missing;
  el.title = info?.missing ? "This page no longer exists" : info?.trashed ? "This page is in the Trash" : "";
  if (!el.title) el.removeAttribute("title");
  el.replaceChildren(...parts);
}

/** Inhalt eines Textfelds aus dem Modell setzen. Leerer Text bekommt ein <br>, damit die Zeile Höhe hat. */
export function renderRich(el: HTMLElement, text: RichText | undefined, atoms: AtomRenderer = {}): void {
  const doc = el.ownerDocument;
  const frag = doc.createDocumentFragment();
  const runs = cmd.runsOf(text);
  for (const r of runs) frag.append(runElement(doc, r, atoms));
  // Ein abschließender Zeilenumbruch braucht ein <br>, sonst ist die letzte (leere) Zeile nicht sichtbar
  const plain = plainText(text);
  if (plain === "" || plain.endsWith("\n")) frag.append(doc.createElement("br"));
  // BSD-400: Gleicher Aufbau (nur anderer Text, der Normalfall beim Tippen) → Textknoten an Ort und Stelle ändern
  // statt alles zu ersetzen. Weniger DOM-Arbeit, und WebKit malt den nächsten Frame sofort (nach replaceChildren
  // im fokussierten Feld kam der Frame bei schnellem Tippen oft erst mit der nächsten Taste).
  if (sameShape(el, frag)) patchText(el, frag);
  else el.replaceChildren(frag);
}

/** Gleiche Knotenarten, Tags und Attribute in gleicher Reihenfolge – nur Textinhalte dürfen sich unterscheiden. */
function sameShape(a: Node, b: Node): boolean {
  const ac = a.childNodes, bc = b.childNodes;
  if (ac.length !== bc.length) return false;
  for (let i = 0; i < ac.length; i++) {
    const x = ac[i]!, y = bc[i]!;
    if (x.nodeType !== y.nodeType) return false;
    if (x.nodeType === Node.TEXT_NODE) continue;
    if (x.nodeType !== Node.ELEMENT_NODE) return false;
    const xe = x as Element, ye = y as Element;
    if (xe.tagName !== ye.tagName || xe.attributes.length !== ye.attributes.length) return false;
    for (const at of ye.attributes) if (xe.getAttribute(at.name) !== at.value) return false;
    if (!sameShape(x, y)) return false;
  }
  return true;
}

function patchText(a: Node, b: Node): void {
  const ac = a.childNodes, bc = b.childNodes;
  for (let i = 0; i < ac.length; i++) {
    const x = ac[i]!, y = bc[i]!;
    if (x.nodeType === Node.TEXT_NODE) {
      if ((x as Text).data !== (y as Text).data) (x as Text).data = (y as Text).data;
    } else patchText(x, y);
  }
}

const isAtomEl = (n: Node): n is HTMLElement => n.nodeType === 1 && (n as HTMLElement).dataset.atom !== undefined;
const atomLen = (n: HTMLElement): number => Number(n.dataset.len ?? 1) || 1;

/** UTF-16-Offset einer DOM-Position innerhalb von `root`. */
export function offsetOf(root: HTMLElement, node: Node, offset: number): number {
  if (!root.contains(node)) return node.compareDocumentPosition(root) & Node.DOCUMENT_POSITION_FOLLOWING ? 0 : textLength(root);
  let count = 0;
  let done = false;
  /** Stelle in `n` selbst: beim Text die Zeichen davor, sonst die Kinder davor. */
  const inside = (n: Node) => {
    if (n.nodeType === 3) count += offset;
    else for (let i = 0; i < offset && i < n.childNodes.length; i++) count += nodeLength(n.childNodes[i]!);
    done = true;
  };
  const visit = (n: Node): void => {
    if (done) return;
    if (isAtomEl(n)) {
      if (n.contains(node)) {
        // Position in einer Erwähnung: davor oder dahinter
        count += offset > 0 ? atomLen(n) : 0;
        done = true;
        return;
      }
      count += atomLen(n);
      return;
    }
    if (n === node) return inside(n);
    if (n.nodeType === 3) {
      count += (n.nodeValue ?? "").length;
      return;
    }
    for (const c of Array.from(n.childNodes)) {
      visit(c);
      if (done) return;
    }
  };
  // Neben einer Erwähnung steht die Schreibmarke im Feld selbst (`pointAt`), nicht in einem Textknoten
  if (node === root) inside(root);
  else for (const c of Array.from(root.childNodes)) {
    visit(c);
    if (done) break;
  }
  return count;
}

function nodeLength(n: Node): number {
  if (isAtomEl(n)) return atomLen(n);
  if (n.nodeType === 3) return (n.nodeValue ?? "").length;
  let len = 0;
  for (const c of Array.from(n.childNodes)) len += nodeLength(c);
  return len;
}

export const textLength = (root: HTMLElement): number => nodeLength(root);

/** DOM-Position zu einem Offset (für das Setzen des Cursors). */
export function pointAt(root: HTMLElement, offset: number): { node: Node; offset: number } {
  let remaining = Math.max(0, offset);
  const walk = (parent: Node): { node: Node; offset: number } | undefined => {
    const children = Array.from(parent.childNodes);
    for (let i = 0; i < children.length; i++) {
      const n = children[i]!;
      if (isAtomEl(n)) {
        if (remaining === 0) return { node: parent, offset: i };
        // Mitten in einer Erwähnung gibt es keine Stelle: dahinter (wie der Kern, snapOffset)
        remaining = Math.max(0, remaining - atomLen(n));
        if (remaining === 0) return { node: parent, offset: i + 1 };
        continue;
      }
      if (n.nodeType === 3) {
        const len = (n.nodeValue ?? "").length;
        if (remaining <= len) return { node: n, offset: remaining };
        remaining -= len;
        continue;
      }
      if (n.nodeName === "BR") continue;
      const inner = walk(n);
      if (inner) return inner;
    }
    return undefined;
  };
  return walk(root) ?? { node: root, offset: root.childNodes.length - (root.lastChild?.nodeName === "BR" ? 1 : 0) };
}

/** Aktuelle Auswahl als Offsets in `root` (oder undefined, wenn sie nicht darin liegt). */
export function selectionIn(root: HTMLElement): { from: number; to: number; backward: boolean } | undefined {
  const sel = root.ownerDocument.getSelection();
  if (!sel || sel.rangeCount === 0) return undefined;
  const a = sel.anchorNode, f = sel.focusNode;
  if (!a || !f || !root.contains(a) || !root.contains(f)) return undefined;
  const anchor = offsetOf(root, a, sel.anchorOffset);
  const focus = offsetOf(root, f, sel.focusOffset);
  return { from: Math.min(anchor, focus), to: Math.max(anchor, focus), backward: focus < anchor };
}

/** Cursor/Auswahl in `root` setzen. */
export function setSelectionIn(root: HTMLElement, from: number, to: number = from): void {
  const sel = root.ownerDocument.getSelection();
  if (!sel) return;
  const a = pointAt(root, from);
  const b = from === to ? a : pointAt(root, to);
  const range = root.ownerDocument.createRange();
  range.setStart(a.node, a.offset);
  range.setEnd(b.node, b.offset);
  sel.removeAllRanges();
  sel.addRange(range);
}

/** Liegt der Cursor in der ersten bzw. letzten Zeile des Felds? (für ↑/↓ zwischen Blöcken) */
export function caretOnEdgeLine(root: HTMLElement, edge: "first" | "last"): boolean {
  const sel = root.ownerDocument.getSelection();
  if (!sel || sel.rangeCount === 0) return true;
  const range = sel.getRangeAt(0).cloneRange();
  range.collapse(edge === "first");
  const rects = range.getClientRects();
  const caret = rects[0] ?? (range.startContainer.nodeType === 1 ? (range.startContainer as Element).getBoundingClientRect() : undefined);
  const box = root.getBoundingClientRect();
  if (!caret || (caret.width === 0 && caret.height === 0)) return true;
  const line = parseFloat(getComputedStyle(root).lineHeight) || caret.height || 20;
  return edge === "first" ? caret.top - box.top < line * 0.8 : box.bottom - caret.bottom < line * 0.8;
}

/** x-Position des Cursors (für ↑/↓: im Nachbarblock an derselben Stelle weiterschreiben). */
export function caretX(root: HTMLElement): number | undefined {
  const sel = root.ownerDocument.getSelection();
  if (!sel || sel.rangeCount === 0) return undefined;
  const r = sel.getRangeAt(0).getClientRects()[0];
  return r?.left;
}

/** Offset im Feld an einer Bildschirmposition (x in der ersten/letzten Zeile). */
export function offsetAtPoint(root: HTMLElement, x: number, edge: "first" | "last"): number {
  const box = root.getBoundingClientRect();
  return offsetAt(root, Math.min(Math.max(x, box.left + 1), box.right - 1), edge === "first" ? box.top + 4 : box.bottom - 4)
    ?? (edge === "first" ? 0 : textLength(root));
}

/** Offset im Feld genau an einer Bildschirmposition. */
export function offsetAt(root: HTMLElement, x: number, y: number): number | undefined {
  const doc = root.ownerDocument as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  const pos = doc.caretPositionFromPoint?.(x, y);
  if (pos && root.contains(pos.offsetNode)) return offsetOf(root, pos.offsetNode, pos.offset);
  const range = doc.caretRangeFromPoint?.(x, y);
  return range && root.contains(range.startContainer) ? offsetOf(root, range.startContainer, range.startOffset) : undefined;
}

/** Wo ein Menü an der Schreibmarke steht: darunter, `above` ist die Oberkante der Zeile. */
export function menuAnchor(field: HTMLElement) {
  const selection = field.ownerDocument.getSelection();
  const caret = selection?.rangeCount && field.contains(selection.anchorNode) ? selection.getRangeAt(0).getBoundingClientRect() : null;
  const box = caret && (caret.width || caret.height) ? caret : field.getBoundingClientRect();
  return { x: box.left, y: box.bottom + 6, above: box.top - 6 };
}

/** Das Datum, das genau an `from` beginnt. */
export function dateRunAt(text: RichText | undefined, from: number): Run | undefined {
  let pos = 0;
  for (const r of cmd.runsOf(text)) {
    if (pos === from && (r.mention as { date?: unknown } | undefined)?.date) return r;
    if (pos > from) return undefined;
    pos += r.t.length;
  }
  return undefined;
}

/** Link im Bereich (für ⌘K: vorhandene URL vorbelegen). */
export function linkIn(text: RichText | undefined, from: number, to: number): string | undefined {
  let pos = 0;
  for (const r of cmd.runsOf(text)) {
    const end = pos + r.t.length;
    if (end > from && pos < Math.max(to, from + 1) && typeof r.m.link === "string") return r.m.link;
    pos = end;
  }
  return undefined;
}
