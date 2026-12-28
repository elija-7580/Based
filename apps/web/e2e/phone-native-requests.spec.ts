// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Rückfragen eines Agenten unter seiner Antwort, in der iPhone-App (Regeln wie chat-requests.spec.ts): was das Web
// beschreibt und was ein Tipp dort bewirkt.
import { expect, test, type Page } from "@playwright/test";
import { act, bars, openShell, part, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });

interface Ask { key: string; who: string; title: string; note?: string; hold?: true; busy: boolean; open?: string }
interface Pages { key: string; title: string; text: string; rows: { id: string; page: string; title: string; detail?: string; on: boolean }[]; all?: string; allow: string; deny: string; status?: string; off?: true }
interface Turn { id: string; line?: string; outcomes: { id: string; label: string; text: string }[]; pages?: Pages; asks: Ask[]; more?: string }
type Asked = { page: string; request: string; title: string };
type Tool = { chatTool(name: string, input: unknown): Promise<{ text: string }> };

const all = async (page: Page) => ((await part(page, "asked")) as unknown as { turns: Turn[] } | null)?.turns ?? [];
const last = async (page: Page) => (await all(page)).at(-1);
const status = (page: Page, asked: Asked[]) => page.evaluate(async (ids) =>
  (await (window as unknown as Shell).__based.client.agents({ op: "requests", ids }) as unknown as { status: string }[]).map((r) => r.status), asked.map((a) => a.request));

async function open(page: Page) {
  await openShell(page);
  await page.evaluate(() => { location.hash = "chat"; });
  await expect.poll(async () => (await part(page, "list"))?.["page"], { timeout: 20000 }).toBe("chats");
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await act(page, "list", "clear");
  await expect.poll(async () => (await bars(page))?.screen).toBe("chat:main");
}
const requests = (page: Page, titles: string[], tool = "trash_page"): Promise<Asked[]> => page.evaluate(async ([names, name]) => {
  const client = (window as unknown as Shell).__based.client as unknown as Shell["__based"]["client"] & Tool, idOf = (text: string) => /\(id: ([^)]+)\)/.exec(text)![1]!;
  const parent = idOf((await client.chatTool("create_page", { title: "Old notes" })).text), out: Asked[] = [];
  for (const title of names) {
    const id = idOf((await client.chatTool("create_page", { title, parent_id: parent })).text);
    const run = await client.agents({ op: "createRun", data: { kind: "request", status: "needsYou", agentID: "Claude", title: `${name === "trash_page" ? "Move to Trash" : "Delete forever"}: “${title}”`,
      approval: { callID: "request", name, arguments: { id } }, requestedBy: { kind: "agent", name: "Claude" } } });
    out.push({ page: id, request: run.id, title });
  }
  return out;
}, [titles, tool] as const);
const asking = (asked: Asked[], tool = "trash_page") => asked.flatMap((a, i) => [
  { event: { type: "toolUse", id: "q" + i, name: "mcp__based__run_tool", input: { kind: "other", rawInput: { name: tool, args: { id: a.page } } } } },
  { event: { type: "toolResult", id: "q" + i, isError: false, output: `Asked the user in Based's inbox (request ${a.request}): “Move to Trash: “${a.title}””. The request waits there until they answer. Nothing was changed yet; it runs when the user allows it. Check with get_run.` } }]);
async function say(page: Page, script: unknown[], delay = 0) {
  await page.evaluate(([s, d]) => (globalThis as unknown as { __basedChat: { useScript(s: unknown, d: number): void } }).__basedChat.useScript([s], d as number), [script, delay] as const);
  await act(page, "chat", "send", "Clean up my old notes");
}
const TITLES = ["Packing list 2023", "Garden sketch", "Draft: bike route", "Reading list (old)", "Recipe tests", "Paint colours", "Museum tips", "Moving checklist"];

test("mehrere Seiten: erst alle zeigen, dann mit Haken entscheiden; was übrig bleibt, steht einzeln da", async ({ page }) => {
  await open(page);
  const asked = await requests(page, TITLES);
  await say(page, [...asking(asked), { text: "I found 8 empty pages." }]);
  await expect.poll(async () => (await last(page))?.pages).toMatchObject({ title: "Move 8 pages to the Trash?", text: expect.stringContaining("Asked by Claude."), all: "Show all 8 to decide" });
  const at = (await last(page))!, turn = at.id;
  expect(at.pages!.rows).toHaveLength(6);
  expect(at.pages!.rows[0]!.detail).toBe("In Old notes");
  // Verdecktes lässt sich nicht erlauben, auch wenn der Tipp trotzdem kommt.
  await expect.poll(async () => (await last(page))!.pages!.off).toBeUndefined();
  await act(page, "asked", "decide", turn, at.pages!.key, true);
  await act(page, "asked", "all", turn);
  await expect.poll(async () => (await last(page))!.pages!.rows.length).toBe(8);
  const before = (await last(page))!.pages!;
  expect(before.allow).toBe("Allow all 8");
  await act(page, "asked", "tick", turn, before.rows.find((r) => r.title === "Garden sketch")!.id, false);
  await expect.poll(async () => (await last(page))!.pages).toMatchObject({ allow: "Allow 7", deny: "Deny 7", status: "1 left open" });
  // Der Schlüssel von vorhin meint noch alle acht: Er gilt nicht mehr.
  await act(page, "asked", "decide", turn, before.key, true);
  await page.waitForTimeout(300);
  expect(new Set(await status(page, asked))).toEqual(new Set(["needsYou"]));
  await act(page, "asked", "decide", turn, (await last(page))!.pages!.key, true);
  await expect.poll(() => status(page, asked)).toEqual(TITLES.map((t) => (t === "Garden sketch" ? "needsYou" : "done")));
  await expect.poll(async () => (await last(page))!.outcomes).toMatchObject([{ label: "Allowed", text: "Move 7 pages to the Trash" }]);
  await expect.poll(async () => (await last(page))!.asks.map((a) => a.title)).toEqual(["Move to Trash: “Garden sketch”"]);
  await expect.poll(async () => (await last(page))!.asks[0]!.hold).toBeUndefined();
  const card = (await last(page))!.asks[0]!;
  expect(card).toMatchObject({ who: "Claude", note: "In Old notes", open: "Open page" });
  await act(page, "asked", "answer", card.key, false, false);
  await expect.poll(async () => (await status(page, asked))[1]).toBe("cancelled");
  await expect.poll(async () => (await last(page))!.asks).toEqual([]);
  await act(page, "asked", "page", asked[0]!.page);
  await expect.poll(() => page.evaluate(() => location.hash)).toContain(asked[0]!.page);
});

test("endgültiges nur einzeln, ein doppelter Tipp trifft nur eine", async ({ page }) => {
  await open(page);
  const asked = await requests(page, TITLES.slice(0, 5), "delete_forever");
  await say(page, [...asking(asked, "delete_forever"), { text: "Please decide." }]);
  await expect.poll(async () => (await last(page))?.asks.length).toBe(3);
  const at = (await last(page))!;
  expect(at.pages).toBeUndefined();
  expect(at.more).toBe("Show 2 more requests");
  expect(at.asks[0]!.note).toContain("can't be restored");
  await act(page, "asked", "more", at.id);
  await expect.poll(async () => (await last(page))!.asks.length).toBe(5);
  await expect.poll(async () => (await last(page))!.asks[0]!.hold).toBeUndefined();
  const key = (await last(page))!.asks[0]!.key;
  await act(page, "asked", "answer", key, false, false);
  await act(page, "asked", "answer", key, false, false);
  await expect.poll(async () => (await last(page))!.asks.length).toBe(4);
  // Was nachrückt, wartet erst; der zweite Tipp kommt zu früh.
  const next = (await last(page))!.asks[0]!;
  expect(next.hold).toBe(true);
  await act(page, "asked", "answer", next.key, false, false);
  await page.waitForTimeout(300);
  expect((await status(page, asked)).filter((s) => s === "needsYou")).toHaveLength(4);
});

test("solange der Agent arbeitet, wird nur gewartet; eine spätere Antwort übernimmt die Rückfrage", async ({ page }) => {
  await open(page);
  const asked = await requests(page, TITLES.slice(0, 3));
  await say(page, [...asking(asked), { text: "One word after the other until it is done and finished for good." }], 300);
  await expect.poll(async () => (await last(page))?.line, { timeout: 15000 }).toContain("3 requests need your OK.");
  expect((await last(page))!).toMatchObject({ asks: [] });
  await expect.poll(async () => (await last(page))?.pages?.rows.length, { timeout: 30000 }).toBe(3);
  await say(page, [{ event: { type: "toolUse", id: "again", name: "mcp__based__trash_page", input: { kind: "other", rawInput: { id: asked[0]!.page } } } },
    { event: { type: "toolResult", id: "again", isError: false, output: `Already asked (request ${asked[0]!.request}); the request is still pending. Check with get_run.` } }, { text: "Still waiting for you." }]);
  await expect.poll(async () => (await all(page)).map((t) => [t.pages?.rows.length ?? 0, t.asks.length])).toEqual([[2, 0], [0, 1]]);
  expect(await status(page, asked)).toEqual(["needsYou", "needsYou", "needsYou"]);
});

test("Tasks → Requests: Jede Anfrage sagt, worum es geht, und eine Antwort steht als Satz da, ohne Zeichen (F163, F164)", async ({ page }) => {
  await openShell(page);
  await page.waitForFunction(() => "__basedChat" in globalThis || "__based" in globalThis);
  await requests(page, ["Garden sketch", "Museum tips"]);
  await page.evaluate(async () => {
    const { client } = (window as unknown as Shell).__based;
    const task = await client.agents({ op: "createTask", input: "When does the lease end?", source: "composer" });
    const plan = { actions: [{ type: "answer", id: "a1", text: "x", reason: "", confidence: 1 }] }, answer = "It ends on **31 March**. See [Launch plan](based://page/0a1b2c3d-1111-4222-8333-444455556666) for the rest.";
    for (const event of [{ type: "understand" }, { type: "planned", plan, decisions: { a1: "auto" }, next: "executing" }, { type: "executed", applied: ["a1"], undo: [], result: "Answered", answer }]) await client.agents({ op: "apply", id: task.id, event });
    location.hash = "tasks~requests";
  });
  // Alles, was die Hülle dort zu lesen bekommt.
  const words = async () => {
    const said: string[] = [], walk = (x: unknown) => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) if (typeof v === "string") { if (/^(label|title|detail|text|value)$/.test(k)) said.push(v); } else walk(v); };
    walk(((await part(page, "panel")) as { sections?: unknown } | null)?.sections);
    return said.join("\n");
  };
  await expect.poll(words, { timeout: 20000 }).toContain("Move to Trash: “Garden sketch”");
  expect(await words()).toContain("Move to Trash: “Museum tips”");
  // Fett liest die Hülle selbst, wie im Chat. Der Satz bleibt ganz, und der Link führt darunter auch hin.
  await expect.poll(words).toContain("It ends on **31 March**. See Launch plan for the rest.");
  const all = (await words()).split("\n");
  expect(all).toContain("When does the lease end?");
  expect(all).toContain("Launch plan");
  expect(all).not.toContain("31 March");
  // Der Punkt davor heißt wie das Wort: Es steht je Karte einmal da.
  expect(all.filter((x) => x === "Needs you")).toHaveLength(2);
  expect(all.join("\n")).not.toContain("based://");
});
