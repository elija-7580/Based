// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Große Bestände im Vertrieb (#734, #735): 10 000 Kontakte mit ihren Firmen und Deals sowie 100 000 Deals mit Summen.
// Ohne Browser, direkt auf dem Store. Hier und nicht bei den Unit-Tests, damit `ts-fast` nicht jedes Mal darauf wartet:
// Der CI-Job `perf` führt die Fälle aus, einzeln auch der Workflow `CI` mit `only=crm-scale.spec.ts`, `times=1`.
// Zahlen und Zuordnungen sind hart geprüft, Zeit und Speicher werden nur berichtet.
import { expect, test } from "@playwright/test";
import { keysBetween, makeBlock, MemoryPersistence, WorkspaceStore, dbops } from "@based/core";
import {
  P, createPipeline, dateValue, deals, exportDeals, importContacts, overview, pv, salesSummary, transferDeals, type PipelineSummary, type Tracks,
} from "@based/brain/crm";
import { contactsFromCSV, dealsCSV, dealsFromCSV, peopleCSV, salesCSV, toCSV, type Parsed } from "../src/customers/csv.js";

const CONTACTS = 10_000;
const COMPANIES = 100;
const DEALS = 100_000;
const MB = 1024 * 1024;

const newStore = (node: string): WorkspaceStore => new WorkspaceStore({ node, persistence: new MemoryPersistence() });

/** Misst einen Schritt und schreibt Dauer und Speicherzuwachs ins Protokoll. */
function measured<T>(label: string, run: () => T): T {
  const info = test.info();
  const heap = process.memoryUsage().heapUsed, start = performance.now();
  const result = run();
  const ms = Math.round(performance.now() - start);
  const text = `${label}: ${ms} ms, Heap ${Math.round((process.memoryUsage().heapUsed - heap) / MB)} MB mehr, gesamt ${Math.round(process.memoryUsage().heapUsed / MB)} MB`;
  info.annotations.push({ type: "crm-scale", description: text });
  console.log(`[${info.project.name}] ${text}`);
  return result;
}

function rowsOf<T>(parsed: Parsed<T>): T[] {
  if ("error" in parsed) throw new Error(parsed.error);
  return parsed.rows;
}

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== "chromium", "Läuft ohne Browser, einmal genügt");
  test.setTimeout(300_000);
});

test("10 000 Kontakte mit Firmen und Deals: einlesen, ausgeben, wieder einlesen und zurücknehmen", { tag: "@perf" }, async () => {
  const store = newStore("staging");
  const pipelines = (["company", "contact"] as const).map((tracks: Tracks) => ({ tracks, id: createPipeline(store, "Sales " + tracks, tracks, ["Lead", "Demo"]).id }));
  const emailOf = (i: number) => `buyer${i}@company${i % COMPANIES}.org`;
  const contacts = toCSV(["Name", "Email"], Array.from({ length: CONTACTS }, (_x, i) => [`Person ${i}`, emailOf(i)]));
  expect(measured("Kontakte einlesen", () => importContacts(store, rowsOf(contactsFromCSV(contacts))))).toMatchObject({ added: CONTACTS, skipped: 0 });

  const data = overview(store);
  const domains = new Map(data.companies.map((c) => [c.id, c.domains[0]!]));
  const emails = new Map(data.people.map((p) => [p.id, p.email!]));
  expect(domains.size).toBe(COMPANIES);
  expect(data.people.filter((p) => !p.companyID || domains.get(p.companyID) !== p.email?.split("@")[1])).toEqual([]);
  expect(measured("Kontakte erneut einlesen", () => importContacts(store, rowsOf(contactsFromCSV(peopleCSV(data.people)))))).toMatchObject({ added: 0, skipped: CONTACTS });

  const nameOf = new Map(data.companies.map((c) => [c.domains[0]!, c.name]));
  for (const { tracks, id } of pipelines) {
    // Firmen abwechselnd mit Domain und Name, Personen mit ihrer Adresse.
    const customer = (i: number) => {
      const domain = `company${i % COMPANIES}.org`;
      return tracks === "contact" ? emailOf(i) : Math.floor(i / COMPANIES) % 2 ? nameOf.get(domain)! : domain;
    };
    const file = toCSV(["External ID", "Deal", "Customer", "Stage", "Amount", "Currency"],
      Array.from({ length: CONTACTS }, (_x, i) => [String(i), `Deal ${i}`, customer(i), i % 2 ? "Demo" : "Lead", String(i), "EUR"]));
    const rows = dealsFromCSV(file);
    const preview = measured(`Vorschau der Deals (${tracks})`, () => transferDeals(store, id, rows));
    expect(preview).toMatchObject({ added: CONTACTS, updated: 0, conflicts: [] });
    measured(`Deals anlegen (${tracks})`, () => transferDeals(store, id, rows, preview.revision));

    const made = deals(store, 0, id);
    expect(made).toHaveLength(CONTACTS);
    const wrong = made.filter((d) => {
      const i = Number(d.title.slice("Deal ".length));
      return d.amount !== i || (tracks === "contact" ? emails.get(d.recordID!) !== emailOf(i) : domains.get(d.recordID!) !== `company${i % COMPANIES}.org`);
    });
    expect(wrong).toEqual([]);

    const again = measured(`Deals ausgeben (${tracks})`, () => dealsCSV(exportDeals(store, id)));
    expect(measured(`Deals erneut einlesen (${tracks})`, () => transferDeals(store, id, dealsFromCSV(again), store.revision))).toMatchObject({ added: 0, updated: 0, conflicts: [] });
  }

  for (const { tracks, id } of [...pipelines].reverse()) {
    measured(`Deals zurücknehmen (${tracks})`, () => store.undo());
    expect(deals(store, 0, id)).toHaveLength(0);
  }
  expect(overview(store).people).toHaveLength(CONTACTS);
  measured("Kontakte zurücknehmen", () => store.undo());
  expect(overview(store)).toMatchObject({ companies: [], people: [] });
});

// Jede Kombination der Merkmale kommt genau einmal vor (4 · 4 · 5 · 10 · 5 · 25 = 100 000). So stehen alle Summen fest,
// ohne sie hier ein zweites Mal zu rechnen. Die Beträge je Währung unterscheiden sich, damit eine Vermischung auffällt.
const CURRENCIES = [{ code: "EUR", amount: 100 }, { code: "USD", amount: 10 }, { code: "CHF", amount: 1000 }, { code: "", amount: 5 }] as const;
const STAGES = ["Demo", "Proposal", "Won", "Lost"];
const TEAMS = ["Team 1", "Team 2", "Team 3", "Team 4", "Team 5"];
const OWNERS = Array.from({ length: 10 }, (_x, i) => `Owner ${i}`);
const day = (month: number, date: number): number => new Date(2027, month - 1, date).getTime();
/** Der März beginnt und endet an einer Grenze: Der 28. Februar und der 1. April zählen nicht dazu. */
const CLOSES = [day(2, 28), day(3, 1), day(3, 15), day(3, 31), day(4, 1)];
const NOW = new Date(2027, 2, 10, 12).getTime();

function salesFixture(): { store: WorkspaceStore; pipelineID: string } {
  const store = newStore("sales");
  const pipeline = createPipeline(store, "Sales", "company", STAGES);
  const team = dbops.addProperty(store, pipeline.id, "Team", "select")!;
  const owner = dbops.addProperty(store, pipeline.id, "Owner", "text")!;
  const currency = dbops.addProperty(store, pipeline.id, "Currency", "text")!;
  const teamIDs = TEAMS.map((name) => dbops.addOption(store, pipeline.id, team, name)!);
  const now = store.now();
  store.transact("Fixture", (tx) => {
    keysBetween(DEALS, undefined, undefined).forEach((sk, i) => {
      const at = (size: number, count: number) => Math.floor(i / size) % count;
      const { code, amount } = CURRENCIES[at(4, 4)]!;
      tx.put({ kind: "block", data: makeBlock({
        id: crypto.randomUUID(), type: "page", parent: "d:" + pipeline.id, sk, text: `Deal ${i}`,
        values: {
          [P.stage]: pv("select", pipeline.stages[at(1, 4)]!.id), [P.revenue]: pv("number", amount),
          ...(code ? { [currency]: pv("text", code) } : {}),
          [team]: pv("select", teamIDs[at(16, 5)]!), [owner]: pv("text", OWNERS[at(80, 10)]!),
          [P.close]: dateValue(CLOSES[at(800, 5)]!), [P.nextDate]: dateValue(at(4000, 25) < 5 ? day(3, 9) : day(3, 11)),
        },
      }, now) });
    });
  }, { undoable: false });
  return { store, pipelineID: pipeline.id };
}

/** Was je Währung herauskommen muss, wenn je Phase `perStage` Deals zählen; ein Fünftel der offenen ist überfällig. */
const expected = (perStage: number) => CURRENCIES.map(({ code, amount }): Partial<PipelineSummary> => ({
  currency: code || "Unspecified",
  open: { count: 2 * perStage, amount: 2 * perStage * amount, weighted: perStage * amount * 0.9 },
  won: { count: perStage, amount: perStage * amount },
  lost: { count: perStage },
  overdue: (2 * perStage) / 5,
}));

test("100 000 Deals: Summen je Währung, Team, Zuständigen und Monat", { tag: "@perf" }, async () => {
  const { store, pipelineID } = measured("100 000 Deals anlegen", salesFixture);
  const all = measured("Bericht über alle Deals", () => salesSummary(store, NOW, { pipelineID, currency: "EUR", state: "overdue", limit: 50 }));
  expect(all.pipelines).toHaveLength(CURRENCIES.length);
  expect(all.pipelines).toMatchObject(expected(6_250));
  expect(all.pipelines[0]!.stages.map((s) => [s.name, s.count, s.amount])).toEqual([["Demo", 6_250, 625_000], ["Proposal", 6_250, 625_000], ["Won", 0, 0], ["Lost", 0, 0]]);
  expect([all.teams, all.owners]).toEqual([TEAMS, OWNERS]);

  // Einzelne Deals gehen nur begrenzt an die Oberfläche, gezählt werden alle.
  expect(all.detail).toMatchObject({ total: 2_500 });
  expect(all.detail!.rows).toHaveLength(50);
  expect(all.detail!.rows.filter((d) => d.currency !== "EUR" || d.attention !== "overdue")).toEqual([]);
  expect(all.attentionTotal).toBe(26_000);
  expect(all.attention).toHaveLength(25);

  const scope = { team: "Team 2", owner: "Owner 3", fromMs: day(3, 1), untilMs: day(4, 1) };
  const march = measured("Bericht für ein Team, eine Person und einen Monat", () => salesSummary(store, NOW, undefined, scope));
  expect(march.pipelines).toHaveLength(CURRENCIES.length);
  expect(march.pipelines).toMatchObject(expected(75));

  // Die Datei zeigt dieselben Zahlen wie der Bericht.
  expect(salesCSV(march.pipelines).split("\r\n").slice(1, 3)).toEqual([
    "Sales · EUR,EUR,150,15000,6750,75,7500,75,30",
    "Sales · USD,USD,150,1500,675,75,750,75,30",
  ]);
});
