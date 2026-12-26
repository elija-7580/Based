// Bewusste Abweichungen des TS-Ports von den Golden Fixtures (Swift-Verhalten, das TS absichtlich NICHT nachbildet).
// Die Fixture-Dateien selbst bleiben unverändert (sie werden aus Swift erzeugt); der Runner vergleicht für die
// hier aufgeführten Fälle gegen `output(swift)` statt gegen das Swift-Ergebnis. Jeder Eintrag nennt den Backlog-Eintrag.

export interface Deviation {
  /** Backlog-Eintrag und kurze Begründung. */
  reason: string;
  /** Erwartetes TS-Ergebnis, abgeleitet vom Swift-Ergebnis des Falls. */
  output: (swift: unknown) => unknown;
}

type Block = { type: string; text: string; children: Block[]; props?: Record<string, unknown> };
const b = (type: string, text = "", children: Block[] = [], props?: Record<string, unknown>): Block =>
  props ? { type, text, children, props } : { type, text, children };
const withBlocks = (swift: unknown, blocks: Block[]) => ({ ...(swift as object), blocks });

const mapBlocks = (swift: unknown, f: (x: Block) => Block) => {
  const walk = (list: Block[]): Block[] => list.map((x) => f({ ...x, children: walk(x.children) }));
  return withBlocks(swift, walk((swift as { blocks: Block[] }).blocks));
};

/**
 * Abnahme F3 (22.12.2026): Status-Optionen aus einer CSV stehen nach ihrem Namen in „To-do“, „In progress“ oder
 * „Complete“ und tragen Notions Standardfarben (wie der HTML-Weg). Swift legt alle unter „To-do“.
 */
const statusByName = (swift: unknown): unknown => {
  const x = JSON.parse(JSON.stringify(swift)) as unknown;
  const DONE = ["done", "complete", "completed", "erledigt", "fertig", "closed", "shipped", "abgeschlossen"], DOING = ["progress", "doing", "arbeit", "review", "active", "started"];
  const kind = (n: string) => { const l = n.toLowerCase(); return DONE.some((k) => l.includes(k)) ? "done" : DOING.some((k) => l.includes(k)) && !l.includes("not started") ? "doing" : "todo"; };
  let g = 0;
  const walk = (v: unknown) => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (v === null || typeof v !== "object") return;
    const o = v as { type?: string; options?: { id: string; name: string; color: string }[]; statusGroups?: unknown[] };
    if (o.type === "status" && Array.isArray(o.options) && Array.isArray(o.statusGroups)) {
      const options = o.options;
      for (const opt of options) opt.color = { todo: "gray", doing: "blue", done: "green" }[kind(opt.name)]!;
      o.statusGroups = ([["todo", "To-do", "gray"], ["doing", "In progress", "blue"], ["done", "Complete", "green"]] as const)
        .map(([k, name, color]) => ({ color, id: `g${++g}`, name, optionIDs: options.filter((x) => kind(x.name) === k).map((x) => x.id) }));
      return;
    }
    Object.values(v).forEach(walk);
  };
  walk(x);
  return x;
};
const STATUS_REASON = "Abnahme F3 (22.12.2026): Status aus CSV nach Namen gruppiert („Done“ ist erledigt) statt alles unter „To-do“";

/** Datei (relativ zu fixtures/) → Fallname → Abweichung. */
export const DEVIATIONS: Record<string, Record<string, Deviation>> = {
  "export/export.utc.json": {
    // Swift schreibt „<tag>“ aus dem Text unverändert ins Markdown – ein Leser (und der Import) nimmt es als HTML.
    "Markdown: p-root": {
      reason: "Prüfung Pass 37 (Markdown-Export escapt HTML-artige Tags): „<tag>“ im Text wird „\\<tag>“",
      output: (swift) => (swift as string).replace(/(\*\*fett\*\*.*?) <tag>/, "$1 \\<tag>"),
    },
  },
  "clipboard/clipboard.json": {
    // Swift liest die Hülle `<b style="font-weight:normal">` als fetten Text: Überschriften, Listen und Absätze aus
    // Google Docs landeten in einem einzigen fetten Absatz.
    "einlesen: Google Docs": {
      reason: "22.12.2026: Einfügen aus Google Docs behält Absätze, Listen und Schriftschnitt",
      output: (swift) => ({
        ...(swift as object),
        blocks: [
          { type: "text", text: [{ t: "Fett", m: { b: true } }, { t: " normal" }], children: [] },
          { type: "bulletedList", text: "Punkt", children: [] },
        ],
      }),
    },
  },
  "import/markdown.utc.json": {
    // Swift entnimmt mit `out.popLast()` den Vorgänger einer eingerückten Zeile auch dann, wenn er keine Kinder
    // haben kann – der Block geht verloren (Datenverlust beim Import).
    "parse: Einrückung und Trenner": {
      reason: "BSD-183: dritter Trenner (___) vor eingerückter Liste bleibt erhalten",
      output: (swift) =>
        withBlocks(swift, [
          b("text", "para", [b("text", "indented child")]),
          b("divider"),
          b("divider"),
          b("divider"),
          b("bulletedList", "indented list", [b("bulletedList", "child")]),
        ]),
    },
    "parse: Listen": {
      reason: "BSD-563 (Import-Prüfung): „* [X]“ und eigene Aufgaben-Zustände („- [/]“) sind Aufgaben, kein Aufzählungspunkt mit „[X]“ im Text",
      output: (swift) => mapBlocks(swift, (x) => (x.type === "bulletedList" && x.text === "[X] DONE" ? { ...x, type: "todo", text: "DONE", props: { checked: true } } : x)),
    },
    "parse: Zitat und Hinweise": {
      reason: "BSD-563 (Import-Prüfung): eigene Hinweis-Arten („> [!unknown] x“, in Obsidian erlaubt) werden ein neutraler Hinweis statt eines Zitats mit „[!unknown]“",
      output: (swift) => mapBlocks(swift, (x) => (x.type === "quote" && x.text === "[!unknown] x" ? { ...x, type: "callout", text: "x", props: { icon: "💡", color: "grayBackground" } } : x)),
    },
    "Einzelne Markdown- und CSV-Dateien": {
      reason: "BSD-563 (Import-Prüfung): eine .txt-Datei heißt als Seite „Readme“, nicht „Readme.txt“; " + STATUS_REASON,
      output: (swift) => statusByName(JSON.parse(JSON.stringify(swift).replace('"text":"Readme.txt"', '"text":"Readme"')) as unknown),
    },
    "Notion-Markdown-Export (Ordner)": { reason: STATUS_REASON, output: statusByName },
    "Notion-Markdown-Export (ZIP mit Teil-Archiv)": { reason: STATUS_REASON, output: statusByName },
    "parse: Einrückung nach Code (Swift: Code-Block fällt weg)": {
      reason: "BSD-183: Code-Block vor eingerückter Zeile bleibt erhalten",
      output: (swift) =>
        withBlocks(swift, [b("code", "x", [], { language: "plain text" }), b("text", "indented after code"), b("text", "next")]),
    },
  },
  "import/notion-html.utc.json": {
    // Eine UUID im Titel verdeckte die Kennung, die der Export ans Ende des Dateinamens setzt; zwei solche Seiten fielen zusammen.
    "ImportIDs und Hilfen": {
      reason: "Zweiter Import (26.12.2026): steht hinter einer UUID mit Strichen noch eine Notion-ID ohne Striche, gilt die letzte",
      output: (swift) => (swift as unknown[]).map((x, i) => (i === 7 ? "11111111-1111-1111-1111-111111111111" : x)),
    },
    // Swift zeigt eine verknüpfte Ansicht stillschweigend ohne ihren Filter.
    "Notion-HTML-Export: Sonderfälle": {
      reason: "Abnahme F3 (22.12.2026): der Bericht sagt, dass verknüpfte Ansichten alle Zeilen der Quelle zeigen (Filter stehen nicht im Export)",
      output: (swift) => {
        const x = JSON.parse(JSON.stringify(swift)) as { report: { warnings: string[] } };
        x.report.warnings.push("1 linked database view shows all rows of the source database — filters and sorting of a view aren't part of the export");
        return x;
      },
    },
  },
  "import/notion-api.utc.json": {
    "Dashboard mit Widgets": {
      reason: "Durchsicht Notion-Import (26.12.2026): ein Widget eines Dashboards bestimmt die Zeilenfolge der Datenbank nicht mehr, seine Abfrage entfällt; die Records sind gleich",
      output: (swift) => JSON.parse(JSON.stringify(swift).replace("34 Notion API requests.", "33 Notion API requests.")) as unknown,
    },
  },
};
