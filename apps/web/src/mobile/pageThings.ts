// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Blöcke ohne eigenen Text auf einer Seite der iPhone-App: Dateien, Ton und Video, Formeln, Diagramme, Datenbanken,
// Inhaltsverzeichnis, Knöpfe und alles, was diese Version nicht kennt. Hier steht, was eine Karte zeigt und was ein Tipp
// bewirkt; gezeichnet werden sie in PageThings.swift. Ein Tipp kommt als `thing(id, was)` hierher, und zurück geht ein
// Auftrag: etwas abspielen, eine Datei zeigen, eine auswählen lassen, etwas sagen.
import {
  blockCommands as cmd, buttonLabel, codePreviewKind, containingPage, effectiveButtonActions, embedTarget, formatBytes, isBoardPage, plainText, QueryEngine, runButton, trashedRoot, unsyncCopy, watchDatabase,
  type Block, type WorkspaceStore,
} from "@based/core";
import { ASSET_URL_PREFIX, blockTypeLabel, uploadedProps, type MeetingHost } from "@based/editor";
import type { SystemConfirm } from "@based/ui/native";
import { base64, FilePieces } from "./filePieces.js";
import { diagramSource, mathSource, painted, type Drawn } from "./nativePaint.js";
import type { NativeAction, NativeLead } from "./nativeScreens.js";
import { PageMeetings, type NativeMeeting } from "./pageMeeting.js";
import type { NativeThing } from "./pageText.js";
import { visibleHtml } from "../shell/visibleHtml.js";

export interface NativeCardRow { id: string; title: string; detail?: string; /** Ebene im Inhaltsverzeichnis. */ depth?: number; lead?: NativeLead; /** Rechts: die Stelle in der Aufnahme. */ end?: string; /** Farbe eines Sprechers. */ color?: string; /** Hier wird abgespielt. */ on?: true; /** Noch nicht endgültig. */ soft?: true }
/** Wie iOS die Karte zeichnet. Titel, zweite Zeile und Zeichen stehen im `NativeThing`. */
export interface NativeCard {
  look: "row" | "audio" | "video" | "picture" | "words" | "list" | "button" | /** Besprechung (pageMeeting.ts): Kopf, Fuß eines Abschnitts, Stück Transkript. */ "meeting" | "meetingFoot" | "transcript";
  /** Noch leer, oder nichts zum Antippen: leise. */ quiet?: true; /** Ein Tipp bewirkt etwas. */ taps?: true;
  /** `audio`: welche Datei hier steht. Spielt noch eine andere, ist es nicht mehr diese Karte. */ source?: string;
  /** `picture`: Größe des Bildes in Punkten; die Quelle holt die Hülle über `image`. */ image?: string; size?: [width: number, height: number];
  rows?: NativeCardRow[]; /** Unter den Zeilen: „3 more“. */ more?: string;
  /** `button`: was ein Tipp ausführt. Kommt mit ihm zurück, damit er nicht startet, was inzwischen anders ist. */ plan?: string;
  menu?: NativeAction[]; meeting?: NativeMeeting;
}
/** Was die Hülle nach einem Tipp tun soll. */
export interface NativeThingErrand {
  say?: string; /** Adresse, die das System öffnet. */ open?: string;
  /** Datei zeigen oder abspielen: aus dem Workspace (über `file`) oder von einer Adresse. */ show?: "file" | "audio" | "video"; name?: string; url?: string; /** Welche Datei das ist: Hat der Block inzwischen eine andere, läuft die alte nicht weiter. */ source?: string;
  /** Eine ganze Seite HTML, abgeschottet gezeigt. */ html?: string; /** Bild groß. */ image?: string;
  /** Etwas auswählen lassen; es kommt über `take` zurück. */ pick?: "image" | "video" | "audio" | "pdf" | "file";
  /** Zu dieser Zeile rollen. */ to?: string;
}
/** Ein Stück einer Datei. Am Stück ginge ein Video als ein einziger Text durch die Brücke. */
export type NativeFilePiece = { name: string; type: string; size: number; data: string; /** Hier geht es weiter; fehlt es, war das alles. */ next?: number } | { error: string };

/** Ein Formular über der Seite (NativeThings.tsx). */
export type ThingForm = { kind: "equation" | "code" | "link"; id: string } | { kind: "database"; after: string; replace: boolean }
  /** Besprechung (meetingForm.ts): Titel, Kontext, Sprecher. */
  | { kind: "meeting" | "contextPage" | "contextNote"; id: string } | /** Eine Notiz im Kontext, ganz zu lesen. */ { kind: "contextText"; id: string; item: string } | { kind: "speaker"; id: string; speaker: string };

export interface PageThingsHost {
  store: WorkspaceStore;
  pageID: string;
  readOnly(): boolean;
  /** Titel einer anderen Seite. */
  page(id: string): string;
  pageExists(id: string): boolean;
  /** Eine fremde Datenbank in diesen Store holen. */
  include(databaseID: string): Promise<boolean>;
  /** Etwas an einer Karte ist anders, ohne dass sich ihr Block geändert hat. */
  later(): void;
  open(pageID: string): void;
  form(ask: ThingForm): void;
  /** Diese Seite im Editor des Webs weiter bearbeiten. */
  web(id: string): void;
  confirm(ask: SystemConfirm): Promise<boolean>;
  /** Läuft gerade eine Aufnahme? */
  recording(): boolean;
  /** Aufnahme und Wiedergabe von Besprechungen. */
  meetings?(): MeetingHost | undefined;
  asset(id: string): Promise<{ bytes: ArrayBuffer } | { error: string }>;
  upload(file: File): Promise<string>;
  html(code: string): string;
}

/** Teile einer Besprechung ohne die Besprechung ringsum. Nur das Web kann sie dann noch zeigen; in ihr stehen sie auf deren Karte. */
const NEEDS_WEB: ReadonlySet<string> = new Set(["meetingSection", "transcript"]);
/** Alles andere bekommt eine Karte. Auch eine Art, die diese Version nicht kennt, darf keine Seite unlesbar machen. */
export const thingFits = (b: Block): boolean => !NEEDS_WEB.has(b.type);

/** So groß darf eine Datei sein, die über die Brücke geht, und so groß eine, die hinzukommt (Grenze des Servers). */
export const SHOW_MAX = 250_000_000, TAKE_MAX = 100 * 1024 * 1024;
const PIECE = 3 * 1024 * 1024, ROWS = 5;
const MB = (bytes: number) => Math.floor(bytes / 1_000_000) + " MB";

const MEDIA = {
  image: { symbol: "photo", add: "Add an image", none: "No image yet" }, video: { symbol: "film", add: "Add a video", none: "No video yet" }, audio: { symbol: "waveform", add: "Add audio", none: "No audio yet" },
  pdf: { symbol: "doc.richtext", add: "Add a PDF", none: "No PDF yet" }, file: { symbol: "doc", add: "Add a file", none: "No file yet" },
} as const;
type Media = keyof typeof MEDIA;
const mediaOf = (b: Block): Media | undefined => (b.type in MEDIA ? b.type as Media : undefined);
const sourced = (b: Block) => !!b.props?.asset || (typeof b.props?.url === "string" && b.props.url !== "");
const HEADING = /^heading([1-4])$/;
/** Was ein Knopf ausführt. */
const planOf = (b: Block | undefined) => JSON.stringify(effectiveButtonActions(b?.props));
const OTHER = "This button was changed. Tap it again to run it.";
const placeOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };
const web = (url: string) => (/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : "https://" + url);

/** Attribute eines Starttags: In Anführungszeichen dürfen auch „<“ und „>“ stehen. */
const ATTRIBUTES = `(?:[^<>"']|"[^"]*"|'[^']*')*`;
/** Hier endet ein Tagname. `\b` genügte nicht: `<svg-icon>` ist keine Zeichnung. */
const NAME_END = "(?=[\\s/>])";
const TITLE = new RegExp(`<title${NAME_END}${ATTRIBUTES}>([^<]+)</title\\s*>`, "i");
const HEADING_START = new RegExp(`<h[1-3]${NAME_END}${ATTRIBUTES}>`, "i");
/** Jedes Tag samt Attributen, damit ein „<svg>“ in einem Attribut nicht zählt. Gruppe 2 nur bei Zeichnungen. */
const SVG_OR_OTHER = new RegExp(`<(/?)(?:(svg)${NAME_END}|[a-z])${ATTRIBUTES}>`, "gi");
const TAG = new RegExp(`<[^<>"']${ATTRIBUTES}>`, "g");

/** HTML ohne Zeichnungen: Der `<title>` eines Symbols benennt das Symbol. Ein `<svg>` ohne Ende bleibt stehen. */
function withoutSvg(code: string): string {
  let depth = 0, from = 0, start = 0, out = "";
  for (const tag of code.matchAll(SVG_OR_OTHER)) {
    if (!tag[2] || tag[0].endsWith("/>")) continue;
    if (!tag[1]) { if (!depth++) start = tag.index; continue; }
    if (!depth || --depth) continue;
    out += code.slice(from, start);
    from = tag.index;
  }
  return out + code.slice(from);
}

/** `<title>` der Seite, ihre erste Überschrift oder sonst der Name ihrer ersten Zeichnung. */
export function htmlTitle(html: string): string | undefined {
  const all = visibleHtml(html), code = withoutSvg(all);
  // Ein kaputtes Starttag endet spätestens am nächsten „<“. Ein fehlendes Endtag der Überschrift
  // nur einmal bis zum Dateiende suchen, auch wenn davor Tausende weitere Überschriften stehen.
  let found = TITLE.exec(code)?.[1];
  if (!found) {
    const start = HEADING_START.exec(code);
    if (start) {
      const rest = code.slice(start.index + start[0].length);
      const end = rest.search(/<\/h[1-3]>/i);
      if (end >= 0) found = rest.slice(0, end).replace(TAG, "");
    }
  }
  found = (found?.trim() || TITLE.exec(all)?.[1])?.trim().slice(0, 2000);
  // Als HTML gelesen, in einem Dokument ohne Skripte und ohne Netz: „&lt;“ und „&uuml;“ sind Zeichen.
  const text = (found?.includes("&") ? new DOMParser().parseFromString(found, "text/html").documentElement.textContent : found)?.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 120) : undefined;
}

export class PageThings {
  /** Datenbanken auf dieser Seite: Neu gefragt wird erst, wenn sich an ihnen etwas ändert, nicht bei jeder Taste im Text. */
  private tables = new Map<string, Table>();
  private asked = new Map<string, "loading" | "missing">();
  private firstRows: FirstRows | undefined;
  private holding: { id: string; file: Blob } | undefined;
  /** Titel je Fassung eines HTML-Blocks: Die Karten entstehen bei jeder Änderung der Seite neu. */
  private htmlNames = new WeakMap<Block, string>();
  /** Was gerade ankommt, je Block: Zwei Dateien können zugleich unterwegs sein. `kind`: die Art des Blocks, für den gewählt wurde. */
  private taking = new Map<string, { pieces: FilePieces; kind: string | undefined }>();
  private running = new Set<string>();
  /** Wann ein Knopf zuletzt lief. */
  private started = new Map<string, number>();
  /** Welche Datei ein Block hatte, als ihr erstes Stück hinausging, und wie sie dort hieß: Zwei Blöcke können dieselbe zeigen. */
  private reading = new Map<string, { key: string; name: string; type: string }>();
  readonly meetings: PageMeetings;

  constructor(private readonly host: PageThingsHost) {
    this.meetings = new PageMeetings({ store: host.store, readOnly: () => host.readOnly(), meetings: host.meetings && (() => host.meetings!()), page: (id) => host.page(id), later: () => host.later(), open: (id) => host.open(id), form: (ask) => host.form(ask) });
  }

  stop(): void {
    for (const t of this.tables.values()) t.off();
    this.tables.clear();
    this.meetings.stop();
    this.holding = undefined;
    this.reading.clear();
    this.taking.clear();
  }

  // MARK: Was zu sehen ist

  /** Die Karte eines Blocks; `undefined`, wenn pageText.ts ihn schon selbst beschreibt (Seite, Trenner, Bild, Lesezeichen). */
  describe(b: Block, lines: readonly cmd.FlatLine[]): NativeThing | undefined {
    const made = this.card(b, lines);
    if (!made?.card) return made;
    const menu = this.menu(b);
    return menu.length ? { ...made, card: { ...made.card, menu } } : made;
  }

  private htmlName(b: Block, code: string): string {
    const known = this.htmlNames.get(b) ?? htmlTitle(code) ?? "HTML";
    this.htmlNames.set(b, known);
    return known;
  }

  private card(b: Block, lines: readonly cmd.FlatLine[]): NativeThing | undefined {
    if (b.type === "meeting" || cmd.isMeetingPart(b)) return this.meetings.describe(b);
    const still = this.host.readOnly(), url = typeof b.props?.url === "string" ? b.props.url : "";
    const empty = (title: string, symbol: string, off: string): NativeThing => ({ title: still ? off : title, lead: { symbol }, card: { look: "row", quiet: true, ...(still ? {} : { taps: true as const }) } });
    const media = mediaOf(b);
    if (media && !sourced(b)) return empty(MEDIA[media].add, MEDIA[media].symbol, MEDIA[media].none);
    if (media === "image") return undefined;
    if (media === "video" && !b.props?.asset && embedTarget(url)) return this.embed(b, url);
    if (media) {
      const asset = b.props?.asset, held = !!asset || url.startsWith(ASSET_URL_PREFIX);
      const name = asset?.name || (held ? "" : decode(url.split(/[?#]/)[0]!.split("/").pop() ?? "")) || blockTypeLabel(b);
      const size = typeof asset?.size === "number" ? formatBytes(asset.size) : held ? "" : placeOf(url);
      const detail = media === "pdf" ? ["PDF", size].filter(Boolean).join(" · ") : size;
      return { title: name, ...(detail ? { detail } : {}), lead: { symbol: media === "file" ? symbolOf(name, asset?.mime ?? "") : MEDIA[media].symbol }, card: { look: media === "audio" || media === "video" ? media : "row", taps: true, ...(media === "audio" ? { source: asset?.id ?? url } : {}) } };
    }
    switch (b.type) {
      case "divider": case "page": case "databasePage": case "linkToPage": case "table": return undefined;
      case "bookmark": return url ? undefined : empty("Add a link", "link", "No link yet");
      case "embed": return url ? this.embed(b, url) : empty("Add an embed", "safari", "No link yet");
      case "equation": {
        const tex = (b.props?.expression ?? "").trim();
        return tex ? this.drawn(tex, mathSource(tex), "function", !still) : empty("Add an equation", "function", "Empty equation");
      }
      case "code": {
        const code = plainText(b.text), kind = codePreviewKind(b.props?.language);
        if (!code.trim()) return kind === "html" ? empty("Add HTML", "globe", "Empty HTML") : empty("Add a diagram", "point.3.connected.trianglepath.dotted", "Empty diagram");
        if (kind === "html") return { title: this.htmlName(b, code), detail: "HTML page", lead: { symbol: "globe" }, card: { look: "row", taps: true } };
        return this.drawn(code, diagramSource(code), "point.3.connected.trianglepath.dotted", !still, "Diagram");
      }
      case "databaseInline": return this.database(b);
      case "tableOfContents": {
        const rows = lines.flatMap(({ id, block: h }): NativeCardRow[] => { const level = HEADING.exec(h.type)?.[1]; return level ? [{ id, title: plainText(h.text) || "Untitled", depth: Number(level) - 1 }] : []; });
        return rows.length ? { title: "Table of contents", card: { look: "list", rows } } : { title: "Table of contents", detail: "Add headings to fill it.", lead: { symbol: "list.bullet.indent" }, card: { look: "row", quiet: true } };
      }
      case "button": return { title: buttonLabel(b), card: { look: "button", ...(still ? { quiet: true as const } : { taps: true as const, plan: planOf(b) }) } };
      case "syncedBlock": return this.synced(b, lines);
    }
    return { title: blockTypeLabel(b), detail: "This version of Based can’t show it. Nothing is lost.", lead: { symbol: "square.dashed" }, card: { look: "row", quiet: true } };
  }

  private embed(b: Block, url: string): NativeThing {
    const known = embedTarget(url), meta = b.props?.bookmark, place = placeOf(url), film = /YouTube|Vimeo|Loom/.test(known?.provider ?? "");
    const title = meta?.title || known?.provider || place;
    return { title, detail: title === place ? url : place, lead: { symbol: film ? "play.rectangle" : "safari" }, ...(/^https?:/i.test(url) ? { link: url } : {}) };
  }

  /** Ein Ergebnis als Bild. Bis es da ist, und wenn es nicht geht, steht an seiner Stelle, woraus es entsteht. `edits`: Ein Tipp
   *  ändert es. Mit `name` lässt es sich auch auf einer gesperrten Seite groß zeigen, sobald es ein Bild ist. */
  private drawn(words: string, source: string, symbol: string, edits: boolean, name?: string): NativeThing {
    const image: Drawn | undefined = painted(source, () => this.host.later());
    const can = edits ? { taps: true as const } : {};
    if (image && "size" in image) return { title: name ?? words, card: { look: "picture", image: source, size: image.size, ...can, ...(name ? { taps: true as const } : {}) } };
    return { title: words.length > 600 ? words.slice(0, 600) + "…" : words, ...(image ? { detail: image.error.slice(0, 160) } : {}), lead: { symbol }, card: { look: "words", ...can } };
  }

  private synced(b: Block, lines: readonly cmd.FlatLine[]): NativeThing {
    const { store } = this.host, source = typeof b.props?.syncSource === "string" ? b.props.syncSource : b.id, copy = source !== b.id;
    const thing = (detail?: string, home?: string): NativeThing => ({ title: "Synced block", ...(detail ? { detail } : {}), lead: { symbol: "arrow.triangle.2.circlepath" }, card: { look: "row", quiet: true, ...(home ? { taps: true as const } : {}) } });
    if (!copy) return thing();
    if (!store.blocks.has(source)) return thing("The original was deleted.");
    const home = containingPage(store, source);
    if (home === this.host.pageID && !trashedRoot(store, source)) return lines.some((l) => l.id === source) ? thing("The original is on this page", home) : thing("The original is on this page, in a closed toggle.");
    const title = (home && this.host.page(home)) || "Untitled";
    if (trashedRoot(store, source)) return thing(`The original is in the Trash (${title}).`);
    return thing("Original in " + title, home);
  }

  private database(b: Block): NativeThing {
    const { store } = this.host, id = b.props?.databaseID, db = id ? store.databases.get(id) : undefined, lead = { symbol: "tablecells" };
    if (!id || !db) {
      if (id && !this.asked.has(id)) {
        this.asked.set(id, "loading");
        void this.host.include(id).catch(() => false).then((ok) => { if (ok) this.asked.delete(id); else this.asked.set(id, "missing"); this.host.later(); });
      }
      return { title: "Database", detail: id && this.asked.get(id) === "loading" ? "Loading…" : id ? "This database is not on this device. Tap to try again." : "This database is not on this device.", lead, card: { look: "row", quiet: true, ...(id && this.asked.get(id) === "missing" ? { taps: true as const } : {}) } };
    }
    const title = plainText(db.title) || "Untitled", views = [...store.views.values()].filter((v) => v.databaseID === id);
    const view = store.views.get(b.props?.viewIDs?.[0] ?? "") ?? views.find((v) => v.blockID === b.id) ?? views[0];
    const found = view && this.rows(id, view);
    const detail = [view?.name, found && `${found.count} ${found.count === 1 ? "page" : "pages"}`].filter(Boolean).join(" · ");
    const rows = found?.rows.map((r): NativeCardRow => ({ id: r.id, title: r.title, ...(r.detail ? { detail: r.detail } : {}), ...(r.done !== undefined ? { lead: { state: r.done ? "done" : "open" } } : r.icon ? { lead: { emoji: r.icon } } : {}) })) ?? [];
    return { title, ...(detail ? { detail } : {}), lead, card: { look: "list", taps: true, rows, ...(found && found.count > rows.length ? { more: `${found.count - rows.length} more` } : {}) } };
  }

  private rows(id: string, view: Parameters<FirstRows>[2]): ReturnType<FirstRows> {
    const { store } = this.host, db = store.databases.get(id)!;
    if (!this.firstRows) {
      // Die Ansichten sind ein eigenes Paket; eine Seite ohne Datenbank lädt es nie.
      void import("@based/database-ui").then((m) => { this.firstRows = m.firstRows; this.host.later(); }, () => undefined);
      return undefined;
    }
    let table = this.tables.get(id);
    if (!table) {
      const made: Table = { engine: new QueryEngine(store), seen: new Map(), off: watchDatabase(store, id, () => { made.engine.reset(); made.seen.clear(); this.host.later(); }) };
      this.tables.set(id, table = made);
    }
    const old = table.seen.get(view.id);
    if (old?.view === view) return old.found;
    const found = this.firstRows(table.engine, db, view, ROWS);
    table.seen.set(view.id, { view, found });
    return found;
  }

  private menu(b: Block): NativeAction[] {
    if (this.host.readOnly() || cmd.isMeetingPart(b)) return [];
    const copy = b.type === "syncedBlock" && typeof b.props?.syncSource === "string" && b.props.syncSource !== b.id;
    return [
      ...(b.type === "code" && plainText(b.text).trim() ? [{ id: "edit", label: "Edit code", symbol: "chevron.left.forwardslash.chevron.right" }] : []),
      ...(b.type === "button" ? [{ id: "edit", label: "Edit button", symbol: "pencil" }] : []),
      ...(b.type === "meeting" ? [{ id: "tap", label: "Rename", symbol: "pencil" }] : []),
      ...(copy ? [{ id: "unsync", label: "Unsync", symbol: "scissors" }] : []),
      { id: "duplicate", label: "Duplicate", symbol: "plus.square.on.square" }, { id: "delete", label: "Delete", symbol: "trash", danger: true },
    ];
  }

  // MARK: Was ein Tipp bewirkt

  /** Zeigt diese Seite den Block? */
  here(id: string): boolean { return cmd.flatPage(this.host.store, this.host.pageID, this.meetings).some((l) => l.id === id); }

  /** Gehört der Block noch zu dieser Seite? Auch, wenn ihn inzwischen ein zugeklappter Abschnitt verbirgt. */
  holds(id: string): boolean { const { store, pageID } = this.host; return this.here(id) || (containingPage(store, id) === pageID && !trashedRoot(store, id)); }

  /** Fragt ein frisch eingefügter Block gleich nach seinem Inhalt? */
  asks(b: Block | undefined): boolean {
    if (!b) return false;
    if (mediaOf(b) || b.type === "bookmark" || b.type === "embed") return !sourced(b);
    return (b.type === "equation" && !b.props?.expression) || (b.type === "code" && !cmd.isFlatText(b) && !plainText(b.text).trim());
  }

  /** `plan`: was die Karte zeigte (`NativeCard.plan`). Ohne ihn gilt, was jetzt dasteht. */
  async act(id: string, what: string, value?: string | null, plan?: string): Promise<NativeThingErrand> {
    const { host } = this, { store } = host, b = store.blocks.get(id);
    if (!b || b.trashedAt !== undefined) return {};
    const still = host.readOnly();
    // Ein später Tipp: Der Block steht inzwischen auf einer anderen Seite. Dort ändert von hier aus niemand etwas.
    if (!still && !this.here(id)) return {};
    if (b.type === "meeting" && what === "delete" && this.meetings.busy(id)) return { say: this.meetings.recordingHere(id) || this.meetings.starting === id ? "Stop the recording first. Then you can delete this meeting." : "This recording is still being transcribed. You can delete the meeting once that is done." };
    if (cmd.isMeetingPart(b) || (b.type === "meeting" && what !== "delete" && what !== "duplicate")) return this.meetings.act(b, what, value ?? undefined);
    if (what === "row") {
      if (b.type === "tableOfContents") return value ? { to: value } : {};
      if (value) host.open(value);
      return {};
    }
    if (what === "tap" && b.type === "button" && !still && plan && plan !== planOf(b)) return { say: OTHER };
    if (what === "tap") return this.tap(b, still);
    if (still) return {};
    if (what === "delete") cmd.deleteBlocks(store, [id]);
    if (what === "duplicate") cmd.duplicateBlocks(store, [id]);
    if (what === "unsync") unsyncCopy(store, id);
    if (what === "edit") { if (b.type === "button") host.web(id); else host.form({ kind: "code", id }); }
    return {};
  }

  private async tap(b: Block, still: boolean): Promise<NativeThingErrand> {
    const { host } = this, media = mediaOf(b);
    if (media) {
      if (!sourced(b)) return still ? {} : { pick: media };
      const asset = b.props?.asset, url = String(b.props?.url ?? ""), name = asset?.name || blockTypeLabel(b);
      if ((media === "audio" || media === "video") && !this.sounds()) return { say: "Stop the recording first. Then this plays." };
      const show = media === "audio" || media === "video" ? media : "file";
      // Was gar nicht anfängt, hält auch nichts anderes an.
      if (show !== "file" && (asset?.size ?? 0) <= SHOW_MAX) this.meetings.hush();
      if (!asset && !url.startsWith(ASSET_URL_PREFIX)) return show === "file" ? { open: web(url) } : { show, name, url: web(url), source: url };
      if ((asset?.size ?? 0) > SHOW_MAX) return { say: `“${name}” is larger than ${MB(SHOW_MAX)}. Open it on your computer.` };
      return { show, name, source: asset?.id ?? url };
    }
    switch (b.type) {
      case "bookmark": case "embed": if (!still) host.form({ kind: "link", id: b.id }); return {};
      case "equation": if (!still) host.form({ kind: "equation", id: b.id }); return {};
      case "code": {
        const code = plainText(b.text);
        if (!code.trim()) { if (!still) host.form({ kind: "code", id: b.id }); return {}; }
        if (codePreviewKind(b.props?.language) === "html") return { html: host.html(code), name: this.htmlName(b, code) };
        const source = diagramSource(code), image = painted(source, () => host.later());
        if (image && "size" in image) return { image: source, name: "Diagram" };
        if (!still) host.form({ kind: "code", id: b.id });
        return {};
      }
      case "databaseInline": {
        const id = b.props?.databaseID;
        if (id && host.store.databases.has(id)) host.open(b.id);
        // Vorhin war sie nicht zu laden, vielleicht fehlte nur die Verbindung.
        else if (id && this.asked.get(id) === "missing") { this.asked.delete(id); host.later(); }
        return {};
      }
      case "syncedBlock": {
        const source = b.props?.syncSource, home = typeof source === "string" ? containingPage(host.store, source) : undefined;
        if (home === host.pageID) return typeof source === "string" && source !== b.id && this.here(source) ? { to: source } : {};
        if (home) host.open(home);
        return {};
      }
      case "button": return still ? {} : this.press(b.id);
    }
    return {};
  }

  /** Wie im Browser (ButtonBlock): ein Lauf auf einmal, und eine Rückfrage hält an, bis jemand „Continue“ sagt. */
  private async press(id: string): Promise<NativeThingErrand> {
    const { store } = this.host;
    if (this.running.has(id) || Date.now() - (this.started.get(id) ?? 0) < 400) return {};
    this.started.set(id, Date.now());
    this.running.add(id);
    const out: NativeThingErrand = {};
    try {
      // Bestätigt ist, was beim Tippen dastand. Hat jemand den Knopf inzwischen geändert oder die Seite gesperrt, läuft nichts weiter.
      const plan = () => planOf(store.blocks.get(id)), meant = plan();
      const stale = (): NativeThingErrand | undefined => (this.host.readOnly() ? out : plan() !== meant || !this.here(id) ? { ...out, say: OTHER } : undefined);
      for (let from = 0, added: Record<number, string> = {}; ;) {
        for (const a of effectiveButtonActions(store.blocks.get(id)?.props).slice(from)) if (a.kind === "addPage" && a.targetID && !store.databases.has(a.targetID)) await this.host.include(a.targetID).catch(() => false);
        const late = stale();
        if (late) return late;
        const { effects, pause } = runButton(store, id, { from, added, pageExists: (p) => this.host.pageExists(p) });
        for (const e of effects) {
          if (e.kind === "open") this.host.open(e.id);
          else if (e.kind === "openURL") out.open = web(e.url);
          else if (e.kind === "focusEnd") out.to = e.id;
          else if (await this.host.confirm({ title: "This button needs setting up", message: "Choose what it does. The page opens in the full editor for that.", action: "Set up", danger: false })) { this.host.web(id); return {}; } else return out;
        }
        if (!pause) return out;
        if (!await this.host.confirm({ title: buttonLabel(store.blocks.get(id)), message: pause.message, action: "Continue", danger: false })) return out;
        from = pause.next;
        added = pause.added;
      }
    } finally { this.running.delete(id); }
  }

  /** Darf jetzt etwas klingen? Die Hülle fragt nach dem Laden noch einmal: Inzwischen kann eine Aufnahme begonnen haben. */
  sounds(): boolean { return !this.host.recording() && !this.meetings.starting; }

  // MARK: Dateien

  /** Das Stück einer Datei ab `at`. Das letzte gibt den Speicher wieder frei. `source`: die Datei, die der Tipp meinte (`NativeThingErrand.source`). */
  async file(id: string, at: number, source?: string): Promise<NativeFilePiece> {
    const b = this.host.store.blocks.get(id), asset = b?.props?.asset, url = String(b?.props?.url ?? ""), key = asset?.id ?? (url.startsWith(ASSET_URL_PREFIX) ? url.slice(ASSET_URL_PREFIX.length) : "");
    if (!b || !key) return { error: "This file is gone." };
    // Aus zwei Fassungen würde eine kaputte Datei: Alle Stücke sind von der, mit der es begann.
    const replaced = { error: "This file was replaced while it loaded. Open it again." };
    if (source && source !== (asset?.id ?? url)) return replaced;
    if (at === 0) this.reading.set(id, { key, name: asset?.name || blockTypeLabel(b), type: asset?.mime ?? "" });
    const now = this.reading.get(id);
    if (now?.key !== key) return replaced;
    if (this.holding?.id !== key) {
      const got = await this.host.asset(key);
      if ("error" in got) return got;
      if (got.bytes.byteLength > SHOW_MAX) return { error: `This file is larger than ${MB(SHOW_MAX)}. Open it on your computer.` };
      this.holding = { id: key, file: new Blob([got.bytes]) };
    }
    const { name, type } = now, { file } = this.holding, end = Math.min(file.size, at + PIECE);
    const data = await base64(file.slice(at, end));
    if (end >= file.size) { this.holding = undefined; this.reading.delete(id); }
    return { name, type, size: file.size, data, ...(end < file.size ? { next: end } : {}) };
  }

  /** Die Hülle holt den Rest dieser Datei nicht mehr, oder sie schickt den Rest nicht mehr. Bis zu 250 MB blieben sonst im Speicher, solange die Seite offen ist. */
  release(id: string): void {
    this.taking.delete(id);
    const key = this.reading.get(id)?.key;
    this.reading.delete(id);
    if (key !== undefined && this.holding?.id === key && ![...this.reading.values()].some((r) => r.key === key)) this.holding = undefined;
  }

  /** Eine ausgewählte Datei, Stück für Stück. Die erste Frage kommt ohne Inhalt: Passt sie überhaupt? `asked`: wofür gewählt
   *  wurde (`pick`). Ohne das gilt die Art, die der Block bei der ersten Frage hatte, bis zum letzten Stück. */
  async take(id: string, name: string, type: string, size: number, at: number, data: string, asked?: string): Promise<{ say?: string; done?: true }> {
    const { store } = this.host, kind = asked ?? (data ? this.taking.get(id)?.kind : undefined) ?? store.blocks.get(id)?.type;
    /** Warum die Datei hier nicht mehr hingehört: Zwischen Auswählen und Hochladen kann ein anderes Gerät den Block geändert haben. */
    const why = (): string | undefined => {
      const b = store.blocks.get(id);
      if (!b || b.trashedAt !== undefined || this.host.readOnly() || b.type !== kind || !mediaOf(b) || !this.here(id)) return "This block is gone.";
      return sourced(b) ? `This block already has a file by now. “${name}” wasn’t added.` : undefined;
    };
    const before = why();
    if (before) { this.taking.delete(id); return { say: before }; }
    const { pieces } = this.taking.get(id) ?? { pieces: new FilePieces(TAKE_MAX, (n) => `“${n}” is larger than ${MB(TAKE_MAX)}. Files of that size can’t be stored.`) };
    this.taking.set(id, { pieces, kind });
    const file = pieces.take(id, name, type, size, at, data);
    if (!(file instanceof File)) { if (file.say) this.taking.delete(id); return file; }
    this.taking.delete(id);
    try {
      const url = await this.host.upload(file);
      const after = why();
      if (after) return { say: after };
      cmd.setBlockProps(store, [id], uploadedProps(url, file), store.blocks.get(id)!.type === "image" ? "Add image" : "Upload");
      return { done: true };
    } catch { return { say: `“${name}” couldn’t be added. Try again.` }; }
  }
}

interface Table { engine: QueryEngine; off: () => void; seen: Map<string, { view: unknown; found: ReturnType<FirstRows> }> }
type FirstRows = typeof import("@based/database-ui").firstRows;
const decode = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };
export const boardLead = (b: Block | undefined, lead: NativeLead): NativeLead => (b && isBoardPage(b) && !("emoji" in lead) ? { symbol: "scribble.variable" } : lead);

/** Zeichen einer Datei nach ihrer Art, wie bei den Anhängen einer Mail. */
function symbolOf(name: string, type: string): string {
  if (/pdf/i.test(type) || /\.pdf$/i.test(name)) return "doc.richtext";
  if (/sheet|excel|csv/i.test(type) || /\.(csv|xlsx?|numbers)$/i.test(name)) return "tablecells";
  if (/zip|compressed/i.test(type)) return "doc.zipper";
  return /^image/i.test(type) ? "photo" : /^video/i.test(type) ? "film" : /^audio/i.test(type) ? "waveform" : "doc";
}
