// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bewegung der Aufgabenlisten (#850): Nach einer neuen Priorität gleitet die Aufgabe an ihren Platz und bleibt gewählt,
// ein abgebrochenes Ziehen ändert nichts, „Rückgängig“ bringt sie an ihre Stelle zurück. Die Farben spielen dabei keine
// Rolle, deshalb läuft jeder Fall nur in einem Theme.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { pickView } from "./pick-view.js";
import { seedTasks } from "./seed-tasks.js";

type Tops = Record<string, number>;
interface Move { title: string; property: string; duration: number; easing: string }
interface Held { before: Tops; start: Tops; moves: Move[] }
interface TaskMotion {
  /** Jede Bewegung einer Aufgabe seit dem letzten Leeren. */
  moves: Move[];
  /** Gleitet oder blendet gerade eine Aufgabe? */
  busy(): boolean;
  set(title: string, property: string, option: string): void;
  /** Ändern und die neuen Bewegungen bei `at` Millisekunden anhalten. */
  hold(title: string, property: string, option: string, at: number): Promise<Held>;
}

const GLIDE = { duration: 180, easing: "cubic-bezier(0.2,0,0,1)" };
const FADE = { duration: 120, easing: "cubic-bezier(0.2,0,0,1)" };
const TITLE = /Alpha|Beta|Gamma|Delta/;
const TABLE = ".dbui-vrow[data-row-id]", LIST = ".dbui-list-row", BOARD = ".dbui-card[data-row-id]";

/** Messhilfen im Fenster: Store-Änderungen und die Bewegungen an den Plätzen der virtuellen Listen. */
const install = (page: Page) => page.evaluate(async () => {
  interface Prop { id: string; name: string; options?: { id: string; name: string }[] }
  interface Row { id: string; text: string; props: { databaseID: string }; values?: Record<string, unknown> }
  interface Store { blocks: Map<string, Row>; databases: Map<string, { properties: Prop[] }>; transact(name: string, edit: (tx: { put(record: unknown): void }) => void): void }
  interface Client { command(c: unknown): Promise<{ blockID: string }>; openPage(id: string): Promise<{ store: Store }> }
  const { client } = (window as unknown as { __based: { client: Client } }).__based;
  const { blockID } = await client.command({ op: "ensureTasks" });
  const { store } = await client.openPage(blockID);
  const { properties } = store.databases.get(store.blocks.get(blockID)!.props.databaseID)!;

  const place = ".tasks-screen :is(.dbui-vrow, .dbui-vitem, .dbui-card-slot)";
  const titled = (el: Element) => /Alpha|Beta|Gamma|Delta/.exec(el.textContent ?? "")?.[0];
  const places = () => [...document.querySelectorAll<HTMLElement>(place)].filter((el) => titled(el));
  const tops = () => Object.fromEntries(places().map((el) => [titled(el)!, el.getBoundingClientRect().top]));
  const running = () => places().flatMap((el) => el.getAnimations().map((move) => ({ el, move })));
  // Übergang aus dem CSS oder Bewegung aus dem Skript: Was sich bewegt, steht an anderer Stelle, ebenso die Kurve.
  const read = (el: Element, move: Animation) => {
    const effect = move.effect as KeyframeEffect, first = effect.getKeyframes()[0];
    const property = move instanceof CSSTransition ? move.transitionProperty : ["transform", "opacity"].find((name) => first && name in first) ?? "";
    const easing = [effect.getTiming().easing, first?.easing].find((e) => e && e !== "linear") ?? "linear";
    return { title: titled(el)!, property, duration: Number(effect.getTiming().duration), easing: easing.replace(/\s/g, "") };
  };

  const motion: TaskMotion = {
    moves: [],
    busy: () => running().length > 0,
    set(title, property, option) {
      const row = [...store.blocks.values()].find((b) => b.text === title)!;
      const prop = properties.find((p) => p.name === property)!;
      const value = { [property === "Status" ? "status" : "select"]: { _0: prop.options!.find((o) => o.name === option)!.id } };
      store.transact("Edit", (tx) => tx.put({ kind: "block", data: { ...row, values: { ...row.values, [prop.id]: value } } }));
    },
    async hold(title, property, option, at) {
      const before = tops(), old = new Set(running().map(({ move }) => move));
      const from = new Map(places().map((el) => [el, el.style.transform]));
      const moved = new Promise<void>((done) => new MutationObserver((_, watch) => {
        if ([...from].every(([el, transform]) => el.style.transform === transform)) return;
        watch.disconnect();
        done();
      }).observe(document.querySelector(".tasks-screen")!, { subtree: true, childList: true, attributes: true, attributeFilter: ["style"] }));
      motion.set(title, property, option);
      await moved;
      const fresh = running().filter(({ move }) => !old.has(move));
      for (const { move } of fresh) { move.pause(); move.currentTime = 0; }
      const start = tops(), moves = fresh.map(({ el, move }) => read(el, move));
      for (const { move } of fresh) move.currentTime = at;
      return { before, start, moves };
    },
  };
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (this: Element, ...how: Parameters<Element["animate"]>) {
    const move = animate.apply(this, how);
    if (this.matches(place) && titled(this)) motion.moves.push(read(this, move));
    return move;
  };
  document.addEventListener("transitionrun", (e) => {
    const el = e.target as Element;
    if (!el.matches(place) || !titled(el)) return;
    const move = el.getAnimations().find((a) => (a as CSSTransition).transitionProperty === e.propertyName);
    if (move) motion.moves.push(read(el, move));
  });
  (window as unknown as { __taskMotion: TaskMotion }).__taskMotion = motion;
});

const set = (page: Page, title: string, property: string, option: string) =>
  page.evaluate((a) => (window as unknown as { __taskMotion: TaskMotion }).__taskMotion.set(...a), [title, property, option] as const);
/** Was sich seit dem letzten Aufruf bewegt hat. */
const takeMoves = (page: Page) => page.evaluate(() => (window as unknown as { __taskMotion: TaskMotion }).__taskMotion.moves.splice(0));

const titles = (rows: Locator) => rows.evaluateAll((all) => all.map((el) => /Alpha|Beta|Gamma|Delta/.exec(el.textContent ?? "")?.[0]));
const order = async (rows: Locator, expected: string[]) => expect.poll(() => titles(rows)).toEqual(expected);

/** Erst säen, dann öffnen: So zeigt sich auch, dass beim Öffnen nichts gleitet. */
async function open(page: Page, rows: string, prepare?: () => Promise<void>) {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await seedTasks(page);
  await install(page);
  await prepare?.();
  await page.goto("/#tasks");
  const tracker = page.getByTestId("tasks-tracker");
  await expect(tracker).toBeVisible();
  if (rows === BOARD) await pickView(tracker, "Board");
  await expect(tracker.locator(rows).filter({ hasText: TITLE })).toHaveCount(4);
  await settled(page);
  return tracker;
}

const settled = (page: Page) => expect.poll(() => page.evaluate(() => (window as unknown as { __taskMotion: TaskMotion }).__taskMotion.busy())).toBe(false);

/** Zelle einer Aufgabe in der Spalte mit diesem Namen. */
async function cell(tracker: Locator, title: string, column: string) {
  const names = await tracker.getByRole("columnheader").allInnerTexts();
  const at = names.findIndex((name) => name.trim() === column);
  expect(at).toBeGreaterThanOrEqual(0);
  return tracker.getByRole("row").filter({ hasText: title }).getByRole("gridcell").nth(at);
}

/** Aufgabe, in der die aktive Zelle der Tabelle liegt. */
const activeTask = (tracker: Locator) => tracker.locator(".dbui-table").evaluate((grid) => {
  const id = grid.getAttribute("aria-activedescendant");
  const row = id ? document.getElementById(id)?.closest(".dbui-vrow") : null;
  return /Alpha|Beta|Gamma|Delta/.exec(row?.textContent ?? "")?.[0];
});

async function choosePriority(page: Page, tracker: Locator, title: string, option: string) {
  await (await cell(tracker, title, "Priority")).click();
  await page.getByRole("option", { name: option }).click();
}

test("a new priority lets the task glide to its place and keeps it selected", async ({ page }) => {
  const tracker = await open(page, TABLE);
  const rows = tracker.locator(TABLE);
  await order(rows, ["Alpha", "Beta", "Gamma", "Delta"]);
  expect(await takeMoves(page), "opening places every row at once").toEqual([]);

  await choosePriority(page, tracker, "Delta", "Urgent");
  await order(rows, ["Alpha", "Delta", "Beta", "Gamma"]);
  await expect.poll(() => activeTask(tracker)).toBe("Delta");
  await settled(page);
  const moves = await takeMoves(page);
  expect(moves.map((move) => move.title).sort()).toEqual(["Beta", "Delta", "Gamma"]);
  for (const move of moves) expect(move).toMatchObject({ property: "transform", ...GLIDE });

  // Die Auswahl zählt vom neuen Platz aus weiter.
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => activeTask(tracker)).toBe("Beta");
});

/** Zwei Änderungen kurz nacheinander: Die zweite beginnt dort, wo die Zeilen gerade stehen. */
async function changesMidway(page: Page, rows: Locator) {
  const [first, second] = await page.evaluate(async () => {
    const motion = (window as unknown as { __taskMotion: TaskMotion }).__taskMotion;
    return [await motion.hold("Delta", "Priority", "Urgent", 60), await motion.hold("Gamma", "Priority", "Urgent", 0)] as const;
  });
  expect(first.moves.map((move) => move.title).sort(), JSON.stringify(first)).toEqual(["Beta", "Delta", "Gamma"]);
  for (const move of first.moves) expect(move).toMatchObject({ property: "transform", ...GLIDE });
  for (const [title, top] of Object.entries(first.before)) expect(Math.abs(first.start[title]! - top), title).toBeLessThan(1);

  expect(Math.abs(second.before.Delta! - first.before.Delta!), "the first change is under way").toBeGreaterThan(1);
  expect(second.moves.map((move) => move.title).sort(), JSON.stringify(second)).toEqual(["Beta", "Delta", "Gamma"]);
  for (const [title, top] of Object.entries(second.before)) expect(Math.abs(second.start[title]! - top), title).toBeLessThan(1);
  await order(rows, ["Alpha", "Gamma", "Delta", "Beta"]);
}

for (const [view, rows] of [["table", TABLE], ["board", BOARD]] as const) {
  test(`${view}: a second change continues from where the tasks stand`, async ({ page }) => {
    const tracker = await open(page, rows);
    await changesMidway(page, tracker.locator(rows));
  });
}

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("list: a second change continues from where the tasks stand", async ({ page }) => {
    const tracker = await open(page, LIST);
    await changesMidway(page, tracker.locator(LIST));
  });
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("the task stands at its new place at once and stays selected", async ({ page }) => {
    const tracker = await open(page, TABLE);
    await choosePriority(page, tracker, "Delta", "Urgent");
    await order(tracker.locator(TABLE), ["Alpha", "Delta", "Beta", "Gamma"]);
    await expect.poll(() => activeTask(tracker)).toBe("Delta");
    await settled(page);
    expect(await takeMoves(page)).toEqual([]);
  });
});

test("undo brings a completed task back to its place", async ({ page }) => {
  const tracker = await open(page, TABLE);
  const waiting = tracker.locator(TABLE).filter({ has: page.getByRole("button", { name: "Status: Not started" }) });
  await order(waiting, ["Alpha", "Beta", "Gamma", "Delta"]);
  await (await cell(tracker, "Beta", "Priority")).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("e");
  await order(waiting, ["Alpha", "Gamma", "Delta"]);
  await settled(page);
  await takeMoves(page);

  await page.keyboard.press("ControlOrMeta+z");
  await order(waiting, ["Alpha", "Beta", "Gamma", "Delta"]);
  await settled(page);
  const moves = await takeMoves(page);
  expect(moves).toContainEqual({ title: "Beta", property: "opacity", ...FADE });
  expect(moves).toContainEqual({ title: "Gamma", property: "transform", ...GLIDE });
  expect(moves).toContainEqual({ title: "Delta", property: "transform", ...GLIDE });
});

test("board: a cancelled drag changes nothing, a drop can be undone", async ({ page }) => {
  const tracker = await open(page, BOARD, () => set(page, "Delta", "Status", "In progress"));
  const column = (name: string) => tracker.getByRole("region", { name, exact: true });
  const waiting = column("Not started").locator(BOARD), started = column("In progress").locator(BOARD);
  const unchanged = async () => {
    await order(waiting, ["Alpha", "Beta", "Gamma"]);
    await order(started, ["Delta"]);
  };
  await unchanged();
  await takeMoves(page);

  /** Beta über „In progress“ ziehen; ohne `drop` endet das Ziehen wie mit Esc. */
  const drag = async (drop: boolean) => {
    const transfer = await page.evaluateHandle(() => new DataTransfer());
    try {
      const card = waiting.filter({ hasText: "Beta" });
      await card.dispatchEvent("dragstart", { dataTransfer: transfer });
      await column("In progress").dispatchEvent("dragover", { dataTransfer: transfer });
      await expect(column("In progress")).toHaveClass(/(^|\s)drop(\s|$)/);
      await unchanged();
      if (drop) await column("In progress").dispatchEvent("drop", { dataTransfer: transfer });
      else await card.dispatchEvent("dragend", { dataTransfer: transfer });
      await expect(tracker.locator(".dbui-board-col.drop")).toHaveCount(0);
    } finally { await transfer.dispose(); }
  };

  await drag(false);
  await unchanged();
  await settled(page);
  expect(await takeMoves(page)).toEqual([]);

  await drag(true);
  await order(waiting, ["Alpha", "Gamma"]);
  await order(started, ["Beta", "Delta"]);
  await settled(page);
  const dropped = await takeMoves(page);
  expect(dropped).toContainEqual({ title: "Beta", property: "opacity", ...FADE });
  expect(dropped).toContainEqual({ title: "Gamma", property: "transform", ...GLIDE });
  expect(dropped).toContainEqual({ title: "Delta", property: "transform", ...GLIDE });

  await page.keyboard.press("ControlOrMeta+z");
  await unchanged();
  await settled(page);
  const undone = await takeMoves(page);
  expect(undone).toContainEqual({ title: "Beta", property: "opacity", ...FADE });
  expect(undone).toContainEqual({ title: "Gamma", property: "transform", ...GLIDE });
});
