// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Länger als 90 Tage ohne Verbindung: Seiten, die hier geändert und am Server gelöscht wurden, kommen erst nach einer
// Antwort zurück. Der Server ist nachgestellt; die Regeln selbst prüft apps/server/test/long-away.test.ts.
import { expect, test, type Page } from "@playwright/test";

const LONG = "A very long page name that somebody pasted from a meeting invitation and never shortened because it was only meant for a day";
const stamp = { millis: 1, counter: 0, node: "server" };
const page = (id: string, text: string, sk: string) => ({ kind: "block", data: { id, type: "page", parent: "w", sk, text, createdAt: 0, updatedAt: 0, stamp } });

async function longAway(p: Page, titles: string[]) {
  let phase: "before" | "offline" | "after" = "before";
  const pushed: string[] = [];
  await p.context().route(/^https:\/\/based\.example\//, async (route) => {
    if (phase === "offline") return route.abort("internetdisconnected");
    const url = new URL(route.request().url());
    const after = Number(url.searchParams.get("after") ?? 0), top = phase === "before" ? 9 : 60;
    if (url.pathname.endsWith("/push")) {
      const raw = route.request().postDataBuffer();
      const text = raw && raw[0] === 0x1f ? new TextDecoder().decode((await import("node:zlib")).gunzipSync(raw)) : raw?.toString("utf8") ?? "{}";
      for (const r of (JSON.parse(text) as { records?: { data: { id: string } }[] }).records ?? []) pushed.push(r.data.id);
    }
    if (url.pathname.endsWith("/wait")) await new Promise((r) => setTimeout(r, 1000));
    const json = url.pathname.endsWith("/pull")
      ? { records: after < 9 ? (phase === "before" ? titles : []).map((t, i) => page(`gone-${i}`, t, `a${i}`)).concat(page("stays", "Still there", "b0")) : [], deletions: [], next: top, more: false }
      : url.pathname.endsWith("/push") ? { newer: [], deleted: [], seq: top }
      : { seq: top, oldestSeq: phase === "after" ? 50 : 0, sync: { whole: true } };
    await route.fulfill({ json, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } }).catch(() => undefined);
  });
  await p.goto("/#prefs-sync");
  await p.getByLabel("Server URL").fill("https://based.example");
  await p.getByLabel("Token", { exact: true }).fill("token-for-test");
  await p.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(p.getByTestId("sync-settings-status")).toContainText(/synced/i);
  phase = "offline";
  for (let i = 0; i < titles.length; i++) {
    await p.evaluate((id) => { location.hash = `page-${id}`; }, `gone-${i}`);
    const title = p.getByRole("textbox", { name: "Page title" });
    await expect(title).toHaveValue(titles[i]!);
    await title.fill(`${titles[i]}!`);
    await expect(title).toHaveValue(`${titles[i]}!`);
  }
  await p.waitForTimeout(400);
  phase = "after";
  await p.evaluate(() => { location.hash = "prefs-sync"; });
  await p.evaluate(() => window.dispatchEvent(new Event("online")));
  return { pushed, dialog: p.getByTestId("gone-on-server") };
}

test("asks before pages deleted on the server come back, and keeps only the chosen ones", async ({ page: p }) => {
  const { pushed, dialog } = await longAway(p, ["Plan", "Notes"]);
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await expect(dialog).toContainText("Plan!");
  await expect(dialog).toContainText("Notes!");
  expect(pushed).not.toContain("gone-0");
  // Später entscheiden: Die Frage steht weiter in den Einstellungen.
  await p.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await p.getByTestId("sync-gone-review").click();
  await dialog.getByRole("checkbox", { name: "Notes!" }).click();
  await dialog.getByRole("button", { name: "Keep 1", exact: true }).click();
  await expect.poll(() => pushed).toContain("gone-0");
  expect(pushed).not.toContain("gone-1");
  await expect(dialog).not.toContainText("Plan!");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(p.getByTestId("sync-gone-review")).toHaveCount(0);
  await p.evaluate(() => { location.hash = "page-gone-0"; });
  await expect(p.getByRole("textbox", { name: "Page title" })).toHaveValue("Plan!");
  expect(pushed).not.toContain("gone-1");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`gone on server · ${colorScheme}: fits every window, long names wrap, one button is primary`, async ({ page: p }) => {
    await p.emulateMedia({ colorScheme });
    const { dialog } = await longAway(p, ["Plan", LONG, "W".repeat(120)]);
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
      await p.setViewportSize({ width, height });
      await expect(dialog.getByRole("button", { name: "Keep 3", exact: true })).toBeInViewport();
      expect(await dialog.evaluate((d) => [...d.querySelectorAll("*")].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible" && getComputedStyle(e).overflowX !== "hidden").length)).toBe(0);
      const box = (await dialog.locator(".gone-list").boundingBox())!, outer = (await dialog.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(outer.x + outer.width);
      if (process.env.BASED_SCREENSHOTS) await p.screenshot({ path: `test-results/screens/web-gone-on-server-${colorScheme}-${width}.png`, animations: "disabled" });
    }
  });
}
