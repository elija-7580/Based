// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereiche ohne eigenen Schirm (Agenten, Einstellungen, Verbindungen, Drive …) zeichnet in der iPhone-App trotzdem
// SwiftUI: Sie bestehen aus den Bausteinen von @based/ui, und diese Datei liest daraus, was dort steht. Überschriften
// werden Abschnitte, Zeilen werden Zeilen, Felder, Schalter und Auswahlen die von iOS (PanelScreen.swift). Ein Tipp
// drückt das Element, das er meint; was gilt und was gespeichert wird, bleibt im Bereich. Dasselbe gilt für Dialoge und
// Auswahlen über einem Schirm: Sie werden Blätter (FormSheet.swift).
// Steht dort etwas, das sich so nicht sagen lässt (Zeichenfläche, Video, Terminal), liefert `readMirror` nichts, und
// das Web zeigt die Fläche selbst. Regeln: docs/design/elements.md, „In SwiftUI“.
import { flushSync } from "react-dom";
import type { CircleState } from "@based/ui";
import { pickEntry, systemItems, systemMenuOf, type SystemMenuItem } from "@based/ui/native";
import type { NativeItem } from "./nativeForm.js";
import { PAGE_TONES } from "../home/pageTone.js";
import { qrTextOf } from "../shell/qrText.js";
import type { NativeAction, NativeBlock, NativeChoice, NativeLead, NativeRow } from "./nativeScreens.js";
import { systemSymbol } from "./systemSymbols.js";

export type PanelItem = NativeItem
  /** Eine Zeile. `tap`: Sie führt irgendwohin; `actions` stehen in einem Menü an ihrem Ende, eine einzelne als Knopf. */
  | { kind: "row"; id: string; label: string; row: NativeRow; tap?: true; on?: boolean; /** Name einer Gruppe von Knöpfen darunter. */ bold?: true }
  /** Ein Absatz. */ | { kind: "words"; id: string; label: string; tone?: "quiet" | "danger" }
  /** Text mit Aufbau (Ergebnis eines Laufs). */ | { kind: "blocks"; id: string; label: string; blocks: NativeBlock[] }
  /** Ein QR-Code. `value` steht darin, `label` sagt, wofür er ist. */ | { kind: "qr"; id: string; label: string; value: string }
  /** Balken je Tag oder Gruppe. */ | { kind: "chart"; id: string; label: string; points: { label: string; value: number }[] }
  /** Öffnet ein Menü von iOS, `value` ist, was gerade gilt. */ | { kind: "menu"; id: string; label: string; value?: string; detail?: string; items: SystemMenuItem[]; disabled?: true };
export interface PanelSection { id: string; title?: string; note?: string; count?: string; /** Lässt sich auf- und zuklappen: Kennung des Knopfs dafür. */ fold?: string; open?: boolean; /** Ein Formular, das hier aufging: iOS holt es ins Bild (F129). */ form?: true; items: PanelItem[] }
export interface PanelView {
  /** Es wird noch geladen. */ loading?: true; /** Knopf eine Seite zurück, innerhalb des Blatts. */ back?: string; title?: string; detail?: string; tabs?: { id: string; choices: NativeChoice[]; /** Es darf keiner gelten, und ein zweiter Tipp auf den offenen schließt ihn (die Tage der Agenda). */ free?: true }; search?: { id: string; placeholder: string; value: string }; /** Was die Ansicht ändert (Filter, Sortierung), im Menü neben dem Titel. */ tools?: PanelItem[];
  sections: PanelSection[]; empty?: { title: string; text: string; symbol?: string; button?: string; press?: string; /** Der zweite Weg, wenn es einen gibt. */ other?: string; pressOther?: string };
}

const SKIP = "[hidden], [aria-hidden=true], template, script, style, kbd, .keycaps, .based-button-keys, [role=tooltip], [popover]:not(:popover-open), .topbar, .area-keys, .based-hints, .agents-back, .settings-back, .settings-leave, .inbox-back, [data-native-back], [data-native-page], .astryx-tab-scroll-button, .sr-only, [data-native-skip]";
const UNREADABLE = "canvas, iframe, video, audio, .xterm, [data-native-web]";
const CONTROL = "button, a[href], input, select, textarea, [role=button], [role=switch], [role=radiogroup], [role=tablist], [role=combobox], [role=checkbox]";
const HEADING = ".settings-subhead, h1, h2, h3, h4, legend, .t-section, .t-label, .panel-box > strong, .settings-nav-head, .conn-title, section > .t-meta:first-child, .drive-sources-head, .dbui-menu-heading";
const ROW = "li, tr, .based-row, .based-choice, .settings-row, .backlink-with-action, .backlink, .tree-row, [role=option], [role=row], .squad-node, .seat-card, article[data-testid=page-comment]";
/** Antwort eines Agenten mit mehr als einem schlichten Absatz (components/AgentText.tsx). */
const FORMED = ".agent-text :is(strong, em, code, a[href], button, li, blockquote, h1, h2, h3, h4, h5, h6, p ~ p)";
/** Leiste über einer Liste: Reiter, Suche und was die Ansicht ändert. */
const BAR = ".conn-bar, .drive-bar, .calls-bar, .cust-bar, .trash-bar, .panel-tools, .portfolio-tools";

const ids = new WeakMap<Element, string>();
let count = 0;
export const idOf = (el: Element) => { let id = ids.get(el); if (!id) ids.set(el, id = "m" + ++count); return id; };
const drawn = (el: Element) => el.getClientRects().length > 0;
const off = (el: Element) => (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true";
const locked = (o: HTMLOptionElement) => o.disabled || o.parentElement instanceof HTMLOptGroupElement && o.parentElement.disabled;
const chosen = (x: Element) => x.getAttribute("aria-checked") === "true" || x.getAttribute("aria-selected") === "true";
/** Was `readMirror` gerade auslässt, weil es für sich gezeigt wird: auch dann, wenn es in einer Zeile liegt (Astra Pro F019, F027). */
let aside = "";
const skip = () => (aside ? SKIP + ", " + aside : SKIP);
const skipped = (el: Element) => el.matches(skip()) || !drawn(el) && getComputedStyle(el).display !== "contents";
/** Ein Punkt am Rand trennte am Desktop vom Nachbarn; allein in einer Zeile trennt er nichts. */
const tidy = (text: string) => text.replace(/\s+/g, " ").replace(/^ ?· | · ?$/g, "").trim();

/** Was in einem Feld steht oder zur Wahl steht, sagt das Feld selbst: Es gehört in keinen Satz daneben. */
const FIELD = "select, textarea, input";
/** Text eines Elements ohne das, was nur am Desktop zählt (Tasten) oder nicht vorgelesen wird, und ohne `leave`. */
function wordsOf(el: Element, leave = FIELD): string {
  let out = "";
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) out += node.nodeValue ?? "";
    else if (node instanceof Element && !node.matches(skip()) && !node.matches(leave)) out += node.tagName === "BR" ? "\n" : wordsOf(node, leave);
  }
  return out;
}
/** Name eines Felds. „Required“ dahinter sagt in iOS der Knopf oben: Er geht erst, wenn alles Nötige dasteht. */
function labelWords(el: Element): string {
  const mark = [...el.children].find((x) => x.firstElementChild?.matches("[aria-hidden=true]") && /^\s*∙/.test(x.textContent ?? ""));
  // Um ein Feld gelegt, umfasst sie auch den Knopf daneben („Integration token“, nicht „Integration token Check“).
  const said = wordsOf(el, CONTROL);
  return tidy(mark ? said.slice(0, -wordsOf(mark, CONTROL).length) : said);
}
const inline = (el: Element) => /^(inline|contents)$/.test(getComputedStyle(el).display);
/** Die Texte eines Elements, so getrennt, wie sie gezeichnet stehen: was in einer Zeile fließt, bleibt ein Stück. */
function textsOf(el: Element, except: ReadonlySet<Element> = new Set()): string[] {
  if (except.has(el) || skipped(el)) return [];
  const kids = [...el.children].filter((x) => !x.matches(skip()));
  const flows = !/flex|grid|table-row/.test(getComputedStyle(el).display) && kids.every((x) => inline(x) && !except.has(x));
  if (flows || !kids.length) { const text = tidy(wordsOf(el)); return text ? [text] : []; }
  const own = tidy([...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.nodeValue).join(" "));
  return [...(own ? [own] : []), ...kids.flatMap((x) => textsOf(x, except))];
}
const KEYS = "kbd, .keycaps, .based-button-keys";
/** Was sonst nur vorgelesen wird. Eine Taste ist kein Name: Am iPhone gibt es sie nicht. */
function hiddenWords(el: Element): string {
  if (!el.querySelector(KEYS)) return tidy(el.textContent ?? "");
  const copy = el.cloneNode(true) as Element;
  for (const x of copy.querySelectorAll(KEYS)) x.remove();
  return tidy(copy.textContent ?? "");
}
/** Der Name samt Zwischenraum, wo Teile nebeneinander oder untereinander stehen: „#131 Export button“, nicht „#131Export button“. */
function spaced(el: Element): string {
  const kids = [...el.children].filter((x) => !x.matches(skip()) && !x.matches(FIELD));
  if (!kids.length) return wordsOf(el);
  const apart = /flex|grid|table-row/.test(getComputedStyle(el).display);
  let out = "";
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) out += node.nodeValue ?? "";
    else if (node instanceof Element && node.tagName === "BR") out += "\n";
    else if (node instanceof Element && kids.includes(node)) out += apart || !inline(node) ? ` ${spaced(node)} ` : spaced(node);
  }
  return out;
}
export const nameOf = (el: Element) => tidy(spaced(el)).replace(/ (?=[,;:)])/g, "") || el.getAttribute("aria-label") || hiddenWords(el) || el.getAttribute("title") || "";
/** Angaben mit „·“ dazwischen. Nach einem ganzen Satz steht keiner: Dort begann sonst eine Zeile mit dem Punkt. */
const joined = (texts: string[]) => texts.reduce((all, x) => all + (/[.!?…]$/.test(all) ? " " : " · ") + x);
/** Der volle Name, wo der kurze allein nichts sagt („Connect“ in einer Liste von Diensten). */
const fullName = (el: Element) => el.getAttribute("aria-label") || nameOf(el);

function leadOf(el: Element): NativeLead | undefined {
  const at = [...el.querySelectorAll("svg, img")].find((x) => !x.closest("[data-native-skip]"));
  if (!at) return undefined;
  if (at.hasAttribute("data-part")) return { part: Number(at.getAttribute("data-part")) };
  if (at.classList.contains("status-circle")) return { state: (at.getAttribute("data-state") ?? "open") as CircleState };
  // Logo eines Anbieters (connections/ConnectionIcon.tsx): dasselbe in LogoPaths.swift.
  const logo = (at as SVGElement).dataset["logo"];
  if (logo) return { symbol: "logo." + logo };
  const symbol = systemSymbol((at as SVGElement).dataset["icon"], "");
  // Einstellungen: jede Gruppe hat ihre Farbe (`data-native-tone`).
  const tone = PAGE_TONES.find((x) => x === at.closest<HTMLElement>("[data-native-tone]")?.dataset["nativeTone"]);
  return symbol ? { symbol, ...(tone ? { tone } : {}) } : undefined;
}
/** „12 Dec 0, 13 Dec 4“ → Balken. So beschreiben die Diagramme sich im Web für Screenreader. */
function chartOf(text: string) {
  const cut = text.indexOf(": "), points = text.slice(cut + 2).split(", ").map((x) => /^(.+) (\d+(?:\.\d+)?)$/.exec(x));
  return cut > 0 && points.length > 2 && points.every(Boolean) ? { label: text.slice(0, cut), points: points.map((x) => ({ label: x![1]!, value: Number(x![2]) })) } : undefined;
}
const symbolOf = (el: Element) => { const icon = el.querySelector<SVGElement>("svg[data-icon]")?.dataset["icon"]; return systemSymbol(icon, nameOf(el)); };
/** Führt ein Tipp auf das Element selbst irgendwohin? */
const taps = (el: Element) => el.matches("button, a[href], [role=button], [role=option], [data-tap]");

/** Am Rechner sagen es Platz und Zusammenhang, in einer Zeile braucht es das Wort dazu. */
const NAMED: Record<string, string> = { "Property": "Filter by", "Operator": "Condition", "Sort property": "Sort by", "Direction": "Order", "Options": "Any of" };

/** Kennung → Element, für den Tipp danach. */
export type Pressed = Map<string, HTMLElement>;
/** Unter dieser Kennung liegt das Feld, das als Suche der Fläche gezeigt wird. */
const SEARCH = "search";

/** Ein Eintrag aus dem Menü einer Zeile: Knopf, Platz und Name. Der Name entscheidet, wenn sich das Menü bis zum Tipp ändert. */
const entryID = (key: string, index: number, label: string) => `${key}#${index}#${label}`;

/** „Actions for Old plans“ steht im Menü der Zeile „Old plans“: Dort genügt „Actions“. */
export const without = (label: string, name: string) => {
  const cut = label.replace(": " + name, "");
  if (!name || !cut.endsWith(" " + name)) return cut;
  // „Move to Trash“ in einer Zeile „Trash“ meint den Ort, nicht die Zeile.
  const rest = cut.slice(0, -name.length - 1);
  return / to$/.test(rest) ? cut : rest.replace(/ (for|from|of|in)$/, "") || cut;
};

/** Liest eine Fläche. `undefined`: Sie lässt sich nicht als Liste sagen. `apart`: was darin für sich gezeigt wird. */
export function readMirror(root: Element, pressed: Pressed, apart = ""): PanelView | undefined {
  aside = apart;
  try { return read(root, pressed); } finally { aside = ""; }
}
/** Nur zu lesen: Kein Tipp braucht die Kennung, sie darf also einen Zusatz tragen. */
const still = (x: PanelItem) => x.kind === "words" || x.kind === "blocks" || x.kind === "chart" || x.kind === "info" && !x.link || x.kind === "row" && !x.tap;

function read(root: Element, pressed: Pressed): PanelView | undefined {
  pressed.clear();
  if ([...root.querySelectorAll(UNREADABLE)].some((x) => drawn(x) && !x.closest("[hidden]") && !(aside && x.closest(aside)))) return undefined;
  const view: PanelView = { sections: [] };
  let section: PanelSection | undefined;
  const id = (el: Element) => { const key = idOf(el); pressed.set(key, el as HTMLElement); return key; };
  const open = (el: Element, title?: string): PanelSection => { const made: PanelSection = { id: idOf(el), ...(title ? { title } : {}), items: [] }; view.sections.push(made); section = made; return made; };
  // Zwei Sätze aus einer Zeile hatten dieselbe Kennung, und SwiftUI zeigte den ersten zweimal (Astra, 26.12.2026, F005).
  const used = new Set<string>();
  const put = (item: PanelItem | undefined, el: Element) => {
    if (!item) return;
    if (used.has(item.id)) {
      // Dasselbe Bedienelement noch einmal wäre in iOS die erste Zeile doppelt.
      if (!still(item)) return;
      const key = item.id;
      for (let n = 2; used.has(item.id); n++) item.id = `${key}/${n}`;
      if (item.kind === "row") item.row = { ...item.row, id: item.id };
    }
    used.add(item.id);
    (section ?? open(el)).items.push(item);
  };
  const words = (text: string, el: Element) => {
    const last = section?.items.at(-1);
    // Die Beschriftung eines Schalters steht schon bei ihm.
    // Zwei gleiche Absätze stehen auch im Web zweimal da (Protokoll).
    if (!text || last && last.kind !== "words" && "label" in last && (last.label === text || "detail" in last && last.detail === text)) return;
    const quiet = !!el.closest(".t-desc, .t-meta, .dbui-hint, [data-color=secondary]");
    // Ein Satz gleich unter der Überschrift gehört zu ihr.
    if (section && !section.items.length && quiet && !section.note && section.title) { section.note = text; return; }
    if (!section && !view.sections.length && quiet && !view.detail) { view.detail = text; return; }
    // Name und darunter, was dazu zu sagen ist: eine Zeile.
    if (quiet && last?.kind === "row" && last.row.id === last.id && last.bold && !last.row.detail) { last.row.detail = text; return; }
    if (!quiet && text.length < 60 && Number(getComputedStyle(el).fontWeight) >= 600) { const key = idOf(el); put({ kind: "row", id: key, label: text, bold: true, row: { id: key, title: text } }, el); return; }
    put({ kind: "words", id: idOf(el), label: text, ...(el.closest("[role=alert]") || el.matches(".routine-error") ? { tone: "danger" as const } : quiet ? { tone: "quiet" as const } : {}) }, el);
  };

  /** Was gesperrt ist, steht nicht zur Wahl; gilt es gerade, bleibt es als Stand stehen. */
  const options = (el: HTMLSelectElement) => [...el.options].filter((o) => o.selected || !locked(o));
  const choices = (el: Element): NativeChoice[] => [...el.querySelectorAll<HTMLElement>("[role=radio], [role=tab]")].filter((x) => (drawn(x) || x.matches("[role=tab]")) && (!off(x) || off(el) || chosen(x))).map((x) => ({
    id: id(x), label: tidy(wordsOf(x.querySelector("strong") ?? x)) || x.getAttribute("aria-label") || "", ...(chosen(x) ? { on: true } : {}) }));
  const oneOf = (el: Element, label: string, said?: string): PanelItem => {
    // Was zu einer Antwort unter ihrem Namen steht, gilt für die gewählte.
    const under = el.querySelector("[role=radio][aria-checked=true] strong ~ *"), detail = said ?? (under ? tidy(wordsOf(under)) : undefined);
    const all = choices(el), value = all.find((x) => x.on)?.id ?? "";
    // Nebeneinander steht nur, was ohne Kürzung in eine Zeile passt.
    const side = !detail && all.length <= 4 && all.reduce((n, x) => n + x.label.length + 3, 0) <= 36 && !label;
    return { kind: side ? "segments" : "pick", id: id(el), label: label || el.getAttribute("aria-label") || tidy(el.ownerDocument.getElementById(el.getAttribute("aria-labelledby") ?? "")?.textContent ?? ""), ...(detail ? { detail } : {}), value, choices: all.map(({ on: _, ...x }) => x) };
  };
  const labelOf = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) => tidy([...el.labels ?? []].map(labelWords).join(" ")) || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "";
  // Steht der Name über dem Feld, steht er nicht noch einmal darin (Astra F155).
  const named = (el: HTMLInputElement | HTMLTextAreaElement, label: string) => (label && el.placeholder !== label ? { named: true as const, placeholder: el.placeholder } : { placeholder: el.placeholder || label });
  const hintOf = (el: Element) => tidy((el.getAttribute("aria-describedby") ?? "").split(" ").map((x) => x && el.ownerDocument.getElementById(x)).filter((x): x is HTMLElement => !!x && !x.matches("[role=tooltip]")).map((x) => wordsOf(x)).filter((x) => !/^\s*\d+\s*\/\s*[\d.,]+\s*$/.test(x)).join(" "));
  const field = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, given = "", under?: string): PanelItem | undefined => {
    const label = given || labelOf(el), hint = under || hintOf(el), base = { id: id(el), label, ...(hint ? { detail: hint } : {}), ...(off(el) ? { disabled: true as const } : {}) };
    if (el instanceof HTMLSelectElement && el.multiple) return { ...base, kind: "chips", choices: options(el).map((o) => ({ id: o.value, label: o.label, ...(o.selected ? { on: true } : {}) })) };
    if (el instanceof HTMLSelectElement) return { ...base, kind: "pick", value: el.value, choices: options(el).map((o) => ({ id: o.value, label: o.label, ...(locked(o) ? { disabled: true as const } : {}) })) };
    // Nur zu lesen, aber zu markieren und zu kopieren: kein Feld, in das man vergeblich tippt.
    if (el.readOnly && (el instanceof HTMLTextAreaElement || !/^(checkbox|date|datetime-local|file|password)$/.test(el.type))) return { ...base, kind: "info", value: el.value };
    if (el instanceof HTMLTextAreaElement) return { ...base, kind: "text", long: true, ...named(el, label), value: el.value };
    if (el.type === "file") return undefined;
    if (el.type === "checkbox") return { ...base, kind: "toggle", on: el.checked };
    // Die Felder von @based/ui sind Textfelder mit Kalender (data-field). In iOS sind es die Räder des Systems, nicht „YYYY-MM-DD“ zum Tippen.
    if (el.type === "time" || el.dataset["field"] === "time") return { ...base, kind: "time", value: el.value, ...(el.type === "time" && !el.required ? { none: "No time" } : {}) };
    if (el.dataset["field"] === "date") return { ...base, kind: "date", value: el.value };
    if (el.type === "date" || el.type === "datetime-local") { const [day = "", time] = el.value.split("T"); return { ...base, ...(el.readOnly ? { disabled: true as const } : {}), kind: "date", value: day, ...(el.type === "date" ? {} : { time: time ?? "09:00" }), ...(el.min ? { min: el.min.split("T")[0]! } : {}), ...(el.required ? {} : { none: "No date" }) }; }
    const keys = el.type === "password" ? "secret" as const : el.type === "url" || el.inputMode === "url" ? "url" as const : el.type === "email" ? "email" as const : el.type === "number" || /numeric|decimal/.test(el.inputMode) ? "number" as const : undefined;
    return { ...base, kind: "text", ...named(el, label), /* Ein Passwort geht nur in eine Richtung: von der Hand ins Formular. */ value: keys === "secret" ? "" : el.value, /* Dass etwas dasteht, darf er wissen: Nach „Keep editing“ sähe das Feld sonst leer aus. */ ...(keys === "secret" && el.value ? { filled: true as const } : {}), ...(keys ? { keys } : {}), ...(el.matches("[data-autofocus], .based-inline-name input") || starts(el) ? { focus: true as const } : {}) };
  };
  /** Das erste Textfeld eines Formulars, das in der Fläche aufging. Ein Formular als eigenes Blatt regelt das selbst. */
  const starts = (el: Element) => { const form = el.closest(".based-form"); return !!form && form !== root && root.contains(form) && !off(el) && [...form.querySelectorAll("input:not([type=checkbox], [type=radio], [type=file], [type=search]), textarea")].find(drawn) === el; };
  const button = (el: HTMLElement): PanelItem => {
    const label = nameOf(el), symbol = el.querySelector("svg") ? symbolOf(el) : undefined, dim = off(el) ? { disabled: true as const } : {};
    if (el.getAttribute("role") === "switch") return { kind: "toggle", id: id(el), label: fullName(el), on: el.getAttribute("aria-checked") === "true", ...dim };
    if (el.getAttribute("role") === "checkbox" || el.hasAttribute("aria-pressed")) return { kind: "toggle", id: id(el), label, on: (el.getAttribute("aria-checked") ?? el.getAttribute("aria-pressed")) === "true", ...dim };
    // Wahl mit eigener Liste (Modell): Sie öffnet ihr Blatt, davor steht, was gilt.
    if (el.matches(".based-quick-trigger")) return { kind: "info", id: id(el), label: (el.getAttribute("aria-label") ?? label).split(": ")[0]!, value: label, link: true, more: true, ...dim };
    if (/^(menu|listbox|true)$/.test(el.getAttribute("aria-haspopup") ?? "") || el.getAttribute("role") === "combobox") {
      // „Sort: Name“ sagt zweierlei: was gewählt wird und was gilt.
      const cut = label.indexOf(": "), own = el.getAttribute("role") === "combobox" ? tidy([...(el as HTMLInputElement).labels ?? []].map(labelWords).join(" ")) || el.getAttribute("aria-label") || "" : "";
      const entries = systemMenuOf(el);
      // Öffnet der Knopf kein Menü, sondern ein Blatt, bleibt er ein Knopf mit seinem Stand.
      const said = own && own !== label ? { label: own, value: label } : cut > 0 ? { label: label.slice(0, cut), value: label.slice(cut + 2) } : { label };
      return entries ? { kind: "menu", id: id(el), ...said, items: systemItems(entries), ...dim } : { kind: "info", id: id(el), ...said, link: true, more: true, ...dim };
    }
    const variant = el.matches(".dbui-btn.danger, .dbui-icon-btn:has([data-icon=db-trash])") ? "danger" : el.dataset["variant"];
    return { kind: "button", id: id(el), label, ...(symbol ? { symbol } : {}), ...(variant === "primary" ? { role: "primary" as const } : variant === "danger" || variant === "destructive" ? { role: "danger" as const } : {}), ...dim };
  };
  const control = (el: Element, named = "", under?: string): PanelItem | undefined => {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return el.getAttribute("role") === "combobox" && el instanceof HTMLInputElement && el.readOnly ? button(el) : field(el, named, under);
    if (el.matches("[role=radiogroup], [role=tablist]")) return oneOf(el, named, under);
    const made = button(el as HTMLElement);
    return named && made.kind === "toggle" ? { ...made, label: named, ...(under ? { detail: under } : {}) } : named && made.kind === "menu" ? { ...made, label: named, value: made.value ?? made.label, ...(under ? { detail: under } : {}) }
      : named && made.kind === "info" ? { ...made, label: named, value: made.value ?? made.label } : made;
  };
  /** Die äußersten Bedienelemente: der Knopf, nicht das Feld in ihm. */
  const controls = (el: Element) => [...el.querySelectorAll(CONTROL)].filter((x) => drawn(x) && !x.closest(skip()) && !(x.parentElement?.closest(CONTROL) && el.contains(x.parentElement.closest(CONTROL)) && x.parentElement.closest(CONTROL) !== el) && !(x.closest(".astryx-field") && /^Clear /.test(x.getAttribute("aria-label") ?? "")));

  /** Was sich mit einer Zeile außer dem Öffnen tun lässt. */
  const actionsOf = (others: Element[], name: string, opens: boolean) => others.filter((x) => nameOf(x) && !off(x)).flatMap((x): NativeAction[] => {
    const key = id(x), entries = x.hasAttribute("aria-haspopup") ? systemMenuOf(x) : undefined, symbol = symbolOf(x);
    // „More“ in einer Zeile: Seine Einträge stehen gleich in ihrem Menü.
    if (entries) return systemItems(entries).flatMap((m, i) => m.label && !m.disabled ? [{ id: entryID(key, i, m.label), label: m.label, ...(m.symbol ? { symbol: m.symbol } : {}), ...(m.danger ? { danger: true as const } : {}) }] : []);
    return [{ id: key, label: without(nameOf(x), name), ...(symbol ? { symbol } : {}), ...(/danger|destructive/.test((x as HTMLElement).dataset["variant"] ?? "") ? { danger: true as const } : {}), ...(opens && /^(dismiss|delete|remove(?! star)|archive)/i.test(nameOf(x)) ? { edge: "trailing" as const } : {}) }];
  });

  /** Eine Zeile. `false`: Darin steht mehr als eine Zeile, dann wird sie wie eine Fläche gelesen. */
  const line = (el: Element): boolean => {
    const inside = controls(el), inputs = inside.filter((x) => x.matches("input:not([type=file]), select, textarea, [role=radiogroup], [role=tablist], [role=switch]" + (el.matches(".settings-row") ? ", [aria-haspopup=menu], [role=combobox], .based-quick-trigger" : "")));
    if (inputs.length && !(el.matches(".settings-row") && inside.length > 1 && !el.querySelector("textarea"))) {
      if (inside.length > 1 || el.querySelector("textarea")) return false;
      const [label = "", ...rest] = textsOf(el, new Set(inside));
      const item = control(inputs[0]!, label || undefined, rest.join(" ") || undefined);
      put(item, el);
      return true;
    }
    if (el.querySelector("pre, table, .bx2-editor, [role=img]:not(span)")) return false;
    // Eine formatierte Antwort passt nicht unter einen Namen: Sie steht darunter als eigener Text.
    if ([...el.querySelectorAll(FORMED)].some(drawn)) return false;
    // Mehrere Wege in einer Einstellung stehen einzeln darunter, jeder mit seinem Namen.
    if (el.matches(".settings-row") && inside.length > 1) {
      // Der Name eines Feldes steht am Feld selbst, nicht noch einmal in der Erklärung darüber.
      const named = inside.flatMap((x) => [...((x as HTMLInputElement).labels ?? [])]);
      const [label = "", ...rest] = textsOf(el, new Set([...inside, ...named])), key = idOf(el);
      if (label) put({ kind: "row", id: key, label, bold: true, row: { id: key, title: label, ...(rest.length ? { detail: rest.join(" ") } : {}) } }, el);
      for (const x of inside) put(control(x), x);
      return true;
    }
    const nested = [...el.querySelectorAll(ROW)].filter((x) => x !== el && drawn(x) && !x.closest(skip()));
    if (nested.length > 1 || nested.length === 1 && !el.matches("li")) return false;
    if (nested.length === 1) return line(nested[0]!);
    const title = el.querySelector(".based-row-title, .based-choice-title, .backlink-title, strong");
    // Ein Knopf, der alles sagt, was hier steht, ist die Zeile selbst.
    const whole = inside.length === 1 && !title && !textsOf(el, new Set(inside)).length ? inside[0] : undefined;
    const main = taps(el) ? el : whole ?? inside.find((x) => title ? x.contains(title) : x === inside[0] && (nameOf(x).length > 0 && (textsOf(el)[0]?.startsWith(nameOf(x).slice(0, 12)) || el.matches(".settings-links > li"))));
    if (whole && main === whole && /^(primary|secondary)$/.test((whole as HTMLElement).dataset["variant"] ?? "")) return false;
    const others = inside.filter((x) => x !== main && !main?.contains(x) || (main === el && x !== el));
    const apart = new Set<Element>(others), end = el.querySelector(".based-row-meta, .based-choice-count, .connected-label, .settings-links .astryx-text[data-type=body], .foryou-side .t-meta, time");
    if (end) apart.add(end);
    const texts = textsOf(el, apart).map((x) => x.replace(/^[·\s]+|[·\s]+$/g, "")).filter(Boolean), time = !title && /^\d{1,2}:\d{2}$/.test(texts[0] ?? "") && texts.length > 1 ? texts.shift() : undefined;
    const name = title ? tidy(wordsOf(title)) : texts[0] ?? el.getAttribute("aria-label") ?? "";
    const rest = texts.filter((x) => x !== name), known = leadOf(el.querySelector(".based-row-icon, .based-choice-dot, [data-logo], [data-icon], .status-circle")?.parentElement ?? el);
    // Ein Logo oder Bild, das iOS nicht kennt: Dort steht der Anfangsbuchstabe.
    const lead = el.matches("article") ? { letter: (name[0] ?? "?").toUpperCase() } : known ?? (name && el.querySelector(".based-row-icon svg, .based-row-icon img, .conn-logo, .avatar, [class*=avatar]") ? { letter: name[0]!.toUpperCase() } : undefined);
    const actions = actionsOf(others, name, !!main);
    if (!name && !actions.length) return true;
    if (el.matches(".settings-row")) {
      // Ein Satz ist kein Wert: Er steht unter dem Namen.
      if (!inside.length && rest.length === 1 && rest[0]!.length > 32) { put({ kind: "row", id: idOf(el), label: name, row: { id: idOf(el), title: name, detail: rest[0]! } }, el); return true; }
      if (!inside.length) { put({ kind: "info", id: idOf(el), label: name, ...(rest.length > 1 ? { detail: rest.slice(0, -1).join(" ") } : {}), ...(rest.length ? { value: rest.at(-1)! } : {}) }, el); return true; }
    }
    const tone = el.querySelector(".based-row-meta[data-tone=danger]") ? { tone: "danger" as const } : {}, ended = end ? tidy(wordsOf(end)) : time, /* Nur eine Antwort trägt ein Häkchen; worauf am Rechner gerade die Ansicht daneben steht (aria-current), ist keine. */ selected = [el, main].some((x) => x?.getAttribute("aria-checked") === "true");
    const key = main ? id(main) : idOf(el);
    put({ kind: "row", id: key, label: name, ...(main ? { tap: true as const } : {}), ...(selected ? { on: true } : {}),
      row: { id: key, title: name, ...(rest.length ? { detail: joined(rest) } : {}), ...(ended ? { end: ended, ...tone } : {}), ...(lead ? { lead } : {}), ...(el.matches("[data-unread]") ? { unread: true } : {}), ...(actions.length ? { actions } : {}) } }, el);
    return true;
  };

  /** Ein Projekt ist eine eigene Karte: oben Name, Ziel und wie weit es ist, darunter, was als Nächstes kommt. */
  const project = (el: Element) => {
    const head = el.querySelector<HTMLElement>(".portfolio-name button")!, next = el.querySelector<HTMLElement>(".portfolio-next button"), more = el.querySelector<HTMLElement>("[aria-haspopup]");
    const said = (at: string) => { const x = el.querySelector(at); return x ? tidy(wordsOf(x)) : ""; };
    const title = nameOf(head), goal = said(".portfolio-goal"), how = said(".portfolio-progress > .t-ui"), key = id(head), lead = leadOf(head), waits = el.hasAttribute("data-waiting");
    // Was unten beim nächsten Schritt steht, sagt die Karte oben nicht noch einmal.
    const step = said(".portfolio-sub"), stand = waits ? "Needs you" : how === "No tasks" || step.split(" · ").includes(how) ? "" : how, under = [...step.split(" · ").filter((x) => x !== stand), said(".portfolio-people")].filter(Boolean).join(" · ");
    const entries = more && systemMenuOf(more), first = more && entries ? systemItems(entries).flatMap((m, i) => m.label && m.label !== "Open" && !m.disabled ? [{ id: entryID(id(more), i, m.label), label: m.label }] : []) : [];
    open(el);
    put({ kind: "row", id: key, label: title, tap: true, row: { id: key, title, ...(goal ? { detail: goal } : {}), ...(stand ? { end: stand, ...(waits ? { tone: "needs" as const } : {}) } : {}), ...(lead ? { lead } : {}), strong: true, ...(first.length ? { actions: first } : {}) } }, head);
    if (next) { const to = id(next), sign: NativeLead | undefined = waits ? { state: "needs" } : /^Stopped\b/.test(step) ? { state: "failed" } : /^Running\b/.test(step) ? { state: "running" } : leadOf(next); put({ kind: "row", id: to, label: nameOf(next), tap: true, row: { id: to, title: nameOf(next), ...(under ? { detail: under } : {}), ...(sign ? { lead: sign } : {}) } }, next); }
    section = undefined;
  };

  /** Name und Wert einer Eigenschaft stehen in einer Zeile; wo ein Tipp den Wert ändert, sagt es der Pfeil. */
  const property = (el: Element) => {
    const label = tidy(wordsOf(el.querySelector(".based-property-label")!)), at = el.querySelector(".based-property-value")!, [first, ...more] = controls(at);
    if (!first) { put({ kind: "info", id: idOf(el), label, value: textsOf(at).join(" ") }, el); return; }
    put(first.matches(".based-editable") ? { kind: "info", id: id(first), label, value: nameOf(first), link: true } : control(first, first instanceof HTMLInputElement && labelOf(first).toLowerCase().includes(label.toLowerCase()) ? labelOf(first) : label), first);
    for (const x of more) put(control(x), x);
  };

  /**
   * Was ein Agent schrieb (components/AgentText.tsx), ist ein Text: Fettes und Links stehen mitten im Satz und sind keine
   * eigenen Zeilen (Astra F164). Wohin ein Link führt, steht darunter als Weg.
   */
  const answer = (el: Element) => {
    const blocks: NativeBlock[] = [], LIST = "ul, ol";
    const said = (x: Element, leave = ""): string => [...x.childNodes].map((n) => {
      if (n.nodeType === Node.TEXT_NODE) return n.nodeValue ?? "";
      if (!(n instanceof Element) || n.matches(skip()) || leave && n.matches(leave)) return "";
      if (n.tagName === "BR") return "\n";
      const inner = said(n, leave), mark = n.matches("strong, b") ? "**" : n.matches("code") ? "`" : "";
      return mark && inner.trim() ? mark + inner.trim() + mark : inner;
    }).join("");
    const add = (kind: "text" | "quote", x: Element) => { const text = tidy(said(x)); if (text) blocks.push({ kind, text }); };
    const list = (x: Element, depth: number) => [...x.children].filter((li) => li.matches("li")).forEach((li, i) => {
      const text = tidy(said(li, LIST));
      if (text) blocks.push({ kind: "item", text, mark: x.matches("ol") ? `${((x as HTMLOListElement).start || 1) + i}.` : "•", depth });
      for (const inner of li.querySelectorAll(LIST)) if (inner.parentElement?.closest("li") === li) list(inner, depth + 1);
    });
    const read = (x: Element) => {
      if (skipped(x)) return;
      const level = /^H([1-6])$/.exec(x.tagName)?.[1];
      if (level) { const text = tidy(said(x)); if (text) blocks.push({ kind: "heading", text, level: Number(level) }); }
      else if (x.matches("pre")) blocks.push({ kind: "code", text: x.textContent ?? "" });
      else if (x.matches("blockquote")) add("quote", x);
      else if (x.matches(LIST)) list(x, 0);
      else if (x.matches("table")) for (const row of x.querySelectorAll("tr")) blocks.push({ kind: "row", cells: [...row.children].map((c) => tidy(said(c))), ...(row.closest("thead") ? { head: true as const } : {}) });
      else if (x.matches("p") || !x.children.length || [...x.children].every(inline)) add("text", x);
      else for (const c of x.children) read(c);
    };
    read(el);
    if (blocks.length) put({ kind: "blocks", id: idOf(el), label: "", blocks }, el);
    for (const x of controls(el)) if (x.matches("a[href], [role=link]") || taps(x)) put(control(x), x);
  };

  const editor = (el: Element) => {
    const blocks: NativeBlock[] = [...el.querySelectorAll<HTMLElement>("[data-editable-id]")].filter(drawn).map((x): NativeBlock => {
      const kind = /bx2-t-(\w+)/.exec(x.className)?.[1] ?? "text", whole = x.textContent ?? "", text = whole.trim(), depth = Number(x.closest<HTMLElement>("[data-depth]")?.dataset["depth"] ?? 0);
      const level = /^heading(\d)/.exec(kind)?.[1], mark = tidy(x.parentElement?.querySelector(".bx2-marker")?.textContent ?? "");
      return level ? { kind: "heading", text, level: Number(level) } : kind === "code" ? { kind: "code", text: whole } : kind === "quote" ? { kind: "quote", text } : mark ? { kind: "item", text, mark, depth } : { kind: "text", text };
    }).filter((b) => "text" in b && b.text.trim());
    if (blocks.length) put({ kind: "blocks", id: idOf(el), label: "", blocks }, el);
  };

  /** Menüs und Einstellungen der Datenbanken (packages/database-ui): eigene Bausteine, dieselben Zeilen. */
  const database = (el: Element): boolean => {
    if (el.matches(".dbui-menu-item")) {
      const key = id(el), icon = el.querySelector<SVGElement>(":scope > .dbui-menu-icon svg")?.dataset["icon"], symbol = systemSymbol(icon, ""), hint = el.querySelector(".dbui-menu-hint");
      const label = tidy(wordsOf(el.querySelector(".dbui-menu-label") ?? el)), dim = off(el) ? { disabled: true as const } : {};
      if (icon === "db-chevronLeft") { view.back = key; view.title = label; return true; }
      put(el.hasAttribute("aria-haspopup") ? { kind: "info", id: key, label, link: true, more: true, ...(symbol ? { symbol } : {}), ...(hint ? { value: tidy(wordsOf(hint)) } : {}), ...dim }
        : { kind: "button", id: key, label, ...(symbol ? { symbol } : {}), ...(hint ? { detail: tidy(wordsOf(hint)) } : {}), ...(el.matches(".danger") ? { role: "danger" as const } : {}), ...(el.getAttribute("aria-checked") === "true" ? { on: true as const } : {}), ...dim }, el);
      return true;
    }
    if (el.matches(".dbui-menu-sep")) { section = undefined; return true; }
    if (el.matches(".dbui-field")) { const name = tidy(wordsOf(el.querySelector(".dbui-field-label") ?? el)); for (const x of controls(el)) put(control(x, name), x); return true; }
    if (el.matches(".dbui-toggle")) { for (const x of controls(el)) put(control(x), x); return true; }
    // Ein Feld der Ansicht: zu sehen oder nicht, und wohin es rückt.
    if (el.matches(".dbui-prop-line")) {
      const label = tidy(wordsOf(el.querySelector(".dbui-menu-label")!)), hint = el.querySelector(".dbui-hint"), all = controls(el), seen = all.find((x) => x.hasAttribute("aria-pressed"));
      if (!seen) { for (const x of all) put(control(x, x instanceof HTMLSelectElement ? label : ""), x); return true; }
      const key = id(seen), moves = all.filter((x) => x !== seen && !off(x)).map((x): NativeAction => { const symbol = symbolOf(x); return { id: id(x), label: fullName(x).replace(" " + label, ""), ...(symbol ? { symbol } : {}) }; });
      put({ kind: "toggle", id: key, label, on: seen.getAttribute("aria-pressed") === "true", ...(hint ? { detail: tidy(wordsOf(hint)) } : {}), ...(off(seen) ? { disabled: true as const } : {}), ...(moves.length ? { row: { id: key, title: label, actions: moves } } : {}) }, el);
      return true;
    }
    // Eine Bedingung ist ein Abschnitt: Feld, Vergleich, Wert. Davor steht, wie sie zur vorigen gehört.
    if (el.matches(".dbui-filter-line")) {
      const join = el.querySelector(":scope > .dbui-filter-join"), choose = join?.querySelector("select"), group = !!el.querySelector(":scope > .dbui-filter-group");
      const said = choose || !join ? "" : tidy(wordsOf(join)), title = group ? "Group" : said === "Where" ? "" : said;
      open(el, title ? title[0]!.toUpperCase() + title.slice(1) : undefined);
      if (choose) put(control(choose, "Combine with"), choose);
      for (const x of el.children) if (x !== join) walk(x);
      section = undefined;
      return true;
    }
    if (el.matches(".dbui-filter-row")) {
      const all = controls(el), last = all.filter((x) => x.matches(".dbui-icon-btn")), shown = new Set<Element>();
      if (el.matches("[data-testid=sort-rule]")) open(el);
      for (const x of all) if (!last.includes(x)) { if (!x.closest(".dbui-option-choices")) put(control(x, NAMED[x.getAttribute("aria-label") ?? ""]), x); else { const all = x.closest(".dbui-option-choices")!; if (!shown.has(all)) { shown.add(all); walk(all); } } }
      for (const x of last) if (!off(x)) put(control(x), x);
      return true;
    }
    if (el.matches(".dbui-option-choices")) {
      put({ kind: "chips", id: id(el), label: NAMED[el.getAttribute("aria-label") ?? ""] ?? "", choices: controls(el).map((x) => ({ id: id(x), label: nameOf(x), ...(x.getAttribute("aria-pressed") === "true" ? { on: true } : {}) })) }, el);
      return true;
    }
    if (el.matches(".dbui-row-actions, .dbui-popover > .dbui-btn")) section = undefined;
    return false;
  };

  const walk = (el: Element) => {
    if (skipped(el)) return;
    if (database(el)) return;
    if (el.matches(".bx2-editor")) { editor(el); return; }
    if (el !== root && el.matches(".based-form")) {
      const before = view.sections.length;
      section = undefined;
      for (const x of el.children) walk(x);
      if (view.sections[before]) view.sections[before].form = true;
      section = undefined;
      return;
    }
    if (el.matches(".based-empty, .astryx-empty-state")) {
      const [act, other] = el.querySelectorAll<HTMLElement>("button"), title = tidy(wordsOf(el.querySelector(".astryx-empty-state-title") ?? el)), text = tidy(wordsOf(el.querySelector(".astryx-empty-state-description") ?? el)), icon = systemSymbol(el.querySelector<SVGElement>("svg[data-icon]")?.dataset["icon"], "");
      view.empty = { title, text: text === title ? "" : text, ...(icon ? { symbol: icon } : {}), ...(act ? { button: nameOf(act), press: id(act) } : {}), ...(other ? { other: nameOf(other), pressOther: id(other) } : {}) };
      return;
    }
    if (el.matches(".portfolio-start")) {
      const [title = "", ...more] = textsOf(el, new Set(controls(el))), act = el.querySelector<HTMLElement>("button"), icon = el.querySelector<SVGElement>("svg[data-icon]")?.dataset["icon"], symbol = icon && systemSymbol(icon, "");
      view.empty = { title, text: more.join(" "), ...(symbol ? { symbol } : {}), ...(act ? { button: nameOf(act), press: id(act) } : {}) };
      return;
    }
    if (el.matches("h1") && !view.title) { view.title = tidy(wordsOf(el)); return; }
    if (el.matches(".home-group-label")) { const n = el.querySelector(".home-group-count"), made = open(el, textsOf(el, new Set(n ? [n] : [])).join(" ")); if (n) made.count = tidy(wordsOf(n)); return; }
    if (el.matches(".work-views > .t-meta")) return;
    if (el.matches(".based-group-head")) {
      const head = el.querySelector("button"), made = open(el, tidy([...(head ?? el).children].filter((x) => !x.matches(".t-meta, .based-group-arrow")).map((x) => wordsOf(x)).join(" "))), n = el.querySelector(".t-meta");
      if (n) made.count = tidy(wordsOf(n));
      if (head) { made.fold = id(head); made.open = head.getAttribute("aria-expanded") !== "false"; }
      return;
    }
    if (el.matches("[role=tablist]") && !view.tabs || el.matches(".settings-tabs, .conn-bar .based-switcher, .calls-bar .based-switcher, .cust-bar .based-switcher, .coding-tabs .based-switcher") && !view.tabs) { const at = el.matches("[role=tablist]") ? el : el.querySelector("[role=radiogroup]"); if (at) view.tabs = { id: id(at), choices: choices(at) }; return; }
    if (el instanceof HTMLInputElement && el.type === "search" && !view.search) { pressed.set(SEARCH, el); view.search = { id: id(el), placeholder: el.placeholder || labelOf(el), value: el.value }; return; }
    // Die nächsten sieben Tage stehen als Reiter da; der offene geht mit einem zweiten Tipp wieder zu.
    if (el.matches(".home-agenda-head")) { view.title = tidy(wordsOf(el.querySelector("h2")!)); return; }
    if (el.matches(".agenda-strip")) { view.tabs = { id: id(el), free: true, choices: controls(el).map((x) => { const li = x.closest("li")!, day = tidy(li.querySelector(".t-meta")?.textContent ?? ""); return { id: id(x), label: day === "Today" ? day : day + " " + nameOf(x), ...(li.hasAttribute("data-active") ? { on: true } : {}) }; }) }; return; }
    if (el.matches(".metrics, .team-tiles, dl")) {
      open(el);
      for (const x of el.children) { const [label = "", value = "", ...rest] = textsOf(x), text = [value, ...rest].join(" · "); if (label) put(text.length > 32 ? { kind: "row", id: idOf(x), label, row: { id: idOf(x), title: label, detail: text } } : { kind: "info", id: idOf(x), label, value: text }, x); }
      section = undefined;
      return;
    }
    if (el.matches(HEADING) && !controls(el).length) { const text = tidy(wordsOf(el)); if (text) open(el, text); return; }
    if (el.matches("table")) {
      const heads = [...el.querySelectorAll("thead th")].map((x) => tidy(wordsOf(x)));
      for (const row of el.querySelectorAll("tbody tr")) {
        if (skipped(row)) continue;
        const cells = [...row.children], inside = controls(row), first = tidy(wordsOf(cells[0] ?? row));
        // Ein Tipp öffnet nur, was den Namen der Zeile trägt. „Delete“ daneben ist eine Aktion mit eigenem Namen (Astra Pro P2-008).
        const main = taps(row) ? row : inside.find((x) => taps(x) && cells[0]?.contains(x) && nameOf(x) === first), others = inside.filter((x) => x !== main), typed = others.filter((x) => x.matches("input:not([type=checkbox]), select, textarea") || /* Ein Häkchen mit seinem Wort daneben, nicht das Häkchen, das die Zeile wählt. */ x instanceof HTMLInputElement && !nameOf(x) && !!labelOf(x));
        const said = (x: Element) => tidy(textsOf(x, new Set(others)).join(" ")), name = said(cells[0] ?? row) || first, key = main ? id(main) : idOf(row), actions = actionsOf(others.filter((x) => !typed.includes(x)), name, !!main);
        put({ kind: "row", id: key, label: name, ...(main ? { tap: true as const } : {}), row: { id: key, title: name, detail: cells.slice(1).map((x, i) => [heads[i + 1], skipped(x) ? "" : said(x)]).filter(([, value]) => value).map(([head, value]) => (head ? head + " " : "") + value).join(" · "), ...(actions.length ? { actions } : {}) } }, row);
        for (const x of typed) put(control(x), x);
      }
      return;
    }
    if (el.matches(BAR)) {
      const own = section, rows: PanelSection = { id: idOf(el), items: [] };
      section = rows;
      for (const x of el.children) walk(x);
      section = own;
      const tools = rows.items.filter((x) => x.kind === "menu" || x.kind === "pick" || x.kind === "segments" || x.kind === "toggle");
      if (tools.length) view.tools = [...view.tools ?? [], ...tools];
      if (tools.length < rows.items.length) view.sections.push({ ...rows, items: rows.items.filter((x) => !tools.includes(x)) });
      return;
    }
    if (el.matches(".portfolio-row")) { project(el); return; }
    if (el.matches(".based-property")) { property(el); return; }
    // Das Ziel steht unter dem Namen, zu ändern im Menü („Edit project…“).
    if (el.matches(".project-subtitle") && !view.detail && !el.querySelector("[data-empty], input")) { view.detail = tidy(wordsOf(el)); return; }
    if (el.matches(".project-page-body")) { open(el, "Notes"); for (const x of el.children) walk(x); section = undefined; return; }
    // Diktieren kann die Tastatur von iOS, erwähnen das Blatt „Ask Based“: Hier bleiben Feld und Senden.
    if (el.matches(".composer")) {
      const write = el.querySelector("textarea"), send = el.querySelector<HTMLElement>("button[type=submit]"), wrong = el.querySelector(".composer-error");
      open(el);
      if (write) { const item = field(write); if (item?.kind === "text") delete item.named; put(item, write); }
      if (send) put(button(send), send);
      if (wrong) words(tidy(wordsOf(wrong)), wrong);
      section = undefined;
      return;
    }
    if (el.matches(".agent-text")) { answer(el); return; }
    if (el.matches(ROW) && line(el)) return;
    if (el.matches(CONTROL)) { put(control(el), el); return; }
    if (el.matches("[role=img][aria-label]")) {
      // Der Punkt vor „Needs you“ heißt wie das Wort daneben.
      if (el.nextElementSibling && tidy(wordsOf(el.nextElementSibling)) === el.getAttribute("aria-label")) return;
      const chart = chartOf(el.getAttribute("aria-label")!);
      if (chart) { put({ kind: "chart", id: idOf(el), ...chart }, el); return; }
      put({ kind: "words", id: idOf(el), label: el.getAttribute("aria-label")!, tone: "quiet" }, el); return; }
    // Ein Bild hat keine Wörter: Der Code zum Scannen fehlte sonst, während der Satz darunter ihn verlangt (F039).
    const code = qrTextOf(el);
    if (code) { put({ kind: "qr", id: idOf(el), label: el.getAttribute("alt") || "QR code", value: code }, el); return; }
    // Umschließt sie ihr Feld, ist es das Feld (Import aus Notion: Ohne den Schlüssel ging dort nichts).
    if (el.matches("label, .astryx-field-label")) { for (const x of controls(el)) put(control(x), x); return; }
    if (el.matches("pre")) { put({ kind: "blocks", id: idOf(el), label: "", blocks: [{ kind: "code", text: el.textContent ?? "" }] }, el); return; }
    // Was ein Feld erklärt, steht schon bei ihm.
    if (el.matches(".astryx-field")) {
      const find = el.querySelector<HTMLInputElement>("input[type=search]");
      if (find && !view.search) { walk(find); return; }
      for (const x of controls(el)) put(control(x), x); const error = el.querySelector("[role=alert]"); if (error) words(tidy(wordsOf(error)), error); return; }
    if (el.matches(".astryx-switch-field, .astryx-checkbox-field, .based-check")) { for (const x of controls(el)) put(control(x), x); return; }
    if (!controls(el).length && ![...el.querySelectorAll("img")].some(qrTextOf) && !el.querySelector(ROW + ", " + HEADING + ", h1, table, .bx2-editor, .based-empty, pre, [role=img], .metrics, dl")) { for (const text of textsOf(el)) words(text, el); return; }
    if (el.matches("section, .astryx-card, form, fieldset, ul, ol, [role=listbox]") && section?.items.length && !el.closest("li")) section = undefined;
    const own = tidy([...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.nodeValue).join(" "));
    if (own) words(own, el);
    for (const x of el.children) walk(x);
  };
  walk(root);
  // Was auf den Menschen wartet, steht auch in einer langen Fläche oben.
  const ahead = new Set([...root.querySelectorAll("[data-native-first]")].flatMap((x) => [x, ...x.querySelectorAll("*")]).map(idOf));
  if (ahead.size) view.sections.sort((a, b) => Number(ahead.has(b.id)) - Number(ahead.has(a.id)));
  view.sections = view.sections.filter((s) => s.items.length || s.fold && s.count !== "0" || s.note || s.title && s.count === undefined);
  return view;
}

/**
 * Eine Zahl, wie man sie tippt oder einfügt: „1,5“, „1.“, „1.234,56“, „1 234“. Stehen Punkt und Komma da, trennt das hintere die
 * Nachkommastellen; eines, das sich wiederholt, trennt Tausender (Astra S2-001). `FormSheet.swift` vergleicht ebenso (`plain`).
 */
export function numberText(typed: string): string {
  const text = typed.replace(/[\s'’]/g, ""), comma = text.lastIndexOf(","), dot = text.lastIndexOf("."), mark = comma > dot ? "," : ".", other = mark === "," ? "." : ",";
  const whole = text.replaceAll(other, "");
  return (whole.split(mark).length > 2 ? whole.replaceAll(mark, "") : whole.replace(mark, ".")).replace(/\.$/, "");
}
const noNumber = (value: string) => value !== "" && Number.isNaN(Number(value));

/** Schreibt in ein Feld, wie es eine Taste täte: React hört nur auf den Setzer des Elements selbst. */
const write = (el: HTMLElement, value: string) => {
  // Ein Zahlenfeld nimmt „1.“ und „1,5“ nicht an und wäre danach leer. Was erst halb dasteht, bleibt in der Hülle, bis es eine Zahl ist.
  if (el instanceof HTMLInputElement && el.type === "number") {
    value = numberText(value);
    if (el.value === value || noNumber(value)) return;
  }
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  if (el instanceof HTMLSelectElement) el.dispatchEvent(new Event("change", { bubbles: true }));
};

/** Schreibgeschützt: zu lesen, nicht zu ändern. Eine Auswahl aus einer Liste ist es im Web auch und geht über ihren Knopf. */
const fixed = (el: HTMLElement) => (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.readOnly;
/** „2026-12-25 14:30“ → wie es im Feld steht. Ein Tag allein wäre dort ungültig und das Feld bliebe leer. */
const withTime = (value: string) => { const [day, time = "09:00"] = value.split(" "); return day ? day + "T" + time : ""; };

/** Was ein Tipp in der Hülle an der gelesenen Fläche bewirkt. */
export function mirrorHandlers(pressed: Pressed) {
  const at = (id: string) => { const el = pressed.get(id); return el?.isConnected && !off(el) && !el.closest("[hidden], [aria-hidden=true]") && (drawn(el) || el.matches("[role=tab]")) ? el : undefined; };
  const press = (id: string) => { at(id)?.click(); };
  /** Ein Eintrag aus dem Menü eines Knopfs. Es gilt der Eintrag, den man las, auch wenn sich die Liste inzwischen verschob. */
  const pick = (id: string, index: number, label?: string) => {
    const el = at(id), entries = el && systemMenuOf(el);
    if (!entries) return;
    const items = systemItems(entries);
    pickEntry(entries, !label || items[index]?.label === label ? index : items.findIndex((x) => x.label === label));
  };
  return {
    press, pick, tap: press,
    action: (_: string, action: string) => { const [id = "", index, ...label] = action.split("#"); if (index === undefined) press(id); else pick(id, Number(index), label.join("#")); },
    set: (id: string, value: string | boolean, on?: boolean) => {
      const el = at(id);
      if (!el || fixed(el)) return;
      if (el instanceof HTMLSelectElement && el.multiple) {
        // Eine Antwort dazu oder weg; die übrigen bleiben, wie sie stehen.
        const option = [...el.options].find((o) => o.value === value);
        if (!option || locked(option) || option.selected === on) return;
        option.selected = on === true;
        for (const kind of ["input", "change"]) el.dispatchEvent(new Event(kind, { bubbles: true }));
      }
      // Eine von mehreren Marken: gedrückt wird nur, was anders steht. Zweimal dieselbe Antwort nähme sie sonst zurück.
      else if (on !== undefined) { const chip = at(String(value)); if (chip && el.contains(chip) && (chip.getAttribute("aria-pressed") === "true") !== on) chip.click(); }
      // Eine Auswahl nennt den Knopf, der sie ausmacht; ein Schalter dreht sich nur, wenn er anders steht.
      else if (el.matches("[role=radiogroup], [role=tablist], [role=group], ol")) press(String(value));
      else if (typeof value === "boolean") { const now = el instanceof HTMLInputElement ? el.checked : (el.getAttribute("aria-checked") ?? el.getAttribute("aria-pressed")) === "true"; if (now !== value) el.click(); }
      // Gesperrt, oder inzwischen nicht mehr da: Die Wahl bleibt, sonst stünde keine mehr.
      else if (el instanceof HTMLSelectElement && ![...el.options].some((o) => o.value === value && !locked(o))) return;
      else write(el, el instanceof HTMLInputElement && el.type === "datetime-local" ? withTime(value) : value);
    },
    /** Das Feld, das die Fläche als Suche zeigt; `id` nennt es, falls inzwischen ein anderes dort steht. */
    search: (words: string, id = SEARCH) => { const el = at(id); if (el && !fixed(el)) write(el, words); },
    /**
     * Return im Feld, und wenn es die Tastatur abgibt: Manche Felder speichern erst dann. `value` ist, was beim Return
     * dastand: Meldet iOS den letzten Buchstaben erst danach, gälte sonst „2“ statt „20“ (Astra Pro F024).
     */
    submit: (id: string, value?: string) => {
      const el = at(id);
      if (!el) return;
      // Was keine Zahl ist, speichert nicht heimlich die alte.
      if (value !== undefined && el instanceof HTMLInputElement && el.type === "number" && noNumber(numberText(value))) return;
      if (value !== undefined && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && !el.readOnly && el.value !== value) flushSync(() => write(el, value));
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    },
    leave: (id: string) => { at(id)?.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); },
  };
}
