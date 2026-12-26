// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, vi } from "vitest";
import { McpConnection } from "../src/mcp/client.js";
import { McpToolHost } from "../src/mcp/host.js";
import { LiveNotion, notionDrafts, notionRetryAfter, proposeNotion } from "../src/mcp/notion-live.js";

const id = "11111111-2222-4333-8444-555555555555";
const change = { kind: "property", key: "Count", value: 12 } as const;

function nursery(firstReply?: { text: string; isError: boolean }) {
  const conn = new McpConnection("Plants", () => { throw new Error("No live transport."); });
  conn.status = "ready";
  conn.notion = true;
  conn.tools = ["notion-fetch", "notion-update-page"].map(name => ({
    name, description: "", inputSchema: {}, readOnly: name === "notion-fetch",
  }));
  const writes: unknown[] = [];
  const calls: string[] = [];
  const page = {
    id, title: "Greenhouse", content: "", properties: { Count: 3, Batch: "A" },
    schema: { Count: { type: "number" }, Batch: { type: "rich_text" } },
  };
  conn.call = async (name, args) => {
    calls.push(name);
    if (name === "notion-fetch") return { text: JSON.stringify(page), isError: false };
    writes.push(args);
    if (firstReply && writes.length === 1) return firstReply;
    return { text: '{"success":true}', isError: false };
  };
  return { conn, api: new LiveNotion(conn), calls, writes };
}

test.each([
  { text: "403 forbidden", isError: true },
  { text: '{"object":"error","code":"validation_error"}', isError: false },
  { text: '{"success":false,"error":"Rejected"}', isError: false },
])("an explicit refusal permits a new review on this connection ($text)", async reply => {
  const { api, calls, writes } = nursery(reply);
  const page = await api.fetch(id);
  const first = api.review(page, change);
  await expect(first.commit(true)).rejects.toThrow(/No access|refused/);
  await expect(first.commit(true)).rejects.toThrow("again");
  expect(calls).toEqual(["notion-fetch", "notion-fetch", "notion-update-page"]);
  const revised = api.review(page, { ...change, value: 15 });
  expect(writes).toHaveLength(1);
  await expect(revised.commit(true)).resolves.toContain("Saved");
  expect(writes).toHaveLength(2);
});

test("a rate-limited write respects HTTP Retry-After and permits a fresh approval after the delay", async () => {
  vi.useFakeTimers();
  try {
    const { api, conn, writes } = nursery({ text: "HTTP 429", isError: true });
    const send = conn.call;
    conn.call = async (name, args) => {
      const reply = await send(name, args);
      if (reply.isError) notionRetryAfter(conn, "3");
      return reply;
    };
    const page = await api.fetch(id);
    await expect(api.review(page, change).commit(true)).rejects.toThrow("busy");
    vi.advanceTimersByTime(2999);
    await expect(api.review(page, change).commit(true)).rejects.toThrow("after");
    expect(writes).toHaveLength(1);
    vi.advanceTimersByTime(1);
    await expect(api.review(page, change).commit(true)).resolves.toContain("Saved");
    expect(writes).toHaveLength(2);
  } finally { vi.useRealTimers(); }
});

test.each(["Request timed out after 400 ms", '{"success":false,"error":"timeout"}'])("an ambiguous transport error still checks delivery and prevents a repeated write (%s)", async text => {
  const { api, calls, writes } = nursery({ text, isError: true });
  const page = await api.fetch(id);
  await expect(api.review(page, change).commit(true)).rejects.toThrow("uncertain");
  expect(calls.at(-1)).toBe("notion-fetch");
  await expect(api.review(page, change).commit(true)).rejects.toThrow("pending");
  expect(writes).toHaveLength(1);
});

test.each([0, 4.5, "12", "-3.5"])("a numeric agent proposal (%s) is reviewed and written as a number", async value => {
  const { api, conn, writes } = nursery();
  const host = new McpToolHost([conn]);
  const spec = host.specs.find(s => s.name.endsWith("__propose_change"))!;
  expect(spec.inputSchema).toMatchObject({ properties: { value: { anyOf: [{ type: "string" }, { type: "number" }] } } });
  expect((await host.call(spec.name, { ...change, page_id: id, value })).isError).toBe(false);
  const draft = notionDrafts(conn)[0]!.change;
  expect(draft).toMatchObject({ value });
  const review = api.review(await api.fetch(id), draft);
  expect(review.change).toMatchObject({ value: Number(value) });
  expect(writes).toHaveLength(0);
  await review.commit(true);
  expect(writes).toEqual([{ page_id: id, command: "update_properties", properties: { Count: Number(value) } }]);
});

test("text remains text and invalid numbers do not reach Notion", async () => {
  const { api, conn, writes } = nursery();
  const page = await api.fetch(id);
  for (const value of [false, null, {}, [], Infinity, NaN]) {
    expect(proposeNotion(conn, { ...change, page_id: id, value }).isError).toBe(true);
  }
  for (const value of ["", " ", "0x20", "9 units", "1e999", "NaN"]) {
    expect(() => api.review(page, { ...change, value })).toThrow();
  }
  expect(notionDrafts(conn)).toEqual([]);
  expect(writes).toHaveLength(0);
  const text = api.review(page, { ...change, key: "Batch", value: "0008" });
  await text.commit(true);
  expect(writes).toEqual([{ page_id: id, command: "update_properties", properties: { Batch: "0008" } }]);
});
