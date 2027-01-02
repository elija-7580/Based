// Erwähnungen hinter „@“ und „[[“: was vorgeschlagen wird und was die Wahl in den Text schreibt. Der Block-Editor und die
// iPhone-App (apps/web/src/mobile/pageText.ts) nehmen dieselben Regeln.
import { blockCommands as cmd, countSearchFail, dateMentionValue, dateSuggestions, insertPage, type EditorFocus, type EditorTextRange, type SearchFails, type WorkspaceStore } from "@based/core";
import type { ObjectDirectory, ObjectMentionRef, PageDirectory, PageRef } from "../ui/env.js";

/** Etappe 3: Treffer im @-Menü nach Art gruppiert (Reihenfolge der Arten nach ihrem besten Treffer). */
function groupByKind(refs: ObjectMentionRef[]): ObjectMentionRef[] {
  const order: string[] = [];
  for (const r of refs) if (!order.includes(r.noun)) order.push(r.noun);
  return order.flatMap((n) => refs.filter((r) => r.noun === n));
}

export type MentionItem = { kind: "page"; ref: PageRef } | { kind: "object"; ref: ObjectMentionRef } | { kind: "date"; label: string; date: Date; remind?: boolean } | { kind: "new"; title: string };

/**
 * Datumsvorschläge hinter „@“ (BSD-407 Teil 6.4, wie im alten Editor): Today/Tomorrow, Wochentage, getippte Daten; „remind
 * …“ (z. B. „@remind fri“) setzt die Erinnerungs-Flagge. Ohne Eingabe kommt dazu „Remind me tomorrow“.
 */
export function mentionDates(query: string, now: Date): Extract<MentionItem, { kind: "date" }>[] {
  const q = query.trim();
  const remind = /^remind(?:\s+me)?(?:\s+(.*))?$/i.exec(q);
  if (remind) return dateSuggestions(remind[1] ?? "tomorrow", now).slice(0, 4).map((d) => ({ kind: "date", label: "Remind me · " + d.label, date: d.date, remind: true }));
  const out: Extract<MentionItem, { kind: "date" }>[] = dateSuggestions(q, now).slice(0, q ? 4 : 2).map((d) => ({ kind: "date", label: d.label, date: d.date }));
  if (q === "") {
    const t = dateSuggestions("tomorrow", now)[0];
    if (t) out.push({ kind: "date", label: "Remind me · Tomorrow", date: t.date, remind: true });
  }
  return out;
}

/** `failed`: Die Seitensuche hat nicht geantwortet. Dann fehlen Seiten, und niemand weiß, ob es die gesuchte schon gibt. */
export interface MentionResult { items: MentionItem[]; failed: boolean }

/** Vorschläge zu `query`. `wiki`: hinter „[[“ nur Seiten. */
export async function findMentions(store: WorkspaceStore, pageID: string, query: string, from: { pages?: PageDirectory | undefined; objects?: ObjectDirectory | undefined; wiki?: boolean; mayCreate: boolean }): Promise<MentionResult> {
  const { pages, objects, wiki } = from;
  let failed = false;
  const [found, things] = await Promise.all([
    (pages?.search(query) ?? Promise.resolve([] as PageRef[])).catch(() => { failed = true; return [] as PageRef[]; }),
    // Etappe 3: Aufgaben, Personen, Calls, Mails, Dateien, Agenten … (nur hinter „@“, nicht in „[[“)
    !wiki && objects ? objects.search(query).catch(() => [] as ObjectMentionRef[]) : Promise.resolve([] as ObjectMentionRef[]),
  ]);
  // wie im alten Editor: die eigene Seite, Papierkorb und gelöschte Seiten werden nicht vorgeschlagen
  // Ein Ding, das zugleich eine Datenbankzeile ist (Person, Firma), steht nur einmal da: als Ding, das an seiner Heimat öffnet.
  // Eine archivierte ist kein Vorschlag, auch nicht als ihre Datenbankzeile
  const typed = new Set(things.map((t) => decodeURIComponent(t.link.slice(t.link.lastIndexOf("/") + 1))));
  const hits = found.filter((p) => p.id !== pageID && !p.trashed && !p.missing && !typed.has(p.id) && !objects?.hidden?.(p.id)).slice(0, 8);
  const items: MentionItem[] = [...hits.map((ref) => ({ kind: "page" as const, ref })), ...groupByKind(things.slice(0, 8)).map((ref) => ({ kind: "object" as const, ref })), ...(wiki ? [] : mentionDates(query, new Date()))];
  // BSD-407 Teil 6.4: „New page“ legt eine Unterseite dieser Seite an und erwähnt sie (wie im alten Editor). Nicht nach einer
  // gescheiterten Suche: Die Seite gäbe es sonst womöglich doppelt.
  const title = query.trim();
  if (from.mayCreate && !failed && title && !/^remind\b/i.test(title)) items.push({ kind: "new", title });
  return { items, failed };
}

/** Was im Menü steht und welche Zeile gewählt ist; -1: keine. */
export interface MentionRows extends SearchFails { items: MentionItem[]; index: number }
/** Wählbare Zeilen: die Treffer, nach einer gescheiterten Suche dazu „Retry“ (Platz `items.length`, gezeigt über dem ersten). */
export const mentionRows = (s: MentionRows) => s.items.length + (s.fails ? 1 : 0);
export function mentionStep(s: MentionRows, key: "ArrowDown" | "ArrowUp"): number {
  const rows = mentionRows(s);
  if (s.index < 0) return key === "ArrowDown" ? 0 : rows - 1;
  return (s.index + (key === "ArrowDown" ? 1 : rows - 1)) % rows;
}
const sameItem = (a: MentionItem, b: MentionItem): boolean =>
  a.kind === "page" ? b.kind === "page" && a.ref.id === b.ref.id
  : a.kind === "object" ? b.kind === "object" && a.ref.link === b.ref.link
  : a.kind === "date" ? b.kind === "date" && a.label === b.label && !a.remind === !b.remind
  : b.kind === "new";
/**
 * Ohne Treffer gilt Enter zunächst dem Text. Nach „Retry“ bleibt der inzwischen gewählte Treffer gewählt, wo immer er in der
 * neuen Antwort steht. Fehlt er dort, gilt nach erneutem Scheitern „Retry“, sonst der erste Treffer.
 */
export function mentionAnswer(s: MentionRows, { items, failed }: MentionResult, retried: boolean): MentionRows {
  let index = failed && !items.length ? -1 : 0;
  if (retried) {
    const chosen = s.items[s.index], now = chosen ? items.findIndex((i) => sameItem(i, chosen)) : -1;
    if (now >= 0) index = now;
    else if (failed) index = items.length;
  }
  return { items, index, ...(failed ? countSearchFail(s, { now: Date.now(), retried }) : { fails: 0 }) };
}

/** Was die Wahl in den Text schreibt; „New page“ legt die Seite dabei an. */
export function mentionOf(store: WorkspaceStore, pageID: string, item: MentionItem): { mention: NonNullable<cmd.Run["mention"]>; label: string } | undefined {
  if (item.kind === "page") return { mention: { page: { _0: item.ref.id } }, label: item.ref.title || "Untitled" };
  if (item.kind === "object") return { mention: { link: { _0: item.ref.link } }, label: item.ref.title || "Untitled" };
  if (item.kind === "date") return { mention: { date: { _0: dateMentionValue(item.date, item.remind === true) } }, label: "@" + item.label };
  let id: string | undefined;
  store.transact("New page", (tx) => { id = insertPage(store, tx, { parent: pageID, title: item.title }); });
  return id ? { mention: { page: { _0: id } }, label: item.title } : undefined;
}

/** Die Wahl in den Text setzen, an die Stelle von „@…“. */
export function placeMention(store: WorkspaceStore, pageID: string, range: EditorTextRange, item: MentionItem): EditorFocus | undefined {
  const m = mentionOf(store, pageID, item);
  return m && cmd.insertMention(store, range, m.mention, m.label);
}
