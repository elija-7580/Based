// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Einen Agenten im Gespräch an einer Seite fragen (#790): Nur die ausdrückliche Auswahl erteilt einen Auftrag.
import type { PageComment, PageOrder, PageOrders } from "@based/sync";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { syncConfig } from "../shell/storage.js";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import { PageDiscussion } from "./PageDiscussion.js";
import { answerLine, orderFor, orderLine } from "./PageOrders.js";

vi.mock("@based/ui/astryx", async (original) => {
  const all = await original<typeof import("@based/ui/astryx")>();
  // Die Einträge des Menüs stehen als Knöpfe da: Aufklappen kann jsdom nicht.
  return { ...all, BasedMenu: (p: { label: string; items: { label?: string; onSelect?: () => void }[] }) => <>{p.items.map((i) => <button key={i.label} aria-label={`${i.label} ${p.label}`} onClick={i.onSelect} />)}</> };
});

const place = document.createElement("aside");
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  HTMLElement.prototype.scrollIntoView = () => undefined;
  document.body.append(place);
});
afterEach(() => { place.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const comment = (id: string, name: string, body: string, more: Partial<PageComment> = {}): PageComment =>
  ({ id, name, body, atMs: 1, author: "owner", canEdit: false, canDelete: false, canResolve: false, ...more });
const order = (more: Partial<PageOrder> = {}): PageOrder =>
  ({ id: "o", threadID: "a", messageID: "a", agent: "Mara", by: "Ann", status: "running", canCancel: true, ...more });

interface Sent { method: string; path: string; body: Record<string, unknown> | undefined }
async function open(start: { comments?: PageComment[]; feed?: Partial<PageOrders>; refuse?: () => Response | undefined } = {}) {
  const sent: Sent[] = [], posted: unknown[] = [];
  const feed: PageOrders = { canOrder: true, agents: [{ id: "m", name: "Mara" }, { id: "n", name: "Noor" }], orders: [], ...start.feed };
  const config = { url: "https://workspace.example", token: "test" };
  vi.spyOn(syncConfig, "get").mockReturnValue(config);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const call: Sent = { method: init.method ?? "GET", path: new URL(url).pathname, body: init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined };
    if (call.method === "GET") return Response.json(feed);
    sent.push(call);
    return start.refuse?.() ?? Response.json(order());
  });
  const state = { agents: {}, status: { state: "local" } };
  const client = {
    subscribe: () => () => undefined, getState: () => state,
    agents: async (q: { message?: unknown }) => { if (q.message) posted.push(q.message); return { comments: start.comments ?? [comment("a", "Ann", "First")], canComment: true }; },
  } as unknown as StoreClient;
  const view = mountView(<PageDiscussion client={client} pageID="p" place={place} />);
  await vi.waitFor(() => expect(document.querySelector("button[aria-label^='Page comments']")).toBeTruthy());
  flushSync(() => document.querySelector<HTMLButtonElement>("button[aria-label^='Page comments']")!.click());
  await vi.waitFor(() => expect(view.maybeField("New comment")).toBeTruthy());
  return { view, sent, posted, choose: async (name: string) => {
    const find = () => document.querySelector<HTMLButtonElement>(`button[aria-label="${name} Ask an agent"]`);
    await vi.waitFor(() => expect(find()).toBeTruthy());
    flushSync(() => find()!.click());
  } };
}

it("sends a request only for the message after an explicit choice; the next one is a normal comment", async () => {
  const { view, sent, posted, choose } = await open();
  try {
    view.type("New comment", "@Mara what do you think?");
    view.press(/^Post comment/);
    await vi.waitFor(() => expect(posted).toEqual([{ body: "@Mara what do you think?" }]));
    expect(sent).toEqual([]);

    await vi.waitFor(() => expect(view.field("New comment").value).toBe(""));
    await choose("Mara");
    expect(document.querySelector("[data-testid=page-ask]")?.textContent).toContain("Asking Mara");
    expect(document.body.textContent).toContain("Mara reads only this conversation and answers here.");
    view.type("New comment", "Suggest a split.");
    view.press(/^Ask agent/);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "POST", path: "/share/v1/pages/p/orders", body: { agentID: "m", body: "Suggest a split." } });
    expect(posted).toHaveLength(1);
    await vi.waitFor(() => expect(view.maybeButton(/^Post comment/)).toBeTruthy());
    expect(document.querySelector("[data-testid=page-ask]")).toBeNull();
  } finally { view.close(); }
});

it("keeps the text and the request id when sending fails, so a second try stays one request", async () => {
  let down = true;
  const { view, sent, choose } = await open({ refuse: () => down ? new Response(JSON.stringify({ error: "Too many open requests." }), { status: 429 }) : undefined });
  try {
    await choose("Noor");
    view.type("New comment", "Once, please.");
    view.press(/^Ask agent/);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await vi.waitFor(() => expect(view.maybeButton(/^Ask agent/)?.disabled).toBe(false));
    expect(view.field("New comment").value).toBe("Once, please.");
    down = false;
    view.press(/^Ask agent/);
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]!.body).toEqual(sent[0]!.body);
  } finally { view.close(); }
});

it("shows request and answer at their messages and stops the right one", async () => {
  const { view, sent } = await open({
    comments: [comment("a", "Ann", "Mara, one."), comment("b", "Ann", "Noor, two.", { threadID: "a" }), comment("c", "Mara", "Done.", { threadID: "a", author: "agent", order: { id: "o1", messageID: "a" } })],
    feed: { orders: [order({ id: "o1", status: "done", canCancel: false, answerID: "c" }), order({ id: "o2", messageID: "b", agent: "Noor" })] },
  });
  try {
    await vi.waitFor(() => expect([...document.querySelectorAll("[data-testid=page-order]")].map((e) => e.getAttribute("data-status"))).toEqual(["done", "running"]));
    expect(document.body.textContent).toContain("Agent · Answer to Ann: “Mara, one.”");
    expect(document.querySelector("button[aria-label='Stop Mara']")).toBeNull();
    flushSync(() => document.querySelector<HTMLButtonElement>("button[aria-label='Stop Noor']")!.click());
    await vi.waitFor(() => expect(sent).toMatchObject([{ method: "POST", path: "/share/v1/pages/p/orders/o2/cancel" }]));
  } finally { view.close(); }
});

it("offers no choice to those who may not ask", async () => {
  const { view } = await open({ feed: { canOrder: false, agents: [], orders: [order({ canCancel: false })] } });
  try {
    await vi.waitFor(() => expect(document.querySelector("[data-testid=page-order]")?.textContent).toBe("Asked Mara · Working"));
    expect(document.querySelector("button[aria-label$='Ask an agent']")).toBeNull();
    expect(view.maybeButton(/^Post comment/)).toBeTruthy();
  } finally { view.close(); }
});

it("reuses the id for the same request only", () => {
  const first = orderFor(undefined, { agentID: "m", body: "Hi" });
  expect(first.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(orderFor(first, { agentID: "m", body: "Hi" })).toBe(first);
  for (const other of [{ agentID: "n", body: "Hi" }, { agentID: "m", body: "Hi!" }, { agentID: "m", body: "Hi", threadID: "a" }]) expect(orderFor(first, other).id).not.toBe(first.id);
});

it("says what became of a request and which message an answer belongs to", () => {
  expect(orderLine(order({ status: "queued" }))).toBe("Asked Mara · Waiting");
  expect(orderLine(order({ status: "cancelled", reason: "Stopped." }))).toBe("Asked Mara · Stopped.");
  const answer = comment("c", "Mara", "Done.", { author: "agent", order: { id: "o", messageID: "a" } });
  expect(answerLine(answer, [comment("a", "Ann", "x".repeat(80))])).toBe(`Agent · Answer to Ann: “${"x".repeat(59)}…”`);
  expect(answerLine(answer, [])).toBe("Agent · Answer to a deleted message");
});
