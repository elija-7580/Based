// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// #841 und #850: Antwortblöcke (`based_v1`) im Chat. Sortierte Zeilen gleiten an ihren Platz, das Formular führt zum
// ersten Fehler, zeigt ihn mit Name und Meldung und behält nach dem Senden den Fokus.
// Fotos (BASED_SCREENSHOTS=1, Chromium): test-results/screens/web-answer-block-<teil>-<breite>-<theme>.png. `table` und
// `bars` zeigen den Block allein. `form-first`, `form-choice` und `form-ready` zeigen das ganze Fenster, so wie der Ablauf
// es hinterlässt: `locator.screenshot` rollt ein Element vorher selbst ins Bild und verdeckt damit, was gefehlt hat.
import { expect, test, type Locator, type Page } from "@playwright/test";

type Hooks = {
  __based: { client: { agents<T>(action: unknown): Promise<T> } };
  __basedChat: { useScript(steps: unknown, delay: number): void };
  __basedTasks: { useRunScript(steps: unknown[], delay?: number): void };
};

const fence = (body: string) => "```based_v1\n" + body + "\n```";
const table = fence("Table | Open projects\nSource | Project list\nProject | Days left | Owner\nHarbor | 12 | Ann\nGarden | 3 | Ben\nLibrary | 21 | Cleo\nStation | 7 | Dana");
const bars = fence("Bars | Planned work | hours\nSource | Project list\nHarbor | 18\nGarden | 6\nLibrary | 27");
const form = fence("Form | Next step\nSource | Project list\ntext | Project\nnumber | Hours\ndate | Due\nsingle | Priority | Low | High\nmultiple | Teams | Design | Engineering");

async function answer(page: Page, text: string) {
  await page.goto("/#chat");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate((t) => (globalThis as unknown as Hooks).__basedChat.useScript([{ text: t }], 0), text);
  const input = page.getByTestId("chat-page").getByLabel("Ask Based", { exact: true });
  await input.fill("Which projects are waiting for me?");
  await input.press("Enter");
  await expect(page.getByTestId("assistant-message")).toHaveAttribute("data-done", "");
}

const names = (page: Page) => page.getByRole("table", { name: "Open projects" }).locator("tbody tr td:first-child");

/**
 * Sortieren und lesen, was sich bewegt. Gelesen wird beim Umhängen der Zeilen, nicht erst im nächsten Bild: Auf einem
 * langsamen Rechner kam das nach den 180 ms. Die Bewegungen stehen danach bei `at` Millisekunden still.
 */
const sortAndHold = (page: Page, at: number) => page.evaluate(async (time) => {
  const body = document.querySelector<HTMLTableSectionElement>(".answer-block tbody")!;
  const rows = () => [...body.querySelectorAll<HTMLTableRowElement>("tr")];
  const tops = () => Object.fromEntries(rows().map((row) => [row.cells[0]!.textContent!, row.getBoundingClientRect().top]));
  const before = tops();
  const moved = new Promise<Animation[]>((done) => new MutationObserver((_, watch) => {
    watch.disconnect();
    const found = rows().flatMap((row) => row.getAnimations());
    for (const move of found) { move.pause(); move.currentTime = 0; }
    done(found);
  }).observe(body, { childList: true }));
  document.querySelector<HTMLButtonElement>('.answer-block button[aria-label="Sort by Days left"]')!.click();
  const moves = await moved;
  const start = tops();
  const timing = moves.map((move) => move.effect!.getTiming()).map(({ duration, easing }) => ({ duration, easing: String(easing).replace(/\s/g, "") }));
  for (const move of moves) move.currentTime = time;
  return { before, start, timing, reduced: matchMedia("(prefers-reduced-motion: reduce)").matches };
}, at);

test("sorted rows glide from where they stand, and a second click continues from there", async ({ page }) => {
  await answer(page, table);
  await expect(names(page)).toHaveText(["Harbor", "Garden", "Library", "Station"]);

  const first = await sortAndHold(page, 60);
  await expect(names(page)).toHaveText(["Garden", "Station", "Harbor", "Library"]);
  expect(first.timing.length, JSON.stringify(first)).toBeGreaterThan(0);
  for (const timing of first.timing) expect(timing).toEqual({ duration: 180, easing: "cubic-bezier(0.2,0,0,1)" });
  for (const [name, top] of Object.entries(first.before)) expect(Math.abs(first.start[name]! - top), name).toBeLessThan(1);

  // Mitten in der Bewegung umkehren: Jede Zeile läuft von dort weiter, wo sie gerade steht.
  const second = await sortAndHold(page, 180);
  await expect(names(page)).toHaveText(["Library", "Harbor", "Station", "Garden"]);
  for (const [name, top] of Object.entries(second.before)) expect(Math.abs(second.start[name]! - top), name).toBeLessThan(1);
  await expect(page.getByRole("columnheader", { name: "Sort by Days left" })).toHaveAttribute("aria-sort", "descending");
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("sorted rows stand at their place at once", async ({ page }) => {
    await answer(page, table);
    const sorted = await sortAndHold(page, 0);
    expect(sorted.timing).toEqual([]);
    await expect(names(page)).toHaveText(["Garden", "Station", "Harbor", "Library"]);
  });
});

test("sorting by keyboard keeps the focus and the column widths", async ({ page }) => {
  await answer(page, table);
  const header = page.getByRole("button", { name: "Sort by Days left", exact: true });
  const lefts = () => page.locator(".answer-block th").evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().left)));
  await header.focus();
  const before = await lefts();
  await page.keyboard.press("Enter");
  await expect(names(page)).toHaveText(["Garden", "Station", "Harbor", "Library"]);
  await expect(header).toBeFocused();
  expect(await lefts()).toEqual(before);
});

test("a project form leads to the first mistake, sends once and keeps the focus", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  const id = await page.evaluate(async (text) => {
    const { __based, __basedTasks } = globalThis as unknown as Hooks;
    __basedTasks.useRunScript([{ text }]);
    return (await __based.client.agents<{ id: string }>({ op: "createProject", name: "Harbor", createLead: true })).id;
  }, form);
  await page.goto("/#chat-project/" + id);
  const composer = page.locator(".project-chat textarea.composer-input");
  await composer.fill("What do you need to know?");
  await composer.press("Enter");

  const block = page.getByTestId("project-thread").getByRole("region", { name: "Next step" });
  const send = block.getByRole("button", { name: "Send reply" });
  await expect(block).toContainText("Reply to Project · Harbor", { timeout: 20_000 });
  await send.click();
  const project = block.getByRole("textbox", { name: "Project" });
  await expect(project).toBeFocused();
  await expect(project).toHaveAttribute("aria-invalid", "true");
  await expect(project).toHaveAccessibleDescription(/A response is required\./);
  // Jede Frage sagt es gleich, ob Text, Zahl, Datum oder Auswahl.
  await expect(block.locator(".astryx-field-label").filter({ hasText: "Required" })).toHaveCount(5);

  await project.fill("Harbor");
  await block.getByRole("textbox", { name: "Hours" }).fill("12.5");
  const due = block.getByRole("textbox", { name: "Due" });
  await due.fill("2027-02-29");
  await send.click();
  await expect(due).toBeFocused();
  await expect(due).toHaveAccessibleDescription(/Enter a valid date in YYYY-MM-DD format\./);
  await due.fill("2027-03-01");

  // Eine Auswahl hat kein Textfeld: Der Fehler steht an der Gruppe, der Fokus auf ihrem Knopf.
  await send.click();
  const priority = block.getByRole("group", { name: "Priority" });
  await expect(priority.getByRole("button")).toBeFocused();
  await expect(priority).toHaveAccessibleDescription(/A response is required\./);
  await priority.getByRole("button").press("Enter");
  await page.getByRole("menuitem", { name: "High" }).click();
  await block.getByRole("checkbox", { name: "Design" }).click();

  const message = "Next step\nProject: Harbor\nHours: 12.5\nDue: 2027-03-01\nPriority: High\nTeams: Design";
  await expect(block.locator(".answer-block-preview")).toHaveText(message);
  await page.evaluate(() => (globalThis as unknown as Hooks).__basedTasks.useRunScript([{ text: "Noted for Monday." }]));
  await send.focus();
  await page.keyboard.press("Enter");
  // Jeder Knopf bringt seine eigene, leere Statuszeile mit; gemeint ist die des Blocks.
  const answered = block.locator(':scope > [role="status"]');
  await expect(answered).toHaveText("Answered");
  await expect(answered).toBeFocused();
  await expect(send).toHaveCount(0);
  await expect(page.getByTestId("project-thread")).toContainText("Noted for Monday.", { timeout: 20_000 });

  type Run = { data: { projectID?: string; instructions?: string } };
  const { runs } = await page.evaluate(() => (globalThis as unknown as Hooks).__based.client.agents<{ runs: Run[] }>({ op: "snapshot" }));
  expect(runs.filter((run) => run.data.projectID === id && run.data.instructions === message)).toHaveLength(1);
});

/** Nur die Tabelle darf in sich rollen, nie die Karte oder die Seite. */
async function staysInWidth(page: Page) {
  const wide = await page.locator(".answer-block").evaluateAll((blocks) => blocks.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.getAttribute("aria-label")));
  expect(wide).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

/** Beschriftungen in Knöpfen, die abgeschnitten sind (versteckte Zeilen für Vorlesehilfen sind 1 px groß). */
const cutLabels = (page: Page) => page.locator(".answer-block button span").evaluateAll((spans) => (spans as HTMLElement[])
  .filter((el) => el.offsetWidth > 1 && getComputedStyle(el).overflowX !== "visible"
    && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)).map((el) => el.textContent));

const sizes = [[1280, 820], [900, 600], [1728, 1000], [390, 844], [375, 812]] as const;
const missing = "A response is required.";

/**
 * Was von Frage `at` gerade nicht zu sehen ist: jeder sichtbare Text und das Feld mit dem Fokus, gemessen am sichtbaren
 * Teil des Verlaufs und an dem, was darüber liegt. `wanted` muss dabei sein. Liest nur und rollt nie. Leer: alles da.
 */
const unseen = (page: Page, at: number, ...wanted: string[]) => page.locator(".answer-block-form").evaluate((el, asked) => {
  const question = el.children[asked.at]!, chat = el.closest(".chat-scroll")!.getBoundingClientRect();
  const top = Math.max(chat.top, 0), bottom = Math.min(chat.bottom, innerHeight);
  const parts: { name: string; box: DOMRect }[] = [];
  const words = document.createTreeWalker(question, NodeFilter.SHOW_TEXT);
  while (words.nextNode()) {
    const text = words.currentNode as Text, range = document.createRange();
    // Zeilen nur für Vorlesehilfen sind 1 px groß.
    if (!text.data.trim() || text.parentElement!.offsetWidth <= 1) continue;
    range.selectNodeContents(text);
    parts.push({ name: text.data.trim(), box: range.getBoundingClientRect() });
  }
  const focused = document.activeElement;
  if (focused && question.contains(focused)) parts.push({ name: "focus", box: focused.getBoundingClientRect() });

  const found: Record<string, string> = {};
  for (const name of [...asked.wanted, "focus"]) if (!parts.some((part) => part.name === name)) found[name] = "not there";
  for (const { name, box } of parts) {
    const above = Math.round(top - box.top), below = Math.round(box.bottom - bottom);
    const x = (box.left + box.right) / 2, y = (box.top + box.bottom) / 2;
    const points: [number, number][] = [[box.left + 1, y], [x, y], [box.right - 1, y], [x, box.top + 1], [x, box.bottom - 1]];
    if (above > 0) found[name] = `${above} px above the visible part`;
    else if (below > 0) found[name] = `${below} px below the visible part`;
    else if (points.some((point) => !question.contains(document.elementFromPoint(...point)))) found[name] = "covered";
  }
  return found;
}, { at, wanted });

/** Rollt den Verlauf so, dass das erste Bedienelement von Frage `at` gerade noch ganz am oberen oder unteren Rand steht. */
const standAt = (page: Page, at: number, edge: "top" | "bottom") => page.locator(".answer-block-form").evaluate((el, asked) => {
  const scroller = el.closest(".chat-scroll")!, chat = scroller.getBoundingClientRect();
  const control = el.children[asked.at]!.querySelector("input, button")!.getBoundingClientRect();
  scroller.scrollTop += asked.edge === "top" ? control.top - chat.top - 1 : control.bottom - chat.bottom + 1;
}, { at, edge });

const notes = Array.from({ length: 40 }, (_, i) => `- Open point ${i + 1}`).join("\n");
const teams = fence("Form | Next step\nSource | Project list\ntext | Project\nsingle | Priority | Low | High\nmultiple | Teams | Design | Engineering | Research | Support | Sales | Finance | Legal | People");

for (const [width, height] of sizes) {
  test(`a mistake comes into view with its name and message ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await answer(page, [notes, teams, notes].join("\n\n"));
    // Ein Klick ohne Maus: Playwright würde den Knopf vorher selbst ins Bild rollen.
    const press = () => page.getByRole("button", { name: "Copy reply" }).evaluate((el) => (el as HTMLElement).click());
    const project = page.getByRole("textbox", { name: "Project" });

    // Das Feld ist zu sehen, sein Name nicht mehr. Dafür rollt der Browser beim Fokussieren nicht.
    await standAt(page, 0, "top");
    expect(await unseen(page, 0, "Project")).toHaveProperty("Project");
    await press();
    await expect(project).toBeFocused();
    await expect.soft.poll(() => unseen(page, 0, "Project", missing), { message: "name above the edge" }).toEqual({});

    // Umgekehrt: Name und Feld stehen da, die Meldung liegt unter dem Rand. Der Fokus ist schon im Feld.
    await standAt(page, 0, "bottom");
    expect(await unseen(page, 0, "Project", missing)).toHaveProperty([missing]);
    await press();
    await expect.soft.poll(() => unseen(page, 0, "Project", missing), { message: "message below the edge" }).toEqual({});

    await project.fill("Harbor");
    await standAt(page, 1, "bottom");
    expect(await unseen(page, 1, "Priority", missing)).toHaveProperty([missing]);
    await press();
    const priority = page.getByRole("group", { name: "Priority" }).getByRole("button");
    await expect(priority).toBeFocused();
    await expect.soft.poll(() => unseen(page, 1, "Priority", missing), { message: "single choice" }).toEqual({});

    // Die größte erlaubte Auswahl: acht Antworten mit Name und Meldung.
    await priority.click();
    await page.getByRole("menuitem", { name: "High" }).click();
    await standAt(page, 2, "bottom");
    expect(await unseen(page, 2, "Teams", missing)).toHaveProperty([missing]);
    await press();
    await expect(page.getByRole("checkbox", { name: "Design" })).toBeFocused();
    await expect.soft.poll(() => unseen(page, 2, "Teams", "Design", "People", missing), { message: "eight options" }).toEqual({});
  });
}

for (const [width, height] of sizes) {
  for (const theme of ["light", "dark"]) {
    test(`answer block layout ${width} ${theme}`, async ({ page, browserName }) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await answer(page, ["Four projects are open.", table, bars, form].join("\n\n"));
      const blocks = page.locator(".answer-block");
      await expect(blocks).toHaveCount(3);
      const shot = async (part: string, of: Page | Locator) => {
        if (browserName !== "chromium" || process.env.BASED_SCREENSHOTS !== "1") return;
        await of.screenshot({ path: `test-results/screens/web-answer-block-${part}-${width}-${theme}.png`, animations: "disabled" });
      };
      await page.getByRole("button", { name: "Sort by Days left", exact: true }).click();

      // Spaltenname und Werte beginnen auf einer Linie.
      const starts = await blocks.nth(0).locator("table").evaluate((el) => {
        const left = (cell: Element) => {
          const words = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT), range = document.createRange();
          range.selectNodeContents(words.nextNode()!);
          return range.getBoundingClientRect().left;
        };
        const { rows } = el as HTMLTableElement;
        return [...rows[0]!.cells].map((head, i) => ({ head: left(head), value: left(rows[1]!.cells[i]!) }));
      });
      expect(starts).toHaveLength(3);
      for (const { head, value } of starts) expect(Math.abs(head - value), JSON.stringify(starts)).toBeLessThan(1.5);
      await shot("table", blocks.nth(0));
      await shot("bars", blocks.nth(1));

      const copy = page.getByRole("button", { name: "Copy reply" });
      await copy.click();
      const project = blocks.nth(2).getByRole("textbox", { name: "Project" });
      await expect(project).toBeFocused();
      await expect.soft.poll(() => unseen(page, 0, "Project", missing), { message: "first mistake" }).toEqual({});
      await shot("form-first", page);

      // Der Fehler einer Auswahl steht unter ihrem Knopf wie bei den Feldern, und der Knopf behält seine Höhe.
      const priority = blocks.nth(2).getByRole("group", { name: "Priority" });
      const place = async () => {
        const [choice, mistake, reply] = await Promise.all([priority.getByRole("button"), priority.getByText(missing), copy].map((el) => el.boundingBox()));
        return { below: mistake!.y >= choice!.y + choice!.height - 1, sameHeight: Math.abs(choice!.height - reply!.height) < 1 };
      };
      await expect.poll(place).toEqual({ below: true, sameHeight: true });
      expect(await cutLabels(page)).toEqual([]);
      await staysInWidth(page);

      // Ein langes Formular passt nicht in ein Bild: der Stand, wenn es zur Auswahl führt, und der vor dem Kopieren.
      await project.fill("Harbor");
      await blocks.nth(2).getByRole("textbox", { name: "Hours" }).fill("12.5");
      await blocks.nth(2).getByRole("textbox", { name: "Due" }).fill("2027-03-01");
      await copy.click();
      await expect(priority.getByRole("button")).toBeFocused();
      await expect.soft.poll(() => unseen(page, 3, "Priority", missing), { message: "wrong choice" }).toEqual({});
      await shot("form-choice", page);
      await priority.getByRole("button").click();
      await page.getByRole("menuitem", { name: "High" }).click();
      await blocks.nth(2).getByRole("checkbox", { name: "Design" }).click();
      await expect(blocks.nth(2).getByText(missing)).toHaveCount(0);
      await copy.scrollIntoViewIfNeeded();
      await shot("form-ready", page);
      await staysInWidth(page);
    });
  }
}

const sentence = "Agree on the delivery dates with everyone involved before the next review, and write down which open questions still need an answer from the project owner";
const word = "Harborside".repeat(14);
const question = "Which of the open projects should the team finish first when the delivery dates move again and only one of them can be staffed";
const long = [
  fence(`Table | ${sentence}\nSource | Project list\nProject | Next step\n${word} | Call\nGarden | ${sentence}`),
  fence(`Form | ${sentence}\nSource | Project list\ntext | Describe ${sentence.slice(0, 120)}\nsingle | ${question} | ${sentence} | None of them\nmultiple | Teams that ${sentence.slice(0, 110)} | ${word} | Design`),
].join("\n\n");

/** Meldungen an einer Auswahl; die eines Textfelds steht nicht in einer Gruppe. */
const wrongChoices = (page: Page) => page.locator('.answer-block [role="group"]').getByText(missing);

/** Die langen Texte mit ihren Fehlern und der langen Auswahl, auf Telefonbreite. */
async function longAnswer(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await answer(page, long);
  await expect(page.locator(".answer-block")).toHaveCount(2);
  await page.getByRole("button", { name: "Copy reply" }).click();
  await expect(wrongChoices(page)).toHaveCount(2);
}

test("long names, questions and options stay readable on a phone", async ({ page }) => {
  await longAnswer(page);
  expect(await cutLabels(page)).toEqual([]);
  await staysInWidth(page);
  // Die Tabelle rollt lieber, als gewöhnliche Wörter mitten im Wort umzubrechen.
  const broken = await page.locator(".answer-block td").evaluateAll((cells) => cells.flatMap((cell) => {
    const text = cell.firstChild as Text;
    return [...text.data.matchAll(/\S+/g)].filter((found) => {
      const range = document.createRange();
      range.setStart(text, found.index);
      range.setEnd(text, found.index + found[0].length);
      return range.getClientRects().length !== 1;
    }).map((found) => found[0]);
  }));
  expect(broken).toEqual([]);

  const choice = page.getByRole("group", { name: question }).getByRole("button");
  await choice.click();
  await page.getByRole("menuitem", { name: sentence }).click();
  await expect(choice).toContainText(sentence);
  await expect(wrongChoices(page)).toHaveCount(1);
  expect(await cutLabels(page)).toEqual([]);
  await staysInWidth(page);
});

test("doubled text keeps the answer blocks complete on a phone", async ({ page }) => {
  await longAnswer(page);
  // Wie die Textgröße einer Android-WebView: jede Schrift doppelt so groß, alle Maße in px bleiben.
  await page.locator(".answer-block").evaluateAll((blocks) => {
    const sizes = blocks.flatMap((block) => [block, ...block.querySelectorAll<HTMLElement>("*")]).map((el) => {
      const { fontSize, lineHeight } = getComputedStyle(el);
      return { el: el as HTMLElement, font: parseFloat(fontSize), line: parseFloat(lineHeight) };
    });
    for (const { el, font, line } of sizes) {
      el.style.setProperty("font-size", `${font * 2}px`, "important");
      if (line) el.style.setProperty("line-height", `${line * 2}px`, "important");
    }
  });
  expect(await cutLabels(page)).toEqual([]);
  await staysInWidth(page);
});
