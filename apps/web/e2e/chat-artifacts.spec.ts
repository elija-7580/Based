// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, type Locator, type Page } from "@playwright/test";

const widget = `<title>Travel budget</title>
<main style="padding:5%"><h1>Travel budget</h1>
<p>Change the number of nights to update the total.</p>
<label>Nights <input id="stay" type="range" min="1" max="10" value="3"></label>
<h2 id="total">3 nights · €180</h2>
<script>
const nights = document.getElementById("stay");
nights.oninput = () => document.getElementById("total").textContent = nights.value + " nights · €" + nights.value * 60;
</script></main>`;
const answer = "Here’s a calculator for your trip.\n\n```html\n" + widget + "\n```\n\nThe nightly rate is **€60**.";

async function start(page: Page, text = answer) {
  await page.goto("/#chat");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate(t => (globalThis as unknown as {
    __basedChat: { useScript(steps: unknown, delay: number): void }
  }).__basedChat.useScript([{ text: t }], 0), text);
  const input = page.getByTestId("chat-page").getByLabel("Ask Based", { exact: true });
  await input.fill("/artifact Build a travel budget calculator");
  await input.press("Enter");
  await expect(page.getByTestId("assistant-message")).toHaveAttribute("data-done", "");
  return input;
}

// Die Grafik in der Antwort: HTML und Dokumente tragen „Show“, ein SVG steht als Bild da und trägt „Open“.
const opener = (p: Page | Locator) => p.getByTestId("answer-graphic").getByRole("button", { name: /^(Show (?!code$)|Open$)/ });
const panel = (p: Page) => p.getByRole("complementary", { name: "Chat artifacts" });

test("only runs on request, isolated frame, source, private page and draft-safe follow-up", async ({ page }) => {
  const input = await start(page);
  const open = opener(page);
  const graphic = page.getByTestId("answer-graphic");
  await expect(graphic).toContainText("Travel budget");
  await expect(graphic).toContainText("HTML");
  await expect(graphic).not.toContainText("getElementById");
  await expect(page.getByTestId("answer-text").locator("strong")).toHaveText("€60");
  await expect(page.locator('iframe[title="Artifact preview"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Show code" }).click();
  await expect(panel(page).locator("code")).toHaveText(widget);
  await expect(panel(page).locator("iframe")).toHaveCount(0);
  await panel(page).getByText("Preview", { exact: true }).click();
  const frame = panel(page).locator("iframe");
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  await expect(frame).toHaveAttribute("referrerpolicy", "no-referrer");
  await expect(frame.contentFrame().locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute("content", /default-src 'none'/);
  await frame.contentFrame().locator("#stay").press("ArrowRight");
  await expect(frame.contentFrame().locator("#total")).toHaveText("4 nights · €240");
  await panel(page).getByText("Save as page").click();
  await expect(panel(page).getByText("Saved as a page in Private.")).toBeVisible();
  await panel(page).getByText("Ask for changes").click();
  await expect(input).toHaveValue(/\/artifact Revise/);
  await expect(input).toBeFocused();
  await input.fill("Keep my draft");
  await open.click();
  await panel(page).getByText("Ask for changes").click();
  await expect(input).toHaveValue("Keep my draft");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await expect(panel(page)).toHaveCount(0);
});

// Astra F131: Nach dem Wechsel stand dunkle Schrift auf dunklem Grund. Neu geladen verlöre die Seite ihren Stand.
test("light and dark change under a running page, and it keeps what it holds", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await start(page);
  await opener(page).click();
  const inside = panel(page).locator("iframe").contentFrame(), ink = () => inside.locator("#total").evaluate((el) => getComputedStyle(el).color);
  await inside.locator("#stay").press("ArrowRight");
  const light = await ink();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(ink).toBe(await panel(page).evaluate((el) => getComputedStyle(el).color));
  expect(await ink()).not.toBe(light);
  await expect(inside.locator("#total")).toHaveText("4 nights · €240");
});

test("switch between outputs, return focus, leave unclosed fences alone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await start(page, answer + "\n~~~html\n<title>Summary</title><p>Second</p>\n~~~\n```html\n<title>Incomplete</title>");
  const open = opener(page);
  await expect(open).toHaveCount(2);
  await open.first().press("Enter");
  await page.getByTestId("artifact-picker").getByRole("button").click();
  await page.getByRole("menuitem", { name: /Summary/ }).click();
  await expect(panel(page).locator("iframe").contentFrame().locator("p")).toHaveText("Second");
  await page.getByTestId("artifact-close").press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(open.first()).toBeFocused();
});

for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000], [390, 844]] as const) {
  for (const theme of ["light", "dark"]) {
    test(`artifact layout ${width} ${theme}`, async ({ page, browserName }) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      const input = await start(page);
      await opener(page).click();
      await expect(panel(page).locator("iframe").contentFrame().locator("#total")).toBeVisible();
      await expect(page.getByTestId("artifact-close")).toBeInViewport({ ratio: 1 });
      await expect(panel(page).getByText("Save as page")).toBeInViewport({ ratio: 1 });
      if (width >= 1280) await expect(input).toBeInViewport();
      expect(await panel(page).evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      if (browserName === "chromium" && process.env.BASED_SCREENSHOTS === "1") await page.screenshot({ path: `test-results/screens/web-chat-artifact-${width}-${theme}.png` });
    });
  }
}

async function openProjectArtifact(page: Page, response: string) {
  await page.goto("/#chat");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const id = await page.evaluate(async text => {
    const client = (globalThis as unknown as { __based: { client: { agents(q: unknown): Promise<{ id: string }> } } }).__based.client;
    const project = await client.agents({ op: "createProject", name: "Trip" });
    const task = await client.agents({ op: "createTask", input: "Estimate costs", projectID: project.id });
    const apply = (event: unknown) => client.agents({ op: "apply", id: task.id, event });
    await apply({ type: "understand" });
    await apply({ type: "planned", plan: { actions: [{ type: "answer", id: "a", text, reason: "", confidence: 1 }] }, decisions: { a: "auto" }, next: "executing" });
    await apply({ type: "executed", applied: ["a"], undo: [], result: "Done", answer: text });
    return project.id;
  }, response);
  await page.goto("/#chat-project/" + id);
  await opener(page.getByTestId("project-thread")).click();
  return id;
}

test("a narrow project preview keeps repeated text distinct and only prepares the requested draft", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  const id = await openProjectArtifact(page, answer.replace("<main", "<p>Change me</p><p>Change me</p><main"));
  const pane = panel(page);
  await action(page, "Mark changes");
  await expect(pane.locator("iframe")).toHaveAttribute("sandbox", "");
  const picker = pane.getByRole("button", { name: /Mark text/ });
  const choose = async (name: RegExp) => {
    await picker.press("Enter");
    // Das Menü fokussiert seinen ersten Eintrag erst im nächsten Bild. Ohne Warten träfe Enter „Choose text…“.
    await expect(page.getByRole("menuitem").first()).toBeFocused();
    await page.getByRole("menuitem", { name }).press("Enter");
  };
  await choose(/Change me.*2/);
  await pane.locator("textarea").fill("Only change the second label");
  await pane.getByRole("button", { name: "Cancel" }).click();
  await action(page, "Mark changes");
  await expect(pane.locator("textarea")).toHaveCount(0);
  await choose(/Change me.*1/);
  await pane.locator("textarea").fill("Only change the first label");
  await pane.getByRole("button", { name: "Add to draft" }).click();
  const draft = page.getByRole("textbox", { name: "Ask the main agent", exact: true });
  await expect(draft).toHaveValue(/Only change the first label/);
  const text = await draft.inputValue();
  expect(text).toContain(JSON.stringify(id));
  expect(text).toContain('"occurrence":1');
  expect(text).not.toContain("Only change the second label");
  await expect(page.getByTestId("project-thread")).not.toContainText("Only change the first label");
});

test("the main agent previews a finished project answer only in its project", async ({ page }) => {
  await openProjectArtifact(page, answer);
  await expect(panel(page).locator("iframe").contentFrame().locator("#total")).toHaveText("3 nights · €180");
  await page.goto("/#chat");
  await expect(page.getByTestId("chat-messages")).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  await expect(opener(page)).toHaveCount(0);
});

test("the shelf opens the original source without running it and survives a reload", async ({ page, browserName }) => {
  await start(page);
  const shelf = page.getByRole("button", { name: "Artifacts", exact: true });
  await expect(shelf).toBeVisible();
  if (browserName === "chromium") {
    // WebKit only persists OPFS in a persistent profile.
    await expect(page.getByTestId("sync-status")).toHaveAttribute("data-state", "local");
    await page.reload();
    await expect(shelf).toBeVisible();
  }
  await shelf.click();
  await page.getByRole("menuitem", { name: /Travel budget/ }).click();
  await expect(panel(page).locator("code")).toHaveText(widget);
  await expect(panel(page).locator("iframe")).toHaveCount(0);
  await page.getByTestId("artifact-close").press("Escape");
  await expect(shelf).toBeFocused();
});

async function action(page: Page, name: string) {
  await panel(page).getByRole("button", { name: "Artifact actions" }).click();
  await page.getByRole("menuitem", { name }).click();
}

test("edits are recoverable and never run on restore, compare, download and revert", async ({ page }) => {
  const input = await start(page);
  const pane = panel(page);
  await opener(page).click();
  await pane.getByRole("button", { name: "Edit source" }).click();
  const draft = "<title>Travel budget</title><p>Extra night</p>";
  await pane.locator("textarea").fill(draft);
  await page.getByTestId("artifact-close").click();
  await page.getByRole("button", { name: "Show code" }).click();
  await pane.getByText("Resume unsaved edit").click();
  await expect(pane.locator("textarea")).toHaveValue(draft);
  await expect(pane.locator("iframe")).toHaveCount(0);
  await pane.getByText("Save version").click();
  await expect(pane.locator("iframe").contentFrame().locator("p")).toHaveText("Extra night");
  await pane.getByText("Changes", { exact: true }).click();
  await expect(pane.locator("code")).toContainText("+" + draft);
  await expect(pane.locator("code")).toContainText("-<main");
  const download = page.waitForEvent("download");
  await action(page, "Download HTML");
  const file = await download;
  expect(file.suggestedFilename().replaceAll("_", " ")).toBe("Travel budget.html");
  expect(await (await file.createReadStream()).toArray().then(parts => Buffer.concat(parts).toString())).toBe(draft);
  await pane.getByRole("button", { name: "Version history" }).click();
  await page.getByRole("menuitem", { name: /Original/ }).click();
  await expect(pane.locator("code")).toHaveText(widget);
  await action(page, "Restore as new version");
  await expect(pane.getByText("v3 / 3")).toBeVisible();
  await pane.getByText("Ask for changes").click();
  await expect(input).toHaveValue(/night.*60/);
});

test("downloadable documents, sandboxed SVG and responsive preview controls", async ({ page }) => {
  await start(page, "~~~markdown\n# Trip notes\n\n**Tickets**\n~~~\n~~~svg\n<svg><title>Logo</title><circle r='5'/></svg>\n~~~");
  const pane = panel(page);
  await opener(page).first().click();
  await expect(pane.locator("article strong")).toHaveText("Tickets");
  await expect(pane.locator("iframe")).toHaveCount(0);
  await pane.getByRole("button", { name: "Expand artifact" }).click();
  await expect(page.getByLabel("Ask Based", { exact: true })).not.toBeVisible();
  await pane.getByRole("button", { name: "Show chat" }).click();
  await opener(page).last().click();
  await expect(pane.locator("iframe").contentFrame().locator("svg circle")).toHaveCount(1);
  await action(page, "Phone width");
  expect(await pane.locator("iframe").evaluate(el => el.clientWidth)).toBeLessThanOrEqual(400);
});

test("live counts require opt-in per preview and never enter the source", async ({ page }) => {
  await start(page, "~~~html\n<p></p><script>document.querySelector('p').textContent = JSON.stringify(window.basedCounts) || 'off'</script>\n~~~");
  await opener(page).click();
  const pane = panel(page);
  const body = pane.locator("iframe").contentFrame().locator("p");
  await expect(body).toHaveText("off");
  await pane.getByText("Live workspace request counts").click();
  await expect(body).toHaveText(/"total":\d+,"done":\d+,"needsYou":\d+/);
  const old = JSON.parse((await body.innerText())).total;
  await page.evaluate(() => (globalThis as unknown as { __based: { client: { agents(q: unknown): Promise<unknown> } } })
    .__based.client.agents({ op: "createTask", input: "Secret" }));
  await expect(body).toContainText('"total":' + (old + 1));
  await pane.getByText("Source", { exact: true }).click();
  await expect(pane.locator("code")).not.toContainText("Secret");
  await pane.getByText("Preview", { exact: true }).click();
  await expect(body).toHaveText("off");
});

test("only a saved page can receive feedback or enter the existing sharing flow", async ({ page }) => {
  await start(page);
  const pane = panel(page);
  await opener(page).click();
  await expect(pane.getByText("Share", { exact: true })).toHaveCount(0);
  await pane.getByText("Save as page").click();
  await expect(pane.getByText("Open page")).toBeVisible();
  await action(page, "Add feedback to page");
  await pane.locator("textarea").fill("Please check the weekend rate");
  await pane.getByText("Add feedback", { exact: true }).click();
  await expect(pane.getByText("Feedback added to the saved page.")).toBeVisible();
  await pane.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByText("Sharing needs a sync server")).toBeVisible();
  await page.keyboard.press("Escape");
  await pane.getByText("Open page").click();
  await expect(page.getByText(/Please check the weekend rate/).first()).toBeVisible();
});

test("a script error offers a repair draft, without sending or exposing error text", async ({ page }) => {
  const input = await start(page, "~~~html\n<script>throw Error('frame' + ' details')</script>\n~~~");
  await opener(page).click();
  await panel(page).getByText("Ask to fix").click();
  await expect(input).toHaveValue(/Fix the script error/);
  await expect(input).not.toHaveValue(/frame details/);
  await expect(page.getByTestId("assistant-message")).toHaveCount(1);
});

test("selected edits travel with the revision request and named AI revisions have a diff", async ({ page }) => {
  const input = await start(page, answer + "\n~~~html\n<title>Travel budget</title><p>New rate</p>\n~~~");
  await opener(page).last().click();
  const pane = panel(page);
  await pane.getByText("Changes", { exact: true }).click();
  await expect(pane.locator("code")).toContainText("New rate");
  await pane.getByRole("button", { name: "Edit source" }).click();
  await pane.locator("textarea").selectText();
  await pane.getByText("Ask for changes").click();
  await expect(input).toHaveValue(/"selection":".*New rate/);
});

test("remember state is opt-in, isolated per source, survives reopening and can be erased", async ({ page, browserName }) => {
  await start(page, answer + "\n~~~html\n<title>Travel budget</title><input type=range id=stay value=1>\n~~~");
  const pane = panel(page);
  const slider = pane.locator("iframe").contentFrame().locator("#stay");
  await opener(page).first().click();
  await slider.press("ArrowRight");
  await action(page, "Restart preview");
  await expect(slider).toHaveValue("3");
  await action(page, "Remember app state");
  await expect(pane.getByText("Inputs are kept on this device from now on.")).toBeVisible();
  await slider.press("ArrowRight");
  await expect(pane.getByText("Saved on this device.")).toBeVisible();
  await page.getByTestId("artifact-close").click();
  await opener(page).last().click();
  await expect(slider).toHaveValue("1");
  await page.getByTestId("artifact-close").click();
  if (browserName === "chromium") await page.reload();
  await opener(page).first().click();
  await expect(slider).toHaveValue("4");
  await expect(pane.locator("iframe").contentFrame().locator("#total")).toHaveText("4 nights · €240");
  await action(page, "Forget app state");
  await expect(slider).toHaveValue("3");
  await page.getByTestId("artifact-close").click();
  await opener(page).first().click();
  await expect(slider).toHaveValue("3");
});

test("app JSON save survives restart and does not enter the source", async ({ page }) => {
  await start(page, "~~~html\n<output></output><button>Count</button><script>const out=document.querySelector('output');out.textContent=window.basedState?.n || 0;document.querySelector('button').onclick=()=>window.saveBasedState?.({n:7})</script>\n~~~");
  await opener(page).click();
  const pane = panel(page);
  const frame = pane.locator("iframe").contentFrame();
  await action(page, "Remember app state");
  await expect(pane.getByText("Inputs are kept on this device from now on.")).toBeVisible();
  await frame.getByText("Count").click();
  await expect(pane.getByText("Saved on this device.")).toBeVisible();
  await action(page, "Restart preview");
  await expect(frame.locator("output")).toHaveText("7");
  await pane.getByText("Source", { exact: true }).click();
  await expect(pane.locator("code")).not.toContainText('"controls"');
});

// Elijá, 26.12.2026 („Das Laden von HTML Preview funktioniert irgendwie nicht“): Die Fläche blieb leer, ohne ein Wort dazu.
test("a page that needs the internet says so instead of staying empty, and asks for a version without it", async ({ page }) => {
  const asked: string[] = [];
  await page.route("https://cdn.example.com/**", (route) => { asked.push(route.request().url()); return route.abort(); });
  const input = await start(page, "~~~html\n<!doctype html><title>City</title><style>html,body{margin:0;height:100%;background:#101418}</style><div id=city></div><script src='https://cdn.example.com/three.min.js'></script><script>new THREE.Scene()</script>\n~~~");
  await opener(page).click();
  const problem = panel(page).getByTestId("artifact-problem");
  await expect(problem).toContainText("This page can’t be shown");
  await expect(problem).toContainText("It loads code from cdn.example.com. Previews don’t connect to the internet.");
  expect(asked).toEqual([]);
  // Auch im Verlauf bleibt davon keine leere Fläche als Bild.
  await page.waitForTimeout(3200);
  await expect(page.getByTestId("artifact-thumb")).toHaveCount(0);
  await problem.getByText("Ask to fix").click();
  await expect(input).toHaveValue(/work without the internet/);
});

test("missing parts are named below a page that still shows something; a late drawing takes the notice back", async ({ page }) => {
  await start(page, "~~~html\n<title>Styled</title><link rel=stylesheet href='https://cdn.example.com/a.css'><p>Still here</p>\n~~~\n\n~~~html\n<title>Late</title><main></main><script>setTimeout(()=>{document.querySelector('main').textContent='Now there'},2500)</script>\n~~~");
  const pane = panel(page);
  await opener(page).first().click();
  await expect(pane.getByText(/Parts of this page are missing. It loads styles from cdn.example.com/)).toBeVisible();
  await expect(pane.locator("iframe").contentFrame().getByText("Still here")).toBeVisible();
  await expect(pane.getByTestId("artifact-problem")).toHaveCount(0);
  await page.getByTestId("artifact-close").click();
  await opener(page).last().click();
  await expect(pane.getByTestId("artifact-problem")).toContainText("This page is empty");
  await expect(pane.getByTestId("artifact-problem")).toHaveCount(0);
  await expect(pane.locator("iframe").contentFrame().getByText("Now there")).toBeVisible();
});

test("separate page threads follow a saved artifact and stay out of the document", async ({ page }) => {
  await start(page);
  await opener(page).click();
  const pane = panel(page);
  await pane.getByText("Save as page").click();
  const discussion = page.getByTestId("page-discussion");
  await pane.getByRole("button", { name: "Page comments" }).click();
  await discussion.locator("textarea").fill("Review the price");
  await discussion.getByText("Post comment").click();
  await discussion.getByText("Reply", { exact: true }).click();
  await discussion.locator("textarea").fill("Nightly rate checked");
  await discussion.getByText("Post reply").click();
  await expect(discussion.locator(".discussion-thread article")).toHaveCount(2);
  await discussion.locator("textarea").fill("Separate question");
  await discussion.getByText("Post comment").click();
  await expect(discussion.locator(".discussion-thread")).toHaveCount(2);
  await discussion.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.getByTestId("artifact-close").click();
  await opener(page).click();
  await pane.getByText("Open page").click();
  await expect(page.getByText("Nightly rate checked")).toHaveCount(0);
  await page.getByRole("button", { name: "Page comments" }).click();
  await expect(discussion.locator(".discussion-thread").first()).toContainText("Nightly rate checked");
  await expect(discussion.locator(".discussion-thread").last()).toContainText("Separate question");
});

test("MCP data needs two user choices, refresh uses fixed arguments, disconnect clears the app", async ({ page }) => {
  const calls: unknown[] = [];
  await page.route("https://artifacts.test/**", async route => {
    const req = route.request();
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS" };
    if (req.method() !== "POST") return route.fulfill({ headers, status: req.method() === "OPTIONS" ? 204 : 405 });
    const { id, method, params } = req.postDataJSON();
    if (id === undefined) return route.fulfill({ status: 202, headers });
    const reply = (result: unknown) => route.fulfill({ headers, json: { jsonrpc: "2.0", id, result } });
    if (method === "initialize") return reply({ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "test", version: "1" } });
    if (method === "tools/list") return reply({ tools: [
      { name: "read_price", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
      { name: "write_price", inputSchema: { type: "object" } },
    ] });
    calls.push(params);
    return reply({ content: [{ type: "text", text: JSON.stringify({ price: 40 + calls.length, note: "</script><p>injected</p>" }) }] });
  });
  await start(page, "~~~html\n<output></output><script>document.querySelector('output').textContent=window.basedData?.price || 'off'</script>\n~~~");
  await page.evaluate(() => (globalThis as unknown as { __based: { client: { agents(q: unknown): Promise<unknown> } } })
    .__based.client.agents({ op: "addConnection", input: { name: "Rates", transport: "http", url: "https://artifacts.test/mcp" } }));
  await opener(page).click();
  const pane = panel(page);
  const frame = pane.locator("iframe").contentFrame();
  await action(page, "Connect live data");
  const dialog = page.getByTestId("artifact-connect");
  await dialog.getByTestId("artifact-reader").getByRole("button").click();
  await expect(page.getByRole("menuitem", { name: /write_price/ })).toHaveCount(0);
  await page.getByRole("menuitem", { name: /read_price/ }).click();
  await dialog.locator("textarea").fill('{"city":"Krems"}');
  expect(calls).toEqual([]);
  await dialog.getByText("Read data", { exact: true }).click();
  await expect(dialog.locator("pre")).toContainText("41");
  await expect(frame.locator("output")).toHaveText("off");
  await dialog.getByText("Use in preview").click();
  await expect(frame.locator("output")).toHaveText("41");
  await expect(frame.locator("p")).toHaveCount(0);
  await pane.getByText("Refresh data").click();
  await expect(frame.locator("output")).toHaveText("42");
  expect(calls).toHaveLength(2);
  for (const call of calls) expect(call).toMatchObject({ name: "read_price", arguments: { city: "Krems" } });
  await pane.getByText("Disconnect", { exact: true }).click();
  await expect(frame.locator("output")).toHaveText("off");
});

// Elijá, 26.12.2026: neben der offenen Vorschau war die Kopfzeile weggerollt und unter dem Eingabefeld blieb Leere.
test("a long chat never scrolls the area itself, with and without an open preview", async ({ page }) => {
  const points = Array.from({ length: 60 }, (_, i) => `- **Point ${i}:** a line that is long enough to wrap next to an open preview.`).join("\n");
  const input = await start(page, `${points}\n\n${answer}`);
  // Erst die zweite Antwort liegt weit unten im Verlauf.
  await input.fill("And now shorter");
  await input.press("Enter");
  await expect(page.getByTestId("assistant-message")).toHaveCount(2);
  await expect(page.getByTestId("assistant-message").last()).toHaveAttribute("data-done", "");
  const area = page.locator(".panel").filter({ has: page.getByTestId("chat-page") });
  const steady = async () => {
    expect(await area.evaluate((el) => { el.scrollTop = 10_000; return [el.scrollTop, el.scrollHeight - el.clientHeight]; })).toEqual([0, 0]);
    await expect(input).toBeInViewport({ ratio: 1 });
  };
  await steady();
  await opener(page).last().click();
  await expect(panel(page)).toBeVisible();
  await steady();
});
