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
const STAMP_REASON = "Zweiter Import (26.12.2026): die Zeitspalte, die nur ein Filter braucht, ist in Tabellen verborgen statt von selbst zu erscheinen";
const STAMP_COLUMN = "1cedeb66-1b9a-5cdc-9758-a07cbb65639d";

function hiddenStampColumn(swift: unknown): unknown {
  const x = structuredClone(swift);
  const all: Record<string, unknown>[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === "object" && v !== null) { all.push(v as Record<string, unknown>); Object.values(v).forEach(walk); }
  };
  walk(x);
  const listed = (o: Record<string, unknown>) => (Array.isArray(o.properties) ? (o.properties as { id?: string }[]) : []);
  const db = all.find((o) => o.databaseID === undefined && listed(o).some((p) => p.id === STAMP_COLUMN));
  for (const o of all) {
    if (o.type === "table" && db !== undefined && o.databaseID === db.id && !listed(o).some((p) => p.id === STAMP_COLUMN)) o.properties = [...listed(o), { id: STAMP_COLUMN, visible: false }];
  }
  return x;
}

const KEEP_REASON = "GitHub #622 (02.01.2027): Ein erneuter Import legt Seiten, die in der Quelle fehlen, nicht mehr in den Papierkorb; der Bericht nennt Behaltenes und Entferntes";
type Reimported = { records: { data: { id: string; trashedAt?: unknown } }[]; result: { warnings: string[] } | null };

/** Das letzte Ergebnis ohne „trashedAt“ an `kept`, mit den Berichtszeilen nach „Updated …“. */
function keepsPages(swift: unknown, lines: string[], kept?: string): unknown {
  const x = structuredClone(swift) as Reimported[], last = x.at(-1)!;
  for (const r of last.records) if (r.data.id === kept) delete r.data.trashedAt;
  last.result!.warnings.splice(1, 0, ...lines);
  return x;
}
const REMOVED_ONE = "Removed 1 unchanged block from an earlier import because its page no longer has it.";

export const DEVIATIONS: Record<string, Record<string, Deviation>> = {
  "import/reimport.json": {
    "in Notion gelöscht: nur unverändert weg": { reason: KEEP_REASON, output: (swift) => keepsPages(swift, [REMOVED_ONE, "Not in this export, kept: 1 page, row or database: “Sub”."], "11111111-0000-0000-0000-000000000002") },
    "entfernter Block rettet Unterseite in den Papierkorb": { reason: KEEP_REASON, output: (swift) => keepsPages(swift, [REMOVED_ONE, "Not in this export, kept: 1 page, row or database: “Inside”."], "11111111-0000-0000-0000-000000000002") },
  },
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
    "Voller Import (Seiten, Blöcke, Datenbanken, Views, Dateien, 429)": { reason: STAMP_REASON, output: hiddenStampColumn },
    "Dashboard mit Widgets": {
      reason: "Durchsicht Notion-Import (26.12.2026): ein Widget eines Dashboards bestimmt die Zeilenfolge der Datenbank nicht mehr, seine Abfrage entfällt; " + STAMP_REASON,
      output: (swift) => hiddenStampColumn(JSON.parse(JSON.stringify(swift).replace("34 Notion API requests.", "33 Notion API requests."))),
    },
    "Kartenansicht und Orte": { reason: STAMP_REASON, output: hiddenStampColumn },
    "Alles Freigegebene (Suche)": { reason: STAMP_REASON, output: hiddenStampColumn },
    "Reimport aktualisiert an Ort und Stelle (BSD-32)": {
      reason: `${STAMP_REASON}; ${KEEP_REASON}`,
      output: (swift) => { const x = hiddenStampColumn(swift) as { reports: { warnings: string[] }[] }; x.reports.at(-1)!.warnings.splice(1, 0, REMOVED_ONE); return x; },
    },
  },
};
