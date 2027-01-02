// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eigene Dienste (28.12.2026) gegen echte Server: Based-Server, Server der Mac-App und ein Dienst auf diesem Rechner.
// Fotos (BASED_SCREENSHOTS=1, Chromium): test-results/screens/eigene-dienste-<name>-<theme>-<breite>.png.
import { fork, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type Page } from "@playwright/test";

const screens = fileURLToPath(new URL("../test-results/screens", import.meta.url));
const SIZES = [[1280, 820], [900, 600], [1728, 1000]] as const;
let server: ChildProcess, at: { url: string; mac: string; token: string; garden: string };
const ask = (m: object) => new Promise<{ answer: string; seen: string[] }>((r) => { server.once("message", (v) => r(v as { answer: string; seen: string[] })); server.send(m); });

test.beforeEach(async ({ baseURL }) => {
  server = fork("test/own-browser.ts", [baseURL!], { cwd: fileURLToPath(new URL("../../server", import.meta.url)), execArgv: ["--import", "tsx"] });
  at = await new Promise((resolve, reject) => { server.once("message", (v) => resolve(v as typeof at)); server.once("exit", () => reject(new Error("the servers did not start"))); });
});
test.afterEach(async () => { if (server.exitCode === null) await new Promise((r) => { server.once("exit", r); server.kill("SIGTERM"); }); });

/** Ein frisches Gerät am Based-Server, auf Connections. `mac`: mit laufendem Server der Mac-App. */
async function device(browser: Browser, baseURL: string, o: { theme?: "light" | "dark"; mac?: boolean } = {}) {
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 820 } });
  await context.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), o.theme ?? "light");
  const page = await context.newPage();
  await page.goto("/#prefs-sync");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByLabel("Server URL").fill(at.url);
  await page.getByLabel("Token").fill(at.token);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.evaluate(() => { location.hash = "#prefs-connections"; });
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "connections");
  if (o.mac) await page.evaluate(({ url, token }) => (globalThis as unknown as { __basedLocalServerTest(p: object): void }).__basedLocalServerTest({ status: "running", url, token }), { url: at.mac, token: at.token });
  return { page, close: () => context.close() };
}
async function shots(page: Page, name: string, theme: string, browserName: string) {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${theme} ${width}`).toBe(true);
    const fields = page.getByTestId("connection-dialog");
    if (await fields.count()) {
      expect(await fields.evaluate((el) => el.scrollWidth <= el.clientWidth), `${name} ${theme} ${width}: Felder`).toBe(true);
      expect(await fields.evaluate((el) => el.getBoundingClientRect().right <= el.closest("li")!.getBoundingClientRect().right), `${name} ${theme} ${width}: Rand der Zeile`).toBe(true);
      await fields.evaluate((el) => el.closest("li")!.scrollIntoView({ block: "start" }));
    }
    if (name === "angebot") await page.getByRole("listitem", { name: "Your own service" }).scrollIntoViewIfNeeded();
    if (process.env.BASED_SCREENSHOTS && browserName === "chromium") { await page.waitForTimeout(250); await page.screenshot({ path: join(screens, `eigene-dienste-${name}-${theme}-${width}.png`) }); }
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}
const row = (page: Page, name: string) => page.getByTestId("connections").getByRole("listitem", { name });
const manage = async (page: Page, name: string, item: string) => { await row(page, name).getByRole("button", { name: "Manage" }).click(); await page.getByRole("menuitem", { name: item }).click(); };
/** Das Formular schließt erst nach dem letzten Abgleich, etwas nach dem neuen Stand der Zeile. Vorher zählt das Foto ein Formular,
 *  das gerade verschwindet, und der nächste Klick geht ins Leere, weil die Zeile zwischen Drücken und Loslassen schrumpft. */
const closed = (page: Page) => expect(page.getByTestId("connection-dialog")).toHaveCount(0);
const pick = (page: Page, name: string) => page.getByTestId("connection-dialog").getByRole("radio", { name, exact: true }).click();

for (const theme of ["light", "dark"] as const) {
  test(`Dienst im eigenen Netz: prüfen, freigeben, verbinden, Schlüssel nur am Server (${theme})`, async ({ browser, baseURL, browserName }) => {
    test.setTimeout(Number(process.env.T ?? 120_000));
    const { page, close } = await device(browser, baseURL!, { theme });
    await shots(page, "angebot", theme, browserName);
    await page.getByRole("button", { name: "Connect Your own service" }).click();
    const form = page.getByTestId("connection-dialog"), check = form.getByRole("button", { name: "Check", exact: true });
    await form.getByRole("textbox", { name: /^Address/ }).fill(at.garden);
    // Eine Adresse im eigenen Netz geht nur mit dem Häkchen für genau diesen Dienst.
    await expect(check).toBeDisabled();
    await form.getByRole("checkbox", { name: "Allow this address in your own network" }).check();
    await pick(page, "API key");
    await expect(form.getByLabel("Header")).toHaveValue("X-API-Key");
    await form.getByRole("textbox", { name: /^Key/ }).fill("garden-key-1234");
    await shots(page, "eingabe", theme, browserName);
    await check.click();
    await expect(form.getByTestId("own-found")).toContainText(`REST API · 7 actions · requests go to ${at.garden}`);
    await expect(form.getByRole("textbox", { name: /^Name/ })).toHaveValue("Garden");
    await shots(page, "gefunden", theme, browserName);
    await form.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(row(page, "Garden").getByTestId("connection-state")).toHaveText("Connected");
    await expect(row(page, "Garden").getByTestId("connection-detail")).toHaveText(`${new URL(at.garden).host} · 7 tools · all devices`);
    await closed(page);
    await shots(page, "verbunden", theme, browserName);
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain("garden-key");
    expect((await ask({ call: "list_plants" })).seen).toEqual(["GET /plants garden-key-1234"]);

    // Nur der Name: ohne neue Prüfung. Nur Lesen: danach fehlen die Werkzeuge, die etwas ändern.
    await manage(page, "Garden", "Edit…");
    await expect(form.getByRole("textbox", { name: /^Key/ })).toHaveAttribute("placeholder", "Saved. Enter a new one to replace it");
    await shots(page, "bearbeiten", theme, browserName);
    await form.getByRole("textbox", { name: /^Name/ }).fill("Greenhouse");
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await closed(page);
    await manage(page, "Greenhouse", "Edit…");
    await form.getByRole("button", { name: "Check", exact: true }).click();
    await pick(page, "Read only");
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(row(page, "Greenhouse").getByTestId("connection-detail")).toContainText("4 tools");
    await closed(page);
    await manage(page, "Greenhouse", "Remove");
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(row(page, "Greenhouse")).toHaveCount(0);
    await close();
  });

  test(`Dienst nur auf dem Mac: gilt über den Mac auch am zweiten Gerät (${theme})`, async ({ browser, baseURL, browserName }) => {
    test.setTimeout(Number(process.env.T ?? 120_000));
    const mac = await device(browser, baseURL!, { theme, mac: true });
    await mac.page.getByRole("button", { name: "Connect Your own service" }).click();
    const form = mac.page.getByTestId("connection-dialog");
    await form.getByRole("textbox", { name: /^Address/ }).fill(at.garden);
    // Eine Adresse dieses Rechners: der Mac ist vorgewählt.
    await expect(form.getByRole("radio", { name: "This Mac", exact: true })).toBeChecked();
    await form.getByRole("checkbox", { name: "Allow this address in your own network" }).check();
    await pick(mac.page, "API key");
    await form.getByRole("textbox", { name: /^Key/ }).fill("garden-key-1234");
    await shots(mac.page, "mac", theme, browserName);
    await form.getByRole("button", { name: "Check", exact: true }).click();
    await form.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(row(mac.page, "Garden").getByTestId("connection-state")).toHaveText("Connected", { timeout: 15_000 });
    await expect(row(mac.page, "Garden").getByTestId("connection-detail")).toHaveText(`${new URL(at.garden).host} · on Studio Mac · 7 tools · all devices`);

    const phone = await device(browser, baseURL!, { theme });
    await expect(row(phone.page, "Garden").getByTestId("connection-state")).toHaveText("Connected", { timeout: 15_000 });
    expect((await ask({ call: "list_plants" })).seen).toEqual(["GET /plants garden-key-1234"]);
    await manage(phone.page, "Garden", "Edit…");
    await expect(phone.page.getByTestId("own-elsewhere")).toHaveText("This service runs on Studio Mac. Open Based there to change its address or sign-in.");
    await shots(phone.page, "anderes-geraet", theme, browserName);

    // Am Mac entfernt: an beiden Stellen weg.
    await manage(mac.page, "Garden", "Remove");
    await mac.page.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(row(mac.page, "Garden")).toHaveCount(0);
    for (const url of [at.url, at.mac]) await expect.poll(async () => ((await (await fetch(url + "/connections/v1", { headers: { Authorization: "Bearer " + at.token } })).json()) as { connections: unknown[] }).connections.length).toBe(0);
    await mac.close(); await phone.close();
  });
}

test("Programm auf dem Mac: Befehl prüfen, Meldung bei Fehlern, verbinden", async ({ browser, baseURL, browserName }) => {
  test.setTimeout(Number(process.env.T ?? 120_000));
  const { page, close } = await device(browser, baseURL!, { mac: true });
  await page.getByRole("button", { name: "Connect Your own service" }).click();
  const form = page.getByTestId("connection-dialog");
  await pick(page, "Program on this Mac");
  await form.getByLabel("Command").fill("no-such-program-here");
  await form.getByRole("button", { name: "Check", exact: true }).click();
  await expect(form.getByTestId("connection-error")).toContainText("no-such-program-here");
  await shots(page, "programm-fehler", "light", browserName);
  await form.getByLabel("Command").fill(`${process.execPath} --import tsx ${fileURLToPath(new URL("../../server/test/own-program.ts", import.meta.url))}`);
  await form.getByRole("button", { name: "Check", exact: true }).click();
  await expect(form.getByTestId("own-found")).toContainText("Program with MCP", { timeout: 20_000 });
  await shots(page, "programm", "light", browserName);
  await form.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("connections-tools").getByTestId("connection-state")).toHaveText("Connected", { timeout: 20_000 });
  await close();
});
