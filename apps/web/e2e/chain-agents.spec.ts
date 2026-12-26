// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme Runde 2, Ketten A3 und A5 in der App: der echte Based-Server als eigener Prozess mit nachgestelltem
// Postfach (IMAP/SMTP), Testmodell und Abo (apps/server/test/chain-browser.ts). Alles, was ein Mensch dabei tut,
// geschieht in der Oberfläche: Server verbinden, Mailkonto verbinden, Routine anlegen, freigeben, Ablage einrichten.
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

interface Chain { server: string; token: string; control: string; user: string; password: string; imap: number; smtp: number }
let child: ChildProcess | undefined;
let chain: Chain;
const shots = process.env.CHAIN_SHOTS;

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ baseURL }) => {
  child = fork("test/chain-browser.ts", ["--web", baseURL!], { cwd: fileURLToPath(new URL("../../server", import.meta.url)), execArgv: ["--import", "tsx"] });
  chain = await new Promise<Chain>((resolve, reject) => {
    child!.once("message", (m) => resolve(m as Chain));
    child!.once("error", reject);
    child!.once("exit", (code) => reject(new Error("chain stack ended " + code)));
  });
});
test.afterAll(() => { child?.kill(); });

const control = (page: Page, path: string, data: unknown = {}) => page.request.post(chain.control + path, { data });
const state = async (page: Page) => (await (await page.request.get(chain.control + "/state")).json()) as { sent: { to: string[]; subject: string }[]; raw: string[] };
/** Ein Werkzeug des Servers über MCP (Seite anlegen, Stand des Servers lesen), unabhängig von der App. */
async function tool(page: Page, name: string, args: Record<string, unknown> = {}) {
  const r = await page.request.post(chain.server + "/mcp", { headers: { Authorization: "Bearer " + chain.token, Accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_tool", arguments: { name, args } } } });
  expect(r.ok(), await r.text()).toBe(true);
  return JSON.stringify(await r.json());
}
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };

/**
 * docs/quality/checklist.md für einen berührten Zustand: hell und dunkel, 1280 × 820, 900 × 600 und 1728 × 1000. Die
 * Stelle bleibt ganz im Fenster; mit CHAIN_SHOTS entstehen die Fotos dazu. `reopen` stellt den Zustand nach dem
 * Neuladen wieder her.
 */
async function polish(page: Page, name: string, part: () => ReturnType<Page["locator"]>, reopen: () => Promise<void>) {
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await reopen();
    for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
      await page.setViewportSize({ width: w, height: h });
      await part().scrollIntoViewIfNeeded();
      const box = (await part().boundingBox())!;
      expect(box.x, `${name} ${theme} ${w}`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${name} ${theme} ${w}`).toBeLessThanOrEqual(w);
      await shot(page, `${name}-${theme}${w === 1280 ? "" : `-${w}`}`);
    }
    await page.setViewportSize({ width: 1280, height: 820 });
  }
  await page.evaluate(() => localStorage.setItem("based.appearance", JSON.stringify({ theme: "light" })));
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await reopen();
}

async function connect(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(chain.server);
  await page.getByLabel("Token").fill(chain.token);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.keyboard.press("Escape");
}

test("A3: Mailkonto verbinden, Routine „When mail arrives“, Mail trifft ein, Senden erst nach Allow", async ({ page }) => {
  test.setTimeout(120_000);
  await connect(page);
  // Konto verbinden (Mail → Add account), mit den Serverdaten des nachgestellten Anbieters.
  await page.goto("/#mail");
  const dialog = page.getByTestId("mail-account-dialog");
  await page.getByRole("button", { name: "Add account" }).first().click();
  await dialog.getByLabel("Email address").fill(chain.user);
  await page.keyboard.press("Enter");
  await dialog.getByLabel("Password").fill(chain.password);
  await dialog.getByRole("textbox", { name: "IMAP server" }).fill("127.0.0.1");
  await dialog.getByRole("textbox", { name: "SMTP server" }).fill("127.0.0.1");
  const ports = dialog.getByLabel("Port");
  await ports.nth(0).fill(String(chain.imap));
  await ports.nth(1).fill(String(chain.smtp));
  await dialog.getByRole("button", { name: "Connect" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });

  // Routine anlegen: Agents → Routines → New routine → „When mail arrives“ mit Filter auf den Betreff.
  await page.goto("/#team");
  await page.getByTestId("team-tab-routines").click();
  await page.getByRole("button", { name: "New routine" }).click();
  const routine = page.getByTestId("team-routine-form");
  await routine.getByRole("textbox", { name: /^Name/ }).fill("Answer offers");
  await routine.getByTestId("routine-starts").getByRole("button").click();
  await page.getByRole("menuitem", { name: "When mail arrives", exact: true }).click();
  await routine.getByLabel("Subject contains").fill("Offer");
  await routine.getByRole("textbox", { name: /^What to do/ }).fill("Read the new mail, save a short reply as a draft and then send the reply to the sender.");
  await routine.getByRole("button", { name: "Create routine" }).click();
  await expect(routine).toHaveCount(0);

  // Die Routine ist am Server angekommen. Dann trifft Mail ein: eine, die nicht zum Filter passt, und eine, die passt.
  await expect.poll(() => tool(page, "list_schedules"), { timeout: 20_000 }).toContain("mail.received");
  await control(page, "/deliver", { from: "Newsletter <news@shop.test>", subject: "Weekly deals", text: "Nothing for the filter." });
  await control(page, "/deliver");

  // Der Lauf entsteht am Server und meldet sich in der App: erst für den Entwurf, dann für das Senden.
  const preview = page.getByTestId("agents-preview");
  const approval = preview.getByTestId("run-approval");
  const details = preview.getByTestId("approval-details");
  const open = async () => {
    await page.goto("/#team");
    await page.getByTestId("team-work").getByText("Answer offers").click();
  };
  await open();
  await expect(approval).toContainText("wants to draft an email", { timeout: 30_000 });
  await approval.getByRole("button", { name: /^Allow/ }).click();
  await expect(approval).toContainText("wants to send an email", { timeout: 30_000 });
  // Wer freigibt, sieht, an wen die Antwort geht und was darin steht (vorher stand dort nur die Kennung der Mail).
  await expect(details).toContainText("Lena Hoffmann <lena@northwind.test> · “Offer for the workshop”");
  await expect(details).toContainText("Thursday at ten works for me.");
  expect((await state(page)).sent).toHaveLength(0);
  await polish(page, "r2-kette-a3-freigabe-senden", () => details, async () => {
    await open();
    await expect(details).toContainText("Lena Hoffmann <lena@northwind.test>");
  });
  expect((await state(page)).sent).toHaveLength(0);

  // Allow: genau eine Mail an die Absenderin, der Lauf ist fertig, die zweite Mail hat nichts ausgelöst.
  await approval.getByRole("button", { name: /^Allow/ }).click();
  await expect.poll(async () => (await state(page)).sent.length, { timeout: 30_000 }).toBe(1);
  await expect(preview.getByTestId("agents-result")).toContainText("Replied to the offer.", { timeout: 20_000 });
  await shot(page, "r2-kette-a3-gesendet");
  const { sent, raw } = await state(page);
  expect(sent).toEqual([{ from: chain.user, to: ["lena@northwind.test"], subject: "Re: Offer for the workshop" }]);
  expect(raw[0]).toContain("Thursday at ten works for me.");
  await expect(page.getByTestId("team-work").getByText("Answer offers")).toHaveCount(1);
});

test("A5: Ablage einrichten, Idee sichern, der Server arbeitet sie aus und legt sie verlinkt ab", async ({ page, browserName }) => {
  test.setTimeout(120_000);
  await connect(page);
  // Nur in der Liste des Eingangs: die Idee steht auch in der Seitenleiste, ein Klick dort öffnet die Seite.
  const row = (text: string) => page.getByTestId("notifications-list").getByText(text).first();
  const idea = async (text: string) => {
    await page.goto("/#home");
    await page.getByRole("button", { name: "New idea" }).click();
    const dialog = page.getByRole("form", { name: "New idea" });
    await dialog.getByLabel("Note or link").fill(text);
    await dialog.getByRole("button", { name: /^Save to Inbox/ }).click();
    await expect(dialog).toHaveCount(0);
  };
  await tool(page, "create_page", { title: "Product ideas" });
  // Ohne Regel: die Idee liegt in der Inbox.
  await idea("Loyalty card for regulars");
  await page.goto("/#notifications");
  await row("Loyalty card for regulars").click();
  const status = page.locator(".inbox-idea");
  await expect(status).toContainText("Automatic filing is off, so this stays in Inbox.");
  // Die Größen- und Themenprüfung lädt neu. WebKit behält in Playwright ohne festes Profil den lokalen Speicher nicht
  // (andere Specs nehmen dafür `launchPersistentContext`); die noch nicht abgeglichene Idee wäre danach weg.
  if (browserName === "chromium") await polish(page, "r2-kette-a5-ohne-regel", () => status, async () => {
    await page.goto("/#notifications");
    await row("Loyalty card for regulars").click();
    await expect(status).toContainText("Automatic filing is off");
  });
  // Von dort geht der Dialog zur Einrichtung direkt auf.
  await status.getByRole("button", { name: "Set up filing" }).click();
  const filing = page.getByTestId("idea-filing");
  // Zielseite wählen und die Regel einschalten (Beschriftungen deutsch oder englisch: der Dialog wird gerade übersetzt).
  await filing.getByRole("button", { name: /^Text/ }).click();
  await page.getByRole("menuitem", { name: /Product ideas/ }).click();
  await filing.getByRole("button", { name: /aktivieren|Turn on|Enable|Activate/i }).click();
  await expect(filing).toHaveCount(0);
  await page.keyboard.press("Escape");

  await idea("Tasting evening for new visitors");
  await page.goto("/#notifications");
  await row("Tasting evening for new visitors").click();
  // Der Server arbeitet die Idee über das Abo aus; die Inbox zeigt es an und führt zur Ausarbeitung.
  await expect(status).toContainText("Filed", { timeout: 40_000 });
  await shot(page, "r2-kette-a5-inbox-abgelegt");
  await page.getByRole("button", { name: "Open filed idea" }).click();
  const editor = page.locator(".page-view, main").first();
  await expect(editor).toContainText("Proposal for: Tasting evening for new visitors", { timeout: 20_000 });
  // Verlinkt: die Ausarbeitung liegt unter der Zielseite und zeigt auf das Original.
  await expect(page.getByRole("navigation", { name: "Workspace" }).getByText("Product ideas")).toBeVisible();
  await expect(editor.locator("[data-type=linkToPage]").first()).toContainText("Tasting evening for new visitors");
  await shot(page, "r2-kette-a5-abgelegte-idee");
  // Die frühere Idee bleibt, wo sie ist: die Zustimmung gilt ab der Einrichtung.
  await page.goto("/#notifications");
  await row("Loyalty card for regulars").click();
  await expect(status).toContainText("Saved before idea filing was turned on");
});
