// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Dieselbe Seite in zwei Tabs, und der zweite kam ohne (oder mit langsamer) Verbindung dazu: Er hat keinen Echtzeit-Text,
// der erste schon. Was man im zweiten tippt, steht dort und überall so, wie es getippt wurde.
import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { connect, createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-second-tab-token-0123456789";
const owner = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "X-Based-Protocol": "3" };
let server: ChildProcess | undefined, dataDir = "", port = 0;
const direct = () => `http://127.0.0.1:${port}`;

test.beforeAll(async () => {
  port = await new Promise<number>((done) => {
    const s: Server = createServer().listen(0, "127.0.0.1", () => { const at = (s.address() as AddressInfo).port; s.close(() => done(at)); });
  });
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-second-tab-"));
  server = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1", "--public-url", `http://localhost:${webPort}`], {
    cwd: fileURLToPath(new URL("../../server", import.meta.url)), env: { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "error" }, stdio: ["ignore", "ignore", "inherit"],
  });
  await expect.poll(() => fetch(`${direct()}/health`).then((r) => r.ok, () => false), { timeout: 30_000 }).toBe(true);
});
test.afterAll(() => { server?.kill(); if (dataDir) rmSync(dataDir, { recursive: true, force: true }); });

/** Leitung vor dem Server: getrennt oder langsam (`delay` ms je Richtung). */
async function network() {
  const open = new Set<Socket>();
  let down = false;
  const net = { url: "", delay: 0, cut: () => { down = true; for (const s of open) s.destroy(); }, restore: () => { down = false; }, close: () => { net.cut(); proxy.close(); } };
  const proxy = createServer((here) => {
    if (down) return void here.destroy();
    const there = connect(port, "127.0.0.1");
    for (const [x, y] of [[here, there], [there, here]] as const) {
      open.add(x);
      const later = (fn: () => void) => (net.delay ? setTimeout(fn, net.delay) : fn());
      x.on("data", (d) => later(() => { if (!y.destroyed) y.write(d); }));
      x.on("error", () => y.destroy());
      x.on("close", () => { open.delete(x); later(() => y.end()); });
    }
  });
  await new Promise<void>((done) => proxy.listen(0, "127.0.0.1", done));
  net.url = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  return net;
}

const editor = (page: Page) => page.getByTestId("block-editor");
const lineWith = (page: Page, text: string | RegExp) => editor(page).locator("[data-editable-id]").filter({ hasText: text }).first();
const lines = async (page: Page) => (await editor(page).locator("[data-editable-id]").allInnerTexts()).map((t) => t.replace(/[\u200b\n]/g, ""));
const live = (page: Page) => expect(editor(page)).toHaveAttribute("data-collab", "", { timeout: 45_000 });
async function atEnd(page: Page, text: string) {
  await lineWith(page, text).click();
  await page.keyboard.press("End");
}
const stored = async (id: string) => {
  const all = (await (await fetch(`${direct()}/sync/v2/pull?after=0&limit=5000`, { headers: owner })).json()) as { records: { kind: string; data: { parent?: string; sk?: string; text?: unknown; trashedAt?: number } }[] };
  return all.records.filter((r) => r.kind === "block" && r.data.parent === `b:${id}` && r.data.trashedAt === undefined).sort((a, b) => (a.data.sk! < b.data.sk! ? -1 : 1)).map((r) => (r.data.text ?? "") as string);
};

/** Eine Seite mit „alpha“ und „beta“, im ersten Tab mit Echtzeit-Text offen. */
async function firstTab(page: Page, at: string) {
  const id = crypto.randomUUID(), net = await network();
  const block = (x: string, type: string, parent: string, sk: string, text: string) => ({ kind: "block", data: { id: x, type, parent, sk, text, createdAt: 0, updatedAt: 0, stamp: { millis: Date.now(), counter: 0, node: "owner" } } });
  const r = await fetch(`${direct()}/sync/v2/push`, { method: "POST", headers: owner, body: JSON.stringify({ deletions: [], records: [block(id, "page", "w", at, "Minutes"), block(crypto.randomUUID(), "text", `b:${id}`, "a0", "alpha"), block(crypto.randomUUID(), "text", `b:${id}`, "a1", "beta")] }) });
  expect(r.ok).toBe(true);
  await page.context().addInitScript(([url, token]) => { if (!localStorage.getItem("based.sync")) localStorage.setItem("based.sync", JSON.stringify({ url, token })); }, [net.url, TOKEN] as const);
  await page.goto(`/#page-${id}`);
  await live(page);
  return { id, net };
}

/** Am Ende, mitten in der Zeile, mit Enter und Rücktaste, schnell und langsam. Danach stehen `expected` in beiden Tabs. */
async function write(two: Page, one: Page) {
  await atEnd(two, "alpha");
  await two.keyboard.type(" Hello Anna, see you at noon.", { delay: 30 });
  expect(await lines(two)).toEqual(["alpha Hello Anna, see you at noon.", "beta"]);
  await two.keyboard.type(" Bring the letters!", { delay: 80 });
  await two.keyboard.press("Home");
  for (let i = 0; i < 5; i++) await two.keyboard.press("ArrowRight");
  await two.keyboard.type(" (from the middle)", { delay: 45 });
  await atEnd(two, "beta");
  await two.keyboard.type(" first", { delay: 40 });
  await two.keyboard.press("Enter");
  await two.keyboard.type("Second linxx", { delay: 40 });
  for (let i = 0; i < 2; i++) await two.keyboard.press("Backspace", { delay: 40 });
  await two.keyboard.type("e", { delay: 40 });
  await two.keyboard.press("Enter");
  await two.keyboard.press("Backspace");
  await two.keyboard.type(" goes on", { delay: 60 });
  const expected = ["alpha (from the middle) Hello Anna, see you at noon. Bring the letters!", "beta first", "Second line goes on"];
  expect(await lines(two)).toEqual(expected);
  await expect.poll(() => lines(one), { timeout: 10_000 }).toEqual(expected);
  expect(await lines(two)).toEqual(expected);
  return expected;
}

for (const how of ["opened", "reloaded"] as const) test(`Der zweite Tab wurde ohne Verbindung ${how === "opened" ? "geöffnet" : "neu geladen"}: der Satz steht vorwärts und vollständig da, auch danach`, async ({ page }) => {
  test.setTimeout(150_000);
  const { id, net } = await firstTab(page, how === "opened" ? "a0" : "a1");
  try {
    const two = await page.context().newPage();
    if (how === "reloaded") {
      await two.goto(page.url());
      await live(two);
    }
    net.cut();
    await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "offline", { timeout: 20_000 });
    if (how === "reloaded") await two.reload();
    else await two.goto(page.url());
    await expect(lineWith(two, "alpha")).toBeVisible({ timeout: 20_000 });
    const written = await write(two, page);

    net.restore();
    await expect.poll(() => stored(id), { timeout: 60_000 }).toEqual(written);
    // Der zweite Tab kommt von selbst wieder zu Echtzeit-Text
    await live(two);
    await live(page);
    await atEnd(two, "Second line");
    await two.keyboard.type(", thanks a lot.", { delay: 60 });
    written[2] += ", thanks a lot.";
    for (const tab of [two, page]) await expect.poll(() => lines(tab), { timeout: 10_000 }).toEqual(written);
    await expect.poll(() => stored(id), { timeout: 30_000 }).toEqual(written);
  } finally {
    net.close();
  }
});

for (const delay of [400, 900, 1500]) test(`Der zweite Tab wurde bei ${delay} ms Verzögerung geöffnet: der Satz steht vorwärts und vollständig da`, async ({ page }) => {
  test.setTimeout(150_000);
  const { id, net } = await firstTab(page, "b" + delay);
  try {
    net.delay = delay;
    const two = await page.context().newPage();
    await two.goto(page.url());
    await expect(lineWith(two, "alpha")).toBeVisible({ timeout: 20_000 });
    const written = await write(two, page);
    net.delay = 0;
    await expect.poll(() => stored(id), { timeout: 60_000 }).toEqual(written);
    await live(two);
    for (const tab of [two, page]) await expect.poll(() => lines(tab), { timeout: 10_000 }).toEqual(written);
  } finally {
    net.close();
  }
});
