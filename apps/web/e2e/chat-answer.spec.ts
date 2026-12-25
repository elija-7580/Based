// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, type Page } from "@playwright/test";
import { overflows } from "./layout-checks.js";

// Inhalt einer Chat-Antwort (docs/design/elements.md, Abschnitt 4): Erwähnungen mit Icon und aktuellem Titel, Zeilen
// für allein stehende Dinge, Links, Formeln ohne Beträge, Diagramme, Bilder nur auf Wunsch, SVG als Bild, HTML erst
// nach Klick, nichts läuft über den Rand. Antworten kommen von der ScriptedEngine (ohne Netz).

type Step = Record<string, unknown>;
interface Ids { road: string; old: string; db: string; person: string; project: string }
type Based = { __based: { client: {
  command(c: unknown): Promise<string>; chatTool(name: string, args: unknown): Promise<unknown>;
  customers(c: unknown): Promise<{ id: string }>; agents(c: unknown): Promise<{ id: string }>;
} } };

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAGAAAAAwCAIAAABhdOiYAAAAcklEQVR42u3ZsQkAIAwEQHcVXNXeTVxAHCE2aczB1w+57knrY4eZ64T5tacBAgQIECBAgAABAgQIUAJQ5eNfegABAgQIECBAgAABAgQoA8hYteYBAQIECBAgQIAAAQLkL2bNAwIECBAgQIAAAQIEqADQBVBS2zsMH2RiAAAAAElFTkSuQmCC";
const mod = process.platform === "darwin" ? "Meta" : "Control";

async function open(page: Page, hash = "#chat") {
  await page.goto("/" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedChat" in globalThis);
}

async function seed(page: Page): Promise<Ids> {
  return page.evaluate(async () => {
    const c = (globalThis as unknown as Based).__based.client;
    const road = await c.command({ op: "createPage", title: "Launch roadmap" });
    await c.chatTool("update_page", { id: road, icon: "🚀" });
    const old = await c.command({ op: "createPage", title: "Old draft" });
    await c.command({ op: "trash", ids: [old] });
    const db = await c.command({ op: "createDatabase", title: "Launch tasks", template: "tasks" });
    const person = await c.customers({ op: "createContact", name: "Anna Weber", email: "anna@example.com" });
    const project = await c.agents({ op: "createProject", name: "Spring launch" });
    return { road, old, db, person: person.id, project: project.id };
  });
}

async function ask(page: Page, script: Step[], where: "page" | "dock" = "page", wait = true, delayMs = 0) {
  await page.evaluate(([s, d]) => (globalThis as unknown as { __basedChat: { useScript(s: unknown, d: number): void } }).__basedChat.useScript(s, d as number), [script, delayMs] as const);
  const input = where === "dock" ? page.getByTestId("chat-panel").getByLabel("Ask Based") : page.getByTestId("chat-page").getByLabel("Ask Based", { exact: true });
  await input.fill("Where does the launch stand?");
  await input.press("Enter");
  if (wait) await expect(page.getByTestId("assistant-message")).toHaveAttribute("data-done", "");
}

const answer = (page: Page) => page.getByTestId("answer-text");

const rich = (ids: Ids) => `Here’s where the launch stands. The plan lives in [the roadmap](based://page/${ids.road}) and [Anna](based://person/${ids.person}) owns the budget inside [Spring launch](based://project/${ids.project}). The earlier [draft](based://page/${ids.old}) was replaced. Background reading: https://docs.example.com/guides/getting-started/install?step=2 and [the release notes](https://example.com/notes).

Open next:

- [Roadmap](based://page/${ids.road})
- [Tasks](based://page/${ids.db})
- [Anna](based://person/${ids.person})

Tickets cost $5 and $10 per seat. With radius $r$ the stage area is $A = \\pi r^2$, and

\\[ \\text{budget} = \\sum_{i=1}^{n} p_i \\cdot q_i \\]

\`\`\`mermaid
graph LR
  Plan --> Build --> Review --> Launch
  Review -->|changes| Build
\`\`\`

![Venue photo](https://images.example.com/venue.png)

![Seat map](data:image/png;base64,${PNG})

| Milestone | Owner | Due | Notes on the current state of things | Budget |
|---|---|---|---|---|
| Venue contract | Anna | 12 Jan | Signed, deposit of $2,400 paid | $9,600 |
| Speaker lineup | Jonas | 2 Feb | Waiting for two confirmations | $4,000 |

\`\`\`ts
export const launchChecklist = ["venue", "speakers", "catering", "livestream", "press"].map((step, index) => ({ step, index, done: false }));
\`\`\`

\`\`\`svg
<svg viewBox="0 0 320 120" width="320" height="120"><title>Seat sketch</title><rect x="4" y="4" width="312" height="112" rx="12" fill="#eef2ff" stroke="#6366f1"/><circle cx="80" cy="60" r="28" fill="#6366f1"/><circle cx="160" cy="60" r="28" fill="#a5b4fc"/><circle cx="240" cy="60" r="28" fill="#c7d2fe"/><script>parent.hacked = true</script></svg>
\`\`\`

\`\`\`html
<title>Ticket calculator</title><main><h1>Tickets</h1><p id="out">3 seats</p><script>document.getElementById("out").textContent = "4 seats"</script></main>
\`\`\`

That is everything for today.`;

async function settled(page: Page) {
  await expect(page.getByTestId("answer-diagram")).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  await expect(page.getByTestId("equation").first()).toBeVisible();
}

test("Erwähnung mit Icon und aktuellem Titel, Zeile für allein Stehendes, Sprung", async ({ page }) => {
  await open(page);
  const ids = await seed(page);
  await ask(page, [{ text: `The plan is in [the roadmap](based://page/${ids.road}), owned by [Anna](based://person/${ids.person}). The [draft](based://page/${ids.old}) is gone and [this one](based://page/0f8fad5b-d9cb-469f-a165-70867728950e) never existed; [Ghost](based://call/nope) is unknown.\n\n[Roadmap](based://page/${ids.road})\n\n[Tasks](based://page/${ids.db})\n\nSee \`[code](based://page/${ids.road})\`.` }]);
  const mentions = answer(page).getByTestId("answer-mention");
  await expect(mentions).toHaveCount(5);
  // aktueller Titel und eigenes Icon der Seite, nicht der Linktext
  await expect(mentions.nth(0)).toHaveText("🚀Launch roadmap");
  await expect(mentions.nth(1)).toHaveText("Anna Weber");
  await expect(mentions.nth(1).locator("svg")).toHaveCount(1);
  await expect(mentions.nth(2)).toHaveText("Old draftin Trash");
  await expect(mentions.nth(2)).toHaveAttribute("data-gone", "trashed");
  await expect(mentions.nth(3)).toHaveText("this one");
  await expect(mentions.nth(3)).toHaveAttribute("data-gone", "missing");
  await expect(mentions.nth(4)).toHaveText("Ghost");
  await expect(mentions.nth(4).locator("svg")).toHaveCount(1);
  // gelöscht und im Papierkorb: ruhig in muted; sonst Tinte
  const color = (i: number) => mentions.nth(i).locator(".answer-mention-title").first().evaluate((el) => getComputedStyle(el).color);
  const muted = await page.evaluate(() => { const p = document.createElement("i"); p.style.color = "var(--muted)"; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; });
  expect(await color(2)).toBe(muted);
  expect(await color(3)).toBe(muted);
  expect(await color(0)).not.toBe(muted);
  // keine Pille, nicht kleiner als 14 px
  expect(await mentions.nth(0).evaluate((el) => parseFloat(getComputedStyle(el).borderRadius) < el.getBoundingClientRect().height / 3 && parseFloat(getComputedStyle(el).fontSize) >= 14)).toBe(true);
  // Code bleibt Code
  await expect(answer(page).locator("code", { hasText: "[code](based://page/" })).toBeVisible();

  // allein im Absatz: Objektzeile mit Titel, rechts die Art
  const rows = answer(page).getByTestId("answer-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).getByRole("button")).toHaveText("🚀Launch roadmapPage");
  await expect(rows.nth(1).getByRole("button")).toHaveText("Launch tasksDatabase");
  const boxes = await rows.evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height, bg: getComputedStyle(el.querySelector("button")!).backgroundColor }; }));
  expect(boxes[0]!.height).toBeGreaterThanOrEqual(28);
  expect(boxes[1]!.top - boxes[0]!.bottom, "Zeilen stehen dicht untereinander").toBeLessThanOrEqual(4);
  expect(boxes[0]!.bg, "keine graue Fläche").toMatch(/rgba\(0, 0, 0, 0\)|transparent/);

  // der Titel folgt einer Umbenennung
  await page.evaluate((id) => (globalThis as unknown as Based).__based.client.command({ op: "rename", id, title: "Launch plan" }), ids.road);
  await expect(mentions.nth(0)).toHaveText("🚀Launch plan");
  await expect(rows.nth(0).getByRole("button")).toHaveText("🚀Launch planPage");

  // Tastatur und Sprung
  await mentions.nth(1).focus();
  await expect(mentions.nth(1)).toBeFocused();
  await expect(mentions.nth(0)).toHaveAttribute("href", "#page-" + ids.road);
  await rows.nth(0).getByRole("button").click();
  await expect(page).toHaveURL(new RegExp("#page-" + ids.road));
  await expect(page.getByRole("heading", { name: "Launch plan" }).or(page.getByRole("textbox", { name: /title/i })).first()).toBeVisible();
});

test("ein Link am Ende erscheint beim Streamen erst, wenn feststeht, ob er allein steht", async ({ page }) => {
  await open(page);
  const ids = await seed(page);
  // Das erste Stück endet genau hinter dem Link; das nächste folgt erst nach einer Pause.
  const head = `Open this:\n\n[Roadmap](based://page/${ids.road})`;
  await ask(page, [{ text: head + "\n\nThat is all.", chunk: head.length }], "page", false, 2500);
  await expect(answer(page)).toContainText("Open this:");
  await page.waitForTimeout(800);
  await expect(page.getByTestId("assistant-message")).not.toHaveAttribute("data-done", "");
  await expect(answer(page).getByTestId("answer-mention")).toHaveCount(0);
  await expect(answer(page).getByTestId("answer-row")).toHaveCount(0);
  await expect(answer(page)).not.toContainText("Roadmap");
  await expect(answer(page).getByTestId("answer-row")).toHaveCount(1, { timeout: 15_000 });
  await expect(answer(page).getByTestId("answer-mention")).toHaveCount(0);
});

test("fremde Links sehen aus wie Links, nackte Adressen sind gekürzt, Beträge bleiben Text, Formeln werden gesetzt", async ({ page }) => {
  await open(page);
  await ask(page, [{ text: "Read https://docs.example.com/guides/getting-started/install?step=2 or [the notes](https://example.com/notes) or <https://example.org/>.\n\nTickets cost $5 and $10, or $5 for adults and 7$ for kids. Here $a^2 + b^2 = c^2$ and \\(x\\) hold, and `$y$ \\(z\\)` is code.\n\n\\[ E = mc^2 \\]\n\n```sh\necho $5 $x$\n```" }]);
  const links = answer(page).getByTestId("answer-link");
  await expect(links).toHaveText(["docs.example.com/guides…", "the notes", "example.org"]);
  await expect(links.nth(0)).toHaveAttribute("aria-description", "https://docs.example.com/guides/getting-started/install?step=2");
  await expect(links.nth(0)).toHaveAttribute("target", "_blank");
  await expect(links.nth(0)).toHaveAttribute("rel", "noopener noreferrer");
  const look = await links.nth(1).evaluate((el) => { const cs = getComputedStyle(el); return { line: cs.textDecorationLine, color: cs.color, deco: cs.textDecorationColor }; });
  expect(look.line).toBe("underline");
  await links.nth(1).hover();
  await expect.poll(() => links.nth(1).evaluate((el) => { const cs = getComputedStyle(el); return cs.textDecorationColor === cs.color; }), { message: "beim Überfahren kräftiger" }).toBe(true);
  expect(look.deco).not.toBe(look.color);

  await expect(answer(page)).toContainText("Tickets cost $5 and $10, or $5 for adults and 7$ for kids.");
  await expect(answer(page).getByTestId("equation")).toHaveCount(3);
  await expect(answer(page).getByTestId("equation-error")).toHaveCount(0);
  await expect(answer(page).locator(".katex-display")).toHaveCount(1);
  await expect(answer(page).locator("code", { hasText: "$y$ \\(z\\)" })).toBeVisible();
  await expect(answer(page).locator("pre")).toContainText("echo $5 $x$");
});

test("fremdes Bild lädt nichts vor dem Klick; eingebettetes Bild steht da", async ({ page }) => {
  const seen: string[] = [];
  await page.route("https://images.example.com/**", (route) => {
    seen.push(route.request().url());
    return route.request().url().includes("broken") ? route.abort() : route.fulfill({ contentType: "image/png", body: Buffer.from(PNG, "base64") });
  });
  await open(page);
  await ask(page, [{ text: `![Venue photo](https://images.example.com/venue.png)\n\n![](https://images.example.com/broken.png)\n\n![Seat map](data:image/png;base64,${PNG})\n\n![Vector](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)` }]);
  const asks = answer(page).getByTestId("answer-image-ask");
  await expect(asks).toHaveCount(2);
  await expect(asks.nth(0)).toContainText("Venue photo");
  await expect(asks.nth(0)).toContainText("images.example.com");
  await expect(asks.nth(1)).toContainText("Image");
  // eingebettet: sofort da, ohne Anfrage
  const images = answer(page).getByTestId("answer-image");
  await expect(images).toHaveCount(1);
  await expect(images.first()).toHaveAttribute("alt", "Seat map");
  await expect.poll(() => images.first().evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(96);
  await expect(answer(page).locator('img[src^="data:image/svg"]')).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(seen, "vor dem Klick geht nichts an fremde Server").toEqual([]);

  await asks.nth(0).getByRole("button", { name: "Load image from images.example.com" }).click();
  await expect(images).toHaveCount(2);
  const loaded = answer(page).locator('img[alt="Venue photo"]');
  await expect(loaded).toHaveAttribute("referrerpolicy", "no-referrer");
  await expect.poll(() => loaded.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(96);
  expect(seen).toEqual(["https://images.example.com/venue.png"]);
  expect(await loaded.evaluate((el) => el.getBoundingClientRect().right <= el.closest('[data-testid="answer-text"]')!.getBoundingClientRect().right + 1)).toBe(true);
  // Klick vergrößert, Esc schließt
  await loaded.press("Enter");
  await expect(page.getByTestId("image-viewer")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("image-viewer")).toHaveCount(0);

  // Fehler: ruhige Meldung und Link
  await answer(page).getByRole("button", { name: "Load image from images.example.com" }).click();
  await expect(answer(page).getByText("Couldn’t load this image.")).toBeVisible();
  await expect(answer(page).getByRole("link", { name: "images.example.com/broken.png" })).toHaveAttribute("href", "https://images.example.com/broken.png");
});

test("Mermaid wird gezeichnet, sobald der Block fertig ist; bei Fehler bleibt der Code", async ({ page }) => {
  await open(page);
  const good = "graph LR\n  Plan --> Build --> Launch";
  // noch nicht geschlossen: Code wie bisher, kein Bild
  const head = "Flow:\n\n```mermaid\n" + good;
  await ask(page, [{ text: head + "\n```\n\nBroken:\n\n```mermaid\nthis is not a diagram\n```", chunk: head.length }], "page", false, 2500);
  await expect(answer(page).locator("pre")).toContainText("Plan --> Build");
  await page.waitForTimeout(800);
  await expect(page.getByTestId("assistant-message")).not.toHaveAttribute("data-done", "");
  await expect(page.getByTestId("answer-diagram")).toHaveCount(0);
  await expect(page.getByTestId("assistant-message")).toHaveAttribute("data-done", "", { timeout: 15_000 });
  const diagrams = page.getByTestId("answer-diagram");
  await expect(diagrams.nth(0)).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  const img = diagrams.nth(0).locator("img");
  await expect(img).toHaveAttribute("src", /^blob:/);
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  expect(await img.evaluate((el) => el.getBoundingClientRect().width <= el.closest('[data-testid="answer-text"]')!.getBoundingClientRect().width + 1), "nie breiter als die Spalte").toBe(true);
  await expect(diagrams.nth(0).locator("pre")).toHaveCount(0);
  await expect(diagrams.nth(0).locator("svg script, iframe")).toHaveCount(0);
  // Aktionen mit Tastatur erreichbar; „Show code“ zeigt den Code darunter
  const show = diagrams.nth(0).getByRole("button", { name: "Show code" });
  await show.focus();
  await expect.poll(() => show.evaluate((el) => getComputedStyle(el.closest(".answer-figure-actions")!).opacity)).toBe("1");
  await show.press("Enter");
  await expect(diagrams.nth(0).locator("pre")).toContainText("Plan --> Build");
  await expect(diagrams.nth(0).getByRole("button", { name: "Copy diagram code" })).toBeVisible();
  // hell/dunkel: das Bild wird neu gezeichnet
  const before = await img.getAttribute("src");
  await page.evaluate(() => { document.documentElement.dataset.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark"; });
  await expect.poll(() => img.getAttribute("src")).not.toBe(before);
  // Klick vergrößert
  await img.click();
  await expect(page.getByTestId("image-viewer")).toBeVisible();
  await page.keyboard.press("Escape");

  await expect(diagrams.nth(1)).toHaveAttribute("data-state", "error", { timeout: 20_000 });
  await expect(diagrams.nth(1).locator("pre")).toContainText("this is not a diagram");
  await expect(diagrams.nth(1).locator("p.answer-note")).toContainText("Can’t draw this diagram.");
});

test("SVG steht als Bild in der Antwort und führt kein Skript aus; HTML läuft erst nach Klick", async ({ page }) => {
  await open(page);
  const ids = await seed(page);
  await ask(page, [{ text: rich(ids) }]);
  await settled(page);
  const svg = page.getByTestId("answer-graphic").and(page.locator('[data-format="svg"]'));
  const html = page.getByTestId("answer-graphic").and(page.locator('[data-format="html"]'));
  const img = svg.locator("img");
  await expect(img).toHaveAttribute("src", /^blob:/);
  await expect(img).toHaveAttribute("alt", "Seat sketch");
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(320);
  await expect(svg).toContainText("Seat sketch");
  await expect(svg).not.toContainText("<svg");
  expect(await page.evaluate(() => (globalThis as { hacked?: boolean }).hacked)).toBeUndefined();
  await expect(page.locator("iframe")).toHaveCount(0);
  await expect(answer(page).locator("svg script")).toHaveCount(0);
  for (const name of ["Open", "Copy SVG", "Show code"]) await expect(svg.getByRole("button", { name, exact: true })).toBeVisible();

  // HTML: ruhiger Rahmen mit Titel, Art und „Show“; kein Quelltext, nichts läuft
  await expect(html).toContainText("Ticket calculator");
  await expect(html).toContainText("HTML");
  await expect(html).not.toContainText("getElementById");
  expect(await html.evaluate((el) => { const cs = getComputedStyle(el); return cs.borderTopWidth === "1px" && cs.backgroundColor; })).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
  const show = html.getByRole("button", { name: "Show Ticket calculator" });
  await show.focus();
  await page.keyboard.press("Enter");
  const pane = page.getByRole("complementary", { name: "Chat artifacts" });
  await expect(pane.locator("iframe").contentFrame().locator("#out")).toHaveText("4 seats");
  await expect(pane.getByText("The preview reported a script error")).toHaveCount(0);
  await page.getByTestId("artifact-close").click();
  await expect(show).toBeFocused();
  await html.getByRole("button", { name: "Show code" }).click();
  await expect(pane.locator("code")).toContainText("Ticket calculator");
  await expect(pane.locator("iframe")).toHaveCount(0);
  await page.getByTestId("artifact-close").click();
  // SVG: „Open“ zeigt es wie bisher im Seitenpanel (abgeschotteter Rahmen)
  await svg.getByRole("button", { name: "Open", exact: true }).click();
  await expect(pane.locator("iframe")).toHaveAttribute("sandbox", "allow-scripts");
});

test("HTML ohne Skriptfehler meldet keinen: ein Layout-Hinweis des Browsers zählt nicht", async ({ page }) => {
  await open(page);
  await ask(page, [{ text: "```html\n<title>Grow</title><div id=\"a\" style=\"width:10px;height:10px\">x</div><script>const a = document.getElementById('a'); new ResizeObserver(() => { if (a.offsetWidth < 60) a.style.width = (a.offsetWidth + 1) + 'px'; }).observe(a);</script>\n```\n\n```html\n<title>Plain</title><h1>Hello</h1><p>No script here.</p>\n```" }]);
  const pane = page.getByRole("complementary", { name: "Chat artifacts" });
  await page.getByRole("button", { name: "Show Grow" }).click();
  await expect.poll(() => pane.locator("iframe").contentFrame().locator("#a").evaluate((el: HTMLElement) => el.offsetWidth)).toBe(60);
  await expect(pane.getByText("The preview reported a script error")).toHaveCount(0);
  await page.getByTestId("artifact-close").click();
  await page.getByRole("button", { name: "Show Plain" }).click();
  await expect(pane.locator("iframe").contentFrame().locator("h1")).toHaveText("Hello");
  await page.waitForTimeout(300);
  await expect(pane.getByText("The preview reported a script error")).toHaveCount(0);
});

test("HTML mit Fehler in einem ResizeObserver meldet ihn", async ({ page }) => {
  await open(page);
  await ask(page, [{ text: "```html\n<title>Broken</title><div id=\"a\">x</div><script>new ResizeObserver(() => { throw new Error('boom'); }).observe(document.getElementById('a'));</script>\n```" }]);
  await page.getByRole("button", { name: "Show Broken" }).click();
  await expect(page.getByRole("complementary", { name: "Chat artifacts" }).getByText("The preview reported a script error")).toBeVisible();
});

for (const [where, width, height] of [["dock", 900, 600], ["dock", 1280, 820], ["page", 390, 844], ["page", 1280, 820]] as const) {
  test(`kein Überlauf: ${where} ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, where === "dock" ? "" : "#chat");
    const ids = await seed(page);
    if (where === "dock") {
      await page.keyboard.press(`${mod}+j`);
      await expect(page.getByTestId("chat-panel")).toBeVisible();
    }
    await ask(page, [{ text: rich(ids) }], where);
    await settled(page);
    const box = where === "dock" ? page.getByTestId("chat-panel") : page.getByTestId("chat-page");
    expect(await overflows(page)).toEqual([]);
    expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "das Panel rollt nicht waagerecht").toBe(true);
    // Code bricht nicht mitten im Wort um, er rollt in sich; breite Tabellen ebenso
    const text = answer(page).first();
    const right = (await text.boundingBox())!.x + (await text.boundingBox())!.width;
    for (const part of [text.locator("pre").first(), text.locator(".astryx-markdown-table").first(), text.getByTestId("answer-diagram"), text.getByTestId("answer-graphic").first()]) {
      const b = (await part.boundingBox())!;
      expect(b.x + b.width).toBeLessThanOrEqual(right + 1);
    }
    expect(await text.locator("pre [data-line]").first().evaluate((el) => el.getBoundingClientRect().height < parseFloat(getComputedStyle(el).lineHeight || "24") * 1.6 || el.getBoundingClientRect().height < 40), "eine Zeile Code bleibt eine Zeile").toBe(true);
  });
}
