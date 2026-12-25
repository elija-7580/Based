// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verbundene Kalender zügig lesen. Vorher holte jeder Blick in den Kalender alle Kalender eines Kontos nacheinander und
// ganz, und die Adresse der Kalender wurde jede Minute neu gesucht. Jetzt je Konto:
//
//   1. eine Anfrage nach der Liste der Kalender, die den Stand jedes Kalenders nennt (CTag und Sync-Token),
//   2. nur für Kalender mit neuem Stand (oder einem Zeitraum, der noch nicht gelesen ist) die Termine, mehrere zugleich.
//
// Nichts verpassen: gemerkte Termine gelten nur, wenn der Server eben denselben Stand genannt hat. Nennt er keinen, wird
// immer ganz gelesen, und spätestens nach einer Viertelstunde auch sonst (falls ein Server
// seinen Stand schon nennt, die Änderung aber noch nicht liefert). Der Stand wird vor den Terminen gelesen: eine
// Änderung dazwischen führt höchstens zu einem Abruf zu viel. Eigene Änderungen verwerfen das Gemerkte des Kalenders.
// Freie Zeiten einer Buchung (`strict`) gehen am Gemerkten vorbei. Alles liegt nur im Speicher.
import { CalDavError, hasGuests, isRecurring, type CalDavCalendar, type CalDavClient, type CalDavObject } from "./caldav.js";
import { openCalendar, type ICSCalendar } from "./ics.js";

interface AccountInfo { id: string }
interface Account<I extends AccountInfo = AccountInfo> { info: I; client: CalDavClient }
export interface CalDavFile {
  url: string; etag?: string | undefined; ics: ICSCalendar;
  /** Gäste oder Wiederholung: in Based nicht änderbar. */
  fixed: boolean;
}
export interface CalDavWindow<I extends AccountInfo = AccountInfo> {
  info: I;
  calendars: Array<{ calendar: CalDavCalendar & { account: string }; files: CalDavFile[] }>;
  error?: unknown;
  /** Noch keine Antwort; das Lesen läuft weiter, und der nächste Aufruf bekommt sein Ergebnis. */
  pending?: true;
}

type Info = CalDavCalendar & { account: string };
type Part = CalDavWindow["calendars"];
/** Ein gelesener (oder gerade gelesener) Zeitraum eines Kalenders. */
interface Span { from: number; to: number; at: number; tag: string | undefined; done: boolean; files: Promise<CalDavFile[]> }
interface State {
  home?: { url: string; at: number };
  list?: { at: number; calendars: Info[] };
  listing?: { at: number; calendars: Promise<Info[]> };
  spans: Map<string, Span[]>;
  /** Laufende und verspätete Antworten je Zeitraum (`partial`). */
  reads: Map<string, { at: number; doneAt?: number; late?: boolean; part: Promise<Part> }>;
  /** Das Konto hat zuletzt nicht oder zu langsam geantwortet: dann warten die anderen kaum noch darauf. */
  slow?: boolean;
  /** Ein als `pending` gemeldetes Lesen ist gescheitert: die anderen Zeiträume fragen den toten Server nicht gleich wieder. */
  dead?: { at: number; error: unknown };
  /** Der Server lehnt ganze Monate ab: nur noch genau das Fenster fragen. */
  exact?: boolean;
}

const MINUTE = 60_000, DAY = 86_400_000;
const HOME_MS = 60 * MINUTE;
const TRUST_MS = 15 * MINUTE;
/** So kurz nach der Liste wird nicht noch einmal gefragt: Startseite und Woche laden beim Öffnen direkt nacheinander. */
const JUST_NOW_MS = 1000;
/** An eine laufende Anfrage hängt sich eine zweite nur an, wenn die erste nicht schon hängt. */
const JOIN_MS = 10_000;
const LATE_MS = MINUTE;
const DEAD_MS = 10_000;
const SPANS = 3;
const PARALLEL = 6;

/** `run` für alle Einträge, höchstens `PARALLEL` zugleich, Ergebnisse in der Reihenfolge der Eingabe. */
export async function pooled<T, R>(items: readonly T[], run: (item: T) => Promise<R>, parallel = PARALLEL): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0, failed = false;
  await Promise.all(Array.from({ length: Math.min(parallel, items.length) }, async () => {
    while (next < items.length && !failed) {
      const i = next++;
      try { out[i] = await run(items[i]!); } catch (e) { failed = true; throw e; }
    }
  }));
  return out;
}

/** Ganze Monate um das Fenster, damit Blättern und die Startseite denselben Zeitraum treffen. Lange Fenster bleiben, wie sie sind. */
function around(from: number, to: number): { from: number; to: number } {
  if (to - from > 62 * DAY) return { from, to };
  const a = new Date(from - 15 * DAY), b = new Date(to + 15 * DAY);
  return { from: Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), 1), to: Date.UTC(b.getUTCFullYear(), b.getUTCMonth() + 1, 1) };
}

const fileOf = (o: CalDavObject): CalDavFile => ({ url: o.url, ...(o.etag ? { etag: o.etag } : {}), ics: openCalendar(o.ics), fixed: hasGuests(o.ics) || isRecurring(o.ics) });

export class CalDavCache {
  private readonly states = new Map<string, State>();
  private readonly cacheMs: number;
  private readonly now: () => number;
  private readonly graceMs: number;

  constructor(opts: { cacheMs?: number; now?: () => number; /** So lange warten die anderen auf ein langsames Konto (`partial`). */ graceMs?: number } = {}) {
    this.cacheMs = opts.cacheMs ?? MINUTE;
    this.now = opts.now ?? Date.now;
    this.graceMs = opts.graceMs ?? 2500;
  }

  private state(id: string): State {
    let s = this.states.get(id);
    if (!s) this.states.set(id, (s = { spans: new Map(), reads: new Map() }));
    return s;
  }

  /** Konto entfernt: nichts davon behalten. */
  forget(id: string): void { this.states.delete(id); }

  /** Based hat in diesem Kalender geschrieben: Gemerktes und gerade Laufendes daraus zählt nicht mehr. */
  changed(id: string, calendarURL: string): void {
    const s = this.states.get(id);
    if (!s) return;
    s.spans.delete(calendarURL);
    s.reads.clear();
    delete s.listing;
    if (s.list) s.list = { ...s.list, at: Math.min(s.list.at, this.now() - JUST_NOW_MS - 1) };
  }

  /** Die Kalender eines Kontos, höchstens eine Minute alt. */
  async calendars(a: Account): Promise<Info[]> {
    const hit = this.state(a.info.id).list;
    return hit && this.now() - hit.at < this.cacheMs ? hit.calendars : this.ask(a);
  }

  /** Die Liste der Kalender jetzt vom Server; gleichzeitige Aufrufe teilen sich eine Anfrage. */
  private ask(a: Account): Promise<Info[]> {
    const s = this.state(a.info.id), at = this.now();
    if (s.listing && at - s.listing.at < JOIN_MS) return s.listing.calendars;
    const home = s.home && at - s.home.at < HOME_MS ? s.home : undefined;
    const listing = { at, calendars: undefined as unknown as Promise<Info[]> };
    listing.calendars = (async () => {
      try {
        const found = (await a.client.calendars(home?.url)).map((c) => ({ ...c, account: a.info.id }));
        if (a.client.home) s.home = home?.url === a.client.home ? home : { url: a.client.home, at };
        // `at` ist der Beginn der Anfrage: so alt kann der genannte Stand sein.
        if (s.listing === listing) s.list = { at, calendars: found };
        return found;
      } catch (e) {
        delete s.home;
        throw e;
      } finally {
        if (s.listing === listing) delete s.listing;
      }
    })();
    s.listing = listing;
    return listing.calendars;
  }

  /** Ein gemerkter Zeitraum, der das Fenster ganz enthält und noch zum Stand des Kalenders passt. */
  private covering(s: State, c: Info, from: number, to: number): Span | undefined {
    const age = (x: Span) => this.now() - x.at;
    return s.spans.get(c.url)?.find((x) => x.from <= from && x.to >= to && x.tag === c.tag
      && (x.done ? c.tag !== undefined && age(x) < TRUST_MS : age(x) < JOIN_MS));
  }

  private files(a: Account, s: State, c: Info, from: number, to: number): Promise<CalDavFile[]> {
    const hit = this.covering(s, c, from, to);
    // Musste der Server doch genau gefragt werden, deckt die mitgelesene Antwort dieses Fenster womöglich nicht mehr ab.
    if (hit) return hit.files.then((files) => (hit.from <= from && hit.to >= to ? files : this.files(a, s, c, from, to)));
    // Ohne Stand lässt sich nichts merken: dann nur das, was gefragt ist.
    const wide = c.tag === undefined || s.exact ? { from, to } : around(from, to);
    const span: Span = { ...wide, at: this.now(), tag: c.tag, done: false, files: this.report(a, c, wide, { from, to }, (exact) => { s.exact = true; Object.assign(span, exact); }) };
    const drop = () => { const left = s.spans.get(c.url)?.filter((x) => x !== span); if (left) s.spans.set(c.url, left); };
    s.spans.set(c.url, [span, ...(s.spans.get(c.url) ?? []).filter((x) => x.tag === c.tag && !(x.done && x.from >= span.from && x.to <= span.to))].slice(0, SPANS));
    span.files.then(() => { span.done = true; if (c.tag === undefined) drop(); }, drop);
    return span.files;
  }

  private async report(a: Account, c: Info, wide: { from: number; to: number }, exact: { from: number; to: number }, narrowed: (w: { from: number; to: number }) => void): Promise<CalDavFile[]> {
    if (wide.from !== exact.from || wide.to !== exact.to) {
      try {
        return (await a.client.objects(c.url, wide.from, wide.to, { whole: true })).map(fileOf);
      } catch (e) {
        // Zu viel auf einmal für diesen Server: genau das Fenster, wie früher. Anmeldung und Netz sind echte Gründe.
        if (!(e instanceof CalDavError) || [0, 401, 404].includes(e.status)) throw e;
        narrowed(exact);
      }
    }
    return (await a.client.objects(c.url, exact.from, exact.to)).map(fileOf);
  }

  private async read(a: Account, from: number, to: number, strict: boolean): Promise<Part> {
    if (strict) return pooled(await this.calendars(a), async (calendar) => ({ calendar, files: (await a.client.objects(calendar.url, from, to)).map(fileOf) }));
    const s = this.state(a.info.id), list = s.list, age = list ? this.now() - list.at : Infinity;
    // Ohne Gemerktes bringt eine neue Liste nichts, dann gilt sie wie sonst eine Minute.
    const enough = list && (age < JUST_NOW_MS || (age < this.cacheMs && !list.calendars.some((c) => this.covering(s, c, from, to))));
    const calendars = enough ? list.calendars : await this.ask(a);
    return pooled(calendars, async (calendar) => ({ calendar, files: await this.files(a, s, calendar, from, to) }));
  }

  /** Wie `read`, aber der nächste Aufruf für denselben Zeitraum bekommt eine Antwort, die zu spät kam. */
  private lasting(a: Account, from: number, to: number) {
    const s = this.state(a.info.id), key = `${from}-${to}`, at = this.now();
    for (const [k, r] of s.reads) if (r.doneAt !== undefined && at - r.doneAt > LATE_MS) s.reads.delete(k);
    const known = s.reads.get(key);
    if (known && (known.doneAt === undefined || known.late)) {
      if (known.doneAt !== undefined) s.reads.delete(key);
      return known;
    }
    const dead = s.dead && at - s.dead.at < DEAD_MS ? s.dead : undefined;
    const entry: { at: number; doneAt?: number; late?: boolean; part: Promise<Part> } = { at, part: dead ? Promise.reject(dead.error) : this.read(a, from, to, false) };
    s.reads.set(key, entry);
    const end = () => {
      entry.doneAt = this.now();
      if (!entry.late && s.reads.get(key) === entry) s.reads.delete(key);
    };
    entry.part.then(() => { delete s.slow; delete s.dead; end(); }, (error: unknown) => {
      if (error instanceof CalDavError && error.status === 0) {
        s.slow = true;
        if (entry.late) s.dead = { at: this.now(), error };
      }
      end();
    });
    return entry;
  }

  /**
   * Die Termine aller Konten in einem Zeitraum. Ein Konto mit Fehler hält die anderen nicht auf. `partial`: auch ein
   * langsames nicht; hat ein anderes geantwortet, steht es nach kurzer Zeit als `pending` da. `strict`: am Gemerkten
   * vorbei, und jeder Fehler wirft.
   */
  async window<I extends AccountInfo>(accounts: ReadonlyArray<Account<I>>, from: number, to: number, o: { strict?: boolean; partial?: boolean } = {}): Promise<CalDavWindow<I>[]> {
    for (const id of [...this.states.keys()]) if (!accounts.some((a) => a.info.id === id)) this.states.delete(id);
    if (o.strict) return Promise.all(accounts.map(async (a) => ({ info: a.info, calendars: await this.read(a, from, to, true) })));
    if (!o.partial || accounts.length < 2) {
      return Promise.all(accounts.map(async (a): Promise<CalDavWindow<I>> => {
        try { return { info: a.info, calendars: await this.read(a, from, to, false) }; } catch (error) { return { info: a.info, calendars: [], error }; }
      }));
    }
    const runs = accounts.map((a) => {
      const entry = this.lasting(a, from, to), state = this.state(a.info.id);
      const run = { a, state, entry, result: undefined as CalDavWindow<I> | undefined, settled: Promise.resolve() };
      run.settled = entry.part.then((calendars) => { run.result = { info: a.info, calendars }; }, (error: unknown) => {
        run.result = { info: a.info, calendars: [], error };
      });
      return run;
    });
    const all = Promise.all(runs.map((r) => r.settled));
    const good = Promise.any(runs.map((r) => r.entry.part)).then(() => undefined, () => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const patience = good.then(() => {
      const waits = runs.filter((r) => !r.result).map((r) => (r.state.slow ? this.graceMs / 8 : this.graceMs) - (this.now() - r.entry.at));
      return new Promise<void>((resolve) => { timer = setTimeout(resolve, Math.max(0, ...waits)); });
    });
    await Promise.race([all, patience]);
    clearTimeout(timer);
    return runs.map((r) => {
      if (r.result) return r.result;
      r.entry.late = true;
      r.state.slow = true;
      return { info: r.a.info, calendars: [], pending: true };
    });
  }
}
