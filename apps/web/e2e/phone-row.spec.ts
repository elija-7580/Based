// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Datenbankzeile als Seite in der iPhone-App: Eigenschaften, Unteraufgaben, Verbundenes und Kommentare, wie sie das
// Web beschreibt, und was ein Tipp in iOS dort bewirkt. Aussehen: apps/mobile/ios/UITests.
import { expect, test, type Page } from "@playwright/test";
import { act, bars, openShell, part, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });
test.beforeEach(({ page }) => openShell(page));

interface Field { id: string; label: string; text: string; edit?: string; date?: { start: string; end?: string; time?: true }; choices?: { id: string; label: string; on: boolean }[]; pages?: { id: string; label: string }[]; on?: boolean }
const fields = async (page: Page) => ((await part(page, "fields"))?.fields ?? []) as unknown as Field[];
const field = async (page: Page, label: string) => (await fields(page)).find((f) => f.label === label);
const ask = <T,>(page: Page, ...values: unknown[]) => page.evaluate((v) => Promise.resolve((window as unknown as Shell).basedScreens!.act(...v)), values) as Promise<T>;

/** Aufgabe im Tracker, geöffnet als ganze Seite. */
async function openTask(page: Page, title: string) {
  await page.evaluate(() => { location.hash = "tasks"; });
  await expect.poll(async () => (await part(page, "list"))?.["create"]).toBeTruthy();
  await act(page, "list", "add", title, "");
  const find = async () => (await part(page, "list"))?.sections?.flatMap((s) => s.rows).find((r) => r.title === title)?.id;
  await expect.poll(find).toBeTruthy();
  const id = (await find())!;
  await page.evaluate((x) => { location.hash = "page-" + x; }, id);
  await expect.poll(async () => (await part(page, "fields"))?.["page"]).toBe(id);
  await expect.poll(async () => (await bars(page))?.screen).toBe("page:" + id);
  return id;
}

test("Eigenschaften einer Aufgabe: lesen, wählen, Datum mit Uhrzeit, nichts doppelt", async ({ page }) => {
  await openTask(page, "Book the van");
  await expect(page.getByTestId("row-properties")).toHaveCount(0);
  const status = (await fields(page)).find((f) => f.edit === "pick" && /status/i.test(f.label))!;
  const next = status.choices!.find((c) => !c.on)!;
  await act(page, "fields", "pick", status.id, next.id);
  await expect.poll(async () => (await field(page, status.label))?.text).toBe(next.label);
  const due = (await fields(page)).find((f) => f.edit === "date")!;
  await act(page, "fields", "date", due.id, "2026-12-30T09:30", "", true);
  await expect.poll(async () => (await field(page, due.label))?.date).toEqual({ start: "2026-12-30T09:30", time: true });
  await act(page, "fields", "date", due.id, "", "", false);
  await expect.poll(async () => (await field(page, due.label))?.date).toBeUndefined();
});

test("Person suchen, hinzufügen und wieder abwählen", async ({ page }) => {
  await openTask(page, "Ask about the keys");
  const who = (await fields(page)).find((f) => f.edit === "find" && /assign|owner|person/i.test(f.label))!;
  expect((await ask<{ choices: { label: string }[]; add?: string }>(page, "fields", "find", who.id, "Clara")).add).toBe("Clara");
  await act(page, "fields", "add", who.id, "Clara");
  await expect.poll(async () => (await field(page, who.label))?.text).toBe("Clara");
  await act(page, "fields", "pick", who.id, "Clara");
  await expect.poll(async () => (await field(page, who.label))?.text).toBe("");
});

test("Unteraufgabe anlegen und öffnen, Kommentar schreiben, ändern und löschen", async ({ page }) => {
  await openTask(page, "Move the studio");
  await expect.poll(async () => (await part(page, "subtasks"))?.["create"]).toBe(true);
  // Die App leert ihr Feld erst, wenn die Unteraufgabe wirklich angelegt ist.
  expect(await ask<boolean>(page, "subtasks", "add", "  ")).toBe(false);
  expect(await ask<boolean>(page, "subtasks", "add", "Pack the lamps")).toBe(true);
  await expect.poll(async () => (await part(page, "subtasks"))?.rows?.map((r) => r.title)).toEqual(["Pack the lamps"]);
  type Post = { id: string; who: string; source?: string; text?: { text: string }[] };
  const posts = async () => ((await part(page, "talk"))?.["items"] as Post[] | undefined) ?? [];
  await expect.poll(async () => (await part(page, "talk"))?.["writable"]).toBe(true);
  expect(await ask(page, "talk", "post", "Van is *booked*")).toBe(true);
  await expect.poll(async () => (await posts()).map((p) => p.source)).toEqual(["Van is *booked*"]);
  expect((await posts())[0]!.text).toEqual([{ kind: "text", text: "Van is \\*booked\\*" }]);
  // Das Blatt schließt erst, wenn die Änderung angekommen ist (Astra Pro P6-009).
  expect(await ask(page, "talk", "edit", (await posts())[0]!.id, "  ")).toBe(false);
  expect(await ask(page, "talk", "edit", (await posts())[0]!.id, "Van is late")).toBe(true);
  await expect.poll(async () => (await posts()).map((p) => p.source)).toEqual(["Van is late"]);
  await act(page, "talk", "remove", (await posts())[0]!.id);
  await expect.poll(async () => (await posts()).length).toBe(0);
  const child = (await part(page, "subtasks"))!.rows![0]!.id;
  await act(page, "subtasks", "tap", child);
  await expect.poll(async () => (await part(page, "page"))?.["page"]).toBe(child);
});

test("Verbinden öffnet die Auswahl über der Seite", async ({ page }) => {
  await page.evaluate(() => (window as unknown as Shell).__based.client.command({ op: "createPage", title: "Floor plan" }));
  await openTask(page, "Measure the room");
  await expect.poll(async () => ((await part(page, "connected"))?.["tools"] as { id: string }[] | undefined)?.map((t) => t.id)).toEqual(["link", "task"]);
  expect((await bars(page))?.covered).toBe(false);
  await act(page, "connected", "tool", "link");
  // Der Dialog kommt als Blatt von iOS; gezeichnet wird er nicht, und die Leisten bleiben, wo sie sind.
  await expect(page.getByTestId("connected-link-dialog")).toHaveAttribute("data-native-sheet", "");
  await expect.poll(async () => (await part(page, "form"))?.["search"]).toBeTruthy();
  await act(page, "form", "search", "Floor");
  const hit = async () => (((await part(page, "form"))?.sections ?? []) as unknown as { items: { id: string; label?: string; row?: { title: string } }[] }[]).flatMap((s) => s.items).find((x) => (x.row?.title ?? x.label) === "Floor plan")?.id;
  await expect.poll(hit).toBeTruthy();
  await act(page, "form", "press", await hit());
  await expect.poll(async () => (await part(page, "connected"))?.sections?.flatMap((s) => s.rows).map((r) => r.title), { timeout: 10000 }).toEqual(["Floor plan"]);
  await expect.poll(() => part(page, "form")).toBeNull();
  expect(await page.evaluate(() => (window as unknown as Shell).hid), "beim Verbinden").toBe(false);
  await act(page, "talk", "assign");
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Assign to agent");
  expect(await page.evaluate(() => (window as unknown as Shell).hid)).toBe(false);
});
