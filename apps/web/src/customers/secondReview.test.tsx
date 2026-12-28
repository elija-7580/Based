// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Zweite Durchsicht, Teil 8 (Personen; Astra Runde 2, 27.12.2026): E8-001 bis E8-008 und E8-015 bis E8-036, soweit sie
// den Bereich People betreffen.
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import type { CompanyItem, PersonItem } from "../worker/customers.js";

const server = vi.hoisted(() => ({ on: true, overview: { data: undefined as unknown, failed: false }, mail: async (_: string): Promise<unknown[]> => [], cal: [] as (() => Promise<unknown[]>)[] }));
vi.mock("../components/Embedded.js", () => ({ EmbeddedPage: () => null }));
vi.mock("../components/Connected.js", () => ({ Connected: () => null }));
vi.mock("../components/AssignSource.js", () => ({ AssignSource: () => null }));
vi.mock("./MeetingTasks.js", () => ({ MeetingTasks: () => null }));
vi.mock("./CustomersSidebar.js", () => ({ CustomersSidebar: () => null }));
vi.mock("./Network.js", () => ({ NetworkView: () => null }));
vi.mock("./parts.js", async (original) => ({ ...(await original<object>()), useCalendarEvents: () => [], useOverview: () => ({ ...server.overview, reload: () => {} }) }));
vi.mock("../mail/store.js", () => ({
  serverAccess: async () => ({ url: "https://test.invalid", token: "example" }),
  mailStore: () => ({ mailApi: async () => ({ threads: async ({ q }: { q: string }) => ({ threads: await server.mail(q) }) }) }),
}));
vi.mock("../calendar/store.js", () => ({ calendarStore: () => ({ refresh: async () => {}, subscribe: () => () => {}, getState: () => ({ events: [] }), eventsBetween: () => (server.cal[0] ?? (async () => []))() }) }));
vi.mock("../calendar/caldavStore.js", () => ({ caldavStore: () => ({ load: async () => {}, getState: () => ({ accounts: server.cal.length > 1 ? [{}] : [] }), eventsBetween: () => server.cal[1]!() }) }));

const { AddEntryDialog, AddRelationDialog, companyCalled } = await import("./parts.js");
const { CustomerScreen } = await import("./CustomerScreen.js");
const { PhoneDirectoryDialog, reportLine } = await import("./PhoneDirectoryDialog.js");
const { PrivateNote, joinNote } = await import("./PrivateNote.js");
const { LastContact, Timeline, timelineRows } = await import("./Timeline.js");
const { calendarAdapter, mailAdapter } = await import("./conversations.js");
const { companiesCSV, companiesFromCSV, contactsFromCSV, peopleCSV } = await import("./csv.js");
const { contactsFromVCard } = await import("./vcard.js");
const { dialNumber, dueLabel } = await import("./model.js");

type Call = { op: string; [k: string]: unknown };
const answers = new Map<string, (q: Call) => unknown>();
const customers = vi.fn(async (q: Call): Promise<unknown> => answers.get(q.op)?.(q));
const calls = vi.fn(async (): Promise<unknown> => []);
const client = { objectRevision: 0, subscribe: () => () => {}, getState: () => ({}), subscribeObjects: () => () => {}, customers, calls, agents: async () => [] } as unknown as StoreClient;
const sent = (op: string) => customers.mock.calls.map(([q]) => q).filter((q) => q.op === op);
const down = () => { throw new Error("offline"); };
const later = <T,>() => { let done!: (v: T) => void; const promise = new Promise<T>((r) => { done = r; }); return { promise, done }; };

let view: ReturnType<typeof mountView>;
const mount = (node: ReactNode) => { view = mountView(node); return view; };
const settle = () => new Promise((r) => setTimeout(r, 15));
const text = () => document.body.textContent ?? "";
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(label));
const proto = HTMLDialogElement.prototype, { showModal, close } = proto;
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); answers.clear(); customers.mockClear(); calls.mockReset(); calls.mockResolvedValue([]);
  server.overview = { data: undefined, failed: false }; server.mail = async () => []; server.cal = [];
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
});
afterEach(() => { view?.close(); Object.assign(proto, { showModal, close }); vi.unstubAllGlobals(); vi.useRealTimers(); });

const person = (id: string, name: string, more: object = {}) => ({ id, name, archived: false, ...more }) as PersonItem;
const company = (id: string, name: string, domains: string[], more: object = {}) => ({ id, name, domains, archived: false, people: 0, ...more }) as CompanyItem;

// MARK: Telefonbuch

const book = (id: string, more: object = {}) => ({ id, name: id, user: "ann@example.org", enabled: false, linked: 0, ...more });

it("E8-001: solange ein Adressbuch eingeschaltet wird, geht kein zweites ohne Rückfrage an", async () => {
  const first = later<Response>(), puts: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method !== "PUT") return Response.json({ accounts: [book("A"), book("B")] });
    puts.push(url.slice(-1));
    return first.promise;
  });
  mount(<PhoneDirectoryDialog onClose={() => {}} onConnections={() => {}} />);
  const on = () => [...document.querySelectorAll<HTMLButtonElement>("[data-testid=phone-sync-account] button")];
  await vi.waitFor(() => expect(on()).toHaveLength(2));
  on()[0]!.click();
  await settle();
  on()[1]!.click();
  await settle();
  expect(puts).toEqual(["A"]);
  first.done(Response.json(book("A", { enabled: true })));
  await vi.waitFor(() => expect(text()).toContain("0 people in step"));
  on().at(-1)!.click();
  await vi.waitFor(() => expect([...document.querySelectorAll("dialog")].some((d) => d.open && d.textContent?.includes("Sync B too?"))).toBe(true));
  expect(puts).toEqual(["A"]);
});

it("E8-035: ein Ausfall ist kein altes Programm, und die anderen Wege bleiben", async () => {
  let up = false;
  vi.stubGlobal("fetch", async (url: string) => {
    if (!url.endsWith("/phone")) return Response.json({ accounts: [book("A")] });
    if (!up) throw new TypeError("Failed to fetch");
    return Response.json({ server: "https://test.invalid", path: "/c/", username: "based", password: "synthetic", profile: "https://test.invalid/p", people: 1 });
  });
  mount(<PhoneDirectoryDialog onClose={() => {}} onConnections={() => {}} />);
  await vi.waitFor(() => expect(button("Turn on")).toBeTruthy());
  view.press("Without iCloud: read-only address book…");
  await vi.waitFor(() => expect(text()).toContain("The server could not be reached"));
  expect(text()).not.toContain("Update it");
  expect(button("Add iCloud…")).toBeTruthy();
  up = true;
  view.press("Try again");
  await vi.waitFor(() => expect(document.querySelector("[data-testid=phone-readonly]")).toBeTruthy());
});

it("E8-036: wartende Löschungen stehen mit Zahl und Seite da", () => {
  const none = { added: 0, updated: 0, archived: 0, addedOnPhone: 0, updatedOnPhone: 0, deletedOnPhone: 0, linked: 5 };
  expect(reportLine(none)).toBe("Everything is in step.");
  expect(reportLine({ ...none, held: { inBased: 2, onPhone: 1 } })).toBe("Deletions waiting for your OK: 2 in Based and 1 on your phone.");
  expect(reportLine({ ...none, added: 1, held: { inBased: 2, onPhone: 0 } })).toBe("Last change: 1 contact came from your phone. Deletions waiting for your OK: 2 in Based.");
});

// MARK: Gleichnamige

const annas = [person("1", "Anna Müller", { email: "a@example.org" }), person("2", "Anna Müller", { email: "b@example.org" })];
const pick = async (label: RegExp) => {
  document.querySelector<HTMLElement>("[data-testid=customers-same-name] button")!.click();
  await vi.waitFor(() => expect([...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemradio], [role=option]")].some((x) => label.test(x.textContent ?? ""))).toBe(true));
  [...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemradio], [role=option]")].find((x) => label.test(x.textContent ?? ""))!.click();
  await settle();
};

it("E8-002: die gewählte Person bleibt gemeint, auch wenn sie inzwischen anders heißt oder weg ist", async () => {
  HTMLElement.prototype.showPopover ??= () => {}; HTMLElement.prototype.hidePopover ??= () => {};
  answers.set("addEntry", () => ({ rowID: "r" }));
  const pipeline = { id: "p", name: "Hiring", tracks: "contact", stages: [] } as never;
  const form = (people: PersonItem[]) => <AddEntryDialog client={client} onClose={() => {}} onDone={() => {}} pipeline={pipeline} data={{ people, companies: [], pipelines: [] } as never} />;
  mount(form(annas));
  view.type("Person", "Anna Müller");
  await pick(/b@example/);
  view.render(form([annas[0]!]));
  await settle();
  expect(text()).toContain("isn't in Customers anymore");
  expect(button("Add person")!.disabled || button("Add person")!.getAttribute("aria-disabled") === "true").toBe(true);
  view.render(form([annas[0]!, { ...annas[1]!, name: "Anna Berg" }]));
  await settle();
  expect(text()).toContain("Adds Anna Berg (b@example.org) to Hiring.");
  view.press("Add person");
  await vi.waitFor(() => expect(sent("addEntry")).toEqual([expect.objectContaining({ recordID: "2" })]));
  expect(sent("createContact")).toEqual([]);
});

it("E8-003: zwei archivierte Firmen mit demselben Namen: die Domain entscheidet", () => {
  const two = [company("a", "Nord", ["nord-a.example"], { archived: true }), company("b", "Nord", ["nord-b.example"], { archived: true })];
  for (const list of [two, [...two].reverse()]) {
    expect(() => companyCalled(list, "Nord")).toThrow(/2 companies are called “Nord”/);
    expect(companyCalled(list, "nord-b.example")?.id).toBe("b");
  }
  expect(companyCalled([...two, company("c", "Nord", [])], "nord")?.id).toBe("c");
  expect(companyCalled(two, "Süd")).toBeUndefined();
});

it("E8-004: ohne die Übersicht wird niemand neu angelegt", async () => {
  const form = (people?: PersonItem[]) => <AddRelationDialog client={client} onClose={() => {}} onDone={() => {}} person={{ id: "p1", name: "Kim" }} people={people} />;
  answers.set("link", () => ({ existed: false }));
  mount(form());
  view.type("Person", "Lena");
  expect(text()).toContain("still loading");
  view.press("Add relationship");
  await settle();
  expect(customers).not.toHaveBeenCalled();
  view.render(form([person("l", "Lena")]));
  view.press("Add relationship");
  await vi.waitFor(() => expect(sent("link")).toEqual([expect.objectContaining({ toID: "l" })]));
  expect(sent("createContact")).toEqual([]);
});

// MARK: Seite einer Person

const screen = (tab?: "timeline" | "calls") => <CustomerScreen client={client} state={{ ready: true, titles: new Map() } as unknown as ShellState} recordID="p1" tabID={tab} onNavigate={() => {}} onOpenPage={() => {}} />;
const extras = { timeline: [], relations: [], duplicates: [], network: { nodes: [], edges: [], more: 0 } };
const record = (p: object = {}) => answers.set("record", () => ({ kind: "person", person: person("p1", "Kim", p), entries: [] }));

it("E8-004: eine Firma eintragen, bevor die Übersicht da ist, legt keine an", async () => {
  record(); answers.set("extras", () => extras); answers.set("note", () => ({ body: "", agents: false }));
  mount(screen());
  await vi.waitFor(() => expect(view.maybeField("Company")).toBeTruthy());
  view.type("Company", "Nord");
  view.press(/^Save changes/);
  await vi.waitFor(() => expect(text()).toContain("Your companies are still loading"));
  expect(sent("createCompany")).toEqual([]);
  expect(sent("update")).toEqual([]);
});

it("E8-005: die Durchwahl hängt nicht an der Hauptnummer", () => {
  for (const p of ["+43 1 555 0100", "+43 1 555 0100 ext. 23", "+43 1 555 0100 x23", "+43 1 555 0100;ext=23", "+43 (0)1 555 0100 DW 23", "Tel. +43 1 555-0100, +43 660 1"]) expect(dialNumber(p), p).toBe("+4315550100");
  expect(dialNumber("0732/12 34-5")).toBe("073212345");
  expect(dialNumber("unknown")).toBe("");
});

it("E8-007: ein begonnenes Formular übersteht den Wechsel des Reiters", async () => {
  record(); answers.set("extras", () => extras); answers.set("note", () => ({ body: "", agents: false }));
  server.overview.data = { people: [], companies: [], pipelines: [] };
  mount(screen());
  await vi.waitFor(() => expect(button("Add relationship")).toBeTruthy());
  view.press(/^Add relationship/);
  view.type("Person", "Lena");
  view.type("Note", "Met in Krems");
  const tab = (label: string) => [...document.querySelectorAll<HTMLElement>("[data-testid=customer-tabs] [role=radio], [data-testid=customer-tabs] [role=tab], [data-testid=customer-tabs] button")].find((b) => b.textContent?.trim() === label)!.click();
  tab("Timeline");
  await vi.waitFor(() => expect(document.querySelector("[data-testid=customer-timeline]")).toBeTruthy());
  expect(document.querySelector("[data-testid=customers-add-relation]")!.closest("[hidden]")).toBeTruthy();
  tab("Overview");
  await settle();
  expect(view.field("Note").value).toBe("Met in Krems");
  expect(view.field("Person").closest("[hidden]")).toBeNull();
});

it("E8-020: gescheiterte Zusatzdaten und Aufnahmen sehen nicht leer aus und lassen sich nachladen", async () => {
  record(); answers.set("note", () => ({ body: "", agents: false })); answers.set("extras", down);
  mount(screen());
  await vi.waitFor(() => expect(text()).toContain("Could not load relationships"));
  expect(text()).not.toContain("No relationships yet");
  answers.set("extras", () => extras);
  view.press("Try again");
  await vi.waitFor(() => expect(text()).toContain("No relationships yet"));
  view.close();
  calls.mockRejectedValue(new Error("offline"));
  mount(screen("calls"));
  await vi.waitFor(() => expect(text()).toContain("Could not load your meetings"));
  expect(text()).not.toContain("No meetings linked yet");
  calls.mockResolvedValue([]);
  view.press("Try again");
  await vi.waitFor(() => expect(text()).toContain("No meetings linked yet"));
});

// MARK: Private Notiz

it("E8-008: eine nicht gespeicherte Notiz übersteht das Neuladen", async () => {
  answers.set("note", () => ({ body: "Old", agents: false }));
  answers.set("saveNote", down);
  const note = (c: StoreClient) => <PrivateNote client={c} personID="p1" name="Kim" />;
  const area = () => document.querySelector("textarea")!;
  mount(note(client));
  await vi.waitFor(() => expect(area().value).toBe("Old"));
  view.type("Your note", "Call back Friday");
  view.close();
  // Neues Fenster: ein neuer Client kennt den Versuch im Hintergrund nicht
  const saves: unknown[] = [];
  const fresh = { ...client, customers: async (q: Call) => { if (q.op === "saveNote") saves.push(q.body); return { body: q.op === "saveNote" ? q.body : "Old", agents: false }; } } as unknown as StoreClient;
  mount(note(fresh));
  await vi.waitFor(() => expect(area().value).toBe("Call back Friday"));
  await vi.waitFor(() => expect(saves).toEqual(["Call back Friday"]), { timeout: 3000 });
  await vi.waitFor(() => expect(Object.keys({ ...localStorage, ...sessionStorage }).filter((k) => k.includes("private-note"))).toEqual([]));
});

it("E8-008: hat die Notiz inzwischen einen anderen Stand, bleiben beide Texte", () => {
  expect(joinNote({ body: "Mine", base: "Old" }, "Old")).toBe("Mine");
  expect(joinNote({ body: "Mine", base: "Old" }, "From the phone")).toBe("From the phone\n\nMine");
  expect(joinNote({ body: "Mine", base: "Old" }, "")).toBe("Mine");
});

it("E8-019: gescheitertes Laden und eine abgelehnte Freigabe werden gesagt", async () => {
  answers.set("note", down);
  mount(<PrivateNote client={{ ...client } as StoreClient} personID="p1" name="Kim" />);
  await vi.waitFor(() => expect(text()).toContain("Could not load your private note"));
  answers.set("note", () => ({ body: "Old", agents: true }));
  view.press("Try again");
  await vi.waitFor(() => expect(document.querySelector<HTMLInputElement>("input[type=checkbox]")?.checked).toBe(true));
  answers.set("saveNote", down);
  document.querySelector<HTMLInputElement>("input[type=checkbox]")!.click();
  await vi.waitFor(() => expect(text()).toContain("Agents may still read this note"));
  expect(document.querySelector<HTMLInputElement>("input[type=checkbox]")!.checked).toBe(true);
});

// MARK: Einlesen

it("E8-015: ein offenes Anführungszeichen stoppt den Import und nennt die Zeile", () => {
  expect(contactsFromCSV('Name,Email\nAnna,"a@example.org;alt\nBob,b@example.org')).toEqual({ error: expect.stringContaining("Line 2") });
  expect(companiesFromCSV('Name,Domain\r\n"A\r\nB",a.example\r\nC,"c.example')).toEqual({ error: expect.stringContaining("Line 4") });
  expect(contactsFromCSV('Name,Email\n"Anna\nLee",a@example.org\nBob,b@example.org')).toMatchObject({ rows: [{ email: "a@example.org" }, { email: "b@example.org" }] });
});

it("E8-017: der eigene Export kommt vollständig zurück", () => {
  const lastMs = Date.UTC(2026, 0, 2);
  expect(companiesFromCSV(companiesCSV([company("a", "Nord", ["nord.example"], { description: "Ships, boats", archived: true, lastMs })]))).toEqual({ rows: [{ name: "Nord", domains: ["nord.example"], description: "Ships, boats", archived: true, lastMs }], skipped: 0 });
  expect(contactsFromCSV(peopleCSV([person("p", "Anna", { email: "a@example.org", linkedin: "linkedin.com/in/anna", archived: true, lastMs })]))).toEqual({ rows: [{ name: "Anna", email: "a@example.org", linkedin: "linkedin.com/in/anna", archived: true, lastMs }], skipped: 0 });
});

it("E8-018: eine vCard wird im angegebenen Zeichensatz gelesen", () => {
  const card = (charset: string, name: string) => contactsFromVCard(`BEGIN:VCARD\nFN;CHARSET=${charset};ENCODING=QUOTED-PRINTABLE:${name}\nEND:VCARD`);
  for (const c of [card("ISO-8859-1", "J=F6rg"), card("UTF-8", "J=C3=B6rg"), card("not-a-charset", "J=F6rg")]) expect(c).toMatchObject({ rows: [{ name: "Jörg" }] });
});

// MARK: Verlauf

const mailRow = (address: string) => ({ id: address, date: 1000, subject: "Mail " + address, snippet: "", participants: [{ address }] });

it("E8-021: nach dem Wechsel der Adresse steht keine alte Mail mehr da", async () => {
  const slow = later<unknown[]>();
  server.mail = async (q) => (q === "a@example.org" ? [mailRow(q)] : slow.promise);
  const line = (email: string) => <Timeline events={[]} emails={[email]} name="Nord" now={Date.now()} onNavigate={() => {}} />;
  mount(line("a@example.org"));
  await vi.waitFor(() => expect(text()).toContain("Mail a@example.org"));
  view.render(line("b@example.org"));
  expect(text()).not.toContain("Mail a@example.org");
  slow.done([mailRow("b@example.org")]);
  await vi.waitFor(() => expect(text()).toContain("Mail b@example.org"));
});

it("E8-022: antwortet nur ein Teil, wird die Lücke genannt", async () => {
  const gap = vi.fn();
  server.mail = async (q) => (q.startsWith("6") ? down() : []);
  expect(await mailAdapter.load({ emails: ["1", "2", "3", "4", "5", "6"].map((n) => n + "@example.org"), names: [] }, gap)).toEqual([]);
  expect(gap).toHaveBeenCalledOnce();
  server.cal = [async () => [{ id: "x", calendarID: "c", title: "Other", startMs: 1, endMs: 2, people: [{ email: "z@example.org" }] }], async () => down()];
  await calendarAdapter.load({ emails: ["a@example.org"], names: [] }, gap);
  expect(gap).toHaveBeenCalledTimes(2);
  server.cal = [async () => down()];
  await expect(calendarAdapter.load({ emails: ["a@example.org"], names: [] }, gap)).rejects.toThrow("could not be read");
});

it("E8-023: „noch nie“ steht erst da, wenn alle geantwortet haben", async () => {
  const slow = later<unknown[]>();
  const last = (email: string) => <LastContact lastMs={undefined} company={false} emails={[email]} now={Date.now()} />;
  server.mail = () => slow.promise;
  mount(last("a@example.org"));
  expect(text()).toContain("Checking last contact");
  slow.done([]);
  await vi.waitFor(() => expect(text()).toContain("Not contacted yet"));
  server.mail = async () => down();
  view.render(last("b@example.org"));
  await vi.waitFor(() => expect(text()).toContain("Last contact unknown"));
});

it("E8-024: ein Termin erscheint, sobald er gewesen ist", () => {
  const talk = { atMs: 1000, channel: "calendar", title: "Call", upcoming: true };
  expect(timelineRows([], [talk], 999)).toEqual([]);
  expect(timelineRows([], [talk], 1001).map((r) => r.title)).toEqual(["Call"]);
});

it("E8-025: Fälligkeit über die Zeitumstellung", () => {
  const zone = process.env.TZ;
  process.env.TZ = "Europe/Vienna";
  try {
    const at = (m: number, d: number, h: number) => new Date(2027, m, d, h).getTime();
    expect(dueLabel(at(2, 29, 9), at(2, 28, 12))).toBe("in 1 day");
    expect(dueLabel(at(2, 28, 9), at(2, 29, 12))).toBe("1 day overdue");
    expect(dueLabel(at(10, 1, 9), at(9, 31, 12))).toBe("in 1 day");
    expect(dueLabel(at(9, 31, 9), at(10, 1, 12))).toBe("1 day overdue");
    expect(dueLabel(at(9, 31, 23), at(9, 31, 1))).toBe("due today");
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});
