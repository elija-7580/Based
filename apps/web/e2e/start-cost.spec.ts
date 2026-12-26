// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was der Start und das Wechseln der Bereiche den Hauptthread kosten, gezählt statt gestoppt: Anfragen an den
// Store-Worker, gezeichnete Stände, und ob nach vielen Wechseln DOM-Knoten oder Listener liegen bleiben.
import { expect, test, type Page } from "@playwright/test";

interface Seen { asked: string[]; commits: number }
type Probe = typeof globalThis & { __seen: Seen; __based: { history: { navigate(r: unknown): void }; client: { command(c: unknown): Promise<unknown> } } };

/** Zählt mit, was an den Store-Worker geht und wie oft React etwas zeichnet (auch im gebauten Paket). */
async function watch(page: Page) {
  await page.addInitScript(() => {
    const seen: Seen = { asked: [], commits: 0 };
    (globalThis as Probe).__seen = seen;
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      const m = args[0] as { type?: unknown; id?: unknown; action?: { op?: unknown } } | undefined;
      if (typeof m?.id === "number") seen.asked.push([m.type, m.action?.op].filter(Boolean).join(" "));
      Reflect.apply(send, this, args);
    } as typeof send;
    (globalThis as { __REACT_DEVTOOLS_GLOBAL_HOOK__?: unknown }).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true, renderers: new Map(), inject: () => 1, onCommitFiberUnmount: () => undefined, onPostCommitFiberRoot: () => undefined,
      onCommitFiberRoot: () => { seen.commits += 1; },
    };
  });
}

const open = async (page: Page) => {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("home")).toBeVisible();
};

test("Start: Home fragt jeden Stand einmal ab, nicht nach jeder Nachricht neu", async ({ page }) => {
  await watch(page);
  await open(page);
  // Der Eingang und die Aufträge laufen nach dem Öffnen an; danach ist es still.
  await expect.poll(() => page.evaluate(() => (globalThis as Probe).__seen.asked.includes("agents reconcileDelegations"))).toBe(true);
  await page.waitForTimeout(800);
  const asked = await page.evaluate(() => (globalThis as Probe).__seen.asked);
  const count = (name: string) => asked.filter((x) => x === name).length;
  expect(count("init")).toBe(1);
  // höchstens einmal nach „ready“ und einmal, wenn der erste Abgleich des Eingangs etwas Neues ergab
  for (const name of ["openTasks", "openTodos", "agents projectsWork"]) expect(count(name), `${name}: ${asked.join(", ")}`).toBeLessThanOrEqual(2);
  expect(count("agents snapshot")).toBeLessThanOrEqual(2);
});

test("Sync-Stand und Hinweise zeichnen Home nicht neu", async ({ page }) => {
  await open(page);
  await page.waitForTimeout(800);
  const touched = await page.evaluate(async () => {
    const home = document.querySelector("[data-testid=home]")!;
    // React schreibt die Eigenschaften eines neu gezeichneten Knopfs in seinen Knoten: dasselbe Objekt = nicht gezeichnet.
    const props = () => [...home.querySelectorAll("button")].map((b) => (b as unknown as Record<string, unknown>)[Object.keys(b).find((k) => k.startsWith("__reactProps"))!]);
    const before = props();
    (globalThis as unknown as { __based: { client: { showNotice(m: string): void } } }).__based.client.showNotice("Saved a copy");
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const after = props();
    return { buttons: before.length, changed: after.filter((p, i) => p !== before[i]).length, notice: document.body.textContent?.includes("Saved a copy") };
  });
  expect(touched.buttons).toBeGreaterThan(3);
  expect(touched).toMatchObject({ changed: 0, notice: true });
});

test("Viele Wechsel zwischen den Bereichen lassen keine Knoten und Listener liegen", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Zähler gibt es nur über CDP");
  test.setTimeout(90_000);
  await open(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const id = await page.evaluate(() => (globalThis as Probe).__based.client.command({ op: "createDatabase", title: "Leaks", template: "tasks" }));
  const round = async () => {
    for (const r of [{ name: "page", id }, { name: "tasks" }, { name: "calendar" }, { name: "mail" }, { name: "settings" }, { name: "home" }]) {
      await page.evaluate((route) => (globalThis as Probe).__based.history.navigate(route), r);
      await page.waitForTimeout(150);
    }
  };
  const count = async () => {
    await page.waitForTimeout(500);
    for (let i = 0; i < 3; i++) await cdp.send("HeapProfiler.collectGarbage");
    const { metrics } = await cdp.send("Performance.getMetrics");
    const of = (name: string) => metrics.find((m) => m.name === name)!.value;
    return { nodes: of("Nodes"), listeners: of("JSEventListeners") };
  };
  for (let i = 0; i < 6; i++) await round(); // warm: jeder Bereich hat sein Paket, die Verlaufsgrenze ist nicht erreicht
  const warm = await count();
  for (let i = 0; i < 8; i++) await round();
  const later = await count();
  // Ein einziger liegen gebliebener Bereich hätte hunderte Knoten je Runde.
  expect(later.nodes - warm.nodes).toBeLessThan(400);
  expect(later.listeners - warm.listeners).toBeLessThan(80);
});
