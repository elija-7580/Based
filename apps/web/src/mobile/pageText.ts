// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Text einer Seite in der iPhone-App (Elijá, 25.12.2026: „Die gesamte iPhone App gehört in Swift ui gebaut“). iOS zeigt die
// ganze Seite in einem Textfeld und ändert sie dort sofort; was geändert wurde, kommt hierher und läuft durch dieselben
// Befehle wie die Tastatur im Browser (packages/core, editor/commands). Zurück geht nur, was sich dadurch geändert hat.
//
// Zwei Stände laufen nebeneinander: Das Textfeld ist mit dem Tippen schon weiter, während hier aus „- “ ein Punkt wird oder
// ein anderes Gerät schreibt. Deshalb steht hier auch, was das Feld gerade zeigt (`shadow`, pageShadow.ts): Jede Stelle wird
// von dort über ihren Block in die Seite übersetzt. Das Feld übernimmt einen Stand erst, wenn er alles enthält, was es selbst geschickt hat (`ack`).
import { blockCommands as cmd, importedCalloutIcon, plainText, type Block, type EditorFocus, type RichText, type WorkspaceStore } from "@based/core";
import { phoneTable } from "@based/database-ui/phone-table";
import { ASSET_URL_PREFIX, filterSlash, isEmojiIcon, placeMention, type MentionItem, type MentionResult, type SlashItem } from "@based/editor";
import type { NativeLead } from "./nativeScreens.js";
import { follow, livePage, PageShadow, type LivePage, type LiveSpan } from "./pageShadow.js";
import { editTable, PageTables, type NativeCellPlace, type TableEdit, type TablePatch } from "./pageTable.js";
import { boardLead, thingFits, type NativeCard, type PageThings } from "./pageThings.js";

/** Zeichenformat eines Stücks: Buchstaben aus „biusc“. */
export interface NativeRun { t: string; m?: string; color?: string; link?: string; /** Erwähnung oder Formel: steht als Ganzes da. */ atom?: true }
/** Ein Block ohne eigenen Text. */
export interface NativeThing { title: string; detail?: string; lead?: NativeLead; /** Bild: diese Quelle holt die Hülle über `image`. */ image?: string; divider?: true; /** Tabelle: Ihr Inhalt kommt in `PagePatch.tables`. */ table?: true; /** Was ein Tipp öffnet. */ link?: string; /** Was mehr ist als eine Zeile (pageThings.ts). */ card?: NativeCard }
export interface NativeLine {
  id: string; kind: "text" | "h1" | "h2" | "h3" | "h4" | "bullet" | "number" | "todo" | "toggle" | "quote" | "callout" | "code" | "thing"; depth: number;
  runs?: NativeRun[]; /** „•“, „2.“ oder das Zeichen eines Callouts. */ mark?: string; /** Abgehakt oder aufgeklappt. */ on?: true; /** Überschrift zum Aufklappen. */ folds?: true;
  color?: string; /** Gemeinsamer Grund (Callout, Code, Abschnitt); gleiche Kennung untereinander ist eine Fläche. */ box?: string; boxColor?: string; thing?: NativeThing;
}
export interface PageSuggestion { id: string; title: string; detail?: string; lead?: NativeLead }
/** Was sich an der Seite geändert hat: ab `at` fallen `gone` Zeilen weg, `lines` kommen. */
export interface PagePatch {
  page: string; feed: string; rev: number; ack: number; first?: true; at: number; gone: number; lines: NativeLine[];
  /** Schreibmarke nach dem letzten Befehl. */
  caret?: { from: number; to: number }; /** Vorschläge zu „/“ und „@“; fehlt es, bleiben die alten. */ suggest?: PageSuggestion[];
  /** Tabellen, an denen sich etwas geändert hat. */ tables?: TablePatch[]; /** In dieser Zelle geht es weiter. */ cell?: NativeCellPlace;
  /** Frisch eingefügt: Diese Karte wird angetippt, sobald sie da ist. */ begin?: string;
  /** Mit `first`: Die Eingabe mit dieser Nummer wurde nicht übernommen, was sie sagte, steht nur noch im Feld. */ refused?: number;
}
/** Was das Textfeld meldet. Stellen zählen in UTF-16 über die ganze Seite. */
export type PageEdit =
  | { op: "text"; from: number; to: number; insert: string; forward?: boolean; marks?: string; /** Ausgeschnitten: Nur wenn dort noch genau das steht, was in der Zwischenablage liegt. */ only?: string; /** Aus der Antwort auf `copy`: Auch Karten und Tabellen darin sind noch, wie sie kopiert wurden. */ stamp?: number }
  | { op: "format"; from: number; to: number; key: cmd.MarkKey; value?: string | boolean }
  | { op: "turn"; from: number; to: number; type: string }
  | { op: "color"; from: number; to: number; color?: string }
  | { op: "indent" | "outdent" | "duplicate" | "up" | "down"; from: number; to: number }
  | { op: "delete"; from: number; to: number; /** Nur, solange nichts darin steht. */ empty?: true }
  | { op: "check" | "fold"; id: string; /** So soll es danach stehen. Ohne: umgekehrt. */ on?: boolean }
  | /** In den Notizen dieser Besprechung schreiben. */ { op: "write"; id: string; /** Hier steht die Schreibmarke im Feld noch, bis die Antwort da ist. */ at?: number }
  | { op: "paste"; from: number; to: number; text?: string; html?: string; based?: string; plain?: boolean }
  | { op: "start"; text: string } | { op: "end"; /** Wie bei `write`. */ at?: number } | { op: "undo" | "redo" | "close" } | { op: "pick"; id: string }
  | TableEdit;

const TEXT: Record<string, NativeLine["kind"]> = {
  text: "text", heading1: "h1", heading2: "h2", heading3: "h3", heading4: "h4", bulletedList: "bullet", numberedList: "number", todo: "todo", toggle: "toggle",
  quote: "quote", callout: "callout", code: "code",
};
const BULLETS = ["•", "◦", "▪"];
const ROMAN: readonly [number, string][] = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
/** a … z, dann aa, ab wie in einer Tabelle. */
const letters = (n: number): string => (n > 26 ? letters(Math.floor((n - 1) / 26)) : "") + String.fromCharCode(97 + ((n - 1) % 26));
const roman = (n: number): string => { let rest = n, out = ""; for (const [value, sign] of ROMAN) for (; rest >= value; rest -= value) out += sign; return out; };
/** Wie im Browser: 1, a, i im Wechsel der Tiefe. */
const numberMark = (n: number, depth: number) => (depth % 3 === 1 ? letters(n) : depth % 3 === 2 ? roman(n) : String(n)) + ".";

const imageOf = (b: Block) => (b.type !== "image" ? undefined : b.props?.asset ? ASSET_URL_PREFIX + b.props.asset.id : typeof b.props?.url === "string" && b.props.url ? b.props.url : undefined);

/**
 * Kann iOS diese Seite ganz zeichnen? Sonst bleibt sie im Web, samt allem, was man dort damit tun kann. Wer nur liest
 * (`still`), klappt auf, ohne dass die Seite davon erfährt: Dann zählt auch, was gerade zugeklappt ist.
 */
export function nativePageFits(store: WorkspaceStore, pageID: string, still = false): boolean {
  return cmd.flatPage(store, pageID, undefined, still ? () => true : undefined).every(({ block: b }) => !!TEXT[b.type] || thingFits(b));
}

export function nativeRuns(text: RichText | undefined): NativeRun[] {
  return cmd.runsOf(text).map((r) => {
    const m = (["b", "i", "u", "s", "c"] as const).filter((k) => r.m[k]).join("");
    const mention = r.mention as { page?: { _0?: string }; link?: { _0?: string } } | undefined;
    const link = mention?.page?._0 ? "based://page/" + mention.page._0 : mention?.link?._0 ?? r.m.link;
    return {
      t: r.t.replaceAll("\n", cmd.FLAT_BREAK), ...(m ? { m } : {}), ...(typeof r.m.color === "string" ? { color: r.m.color } : {}), ...(link ? { link } : {}),
      ...(r.mention !== undefined || r.eq !== undefined ? { atom: true as const } : {}),
    };
  });
}

/** Was das Feld in dieser Zeile zeigt. */
const lineText = (l: NativeLine) => (l.thing ? cmd.FLAT_OBJECT : (l.runs ?? []).map((r) => r.t).join(""));

/** Zeile, die nach einer gescheiterten Seitensuche noch einmal sucht. */
const SEARCH_AGAIN = "search-again";

/** Kennung eines Vorschlags: was er einfügt, nicht an welcher Stelle der Liste er steht. */
function suggestionID(items: readonly (SlashItem | MentionItem)[], at: number): string {
  const key = (item: SlashItem | MentionItem) => ("group" in item ? "slash:" + item.label : item.kind === "date" ? "date:" + item.label : item.kind === "new" ? "new:" + item.title : item.kind === "object" ? item.ref.link : "page:" + item.ref.id);
  const own = key(items[at]!), twin = items.slice(0, at).filter((item) => key(item) === own).length;
  return twin ? `${own}#${twin}` : own;
}

export interface PageTextHost {
  store: WorkspaceStore;
  pageID: string;
  send(patch: PagePatch): void;
  /** Titel und Zeichen einer anderen Seite. */
  page(id: string): { title: string; lead: NativeLead };
  slash: readonly SlashItem[];
  slashLead(item: SlashItem): NativeLead;
  mentions(query: string): Promise<MentionResult>;
  mentionLead(item: MentionItem): NativeLead;
  open(pageID: string): void;
  /** Blöcke ohne eigenen Text (NativeThings.tsx). */
  things?: PageThings;
  /** Eine vorhandene Datenbank hinter (oder an Stelle von) diesem Block zeigen. */
  linkDatabase?(after: string, replace: boolean): void;
  /** Der Anfang kam auch nach allen Versuchen nicht an, oder es geht von vorn los. */
  stuck?(on: boolean): void;
}

interface Asking { trigger: "/" | "@"; id: string; at: number; query: string; /** Der Block, als zuletzt darin geschrieben wurde. */ text: string; items: (SlashItem | MentionItem)[]; /** Die Suche, auf die sie antworten. */ found: string; /** Die Seitensuche hat nicht geantwortet. */ failed?: boolean }
/** Was ein Stand geändert hat, rückwärts: Ab `at` wurden aus den Zeilen `was` so viele wie `count`. */
interface Step { rev: number; at: number; count: number; was: readonly NativeLine[] }
interface Held { block: Block; depth: number; mark: string; box: string; boxColor: string; title: string; line: NativeLine }

export class PageText {
  readonly feed = Math.random().toString(36).slice(2, 10);
  private rev = 0;
  private ack = 0;
  private lines: NativeLine[] = [];
  private held = new Map<string, Held>();
  /** Was das Textfeld zeigt, und zu welchem Stand es gehört. */
  private readonly shadow = new PageShadow();
  private shown = 0;
  /** Der Weg zurück zu jedem verschickten Stand, bis das Feld einen davon übernimmt. */
  private steps: Step[] = [];
  /** Seit diesem Stand gilt nicht mehr, was zu einem älteren gehört: Eine Eingabe dazwischen wurde abgelehnt. */
  private stale = 0;
  /** Was zuletzt in die Zwischenablage ging, wenn Karten oder Tabellen dabei waren. */
  private copied: { stamp: number; based: string } | undefined;
  private asking: Asking | undefined;
  /** Eben über „/“ eingefügt und noch leer. */
  private fresh: string | undefined;
  private rows: PageSuggestion[] = [];
  private queued = false;
  private stopped = false;
  /** So oft hintereinander kam der Anfang nicht an. */
  private misses = 0;
  private off: (() => void) | undefined;

  private readonly tables: PageTables;
  /** Auf- und zugeklappt, während man hier nur lesen darf. Steht nirgends in der Seite. */
  private folds = new Map<string, boolean>();

  /** Zelle, in der es nach diesem Befehl weitergeht. */
  private cell: NativeCellPlace | undefined;

  constructor(private readonly host: PageTextHost) { this.tables = new PageTables(host.store); }

  start(): void {
    this.off = this.host.store.observe(() => this.later());
    this.publish({ first: true });
  }

  stop(): void {
    this.stopped = true;
    this.off?.();
  }

  /** Ein Titel ringsum hat sich geändert. */
  later(): void {
    if (this.queued || this.stopped) return;
    this.queued = true;
    queueMicrotask(() => { this.queued = false; if (!this.stopped) this.publish(); });
  }

  /** Die Seite, wie das Feld sie zeigt: von einer Besprechung der Teil, der offen ist. */
  private flat(): cmd.FlatLine[] { return cmd.flatPage(this.host.store, this.host.pageID, this.host.things?.meetings, this.folds.size ? (b) => this.folds.get(b.id) : undefined); }

  private describe(): NativeLine[] {
    const next = new Map<string, Held>();
    const counts: number[] = [], owners: string[] = [];
    // Kinder eines Callouts und eines farbigen Abschnitts liegen auf dessen Grund.
    const boxes: { depth: number; id: string; color: string }[] = [];
    const flat = this.flat();
    const out = flat.map(({ id, block: b, depth }) => {
      counts.length = owners.length = depth + 1;
      // Die nächste Spalte steht darunter, ihre Liste beginnt aber wieder bei 1.
      if (owners[depth] !== b.parent) { owners[depth] = b.parent; counts[depth] = 0; }
      counts[depth] = b.type === "numberedList" ? (counts[depth] ?? 0) + 1 : 0;
      while (boxes.length && boxes.at(-1)!.depth >= depth) boxes.pop();
      const color = typeof b.props?.color === "string" && b.props.color !== "default" ? b.props.color : "";
      const folds = /^heading/.test(b.type) && b.props?.toggleable === true;
      if (b.type === "callout" || (b.type === "code" && cmd.isFlatText(b)) || (folds && color.endsWith("Background"))) boxes.push({ depth, id, color });
      const box = boxes[0];
      const icon = b.type === "callout" ? importedCalloutIcon(b) ?? b.props?.icon : undefined;
      const mark = b.type === "bulletedList" ? BULLETS[depth % 3]! : b.type === "numberedList" ? numberMark(counts[depth]!, depth)
        : b.type === "callout" ? (typeof icon === "string" && isEmojiIcon(icon) ? icon : "💡") : "";
      const target = b.type === "linkToPage" ? b.props?.linkTarget : b.type === "page" || b.type === "databasePage" ? id : undefined;
      const page = target ? this.host.page(target) : undefined;
      const kind = cmd.isFlatText(b) ? TEXT[b.type] : undefined;
      const card = kind ? undefined : this.host.things?.describe(b, flat);
      const title = card ? JSON.stringify(card) : page ? JSON.stringify(page) : "";
      const old = this.held.get(id);
      if (old && old.block === b && old.depth === depth && old.mark === mark && old.box === (box?.id ?? "") && old.boxColor === (box?.color ?? "") && old.title === title) {
        next.set(id, old);
        return old.line;
      }
      const line: NativeLine = {
        id, depth, kind: kind ?? "thing", ...(mark ? { mark } : {}), ...(color && box?.id !== id ? { color } : {}), ...(box ? { box: box.id, ...(box.color ? { boxColor: box.color } : {}) } : {}),
        ...(folds ? { folds: true as const } : {}), ...((b.type === "todo" && b.props?.checked === true) || (cmd.isToggle(b) && (this.folds.get(id) ?? !cmd.isCollapsed(b))) ? { on: true as const } : {}),
        ...(kind ? { runs: nativeRuns(b.text) } : { thing: card ?? this.thing(b, page, target) }),
      };
      const same = old && JSON.stringify(old.line) === JSON.stringify(line) ? old.line : line;
      next.set(id, { block: b, depth, mark, box: box?.id ?? "", boxColor: box?.color ?? "", title, line: same });
      return same;
    });
    this.held = next;
    return out;
  }

  private thing(b: Block, page: { title: string; lead: NativeLead } | undefined, target: string | undefined): NativeThing {
    if (b.type === "divider") return { title: "Divider", divider: true };
    if (b.type === "table") return { title: "Table", table: true };
    if (page) return { title: page.title || "Untitled", lead: boardLead(b, page.lead), link: "based://page/" + target };
    const caption = typeof b.props?.caption === "string" && b.props.caption ? b.props.caption : undefined;
    const image = imageOf(b);
    if (image) return { title: caption ?? "Image", ...(caption ? { detail: caption } : {}), image };
    const url = String(b.props?.url ?? ""), meta = b.props?.bookmark as { title?: string } | undefined;
    let place = url;
    try { place = new URL(url).hostname.replace(/^www\./, ""); } catch { /* keine ganze Adresse */ }
    const title = meta?.title || caption || place;
    return { title, detail: title === place ? url : place, lead: { symbol: "link" }, ...(/^https?:/i.test(url) ? { link: url } : {}) };
  }

  private publish(with_: { first?: boolean; caret?: PagePatch["caret"]; answered?: boolean; refused?: number } = {}): void {
    const next = this.describe(), old = with_.first ? [] : this.lines;
    let at = 0, tail = 0;
    while (at < next.length && at < old.length && next[at] === old[at]) at++;
    while (tail < next.length - at && tail < old.length - at && next[next.length - 1 - tail] === old[old.length - 1 - tail]) tail++;
    const lines = next.slice(at, next.length - tail), gone = old.length - at - tail;
    const suggest = this.suggestions();
    const tables = this.tables.patches(next.filter((l) => l.thing?.table).map((l) => l.id), with_.first), cell = this.cell;
    this.cell = undefined;
    if (!with_.first && !with_.answered && !lines.length && !gone && !suggest && !tables.length) return;
    const begin = this.fresh;
    this.fresh = undefined;
    this.steps.push({ rev: ++this.rev, at, count: lines.length, was: with_.first ? this.lines : old.slice(at, at + gone) });
    this.lines = next;
    // Wer lange nur zusieht, sammelt keine alten Stände an.
    if (this.steps.length > 2000) this.steps.shift();
    this.host.send({
      page: this.host.pageID, feed: this.feed, rev: this.rev, ack: this.ack, ...(with_.first ? { first: true as const } : {}), at, gone, lines,
      ...(with_.caret ? { caret: with_.caret } : {}), ...(suggest ? { suggest } : {}), ...(tables.length ? { tables } : {}), ...(cell ? { cell } : {}), ...(begin ? { begin } : {}), ...(with_.refused === undefined ? {} : { refused: with_.refused }),
    });
  }

  private live(): LivePage { return livePage(this.flat().map((l) => ({ ...l, text: cmd.flatText([l]).slice(0, -1) }))); }

  /** Das Feld zeigt jetzt diesen Stand. `firm`: Gibt es den Weg dorthin nicht mehr, geschieht nichts; sonst gilt der älteste, den es noch gibt. */
  private adopt(rev: number, firm: boolean): boolean {
    if (rev === this.shown) return true;
    if (firm && (rev > this.rev || rev < (this.steps[0]?.rev ?? this.rev + 1) - 1)) return false;
    const lines = [...this.lines];
    for (let i = this.steps.length - 1; i >= 0 && this.steps[i]!.rev > rev; i--) { const { at, count, was } = this.steps[i]!; lines.splice(at, count, ...was); }
    this.shadow.show(lines.map((l) => ({ id: l.id, text: lineText(l) })));
    this.shown = rev;
    this.steps = this.steps.filter((s) => s.rev > rev);
    return true;
  }

  /**
   * Eine Eingabe des Textfelds. `rev` ist der Stand, den es zuletzt übernommen hat, `seq` zählt seine Eingaben. `firm`: Es
   * holt selbst nach, was hier abgelehnt wurde (`refused`). Dann gilt keine Stelle, die zu keinem bekannten Stand gehört.
   */
  edit(feed: string, rev: number, seq: number, e: PageEdit, firm = false): void {
    if (feed !== this.feed || seq <= this.ack || this.stopped) return;
    const { store, pageID } = this.host;
    this.misses = 0;
    if ((firm && rev < this.stale) || !this.adopt(rev, firm)) { this.refuse(feed, seq); return; }
    this.ack = seq;
    let focus: EditorFocus | undefined;
    if (e.op === "text") {
      const was = this.live(), range = this.shadow.range(e.from, e.to, was);
      const meetings = this.host.things?.meetings, how = { insert: e.insert, ...(e.forward ? { forward: true } : {}), ...(e.marks === undefined ? {} : { marks: Object.fromEntries([...e.marks].map((k) => [k, true])) }) };
      const same = (e.only === undefined || (range && cmd.flatText(was.lines).slice(range.from, range.to) === e.only)) && (e.stamp === undefined || (e.stamp === this.copied?.stamp && this.content(this.chosen(e.from, e.to, was), was)?.based === this.copied.based));
      if (range && same) focus = cmd.editFlat(store, pageID, { ...range, ...how }, meetings);
      // Der Block, in dem hier geschrieben wird, ist nicht mehr da: Das Getippte bekommt an seiner Stelle einen eigenen Absatz.
      else if (!range && e.insert) focus = store.atomic("Typing", () => { const at = this.beside(e.from, was); return at && cmd.editFlat(store, pageID, { from: at.from, to: at.from, ...how }, meetings); });
      const now = this.live();
      // Beim Ausschneiden ändert das Feld selbst nichts: Bis zur Antwort steht das Ausgeschnittene dort noch, und noch gewählt.
      if (e.only === undefined) this.shadow.typed(e.from, e.to, e.insert, was, now, this.caretIn(now, focus));
      this.ask(e.insert, focus);
    } else {
      const was = this.live(), ask = this.asking, typing = ask && this.shadow.spot(ask.id, ask.at + 1 + ask.query.length, ask.text);
      focus = this.command(e);
      if (e.op !== "pick") this.asking = undefined;
      // Wer weitertippt, bevor die Antwort da ist, schreibt dort, wohin der Befehl geführt hat.
      const at = e.op === "start" ? 0 : e.op === "pick" ? typing : e.op === "end" || e.op === "write" ? e.at : "from" in e && e.from === e.to ? e.from : undefined;
      const now = this.live(), caret = at === undefined ? undefined : this.caretIn(now, focus);
      if (at !== undefined && caret) this.shadow.aim(at, caret, was, now);
    }
    this.host.things?.meetings.hold(focus?.blockId);
    const caret = cmd.flatRange(this.flat(), focus);
    this.publish({ answered: true, ...(caret ? { caret } : {}) });
  }

  private caretIn(page: LivePage, focus: EditorFocus | undefined): { id: string; offset: number } | undefined {
    const at = cmd.flatRange(page.lines, focus), line = focus && page.lines[page.at.get(focus.blockId) ?? -1];
    return at && line && at.from === at.to ? { id: line.id, offset: at.from - line.start } : undefined;
  }

  /** Ein neuer, leerer Absatz hinter dem, was vor dieser Stelle des Felds noch da ist. */
  private beside(pos: number, page: LivePage): { from: number; id: string } | undefined {
    const { store, pageID } = this.host, before = this.shadow.before(pos, page), meetings = this.host.things?.meetings;
    const made = cmd.insertBlock(store, before ? cmd.flatBeside(store, before, true, meetings) : { inside: pageID, at: "start" }, "text");
    const line = made && this.flat().find((l) => l.id === made.blockId);
    return line && { from: line.start, id: line.id };
  }

  /**
   * Hier darf man inzwischen nur lesen (gesperrt, im Papierkorb), das Feld wusste es beim Tippen noch nicht. Es wartet auf
   * seine Antwort: Es bekommt die ganze Seite neu, wie sie ist, auch die Zellen seiner Tabellen.
   */
  refuse(feed: string, seq: number): void {
    if (feed === this.feed && seq > this.ack) this.again(seq);
  }

  /** Die Hülle hat ein Stück nicht übernommen (`first`: den Anfang). Dann von vorn; bleibt es dabei, hilft auch das nicht mehr. */
  missed(first: boolean): void {
    if (!first) { this.retry(); return; }
    if (this.misses < 4) setTimeout(() => this.again(), 300 * ++this.misses); else this.host.stuck?.(true);
  }

  /** Von vorn, mit allen Versuchen. */
  retry(): void {
    this.misses = 0;
    this.host.stuck?.(false);
    this.again();
  }

  /** Die ganze Seite noch einmal von vorn. */
  again(refused?: number): void {
    if (this.stopped) return;
    this.ack = 0;
    this.asking = undefined;
    this.publish({ first: true, ...(refused === undefined ? {} : { refused }) });
    if (refused !== undefined) this.stale = this.rev;
  }

  /** Auf- oder zuklappen, ohne die Seite zu ändern. */
  peek(id: string): void {
    const b = this.host.store.blocks.get(id);
    if (!b || !cmd.isToggle(b)) return;
    this.folds.set(id, !(this.folds.get(id) ?? !cmd.isCollapsed(b)));
    this.held.delete(id);
    this.later();
  }

  /** Man darf wieder schreiben: Es gilt, was in der Seite steht. Auch die Karten bieten jetzt anderes an. */
  unpeek(): void {
    for (const id of this.folds.keys()) this.held.delete(id);
    this.folds.clear();
    this.later();
  }

  private command(e: Exclude<PageEdit, { op: "text" }>): EditorFocus | undefined {
    const { store, pageID } = this.host;
    const page = this.live(), { lines } = page, meetings = this.host.things?.meetings;
    const hit = "from" in e ? this.shadow.spans(e.from, e.to, page) : [];
    // Fuß und Transkript einer Besprechung sind keine Blöcke, die man färbt, verschiebt oder löscht.
    const ids = hit.filter((h) => !cmd.isMeetingPart(h.line.block)).map((h) => h.line.id), offset = hit[0]?.from ?? 0;
    /** Dieselbe Auswahl, wo die Blöcke danach stehen. */
    const keep = (): EditorFocus | undefined => {
      const first = hit[0];
      if (!first || !cmd.isTextBlock(store.blocks.get(first.line.id))) return undefined;
      return hit.length === 1 ? { blockId: first.line.id, range: { from: offset, to: first.to } } : { blockId: first.line.id, offset };
    };
    /** Zeigt die Seite diesen Block noch? Ein später Tipp darf ihn nicht dort treffen, wohin er inzwischen verschoben wurde. */
    const here = (id: string) => (page.at.has(id) ? store.blocks.get(id) : undefined);
    if ("from" in e && e.op !== "paste" && !hit.length) return undefined;
    switch (e.op) {
      case "format": cmd.formatText(store, hit.filter((h) => cmd.isFlatText(h.line.block)).map((h) => ({ blockId: h.line.id, from: h.from, to: h.to })), e.key, e.value); return hit.length === 1 ? keep() : undefined;
      case "turn": cmd.turnInto(store, cmd.topLevel(store, ids), e.type, e.type === "toggle" ? { isOpen: true } : {}); return keep();
      case "color": cmd.setBlockProps(store, ids, { color: e.color || undefined }, "Color"); return keep();
      case "indent": cmd.indentBlocks(store, ids, offset); return keep();
      case "outdent": cmd.outdentBlocks(store, ids, offset); return keep();
      case "delete":
        if (e.empty && hit.some((h) => h.line.length)) return keep();
        return cmd.deleteBlocks(store, [...cmd.flatDoomed(store, lines, new Set(hit.map((h) => h.line.id)), meetings)]);
      case "duplicate": cmd.duplicateBlocks(store, cmd.flatRoots(store, lines, ids)); return keep();
      case "up": case "down": cmd.moveBlocksBy(store, cmd.flatRoots(store, lines, ids), e.op); return keep();
      case "check": { const b = here(e.id); if (b?.type === "todo") cmd.setChecked(store, e.id, e.on ?? b.props?.checked !== true); return undefined; }
      case "fold": { const b = here(e.id); if (b && cmd.isToggle(b) && e.on !== !cmd.isCollapsed(b)) cmd.setBlockProps(store, [e.id], { isOpen: b.props?.isOpen ? undefined : true }, "Toggle"); return undefined; }
      case "paste": return this.paste(this.shadow.range(e.from, e.to, page), page, e);
      case "start": return cmd.insertBlock(store, { inside: pageID, at: "start" }, "text", e.text ? { text: e.text } : {}) && this.top();
      case "end": {
        const last = lines.at(-1);
        return last && last.block.parent === "b:" + pageID && last.length === 0 && last.block.type === "text" ? { blockId: last.id, offset: 0 } : cmd.insertBlock(store, { inside: pageID }, "text");
      }
      case "undo": store.undo(); return undefined;
      case "redo": store.redo(); return undefined;
      case "close": return undefined;
      case "write": return here(e.id) && meetings?.write(e.id);
      case "cell": case "table": {
        if (!here(e.id)) return undefined;
        const done = editTable(store, e);
        this.cell = done.cell;
        return done.focus;
      }
      case "pick": return this.pick(e.id);
    }
  }

  private top(): EditorFocus | undefined {
    const first = this.flat()[0];
    return first ? { blockId: first.id, offset: 0 } : undefined;
  }

  private paste(place: { from: number; to: number } | undefined, page: LivePage, e: Extract<PageEdit, { op: "paste" }>): EditorFocus | undefined {
    const { store, pageID } = this.host;
    let based: unknown;
    try { based = e.based ? JSON.parse(e.based) : undefined; } catch { /* fremder Inhalt unter unserem Namen: dann gilt der Text */ }
    // Nichts, was sich hier einfügen lässt: Dann bleibt auch die Auswahl stehen.
    if (!e.text && (e.plain || (!e.html && !cmd.isBasedClipboard(based)))) return undefined;
    return store.atomic("Paste", () => {
      const spot = place ? undefined : this.beside(e.from, page), range = place ?? (spot ? { from: spot.from, to: spot.from } : { from: page.length, to: page.length });
      let at = range.from === range.to ? undefined : cmd.editFlat(store, pageID, { ...range, insert: "" }, this.host.things?.meetings);
      if (!at) {
        const line = this.flat().find((l) => range.from >= l.start && range.from <= l.start + l.length);
        at = line && cmd.isFlatText(line.block) ? { blockId: line.id, offset: range.from - line.start } : cmd.insertBlock(store, line ? cmd.flatBeside(store, line, range.from > line.start || (line.block.type !== "meeting" && !cmd.isMeetingPart(line.block)), this.host.things?.meetings) : { inside: pageID }, "text");
      }
      if (at && "selected" in at) {
        const { blockId } = at, line = this.flat().find((l) => l.id === blockId);
        at = cmd.insertBlock(store, line ? cmd.flatBeside(store, line, true, this.host.things?.meetings) : { after: blockId }, "text");
      }
      if (!at || "selected" in at) return undefined;
      const pos = "offset" in at ? at.offset : at.range.from;
      return cmd.insertContent(store, { blockId: at.blockId, from: pos, to: pos }, { text: e.text, html: e.html, ...(cmd.isBasedClipboard(based) ? { based } : {}), ...(e.plain ? { plainOnly: true } : {}) });
    });
  }

  /** Auswahl für die Zwischenablage: ganze Blöcke als Blöcke, am Rand nur das gewählte Stück; ein Stück einer einzigen Zeile ist nur Text. `rev`: der Stand, den das Feld zeigt. */
  copy(from: number, to: number, rev?: number): { text: string; based?: string; stamp?: number };
  copy(from: number, to: number, rev: number, feed?: string): { text: string; based?: string; stamp?: number } | undefined;
  copy(from: number, to: number, rev?: number, feed?: string): { text: string; based?: string; stamp?: number } | undefined {
    // Seit der Auswahl begann die Seite von vorn: Ihre Stellen gehören zu einem Text, den es hier nicht mehr gibt.
    if (feed !== undefined && (feed !== this.feed || rev! < this.stale)) return undefined;
    // Vor der ersten Eingabe hat das Feld noch nichts gemeldet. Ohne `rev` gilt dann die Seite, wie sie ist.
    if (rev !== undefined) { if (!this.adopt(rev, feed !== undefined)) return undefined; } else if (!this.shown) this.shadow.show(this.live().lines.map((l) => ({ id: l.id, text: l.text })));
    const page = this.live(), hit = this.chosen(from, to, page), only = hit.length === 1 ? hit[0]! : undefined, made = this.content(hit, page);
    if (!made) {
      const words = this.shadow.words(from, to), text = only ? only.line.text.slice(only.from, only.to) : "";
      return { text: ((only && /^\n/.test(words) && only.line.length ? "\n" : "") + (only ? text + (words.endsWith("\n") ? "\n" : "") : words)).replaceAll(cmd.FLAT_BREAK, "\n") };
    }
    this.copied = { stamp: (this.copied?.stamp ?? 0) + 1, based: made.based };
    return { ...made, stamp: this.copied.stamp };
  }

  private chosen(from: number, to: number, page: LivePage): LiveSpan[] { return this.shadow.spans(from, to, page).filter((h) => h.to > h.from || !h.line.length); }

  /** Eine Auswahl als Blöcke. `undefined`: Sie ist nur Text. Ein Diagramm oder HTML ist Code, steht hier aber als ein Zeichen: Auch das geht nur ganz. */
  private content(hit: readonly LiveSpan[], { lines }: LivePage): { text: string; based: string } | undefined {
    const { store } = this.host;
    if (!hit.length || (hit.length === 1 && cmd.isFlatText(hit[0]!.line.block))) return undefined;
    const doomed = cmd.flatDoomed(store, lines, new Set(hit.map((h) => h.line.id)), this.host.things?.meetings);
    const made = cmd.copyFlat(store, lines, hit.filter((h) => doomed.has(h.line.id)).map((h) => ({ id: h.line.id, from: h.from, to: h.to })));
    return { text: made.markdown, based: JSON.stringify(made.based) };
  }

  // MARK: „/“ und „@“

  private ask(insert: string, focus: EditorFocus | undefined): void {
    const { store } = this.host;
    const b = focus && store.blocks.get(focus.blockId);
    if (!focus || !b || !("offset" in focus) || b.type === "code") { this.asking = undefined; return; }
    const text = plainText(b.text), old = this.asking;
    // Manche Tastaturen liefern „/he“ auf einmal.
    const word = /(?:^|[\s(])([/@])([^\s/@]*)$/.exec(text.slice(0, focus.offset)), at = word ? focus.offset - word[2]!.length - 1 : -1;
    if (word && at >= focus.offset - insert.length && word[2]!.length <= 24) {
      this.asking = { trigger: word[1] as "/" | "@", id: b.id, at, query: word[2]!, text, items: [], found: word[2]! };
    } else if (old) {
      const at = old.id === b.id ? follow(old.text, text, old.at, "from") : -1, query = text.slice(at + 1, focus.offset);
      const over = at < 0 || focus.offset <= at || text[at] !== old.trigger || /\s\s/.test(query) || query.length > (old.trigger === "/" ? 24 : 40);
      this.asking = over ? undefined : { ...old, at, query, text }; // die Treffer davor bleiben stehen, bis neue da sind
    }
    const now = this.asking;
    if (now?.trigger === "/") { now.items = filterSlash(this.host.slash, now.query); now.found = now.query; }
    else if (now) this.seek(now);
  }

  private seek(now: Asking): void {
    void this.host.mentions(now.query).then(({ items, failed }) => { if (this.asking === now) { now.items = items; now.failed = failed; now.found = now.query; this.later(); } },
      // Gescheitert: Was zu anderen Wörtern gehörte, bleibt nicht stehen, denn wählen lässt es sich nicht mehr.
      () => { if (this.asking === now && now.found !== now.query) { now.items = []; this.later(); } });
  }

  /** Die Liste über der Tastatur, nur wenn sie sich geändert hat. */
  private suggestions(): PageSuggestion[] | undefined {
    const { host, asking } = this;
    const rows = (asking?.items ?? []).map((item, i, all): PageSuggestion => {
      const id = suggestionID(all, i);
      if ("group" in item) return { id, title: item.label, lead: host.slashLead(item) };
      const title = item.kind === "date" ? item.label : item.kind === "new" ? `New page “${item.title}”` : item.ref.title || "Untitled";
      const detail = item.kind === "page" ? item.ref.path : item.kind === "object" ? item.ref.detail ?? item.ref.noun : undefined;
      return { id, title, ...(detail ? { detail } : {}), lead: host.mentionLead(item) };
    });
    if (asking?.failed) rows.push({ id: SEARCH_AGAIN, title: "Couldn’t search pages", detail: "Tap to try again", lead: { symbol: "exclamationmark.triangle" } });
    if (JSON.stringify(rows) === JSON.stringify(this.rows)) return undefined;
    this.rows = rows;
    return rows;
  }

  private pick(row: string): EditorFocus | undefined {
    // Der Tipp gilt der Zeile, die dastand. Gibt es sie in der neuesten Liste nicht mehr, geschieht nichts.
    const now = this.asking, item = now?.items.find((_, i, all) => suggestionID(all, i) === row);
    if (now?.failed && row === SEARCH_AGAIN) { this.seek(now); return undefined; }
    // Noch steht die Antwort auf andere Wörter da („New page “Ann”“ bei „@Anna“): Sie gilt diesen nicht, die richtige kommt gleich.
    if (!now || !item || now.found !== now.query) return undefined;
    this.asking = undefined;
    const { store, pageID } = this.host;
    // Ein anderes Gerät kann davor geschrieben haben. Ersetzt wird nur, was hier getippt wurde.
    const text = plainText(store.blocks.get(now.id)?.text), word = now.trigger + now.query, from = follow(now.text, text, now.at, "from");
    if (text.slice(from, from + word.length) !== word || !this.flat().some((l) => l.id === now.id)) return undefined;
    const range = { blockId: now.id, from, to: from + word.length };
    if (!("group" in item)) return placeMention(store, pageID, range, item);
    cmd.replaceText(store, range, "");
    const empty = plainText(store.blocks.get(now.id)?.text) === "";
    if (item.page) {
      const made = item.page(store, empty ? now.id : undefined, now.id);
      if (made) this.host.open(made);
      return undefined;
    }
    if (item.columns) return cmd.insertColumns(store, now.id, item.columns, empty);
    if (item.create) {
      const made = item.create(store, now.id, empty);
      const block = made ? store.blocks.get(made) : undefined;
      // Wer hier „/table“ tippt, will Spalten sehen: Auf diesem Gerät steht die neue Datenbank nicht als Liste (#682).
      if (block?.type === "databaseInline") for (const view of block.props?.viewIDs ?? []) phoneTable.set(view, true);
      if (made && block?.type === "table") this.cell = { id: made, row: 0, col: 0 };
      // Eine Besprechung beginnt in ihrer ersten Notiz.
      return made && item.caret && cmd.isTextBlock(store.blocks.get(made)) ? { blockId: made, offset: 0 } : undefined;
    }
    if (item.linkDatabase) { this.host.linkDatabase?.(now.id, empty); return undefined; }
    const made = empty ? cmd.convertEmptyBlock(store, now.id, item.type, item.props ?? {}) : cmd.insertBlock(store, { after: now.id }, item.type, item.props ? { props: item.props } : {});
    if (made && this.host.things?.asks(store.blocks.get(made.blockId))) this.fresh = made.blockId;
    return made;
  }
}
