// BSD-199 / ADR 0013 §7: umkehrbare Platzhalter. Der Anbieter sieht nur `<PERSON_1>`, `<IBAN_1>` …; die Zuordnung
// bleibt in Based (nur im Speicher dieses Chats) und wird in Antworten und Aktionen (Tool-Argumente) wieder
// eingesetzt. Dieselbe Stelle bekommt im ganzen Chat denselben Platzhalter. Stufe 2 (lokales Modell) hängt sich
// über `RedactModel` ein; ohne Modell wirken nur die Regeln.
import type { JSONValue } from "@based/core";
import { detectSensitive, resolveOverlaps, type Detection, type RedactKind, type RuleOptions } from "./rules.js";

/** Austauschbares lokales Erkennungsmodell (z. B. ein Privacy-Filter im Worker). Nie ein fremder Server. */
export interface RedactModel {
  readonly id: string;
  detect(text: string, signal?: AbortSignal): Promise<Omit<Detection, "value">[]>;
}

export interface RedactorOptions extends RuleOptions {
  /** Angaben, die der Mensch für diese Nachricht ausdrücklich im Klartext freigegeben hat. */
  except?: ReadonlySet<string>;
  model?: RedactModel | undefined;
}

export interface RedactResult {
  text: string;
  detections: Detection[];
}

// Auch ohne spitze Klammern (Modelle lassen sie gern weg) oder mit maskierten (Markdown `\\<`, HTML `&lt;`), aber nie
// mitten in einem Wort.
const PLACEHOLDER = /(?:\\?<|&lt;)?\b(PERSON|EMAIL|PHONE|IBAN|CARD|ADDRESS|SECRET)_(\d{1,6})\b(?:\\?>|&gt;)?/g;

const placeholders = (text: string): string[] => [...text.matchAll(PLACEHOLDER)].map((m) => `<${m[1]}_${m[2]}>`);

/** Steht in `answer` ein Platzhalter, der nicht schon in `asked` stand? Dann fehlen dort echte Angaben. */
export function hasStrayPlaceholder(answer: string, asked: string): boolean {
  const names = (s: string) => [...s.matchAll(PLACEHOLDER)].map((m) => `${m[1]}_${m[2]}`);
  const known = new Set(names(asked));
  return names(answer).some((n) => !known.has(n));
}

/** Zeichen, deren Fundstellen gemerkt bleiben (zweimal: neue und alte Hälfte). */
const FOUND_LIMIT = 4_000_000;

const rulesKey = (o: RedactorOptions) => JSON.stringify([o.names ?? [], o.kinds ? [...o.kinds].sort() : null]);

export class Redactor {
  private byValue = new Map<string, string>();
  private byPlaceholder = new Map<string, { kind: RedactKind; value: string }>();
  private counters = new Map<RedactKind, number>();
  /** Platzhalter, die seit `beginTurn` benutzt wurden (für „n details redacted“). */
  private used = new Set<string>();
  /** Standen schon so im Text des Menschen: diese Nummern vergibt der Redactor nicht. */
  private taken = new Set<string>();
  /** Davon kamen diese nicht vom Modell: aus der Nachricht, einer Seite oder einem Werkzeug. */
  private given = new Set<string>();

  /**
   * Fundstellen je Text. Jeder Modellschritt schwärzt den ganzen Verlauf neu; die Regeln laufen nur über Texte, die
   * noch nicht dran waren. Gemerkt wird nur, was die Regeln finden (hängt allein an Text, Namen und Arten); was
   * freigegeben ist und welcher Platzhalter gilt, entscheidet sich weiter bei jedem Aufruf. Zwei Hälften: ist die neue
   * voll, fällt die alte weg.
   */
  private found = new Map<string, readonly Detection[]>();
  private foundBefore = new Map<string, readonly Detection[]>();
  private foundSize = 0;

  private foundRules: string;

  constructor(private opts: RedactorOptions = {}) {
    this.foundRules = rulesKey(opts);
  }

  private detect(text: string): readonly Detection[] {
    const known = this.found.get(text);
    if (known) return known;
    const detections = this.foundBefore.get(text) ?? detectSensitive(text, this.opts);
    if (this.foundSize + text.length > FOUND_LIMIT) {
      this.foundBefore = this.found;
      this.found = new Map();
      this.foundSize = 0;
    }
    this.found.set(text, detections);
    this.foundSize += text.length;
    return detections;
  }

  /** Namen/Arten ändern (z. B. neue Workspace-Personen); die Zuordnung bleibt. */
  configure(opts: RedactorOptions) {
    this.opts = opts;
    // Jede Nachricht stellt neu ein, meist dasselbe: verworfen wird nur, wenn sich Namen oder Arten geändert haben.
    const rules = rulesKey(opts);
    if (rules === this.foundRules) return;
    this.foundRules = rules;
    this.found.clear();
    this.foundBefore.clear();
    this.foundSize = 0;
  }

  beginTurn() {
    this.used.clear();
  }

  /** Was in diesem Turn ersetzt wurde: Anzahl je Art. */
  turnSummary(): { count: number; kinds: Partial<Record<RedactKind, number>> } {
    const kinds: Partial<Record<RedactKind, number>> = {};
    for (const p of this.used) {
      const k = this.byPlaceholder.get(p)!.kind;
      kinds[k] = (kinds[k] ?? 0) + 1;
    }
    return { count: this.used.size, kinds };
  }

  /** Alle Zuordnungen (zum Nachsehen im Chat). */
  entries(): { placeholder: string; kind: RedactKind; value: string }[] {
    return [...this.byPlaceholder].map(([placeholder, v]) => ({ placeholder, ...v }));
  }

  private placeholderFor(kind: RedactKind, value: string): string {
    const key = kind + "\u0000" + (kind === "EMAIL" ? value.toLowerCase() : value.replace(/\s+/g, " "));
    let p = this.byValue.get(key);
    if (!p) {
      let n = (this.counters.get(kind) ?? 0) + 1;
      while (this.taken.has(`<${kind}_${n}>`)) n += 1;
      this.counters.set(kind, n);
      p = `<${kind}_${n}>`;
      this.byValue.set(key, p);
      this.byPlaceholder.set(p, { kind, value });
    }
    this.used.add(p);
    return p;
  }

  private apply(text: string, detections: readonly Detection[]): string {
    let out = "";
    let last = 0;
    for (const d of detections) {
      // Umfasst die Fundstelle einen schon gesetzten Platzhalter, gehört dessen Wert zur Zuordnung.
      out += text.slice(last, d.start) + this.placeholderFor(d.kind, this.restore(d.value));
      last = d.end;
    }
    return out + text.slice(last);
  }

  /** Nur Regeln (synchron). Bereits gesetzte Platzhalter bleiben unangetastet. */
  redact(text: string): RedactResult {
    if (!text) return { text, detections: [] };
    const detections = this.open(text, this.detect(text));
    return { text: this.apply(text, detections), detections };
  }

  /** Regeln und – falls vorhanden – das lokale Modell. */
  async redactAsync(text: string, signal?: AbortSignal): Promise<RedactResult> {
    if (!text || !this.opts.model) return this.redact(text);
    const rules = this.detect(text);
    const fromModel = (await this.opts.model.detect(text, signal)).map((d) => ({ ...d, value: text.slice(d.start, d.end) }));
    const detections = this.open(text, resolveOverlaps([...rules, ...fromModel]).filter((d) => d.value.trim()));
    return { text: this.apply(text, detections), detections };
  }

  /**
   * Was davon noch zu ersetzen ist. Ausgenommen ist nur, was ganz in einem Platzhalter liegt: In
   * `eva+PERSON_1@example.org` steht einer mitten in einer echten Adresse, und die bleibt eine Fundstelle.
   */
  private open(text: string, found: readonly Detection[]): Detection[] {
    this.reserve(text);
    const spans = [...text.matchAll(PLACEHOLDER)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
    return found.filter((d) => !this.opts.except?.has(d.value) && !spans.some((s) => s.start <= d.start && d.end <= s.end));
  }

  /** Was in `text` schon wie ein Platzhalter aussieht, wird nicht noch einmal vergeben. `given`: Das Modell schrieb es nicht. */
  reserve(text: string, given = false) {
    for (const p of placeholders(text)) {
      if (this.byPlaceholder.has(p)) continue;
      this.taken.add(p);
      if (given) this.given.add(p);
    }
  }

  /** Steht in `text` ein Platzhalter, zu dem es keine Angabe gibt und der auch nicht aus den Unterlagen stammt? */
  hasStray(text: string): boolean {
    return placeholders(text).some((p) => !this.given.has(p));
  }

  /** Die Platzhalter dieses Redactors, die in `text` stehen: nur sie darf die Antwort darauf zurückbekommen. */
  issuedIn(text: string): Set<string> {
    return new Set(placeholders(text).filter((p) => this.byPlaceholder.has(p)));
  }

  /** Platzhalter zurück in echte Werte; unbekannte bleiben stehen, mit `allowed` auch alle anderen. */
  restore(text: string, allowed?: ReadonlySet<string>): string {
    if (!text || this.byPlaceholder.size === 0) return text;
    return text.replace(PLACEHOLDER, (all, kind: string, n: string) => {
      const p = `<${kind}_${n}>`;
      return allowed && !allowed.has(p) ? all : this.byPlaceholder.get(p)?.value ?? all;
    });
  }

  /** Strings in JSON (Tool-Argumente) ersetzen bzw. zurücktauschen. */
  redactJSON(v: JSONValue): JSONValue {
    return mapStrings(v, (s) => this.redact(s).text);
  }
  restoreJSON(v: JSONValue, allowed?: ReadonlySet<string>): JSONValue {
    return mapStrings(v, (s) => this.restore(s, allowed));
  }

  /**
   * Rücktausch für gestreamte Teilstücke: ein Platzhalter, der über zwei Deltas geht („<PERS“ + „ON_1>“), wird
   * zurückgehalten, bis er vollständig ist.
   */
  streamRestorer(allowed?: ReadonlySet<string>): { push(delta: string): string; flush(): string } {
    let pending = "";
    return {
      push: (delta: string) => {
        pending += delta;
        // Ab dem letzten möglichen Anfang eines Platzhalters zurückhalten.
        const m = /<?[A-Z]{0,7}(?:_\d{0,6})?>?$/.exec(pending);
        let cut = pending.length;
        if (m && m[0].length > 0 && !/>$/.test(m[0])) cut = m.index;
        const ready = pending.slice(0, cut);
        pending = pending.slice(cut);
        return this.restore(ready, allowed);
      },
      flush: () => {
        const out = this.restore(pending, allowed);
        pending = "";
        return out;
      },
    };
  }
}

const FIELD = /^[a-z][A-Za-z0-9_]*$/;

function mapStrings(v: JSONValue, f: (s: string) => string): JSONValue {
  if (typeof v === "string") return f(v);
  if (Array.isArray(v)) return v.map((x) => mapStrings(x, f));
  if (v !== null && typeof v === "object") {
    const out: { [k: string]: JSONValue } = {};
    for (const [k, x] of Object.entries(v)) {
      // Schlüssel können Inhalt sein („anna@example.org“: …). Feldnamen eines Werkzeugs bleiben, wie sie sind.
      let key = FIELD.test(k) ? k : f(k);
      for (let n = 2; Object.hasOwn(out, key); n++) key = `${f(k)} (${n})`;
      out[key] = mapStrings(x, f);
    }
    return out;
  }
  return v;
}
