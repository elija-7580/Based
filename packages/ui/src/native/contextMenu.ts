// Rechtsklick überall: nie das Systemmenü, immer ein Based-Menü. Bausteine mit eigenem Menü (Seitenleiste, Zeilen
// einer Datenbank) rufen wie bisher preventDefault() und zeigen ihres; alles andere bekommt hier Text- und
// Link-Einträge plus das, was die App für die Stelle anmeldet (registerContextItems).
import { showMenu } from "./menu.js";
import { closeLayers } from "./layer.js";
import { spellingEntries, textActions, tidyEntries, wordAt, type MenuEntry, type SpellResult, type TextAction } from "./logic.js";

export interface ContextInfo {
  target: Element;
  /** Feld bzw. bearbeitbarer Bereich unter dem Zeiger. */
  editable: HTMLElement | null;
  selection: string;
  link: HTMLAnchorElement | null;
}

export interface ClipboardAccess {
  /** Text (und, wenn vorhanden, HTML) der Zwischenablage – ohne Systemrückfrage. */
  read: () => Promise<{ text: string; html?: string }>;
  write: (text: string) => Promise<void>;
}

/** BSD-357: Rechtschreibprüfung der Hülle (Mac: NSSpellChecker). Im Browser fehlt sie – dann keine Vorschläge. */
export interface SpellingAccess {
  check: (word: string) => Promise<SpellResult>;
  learn: (word: string) => Promise<void>;
  ignore: (word: string) => Promise<void>;
}

export interface ContextMenuOptions {
  clipboard?: ClipboardAccess;
  spelling?: SpellingAccess;
  /** Icons der App für die Menüeinträge (Name → SVG). */
  icon?: (name: string) => Element | undefined;
  /** Für Entwickler: liefert `true`, wenn ausnahmsweise das Systemmenü kommen darf (Web-Inspektor). */
  allowNative?: (e: MouseEvent) => boolean;
}

type Provider = (info: ContextInfo) => MenuEntry[];
const providers = new Set<Provider>();

/** Einträge für das Kontextmenü anmelden (unter den Text-Einträgen). Liefert die Funktion zum Abmelden. */
export function registerContextItems(provider: Provider): () => void {
  providers.add(provider);
  return () => { providers.delete(provider); };
}

const TEXT_INPUTS = new Set(["text", "search", "url", "tel", "email", "password", "number", ""]);
const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform ?? "");
const mod = (key: string) => (mac ? `⌘${key}` : `Ctrl+${key}`);
const LABELS: Record<TextAction, [string, string, string?]> = {
  openLink: ["Open link", "expand"], copyLink: ["Copy link", "link"], cut: ["Cut", "cut", mod("X")], copy: ["Copy", "duplicate", mod("C")],
  paste: ["Paste", "paste", mod("V")], selectAll: ["Select all", "selectAll", mod("A")],
};

function editableOf(target: Element): HTMLElement | null {
  const field = target.closest<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
  if (field) return field instanceof HTMLTextAreaElement || TEXT_INPUTS.has(field.getAttribute("type")?.toLowerCase() ?? "") ? field : null;
  const rich = target.closest<HTMLElement>("[contenteditable]");
  return rich?.isContentEditable ? rich : null;
}

function selectionIn(editable: HTMLElement | null): string {
  if (editable instanceof HTMLInputElement || editable instanceof HTMLTextAreaElement) {
    try { return editable.value.slice(editable.selectionStart ?? 0, editable.selectionEnd ?? 0); } catch { return ""; }
  }
  return document.getSelection()?.toString() ?? "";
}

const defaultClipboard: ClipboardAccess = {
  async read() {
    try {
      const items = await navigator.clipboard.read();
      let text = "", html: string | undefined;
      for (const item of items) {
        if (item.types.includes("text/plain")) text ||= await (await item.getType("text/plain")).text();
        if (item.types.includes("text/html")) html ??= await (await item.getType("text/html")).text();
      }
      return html === undefined ? { text } : { text, html };
    } catch {
      return { text: await navigator.clipboard.readText() };
    }
  },
  write: (text) => navigator.clipboard.writeText(text),
};

/** Fügt ein wie ⌘V: erst als paste-Ereignis (der Editor liest Text und HTML selbst), sonst als getippter Text. */
export async function pasteInto(editable: HTMLElement, clipboard: ClipboardAccess): Promise<void> {
  let data: { text: string; html?: string };
  try { data = await clipboard.read(); } catch { return; }
  if (!data.text && !data.html) return;
  if (!editable.isConnected) return;
  if (document.activeElement !== editable && !editable.contains(document.activeElement)) editable.focus({ preventScroll: true });
  let handled = false;
  try {
    const transfer = new DataTransfer();
    transfer.setData("text/plain", data.text);
    if (data.html) transfer.setData("text/html", data.html);
    const ev = new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true });
    if (ev.clipboardData) handled = !(document.activeElement ?? editable).dispatchEvent(ev);
  } catch { /* kein ClipboardEvent mit Daten: unten als Text einfügen */ }
  if (!handled && data.text) document.execCommand("insertText", false, data.text);
}

function selectAll(editable: HTMLElement) {
  editable.focus({ preventScroll: true });
  if (editable instanceof HTMLInputElement || editable instanceof HTMLTextAreaElement) editable.select();
  else document.execCommand("selectAll");
}

export function contextEntries(info: ContextInfo, clipboard: ClipboardAccess): MenuEntry[] {
  const e = info.editable;
  const field = e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement ? e : null;
  // Was die App für die Stelle anmeldet. Ein Link innerhalb der App (`#…`) ist ein Ding der App: Hat die App dafür
  // Einträge (Öffnen, Copy link mit der richtigen Adresse), fallen „Open link“/„Copy link“ des Browsers weg – sonst
  // stünde „Copy link“ zweimal da, einmal mit der internen Fensteradresse.
  const extras = [...providers].map((p) => p(info)).filter((x) => x.length > 0);
  const internalLink = info.link !== null && (info.link.getAttribute("href") ?? "").startsWith("#");
  const actions = textActions({
    editable: e !== null, secret: field instanceof HTMLInputElement && field.type === "password", readOnly: field?.readOnly === true || field?.disabled === true,
    hasSelection: info.selection.length > 0, link: info.link !== null && !(internalLink && extras.length > 0),
  });
  const run: Record<TextAction, () => void> = {
    openLink: () => info.link?.click(),
    copyLink: () => void clipboard.write(info.link?.href ?? "").catch(() => undefined),
    cut: () => document.execCommand("cut"),
    copy: () => document.execCommand("copy"),
    paste: () => { if (e) void pasteInto(e, clipboard); },
    selectAll: () => { if (e) selectAll(e); },
  };
  const entries: MenuEntry[] = actions.map((a) => {
    if (a.id === "-") return { separator: true };
    const [label, icon, hint] = LABELS[a.id];
    return { label, icon, ...(hint ? { hint } : {}), ...(a.disabled ? { disabled: true } : {}), run: run[a.id] };
  });
  for (const extra of extras) entries.push({ separator: true }, ...extra);
  return tidyEntries(entries);
}

interface WordSpot { node: Text; start: number; end: number; word: string }

/** Wort unter dem Punkt (nur Textknoten in `editable`; Eingabefelder bleiben ohne Vorschläge). */
function wordUnder(x: number, y: number, editable: HTMLElement): WordSpot | undefined {
  if (editable instanceof HTMLInputElement || editable instanceof HTMLTextAreaElement) return undefined;
  const d = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null; caretRangeFromPoint?: (x: number, y: number) => Range | null };
  const pos = d.caretPositionFromPoint?.(x, y);
  const node = pos ? pos.offsetNode : d.caretRangeFromPoint?.(x, y)?.startContainer;
  const offset = pos ? pos.offset : d.caretRangeFromPoint?.(x, y)?.startOffset ?? 0;
  if (!node || node.nodeType !== Node.TEXT_NODE || !editable.contains(node)) return undefined;
  const w = wordAt(node.textContent ?? "", offset);
  return w ? { node: node as Text, ...w } : undefined;
}

/**
 * Ersetzt das Wort wie Einfügen über die Auswahl: erst als paste-Ereignis (der Editor macht daraus einen eigenen,
 * rückgängig zu machenden Schritt – in Chromium kam insertText sonst am Rückgängig-Stapel vorbei), sonst als Tippen.
 */
function replaceWord(spot: WordSpot, replacement: string) {
  if (!spot.node.isConnected || spot.node.textContent?.slice(spot.start, spot.end) !== spot.word) return;
  const r = document.createRange();
  r.setStart(spot.node, spot.start);
  r.setEnd(spot.node, spot.end);
  const sel = document.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(r);
  let handled = false;
  try {
    const transfer = new DataTransfer();
    transfer.setData("text/plain", replacement);
    const ev = new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true });
    if (ev.clipboardData) handled = !spot.node.parentElement!.dispatchEvent(ev);
  } catch { /* kein ClipboardEvent mit Daten: unten als Text */ }
  if (!handled) document.execCommand("insertText", false, replacement);
}

/** Ersetzt das Systemmenü im ganzen Fenster. Liefert die Funktion zum Abbauen. */
export function installContextMenu(opts: ContextMenuOptions = {}, target: Window = window): () => void {
  const clipboard = opts.clipboard ?? defaultClipboard;
  const onMenu = (e: MouseEvent) => {
    if (opts.allowNative?.(e)) return;
    // Ein Baustein hat sein eigenes Menü geöffnet (preventDefault): nichts weiter.
    if (e.defaultPrevented) return;
    e.preventDefault();
    closeLayers();
    const el = e.target instanceof Element ? e.target : e.target instanceof Node ? e.target.parentElement : null;
    if (!el) return;
    const editable = editableOf(el);
    const info: ContextInfo = { target: el, editable, selection: selectionIn(editable), link: el.closest<HTMLAnchorElement>("a[href]") };
    const entries = contextEntries(info, clipboard);
    const at = { x: e.clientX, y: e.clientY };
    const show = (list: MenuEntry[]) => { const all = tidyEntries(list); if (all.length) showMenu(all, at, { label: "Context menu", scrollWith: el, tall: true }); };
    // BSD-357: Wort unter dem Zeiger in einem bearbeitbaren Bereich – die Hülle prüft es (kurz, sonst ohne Vorschläge)
    const spot = opts.spelling && editable && !info.selection && !(editable instanceof HTMLInputElement && editable.type === "password") ? wordUnder(e.clientX, e.clientY, editable) : undefined;
    if (!spot || !opts.spelling) { show(entries); return; }
    const spelling = opts.spelling;
    const timeout = new Promise<SpellResult>((r) => setTimeout(() => r(undefined), 250));
    void Promise.race([spelling.check(spot.word).catch((): SpellResult => undefined), timeout]).then((result) => {
      const extra = spellingEntries(result, {
        replace: (s) => replaceWord(spot, s),
        learn: () => void spelling.learn(spot.word).catch(() => undefined),
        ignore: () => void spelling.ignore(spot.word).catch(() => undefined),
      });
      show(extra.length ? [...extra, { separator: true }, ...entries] : entries);
    });
  };
  target.addEventListener("contextmenu", onMenu);
  return () => target.removeEventListener("contextmenu", onMenu);
}
