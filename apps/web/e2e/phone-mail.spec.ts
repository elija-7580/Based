// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail zeichnet in der iPhone-App SwiftUI (Elijá, 25.12.2026: „Die gesamte iPhone App gehört in Swift ui gebaut“).
// Geprüft wird, was das Web beschreibt, was ein Tipp dort bewirkt und was wirklich an den Mailserver geht.
import { expect, test, type Page } from "@playwright/test";
import { installMailFake, type MailFakeControl, type MailFakeOptions } from "./mail-fake.js";
import { act, back, bars, openShell, part, type Part, type Row, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true, timezoneId: "Europe/Vienna" });

type Button = { id: string; label: string; disabled?: true };
type Note = { id: string; title?: string; lines: string[]; buttons: Button[] };
type Message = { id: string; who: string; open: boolean; text?: string; quoted?: string; html?: string; paper?: true; notes?: Note[]; files?: { id: string; name: string; image?: true }[]; details?: { label: string; value: string }[]; tools?: { id: string; label: string }[] };
type Thread = { page: string; title: string; links?: string; error?: string; notes: Note[]; messages: Message[]; buttons: Button[] };
type List = Omit<Part, "sections"> & { notes: Note[]; tools: { id: string; label: string }[]; views: { id: string; label: string; on: boolean }[]; scopes?: { id: string }[]; empty?: { title: string; button?: string }; sections: { title?: string; rows: (Row & { preview?: string; unread?: true; marks?: string[] })[] }[] };
type Compose = { id: string; title: string; to: { id: string; label: string }[]; subject: string; text: string; quoted?: string; files: { id: string; name: string }[]; problems: Record<string, string>; error?: string; dirty?: true; delivery?: { value: string; note?: string }; send: string };
type Fake = Window & { __mailFake: MailFakeControl };

const list = (page: Page) => part(page, "list") as unknown as Promise<List | null>;
const thread = (page: Page) => part(page, "thread") as unknown as Promise<Thread | null>;
const compose = (page: Page) => part(page, "compose") as unknown as Promise<Compose | null>;
const rows = async (page: Page) => (await list(page))?.sections.flatMap((s): List["sections"][number]["rows"] => s.rows) ?? [];
const row = async (page: Page, id: string) => (await rows(page)).find((r) => r.id === id);
/** Ein Tipp, der eine Antwort zurückgibt. */
const ask = <T,>(page: Page, ...values: unknown[]) => page.evaluate((v) => (window as unknown as Shell).basedScreens!.act(...v) as T, values);
const calls = (page: Page, method: string) => page.evaluate((m) => (window as unknown as Fake).__mailFake.calls.filter((c) => c.method === m).map((c) => c.args), method);
const press = (page: Page, label: string) => page.evaluate((l) => { const s = window as unknown as Shell; s.basedBars!["press"]!(s.bars!.actions.find((a) => a.label === l)!.id); }, label);

async function openMail(page: Page, options: Partial<MailFakeOptions> = {}) {
  await page.addInitScript(installMailFake, { accounts: 2, marks: true, imageProxy: true, ...options } as MailFakeOptions);
  await openShell(page);
  await page.evaluate(() => { location.hash = "mail"; });
  await expect.poll(async () => (await list(page))?.["page"], { timeout: 20000 }).toBe("mail");
}
async function openThread(page: Page, id: string) {
  await expect.poll(async () => !!(await row(page, id))).toBe(true);
  await act(page, "list", "tap", id);
  await expect.poll(async () => (await thread(page))?.messages.length ?? 0).toBeGreaterThan(0);
  return (await thread(page))!;
}

test("Die Liste beschreibt sich, nichts ist doppelt gezeichnet", async ({ page }) => {
  // Feste Uhrzeit: Die Attrappe verteilt ihre Mails vom Jetzt rückwärts, kurz nach Mitternacht gäbe es kein „Today“.
  await page.clock.setFixedTime(new Date("2026-12-11T15:00:00+01:00"));
  await openMail(page);
  await expect.poll(async () => (await rows(page)).length).toBeGreaterThan(10);
  const l = (await list(page))!;
  expect(l.title).toBe("Mail");
  expect(l.views.find((v) => v.on)?.id).toBe("inbox");
  expect(l["detail"]).toMatch(/unread$/);
  // Die neueste Mail ist 24 Minuten alt: kurz nach Mitternacht ist sie von gestern (CI, 26.12.2026, 0:02 Uhr).
  const viennaDay = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "Europe/Vienna" });
  expect(l.sections[0]!.title).toBe(viennaDay(Date.now() - 24 * 60_000) === viennaDay(Date.now()) ? "Today" : "Yesterday");
  expect(l.scopes!.map((s) => s.id)).toEqual(["all", "work", "home"]);
  expect(await row(page, "t-numbers")).toMatchObject({ title: "Lena Hoffmann", detail: "Quarterly numbers are in", unread: true, marks: ["paperclip"] });
  expect((await row(page, "t-numbers"))!.preview).toContain("the Q4 numbers are attached");
  expect((await row(page, "t-contract"))!.marks).toEqual(["flag.fill"]);
  await expect.poll(async () => (await bars(page))?.screen).toBe("list:mail");
  expect((await bars(page))!.covered).toBe(false);
  expect((await bars(page))!.actions.map((a) => a.label)).toContain("Compose");
  await expect(page.locator(".mail-list, .mail-row")).toHaveCount(0);
});

test("Wischen, Halten, Postfach und Suche wirken", async ({ page }) => {
  await openMail(page);
  await expect.poll(async () => (await row(page, "t-contract"))?.actions?.find((a) => a.id === "archive")?.edge).toBe("trailing");
  await act(page, "list", "action", "t-numbers", "read");
  await expect.poll(async () => (await row(page, "t-numbers"))?.unread).toBeUndefined();
  await act(page, "list", "action", "t-contract", "archive");
  await expect.poll(async () => !!(await row(page, "t-contract"))).toBe(false);
  await act(page, "list", "action", "t-numbers", "move", "Newsletters");
  await expect.poll(async () => !!(await row(page, "t-numbers"))).toBe(false);
  await act(page, "list", "view", "archive");
  await expect.poll(async () => !!(await row(page, "t-contract"))).toBe(true);
  expect((await list(page))!.views.find((v) => v.on)?.id).toBe("archive");
  // Im Archiv wischt man in den Papierkorb.
  expect((await row(page, "t-contract"))!.actions!.find((a) => a.edge === "trailing")!.id).toBe("trash");
  await act(page, "list", "search", "zebra");
  await expect.poll(async () => (await list(page))?.empty?.title).toBe("No matches");
});

test("„Remind me“ fragt nach der Zeit", async ({ page }) => {
  await openMail(page);
  await expect.poll(async () => !!(await row(page, "t-contract"))).toBe(true);
  await act(page, "list", "action", "t-contract", "remind");
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Remind me");
  await act(page, "form", "press", "own");
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Pick a time");
  await act(page, "form", "set", "at", "2020-01-01 08:00");
  await expect.poll(async () => (await part(page, "form"))?.["save"]).toMatchObject({ disabled: true });
  await act(page, "form", "close");
  await expect.poll(() => part(page, "form")).toBeNull();
  await act(page, "list", "action", "t-contract", "remind");
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Remind me");
  await act(page, "form", "press", "0:1");
  await expect.poll(async () => !!(await row(page, "t-contract"))).toBe(false);
});

test("Eine Unterhaltung: Zitat getrennt, Kopf mit Zurück, Anhang als Datei", async ({ page }) => {
  await openMail(page);
  const t = await openThread(page, "t-offsite");
  expect(t.messages).toHaveLength(6);
  expect(t.messages.map((m) => m.open)).toEqual([false, false, false, false, false, true]);
  expect(t.messages[2]!.who).toBe("me");
  expect(t.messages[5]!.text).toContain("whiteboard markers");
  expect(t.messages[5]!.text).not.toContain("wrote:");
  expect(t.messages[5]!.quoted).toContain("room plan");
  expect(t.buttons.map((b) => b.label)).toEqual(["Reply", "Reply all", "Forward"]);
  await act(page, "thread", "toggle", t.messages[0]!.id);
  await expect.poll(async () => (await thread(page))!.messages[0]!.open).toBe(true);
  await expect.poll(async () => (await bars(page))?.screen).toBe("thread:t-offsite");
  const b = (await bars(page))!;
  expect(b.back).toBeTruthy();
  expect(b.actions.map((a) => a.label)).toEqual(expect.arrayContaining(["Archive", "More"]));
  await expect.poll(() => part(page, "connected")).toMatchObject({ page: t.links });
  await back(page);
  await expect.poll(async () => (await bars(page))?.screen).toBe("list:mail");
  const n = await openThread(page, "t-numbers");
  expect(n.messages[0]!.files!.map((f) => f.name)[0]).toBe("Q4-report.pdf");
  const file = await ask<{ name: string; data: string }>(page, "thread", "file", n.messages[0]!.id, "a1");
  expect(file.name).toBe("Q4-report.pdf");
  expect(file.data.length).toBeGreaterThan(0);
});

test("Eine Mail mit HTML kommt ohne Skript und ohne Adressen fremder Bilder", async ({ page }) => {
  await openMail(page, { imageProxy: false });
  const m = (await openThread(page, "t-news")).messages[0]!;
  expect(m).toMatchObject({ paper: true });
  const doc = await ask<string>(page, "thread", "document", m.id);
  expect(doc).toContain("width=device-width");
  expect(doc).not.toContain("<script");
  expect(doc).not.toMatch(/\ssrc="https:/);
  expect(m.notes!.map((x) => x.id)).toEqual(["list", "images"]);
  await act(page, "thread", "note", m.id, "images", "load");
  await expect.poll(async () => (await thread(page))!.messages[0]!.html).not.toBe(m.html);
  expect(await ask<string>(page, "thread", "document", m.id)).toMatch(/\ssrc="https:/);
  await act(page, "thread", "tool", m.id, "look");
  await expect.poll(async () => (await thread(page))!.messages[0]!.html).toBeUndefined();
});

test("Eine Einladung steht mit ihren Knöpfen an der Nachricht", async ({ page }) => {
  await openMail(page, { invites: true });
  const m = (await openThread(page, "t-invite")).messages[0]!;
  await expect.poll(async () => (await thread(page))!.messages[0]!.notes!.find((x) => x.id === "invite")?.buttons.map((b) => b.label)).toEqual(["Accept", "Maybe", "Decline"]);
  await act(page, "thread", "note", m.id, "invite", "accepted");
  await expect.poll(async () => (await thread(page))!.messages[0]!.notes!.find((x) => x.id === "invite")?.lines.join(" ")).toContain("You accepted.");
});

test("Antworten: der eigene Text geht über dem Zitat hinaus", async ({ page }) => {
  await openMail(page);
  await openThread(page, "t-offsite");
  await act(page, "thread", "press", "reply");
  await expect.poll(async () => (await compose(page))?.title).toBe("Reply");
  const c = (await compose(page))!;
  expect(c.to.map((p) => p.id)).toEqual(["tomas@northwind.example"]);
  expect(c).toMatchObject({ subject: "Re: Offsite planning", text: "" });
  expect(c.quoted).toContain("whiteboard markers");
  expect(c.dirty).toBeUndefined();
  await act(page, "compose", "set", "text", "I bring them. ");
  await expect.poll(async () => (await compose(page))?.dirty).toBe(true);
  await act(page, "compose", "send");
  await expect.poll(async () => (await calls(page, "send")).length).toBe(1);
  const [[sent]] = await calls(page, "send") as [[{ to: { address: string }[]; text: string }]];
  expect(sent.to.map((p) => p.address)).toEqual(["tomas@northwind.example"]);
  expect(sent.text).toMatch(/^I bring them\. ?\n\nOn .+ wrote:\n> Great\./);
  await expect.poll(() => compose(page)).toBeNull();
});

test("Neue Mail: Empfänger als Marken, falsche Adresse bleibt stehen, Datei geht mit", async ({ page }) => {
  await openMail(page);
  await expect.poll(async () => (await bars(page))?.actions.some((a) => a.label === "Compose")).toBe(true);
  await press(page, "Compose");
  await expect.poll(async () => (await compose(page))?.title).toBe("New message");
  await act(page, "compose", "send");
  await expect.poll(async () => (await compose(page))?.problems["to"]).toBe("Add at least one recipient.");
  expect(await ask(page, "compose", "person", "to", "nobody", true)).toBe(false);
  await expect.poll(async () => (await compose(page))?.problems["to"]).toBe("Not an email address: nobody");
  await act(page, "compose", "set", "typed", "to");
  // Der Hinweis zum Wort geht weg. Was beim Senden fehlte, fehlt noch.
  await expect.poll(async () => (await compose(page))?.problems["to"]).toBe("Add at least one recipient.");
  expect(await ask(page, "compose", "person", "to", '"Brandt, Eva" <eva@praxis.example>', true)).toBe(true);
  expect(await ask(page, "compose", "person", "to", "bob@y.example", true)).toBe(true);
  await expect.poll(async () => (await compose(page))?.to).toEqual([{ id: "eva@praxis.example", label: "Brandt, Eva" }, { id: "bob@y.example", label: "bob@y.example" }]);
  await ask(page, "compose", "person", "to", "bob@y.example", false);
  await act(page, "compose", "set", "subject", "Hello");
  await act(page, "compose", "set", "text", "See the file.");
  await act(page, "compose", "attach", "note.txt", "text/plain", Buffer.from("hi").toString("base64"));
  await expect.poll(async () => (await compose(page))?.files.map((f) => f.name)).toEqual(["note.txt"]);
  expect((await compose(page))!.problems).toEqual({});
  await act(page, "compose", "send");
  await expect.poll(async () => (await calls(page, "send")).length).toBe(1);
  const [[sent]] = await calls(page, "send") as [[Record<string, unknown>]];
  expect(sent).toMatchObject({ to: [{ name: "Brandt, Eva", address: "eva@praxis.example" }], subject: "Hello", text: "See the file.", attachments: [{ filename: "note.txt", base64: Buffer.from("hi").toString("base64") }] });
});

test("Angefangenes bleibt auf dem Gerät, bis man es verwirft", async ({ page }) => {
  await openMail(page);
  await openThread(page, "t-contract");
  await act(page, "thread", "press", "reply");
  await expect.poll(async () => (await compose(page))?.title).toBe("Reply");
  await act(page, "compose", "set", "text", "Clause 7 is fine.");
  await act(page, "compose", "close", false);
  await expect.poll(() => compose(page)).toBeNull();
  await expect.poll(async () => (await thread(page))?.buttons[0]?.label).toBe("Continue reply");
  await act(page, "thread", "press", "reply");
  await expect.poll(async () => (await compose(page))?.text).toBe("Clause 7 is fine.");
  await act(page, "compose", "close", true);
  await expect.poll(async () => (await thread(page))?.buttons[0]?.label).toBe("Reply");
});

test("Ohne Konto führt ein Knopf zum Blatt für das Konto, dahinter bleibt der Schirm von iOS", async ({ page }) => {
  await openMail(page, { accounts: 0 });
  await expect.poll(async () => (await list(page))?.empty).toMatchObject({ title: "No mail account yet", button: "Add account" });
  await act(page, "list", "clear");
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Add email account");
  await expect(page.getByTestId("mail-account-dialog")).toHaveCount(0);
  expect((await list(page))?.empty).toMatchObject({ button: "Add account" });
});

test("Neuer Ordner über das Menü der Liste", async ({ page }) => {
  await openMail(page, { accounts: 1 });
  await expect.poll(async () => (await list(page))?.tools.map((t) => t.label)).toEqual(expect.arrayContaining(["New mailbox…", "Import mail…", "Account settings"]));
  await act(page, "list", "tool", "New mailbox…");
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("New mailbox");
  await act(page, "form", "set", "name", "Travel");
  await act(page, "form", "save");
  // Die Attrappe ist ein älterer Server ohne eigene Ordner: Der Grund steht am Feld, das Blatt bleibt offen.
  await expect.poll(async () => (await part(page, "form"))?.["error"]).toContain("Update your Based server");
});

test("Ein Mail-Link schreibt mit allem, was er vorgibt", async ({ page }) => {
  await openMail(page);
  await openThread(page, "t-numbers");
  await act(page, "thread", "write", "mailto:qa@example.org?subject=Rechnung%20f%C3%BCr%20Mai&body=Hallo&cc=b@x.example");
  await expect.poll(async () => (await compose(page))?.title).toBe("New message");
  await expect.poll(() => compose(page)).toMatchObject({ to: [{ id: "qa@example.org" }], cc: [{ id: "b@x.example" }], copies: true, subject: "Rechnung für Mai", text: "Hallo" });
});

test("Eine Datei, die zu spät kommt, geht nicht über einer anderen Unterhaltung auf", async ({ page }) => {
  await openMail(page);
  await openThread(page, "t-numbers");
  const late = page.evaluate(() => {
    const w = window as unknown as Shell & { __based: { mailDownload: unknown }; give?: () => void };
    w.__based.mailDownload = () => new Promise((done) => { w.give = () => done(new Blob(["x"])); });
    const at = (w.parts["thread"] as unknown as { messages: { id: string; files?: { id: string }[] }[] }).messages.find((m) => m.files?.length)!;
    return Promise.resolve(w.basedScreens!.act("thread", "file", at.id, at.files![0]!.id, true));
  });
  await page.waitForFunction(() => !!(window as unknown as { give?: unknown }).give);
  await page.evaluate(() => { location.hash = "mail"; });
  await act(page, "list", "tap", "t-contract");
  await expect.poll(async () => (await thread(page))?.["page"]).toBe("t-contract");
  await page.evaluate(() => (window as unknown as { give: () => void }).give());
  expect(await late).toEqual({ left: true });
});
