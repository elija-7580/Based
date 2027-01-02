// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Der Browser der Agenten (docs/agent-browser.md): Schalter, Zusehen, Übernehmen und die Rückfrage vor dem Senden.
// Server und Seite sind nachgestellt; den echten Browser prüft apps/server/test/agent-browser.test.ts. Fotos: BASED_SCREENSHOTS=1.
const MAIN = "00000000-0000-4000-8000-0000000a6e17";
const SITE = "https://garden-shop.example";
const HELD = { id: "h1", site: SITE, button: "Send order", sends: "Name: Ann\nItem: Lavender, 3 pots" };
type Hooks = { __basedTasks: { useRunScript(s: unknown): void }; __based: { client: { agents(a: unknown): Promise<unknown> } } };

const shot = async (page: Page, name: string, browserName: string) => {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const [width, height] of [[900, 600], [1728, 1000], [1280, 820]] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `test-results/screens/web-agent-browser-${name}-${width}.png` });
  }
};

async function server(page: Page, start: { enabled?: boolean; available?: boolean; canChange?: boolean; open?: boolean } = {}) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.setContent(`<body style="margin:0;font:18px system-ui;background:#f6f3ea;color:#26351f"><header style="background:#33502c;color:#fff;padding:24px 64px;font-size:26px">Garden Shop</header>
    <main style="padding:40px 64px"><h1>Your order</h1><p>Lavender, 3 pots</p><p>Name</p><input value="Ann" style="font:inherit;padding:10px;width:320px"><p>Note</p><textarea rows="4" style="font:inherit;width:480px"></textarea><p><button style="font:inherit;padding:12px 28px;background:#33502c;color:#fff;border:0">Send order</button></p></main>`);
  const frame = (await page.screenshot({ type: "jpeg", quality: 80 })).toString("base64");
  const state = { enabled: false, available: true, canChange: true, open: false, manual: false, ...start };
  const acts: { agent: string; action: Record<string, unknown> }[] = [];
  const now = () => ({ available: state.available, enabled: state.enabled, canChange: state.canChange, sessions: state.open ? [{ agent: MAIN, site: SITE, manual: state.manual, waiting: false, last: 1 }] : [] });
  // Ohne Mail und Kalender am Server.
  await page.route(/\/(mail|calendar)\/v1\//, (route) => route.fulfill({ status: 404, json: { error: "not found" } }));
  // Der Server führt hier keine Läufe aus: Das Skript läuft im Tab und nimmt trotzdem den Browser am Server.
  await page.route("**/agents/v1/providers", (route) => route.fulfill({ json: { providers: [], executes: false } }));
  await page.route("**/agents/v1/browser", async (route) => {
    const body = route.request().method() === "POST" ? route.request().postDataJSON() as { enabled?: boolean; forget?: true } : {};
    if (body.enabled !== undefined) state.enabled = body.enabled;
    if (body.forget) state.open = false;
    return route.fulfill({ json: now() });
  });
  await page.route("**/agents/v1/browser/act", async (route) => {
    const { agent, action } = route.request().postDataJSON() as { agent: string; action: Record<string, unknown> };
    if (action.op !== "preview") acts.push({ agent, action });
    if (action.op === "takeOver") state.manual = true;
    if (action.op === "handback") state.manual = false;
    if (action.op === "waiting") return route.fulfill({ json: { text: "", held: HELD } });
    if (action.op === "send") return route.fulfill({ json: { text: "Pressed “Send order”.\n\nThank you for your order." } });
    return route.fulfill({ json: { text: "ok", ...(action.op === "preview" ? { jpeg: frame } : {}) } });
  });
  return { state, acts };
}
async function open(page: Page, hash: string, theme: string) {
  await page.addInitScript((t) => {
    localStorage.setItem("based.appearance", JSON.stringify({ theme: t }));
    localStorage.setItem("based.ai", "true");
    localStorage.setItem("based.sync", JSON.stringify({ url: location.origin, token: "agent-browser-test" }));
  }, theme);
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}
async function settings(page: Page, theme: string) {
  await open(page, "prefs", theme);
  await page.getByRole("list", { name: "AI", exact: true }).getByRole("button", { name: "Agents", exact: true }).click();
  const toggle = page.getByRole("switch", { name: "Browser for agents" });
  await toggle.scrollIntoViewIfNeeded();
  return toggle;
}

for (const theme of ["light", "dark"]) {
  test(`Einschalten, zusehen, übernehmen und zurückgeben (${theme})`, async ({ page, browserName }) => {
    const { state, acts } = await server(page, { open: true });
    const toggle = await settings(page, theme);
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
    expect(state.enabled).toBe(true);
    await page.getByRole("button", { name: "Sign out everywhere" }).scrollIntoViewIfNeeded();
    await shot(page, `settings-${theme}`, browserName);

    await page.getByRole("button", { name: "Show Main agent’s browser" }).click();
    const panel = page.getByRole("dialog", { name: "Main agent’s browser" });
    const picture = panel.getByRole("img", { name: "Live view of garden-shop.example" });
    await expect(panel.getByRole("button", { name: "Take over" })).toBeVisible();
    await expect(picture).toBeVisible();
    await picture.click();
    expect(acts).toEqual([]);
    await panel.getByRole("button", { name: "Take over" }).click();
    await expect(panel).toContainText("Main agent waits and doesn’t see what you type.");
    await shot(page, `panel-${theme}`, browserName);
    // Das Bild passt samt Knöpfen ins kleinste Fenster.
    await page.setViewportSize({ width: 900, height: 600 });
    const box = (await panel.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(600);
    await expect(panel.getByRole("button", { name: "Hand back" })).toBeInViewport();
    const frame = (await panel.getByRole("application").boundingBox())!, seen = (await picture.boundingBox())!;
    expect(seen.y + seen.height).toBeLessThanOrEqual(frame.y + frame.height + 1);
    await expect(picture).toBeInViewport({ ratio: 0.99 });
    await page.setViewportSize({ width: 1280, height: 820 });

    acts.length = 0;
    const at = (await picture.boundingBox())!;
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 4);
    await expect.poll(() => acts.length).toBe(1);
    const click = acts[0]!.action as { op: string; x: number; y: number };
    expect(click.op).toBe("manualClick");
    expect(Math.abs(click.x - 640)).toBeLessThan(6);
    expect(Math.abs(click.y - 200)).toBeLessThan(6);
    await panel.getByRole("application").focus();
    await page.keyboard.type("hi");
    await page.keyboard.press("Enter");
    await expect.poll(() => acts.slice(1).map((a) => a.action)).toEqual([{ op: "manualText", text: "h" }, { op: "manualText", text: "i" }, { op: "manualKey", key: "Enter" }]);
    await panel.getByLabel("Type into the selected field").fill("from my password app");
    await panel.getByRole("button", { name: "Insert" }).click();
    await expect.poll(() => acts.at(-1)!.action).toEqual({ op: "manualText", text: "from my password app" });
    await expect(panel.getByLabel("Type into the selected field")).toHaveValue("");
    await panel.getByRole("button", { name: "Hand back" }).click();
    await expect(panel.getByRole("button", { name: "Take over" })).toBeVisible();
    await panel.getByRole("button", { name: "Close", exact: true }).last().click();
    await expect(panel).toHaveCount(0);
  });

  test(`Vor dem Senden steht da, was die Seite schickt (${theme})`, async ({ page, browserName }) => {
    const { acts } = await server(page, { enabled: true, open: true });
    await open(page, "home", theme);
    await page.waitForFunction(() => "__basedTasks" in globalThis && "__based" in globalThis);
    await page.evaluate(() => (globalThis as unknown as Hooks).__basedTasks.useRunScript([{ tool: "browser_send", input: {} }, { text: "Ordered." }]));
    await page.evaluate((id) => (globalThis as unknown as Hooks).__based.client.agents({ op: "assign", to: { agentID: id }, task: "Order the lavender" }), MAIN);
    const row = page.locator("[data-testid=home-group][data-group=needs]").getByTestId("home-row").filter({ hasText: "lavender" });
    await expect(row).toHaveAttribute("data-kind", "approval", { timeout: 15_000 });
    await row.click();
    const preview = page.getByTestId("home-preview");
    await expect(preview).toContainText("garden-shop.example");
    await expect(preview.getByTestId("approval-details")).toContainText("Lavender, 3 pots");
    await expect(preview.getByTestId("approval-details")).not.toContainText("h1");
    await expect(preview.getByTestId("approval-details")).not.toContainText(MAIN);
    await shot(page, `request-${theme}`, browserName);
    await preview.getByRole("button", { name: "Show page" }).click();
    await expect(page.getByRole("img", { name: "Live view of garden-shop.example" })).toBeVisible();
    await page.keyboard.press("Escape");
    expect(acts.some((a) => a.action.op === "send")).toBe(false);
    await preview.getByRole("button", { name: /^Allow( A| once)?$/ }).click();
    await expect.poll(() => acts.filter((a) => a.action.op === "send").map((a) => a.action)).toEqual([{ op: "send", held: HELD }]);
  });
}

test("Ohne Browser am Server sagt die Zeile, was fehlt; nicht jeder darf umschalten", async ({ page }) => {
  const { state } = await server(page, { available: false });
  const toggle = await settings(page, "light");
  await expect(toggle).toBeDisabled();
  await expect(page.getByText("This server has no browser yet.")).toBeVisible();
  Object.assign(state, { available: true, canChange: false });
  await page.reload();
  await page.getByRole("list", { name: "AI", exact: true }).getByRole("button", { name: "Agents", exact: true }).click();
  await expect(toggle).toBeDisabled();
  await expect(page.getByText("Only the owner of this server can change this.")).toBeVisible();
});
