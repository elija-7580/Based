// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// iOS beendet die App jederzeit. Was in einem Formular angefangen war, steht beim nächsten Mal wieder darin (Astra F162,
// mobile/formDraft.ts): in den Formularen, die das Web beschreibt, in den abgelesenen und in dem einer Datenbank.
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { act, bars, kept, openShell, part, type Shell } from "./native-shell.js";

kept.use({ viewport: { width: 402, height: 874 }, hasTouch: true, timezoneId: "Europe/Vienna" });

interface Item { id: string; kind: string; label: string; value?: string; on?: boolean }
interface Shown { title: string; sections: { items: Item[] }[] }
/** Wo das Formular steht: als Blatt oder in der Fläche des Bereichs. */
const items = async (page: Page, at: string) => ((await part(page, at)) as unknown as Shown | null)?.sections.flatMap((s) => s.items) ?? [];
const field = async (page: Page, at: string, label: string) => (await items(page, at)).find((i) => i.label === label && "value" in i);
const press = async (page: Page, label: string) => {
  await expect.poll(async () => (await bars(page))?.actions.map((a) => a.label), { timeout: 20000 }).toContain(label);
  await page.evaluate((l) => { const s = window as unknown as Shell; s.basedBars!["press"]!(s.bars!.actions.find((a) => a.label === l)!.id); }, label);
};
/** In einer leeren Liste steht der Knopf in ihrer Mitte statt in der Leiste. */
const begin = async (page: Page, at: string, label: string) => {
  let empty: { button?: string; press?: string } | undefined;
  await expect.poll(async () => {
    empty = (await part(page, at) as { empty?: typeof empty } | null)?.empty;
    return empty?.button === label || !!(await bars(page))?.actions.some((a) => a.label === label);
  }, { timeout: 20000 }).toBe(true);
  if (empty?.button === label) await act(page, at, "press", empty.press);
  else await press(page, label);
};
const write = async (page: Page, at: string, label: string, text: string) => {
  await expect.poll(async () => !!(await field(page, at, label))).toBe(true);
  await act(page, at, "set", (await field(page, at, label))!.id, text);
  await expect.poll(async () => (await field(page, at, label))?.value).toBe(text);
};
/** Diese Seite erfährt nie, dass sie endet. Die nächste ist ein neuer Start. */
const restart = async (page: Page, context: BrowserContext) => { const next = await context.newPage(); await page.close(); await openShell(next); return next; };
const go = (page: Page, hash: string) => page.evaluate((to) => { location.hash = to; }, hash);

const PLACES: { hash: string; make: string; at: string; texts: Record<string, string>; end: RegExp }[] = [
  { hash: "calendar", make: "New event", at: "form", texts: { Title: "Flat viewing", Location: "Mill Street 4", Notes: "Bring the floor plan" }, end: /^Cancel$/ },
  { hash: "customers", make: "New person", at: "panel", texts: { Name: "Mara Lind", Email: "mara@example.com" }, end: /^Cancel$/ },
  { hash: "team-projects", make: "New project", at: "panel", texts: { Name: "Studio move", Goal: "Everything stands in the new rooms" }, end: /^Cancel$/ },
  { hash: "team-routines", make: "New routine", at: "panel", texts: { Name: "Friday review", When: "weekly fri 16:00", "What to do": "Sum up the week" }, end: /^Cancel$/ },
];
for (const { hash, make, at, texts, end } of PLACES) kept(`„${make}“: Endet die App, steht der Text beim nächsten Mal wieder da; nach „Cancel“ nicht mehr`, async ({ page, context }) => {
  await openShell(page);
  await go(page, hash);
  await begin(page, at, make);
  for (const [label, text] of Object.entries(texts)) await write(page, at, label, text);

  const next = await restart(page, context);
  await go(next, hash);
  await begin(next, at, make);
  for (const [label, text] of Object.entries(texts)) await expect.poll(async () => (await field(next, at, label))?.value, label).toBe(text);

  // Verworfen ist verworfen.
  if (at === "form") {
    await act(next, "form", "close");
    // Gefragt wird mit dem Fenster des Systems, im Browser ist es ein Dialog.
    await expect.poll(async () => { const now = await part(next, "form"); if (now && now.title !== make) { const yes = (await items(next, "form")).find((i) => i.kind === "button" && /discard/i.test(i.label)); if (yes) await act(next, "form", "press", yes.id); else await act(next, "form", "save"); } return now ?? null; }).toBeNull();
  } else await act(next, at, "press", (await items(next, at)).find((i) => end.test(i.label))!.id);
  await expect.poll(async () => (await items(next, at)).some((i) => i.label === Object.keys(texts)[0])).toBe(false);
  const last = await restart(next, context);
  await go(last, hash);
  await begin(last, at, make);
  await expect.poll(async () => !!(await field(last, at, Object.keys(texts)[0]!))).toBe(true);
  await last.waitForTimeout(400);
  expect((await field(last, at, Object.keys(texts)[0]!))!.value).toBe("");
});

kept("„Repeat“ kommt zurück, und mit ihm, was erst danach dasteht", async ({ page, context }) => {
  await openShell(page);
  await go(page, "calendar");
  await press(page, "New event");
  await write(page, "form", "Title", "Choir");
  await write(page, "form", "Repeat", "weekly");
  const every = (await items(page, "form")).find((i) => i.id === "interval")!;
  await act(page, "form", "set", "interval", every.kind === "pick" ? "2" : "3");
  const want = every.kind === "pick" ? "2" : "3";
  await expect.poll(async () => (await items(page, "form")).find((i) => i.id === "interval")?.value).toBe(want);
  const next = await restart(page, context);
  await go(next, "calendar");
  await press(next, "New event");
  await expect.poll(async () => (await items(next, "form")).filter((i) => ["title", "repeat", "interval"].includes(i.id)).map((i) => i.value)).toEqual(["Choir", "weekly", want]);
  await act(next, "form", "save");
  await expect.poll(async () => (await part(next, "form")) ?? null).toBeNull();
  // Gespeichert ist gespeichert: Der nächste Termin beginnt leer.
  await press(next, "New event");
  await expect.poll(async () => (await field(next, "form", "Title"))?.value).toBe("");
  await next.waitForTimeout(400);
  expect((await field(next, "form", "Title"))!.value).toBe("");
});
