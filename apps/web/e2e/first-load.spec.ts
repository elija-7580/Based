// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein großer Abgleich kommt in mehreren Teilen: Eine Seite ohne Text sagt, dass er noch unterwegs ist. Eine leere Seite,
// die schon offen ist, bleibt dabei beschreibbar. Vor dem Server steht eine Leitung, die den letzten Teil zurückhält.
import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-first-token-0123456789";
const owner = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "X-Based-Protocol": "3" };
const BLANK = "11111111-1111-4111-8111-111111111111", PLAN = "22222222-2222-4222-8222-222222222222", ARCHIVE = "33333333-3333-4333-8333-333333333333";
/** Mehr als zwei Teile eines Abgleichs (`PULL_PAGE_MAX`). */
const LINES = 12_000;
let server: ChildProcess, line: http.Server, dataDir: string, direct = "", url = "";
/** `filling`: Kein Abruf geht durch. `held`: Der Rest und einzelne Seiten bleiben aus. `down`: Niemand antwortet. */
let state: "ok" | "filling" | "held" | "down" = "ok";
const waiting = new Set<() => void>();
const become = (next: typeof state) => { state = next; const all = [...waiting]; waiting.clear(); for (const go of all) go(); };
const late = (path: string) => /\/sync\/v2\/first\?.*page=/.test(path) || (path.startsWith("/sync/v2/pull") && Number(new URL(path, "http://x").searchParams.get("after")) >= 10_000);

const block = (id: string, type: string, parent: string, sk: string, text: string) => ({ kind: "block", data: { id, type, parent, sk, text, createdAt: 0, updatedAt: 0, stamp: { millis: Date.now(), counter: 0, node: "owner" } } });
const push = async (records: unknown[]) => { const r = await fetch(`${direct}/sync/v2/push`, { method: "POST", headers: owner, body: JSON.stringify({ deletions: [], records }) }); if (!r.ok) throw new Error(`push ${r.status}`); };
async function pushMuch() {
  await push([block(PLAN, "page", "w", "a1", "Garden plan"), block(ARCHIVE, "page", "w", "a2", "Archive")]);
  for (let from = 0; from < LINES; from += 2000) await push(Array.from({ length: 2000 }, (_, i) => block(`line-${from + i}`, "text", `b:${ARCHIVE}`, "a" + String(from + i).padStart(6, "0"), `Line ${from + i}`)));
  await push([block("plan-text", "text", `b:${PLAN}`, "a0", "Plant the beds in April")]);
}

// Serverstart, 12 000 Blöcke und der Wechsel zu „Offline“ passen nicht verlässlich in 30 s.
test.describe.configure({ mode: "default", timeout: 120_000 });
// eslint-disable-next-line no-empty-pattern -- Playwright verlangt das Objektmuster
test.beforeEach(async ({}, info) => {
  const port = 14_000 + webPort + (info.project.name === "webkit" ? 100 : 0);
  state = "ok";
  direct = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-first-"));
  server = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1", "--public-url", `http://localhost:${webPort}`], {
    cwd: fileURLToPath(new URL("../../server", import.meta.url)), env: { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "error" }, stdio: ["ignore", "ignore", "inherit"],
  });
  await expect.poll(() => fetch(`${direct}/health`).then((r) => r.ok, () => false), { timeout: 30_000 }).toBe(true);
  line = http.createServer((q, r) => {
    const pass = () => {
      if (state === "down") return void r.destroy();
      if (q.method !== "OPTIONS" && (state === "held" ? late(q.url!) : state === "filling" && q.url!.startsWith("/sync/v2/pull"))) return void waiting.add(pass);
      const up = http.request({ host: "127.0.0.1", port, path: q.url, method: q.method, headers: q.headers }, (a) => { r.writeHead(a.statusCode!, a.headers); a.pipe(r); });
      up.on("error", () => r.destroy());
      r.on("close", () => up.destroy());
      q.pipe(up);
    };
    pass();
  });
  await new Promise<void>((done) => line.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${(line.address() as AddressInfo).port}`;
});
test.afterEach(async () => {
  become("down");
  line.closeAllConnections();
  line.close();
  const gone = new Promise((done) => server.once("exit", done));
  server.kill();
  await gone;
  // `pnpm` endet vor dem Server darunter: Sonst spräche der nächste Test noch mit diesem.
  await expect.poll(() => fetch(`${direct}/health`).then(() => false, () => true), { timeout: 15_000 }).toBe(true);
  rmSync(dataDir, { recursive: true, force: true });
});

const connect = (page: Page) => page.evaluate((c) => (globalThis as unknown as { __based: { client: { setSync(c: unknown): Promise<unknown> } } }).__based.client.setSync(c), { url, token: TOKEN });
const arriving = (page: Page) => page.evaluate(() => (globalThis as unknown as { __based: { client: { getState(): { status: { arriving?: number } } } } }).__based.client.getState().status.arriving !== undefined);
const title = (page: Page) => page.getByRole("textbox", { name: "Page title" });
async function looks(page: Page, name: string) {
  for (const [width, height] of [[900, 600], [1728, 1000], [375, 812], [1280, 820]] as const) {
    await page.setViewportSize({ width, height });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    if (!process.env.BASED_SCREENSHOTS) continue;
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.waitForTimeout(300);
      await page.screenshot({ path: `test-results/screens/${name}-${width}x${height}-${colorScheme}.png` });
    }
    await page.emulateMedia({ colorScheme: "light" });
  }
}

test("neues Gerät: Eine Seite, deren Text noch fehlt, sagt das und zeigt ihn, sobald er ankommt", async ({ page }) => {
  await pushMuch();
  state = "held";
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await connect(page);
  await expect.poll(() => arriving(page), { timeout: 20_000 }).toBe(true);
  await page.goto(`/#page-${PLAN}`);
  await expect(title(page)).toHaveValue("Garden plan", { timeout: 20_000 });
  const content = page.getByTestId("page-content");
  await expect(content).toHaveText("Opening…");
  await looks(page, "first-load-opening");
  become("down");
  await expect(page.getByTestId("page-missing")).toHaveText("This page isn’t on this device yet. It opens here as soon as it arrives.", { timeout: 40_000 });
  await looks(page, "first-load-offline");
  become("ok");
  await expect(content).toContainText("Plant the beds in April", { timeout: 40_000 });
});

test("beginnt ein großer Abgleich, bleiben Cursor und Eingabe in einer offenen leeren Seite", async ({ page }) => {
  await push([block(BLANK, "page", "w", "a0", "Blank")]);
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await connect(page);
  await expect(page.getByTestId("sync-status").first()).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.goto(`/#page-${BLANK}`);
  await expect(title(page)).toHaveValue("Blank");
  await title(page).click();
  await page.keyboard.press("End");
  // Merkt sich jeden Augenblick, in dem statt der Seite ein Hinweis dasteht
  await page.evaluate(() => {
    const seen = ((globalThis as unknown as { __notes: string[] }).__notes = []) as string[];
    new MutationObserver(() => { const e = document.querySelector(".page-opening, [data-testid=page-missing]"); if (e) seen.push(e.textContent ?? ""); }).observe(document, { childList: true, subtree: true });
  });
  // Erst abrufen, wenn alles oben ist: Ein Gerät, das beim Hochladen Schritt hält, bekäme nur kleine ganze Abgleiche.
  state = "filling";
  await pushMuch();
  become("held");
  await expect.poll(() => arriving(page), { timeout: 30_000 }).toBe(true);
  await expect(title(page)).toBeFocused();
  await page.keyboard.type(" page");
  await expect(title(page)).toHaveValue("Blank page");
  await page.keyboard.press("Enter");
  await page.keyboard.type("First line");
  await expect(page.getByTestId("page-content")).toContainText("First line");
  await looks(page, "first-load-open-page");
  become("ok");
  await expect.poll(() => arriving(page), { timeout: 40_000 }).toBe(false);
  await expect(title(page)).toHaveValue("Blank page");
  await expect(page.getByTestId("page-content")).toContainText("First line");
  expect(await page.evaluate(() => (globalThis as unknown as { __notes: string[] }).__notes)).toEqual([]);
});

test("während eines großen Abgleichs geht in einer neuen eigenen Seite nichts Getipptes verloren", async ({ playwright, browserName, baseURL }) => {
  // WebKit speichert nur mit echtem Profil auf die Platte.
  const context = await playwright[browserName].launchPersistentContext("", { baseURL: baseURL!, viewport: { width: 1280, height: 820 } });
  try {
    await writesDuringPull(context.pages()[0] ?? await context.newPage());
  } finally {
    await context.close();
  }
});

async function writesDuringPull(page: Page) {
  page.setDefaultTimeout(15_000);
  await pushMuch();
  state = "held";
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  // Ein beschäftigter Worker: Die Seite ist da, jede weitere Antwort zu ihr lässt auf sich warten.
  await page.evaluate(() => {
    type Ask = { type: string; command?: { op: string } };
    const client = (globalThis as unknown as { __based: { client: { request(r: Ask): Promise<unknown> } } }).__based.client, ask = client.request.bind(client);
    client.request = async (r) => {
      const answer = ask(r);
      if (["applyLocal", "ydocLoad"].includes(r.type) || ["textArriving", "pageDeleted"].includes(r.command?.op ?? "")) await new Promise((done) => setTimeout(done, 1800));
      return answer;
    };
  });
  await connect(page);
  await expect.poll(() => arriving(page), { timeout: 20_000 }).toBe(true);
  const content = page.getByTestId("page-content"), item = (name: string) => page.getByRole("treeitem", { name, exact: true });
  const lost: string[] = [], made: [name: string, line: string][] = [];
  /** Titel, Enter, weiterschreiben, ohne irgendwo zu warten. */
  const write = async (name: string, typed = name) => {
    const line = `Line in ${name}`;
    await page.keyboard.type(typed);
    await page.keyboard.press("Enter");
    await page.keyboard.type(line);
    await expect(title(page)).toHaveValue(name);
    if (!(await expect(content).toContainText(line, { timeout: 4000 }).then(() => true, () => false))) lost.push(name);
    made.push([name, line]);
  };
  const open = async (name: string) => { await expect(title(page)).toHaveValue(name); await title(page).click(); await page.keyboard.press("End"); };
  const create = async () => {
    await item("Private").hover();
    await page.getByRole("button", { name: "New page in Private" }).click();
    await expect(title(page)).toHaveValue("");
    await expect(title(page)).toBeFocused();
  };
  await create();
  await write("Fresh");

  await item("Fresh").hover();
  await page.getByRole("button", { name: "Add a page inside Fresh" }).click();
  await expect(title(page)).toHaveValue("");
  await expect(title(page)).toBeFocused();
  await write("Inside");

  await create();
  await page.keyboard.type("Twin");
  await page.getByRole("button", { name: "Page menu" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await open("Twin (1)");
  await write("Twin (1)", "");

  await create();
  await page.keyboard.type("Ideas");
  await page.waitForTimeout(2500); // hier zählt erst die Seite, die daraus wird
  await open("Ideas");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Turned");
  await page.keyboard.press("ControlOrMeta+Alt+Digit9");
  const turned = await found(page, "Turned");
  await page.goto(`/#page-${turned}`);
  await open("Turned");
  await write("Turned", "");

  const table = await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "createDatabase", title: "Shopping" }));
  await page.goto(`/#page-${table}`);
  await expect(title(page)).toHaveValue("Shopping");
  await page.getByRole("button", { name: "New", exact: true }).last().click();
  await page.keyboard.type("Milk");
  await page.keyboard.press("Enter");
  await page.goto(`/#page-${await found(page, "Milk")}`);
  await open("Milk");
  await write("Milk", "");

  // Eine wirklich wartende Seite sagt es weiterhin, ohne erst als leerer Editor zu erscheinen
  await page.evaluate(() => {
    const seen = ((globalThis as unknown as { __shown: string[] }).__shown = []) as string[];
    new MutationObserver(() => { const t = document.querySelector<HTMLTextAreaElement>(".title-input")?.value; if (t === "Garden plan") seen.push(document.querySelector(".page-opening") ? "opening" : "editor"); }).observe(document, { childList: true, subtree: true, attributes: true });
  });
  await item("Garden plan").click();
  await expect(title(page)).toHaveValue("Garden plan");
  await expect(content).toHaveText("Opening…");
  expect([...new Set(await page.evaluate(() => (globalThis as unknown as { __shown: string[] }).__shown))]).toEqual(["opening"]);

  expect(lost).toEqual([]);
  await page.waitForTimeout(2000);
  const ids = new Map<string, string>();
  for (const [name] of made) ids.set(name, await found(page, name));
  become("ok");
  await expect(content).toContainText("Plant the beds in April", { timeout: 40_000 });
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  for (const [name, line] of made) {
    await page.goto(`/#page-${ids.get(name)!}`);
    await expect(title(page)).toHaveValue(name);
    await expect(content).toContainText(line);
  }
}

/** Die Kennung der Seite oder Zeile mit diesem Titel. */
async function found(page: Page, name: string): Promise<string> {
  let id: string | undefined;
  await expect.poll(async () => (id = await page.evaluate((query) => (globalThis as unknown as { __based: { client: { request(r: unknown): Promise<{ id: string; title: string }[]> } } }).__based.client.request({ type: "findPages", query, limit: 20 }).then((all) => all.find((p) => p.title === query)?.id), name)), { timeout: 20_000 }).toBeTruthy();
  return id!;
}
