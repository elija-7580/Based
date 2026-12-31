// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Elijá, 28.12.2026: ein am Mac verbundenes Mailkonto soll auf allen Geräten und im Web verfügbar sein. Zwei echte
// Based-Server (apps/server/test/real-stack.ts): einer steht für den lokalen Server der Mac-App, einer für den eigenen.
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

interface Stack { server: string; token: string; imap: number; smtp: number; user: string; password: string }
const children: ChildProcess[] = [];
const start = (web: string) => new Promise<Stack>((resolve, reject) => {
  const child = fork("test/real-stack.ts", ["--web", web, "--mails", "3"], { cwd: fileURLToPath(new URL("../../server", import.meta.url)), execArgv: ["--import", "tsx"] });
  children.push(child);
  child.once("message", (m) => resolve(m as Stack));
  child.once("error", reject);
  child.once("exit", (code) => reject(new Error("Stack beendet " + code)));
});
test.afterEach(() => { for (const c of children.splice(0)) c.kill(); });

const accounts = async (page: Page, s: Stack) => ((await (await page.request.get(s.server + "/mail/v1/accounts", { headers: { Authorization: `Bearer ${s.token}` } })).json()) as { accounts: { email: string; state: string }[] }).accounts;

for (const theme of ["light", "dark"] as const) {
  test(`Konto nur am Mac: Mail bietet an, es überall zu nutzen, und zeigt danach seine Mails (${theme})`, async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    const [mac, own] = await Promise.all([start(baseURL!), start(baseURL!)]);
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width: 1280, height: 820 });
    const add = await page.request.post(mac.server + "/mail/v1/accounts", { headers: { Authorization: `Bearer ${mac.token}` }, data: {
      email: mac.user, password: mac.password, imap: { host: "127.0.0.1", port: mac.imap, secure: true }, smtp: { host: "127.0.0.1", port: mac.smtp, secure: true },
    } });
    expect(add.ok(), await add.text()).toBe(true);
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
    await page.getByLabel("Server URL").fill(own.server);
    await page.getByLabel("Token").fill(own.token);
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
    await page.keyboard.press("Escape");
    await page.evaluate((p) => (globalThis as unknown as { __basedLocalServerTest(p: unknown): void }).__basedLocalServerTest(p), { status: "running", enabled: true, url: mac.server, token: mac.token });

    await page.evaluate(() => { location.hash = "#mail"; });
    const empty = page.getByTestId("mail-empty");
    await expect(empty).toContainText("only on this Mac");
    const shots = process.env.BASED_SHOTS;
    if (shots) for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: `${shots}/mail-mac-${theme}-${width}.png` });
    }
    await page.setViewportSize({ width: 1280, height: 820 });

    // In Connections steht dasselbe Konto mit demselben Schritt.
    await page.evaluate(() => { location.hash = "#connections"; });
    const row = page.getByTestId("connection").filter({ hasText: "Only on this Mac" });
    await expect(row.getByRole("button", { name: /^Use on all devices/ })).toBeVisible();
    if (shots) await page.screenshot({ path: `${shots}/mail-mac-connections-${theme}.png` });

    await page.evaluate(() => { location.hash = "#mail"; });
    // Aus der Leiste fragt es einmal nach und sagt, wohin das Passwort geht.
    await page.getByTestId("mail-mac-account").click();
    const ask = page.getByRole("dialog").or(page.getByRole("alertdialog")).filter({ hasText: "on all devices?" });
    await expect(ask).toContainText("stores it encrypted there");
    // Es wird nichts gelöscht: der Knopf ist blau, nicht rot.
    await expect(ask).toHaveCSS("opacity", "1");
    if (shots) await page.screenshot({ path: `${shots}/mail-mac-ask-${theme}.png` });
    await ask.getByRole("button", { name: "Use on all devices" }).click();
    await expect(page.getByTestId("mail-row").first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("mail-mac-account")).toHaveCount(0);
    if (shots) await page.screenshot({ path: `${shots}/mail-mac-done-${theme}.png` });
    expect((await accounts(page, own)).map((a) => a.email)).toEqual([own.user]);
    expect((await accounts(page, mac)).map((a) => a.state)).toEqual(["paused"]);
  });
}
