// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, vi } from "vitest";
import { searchNotion } from "./runtime.js";

const { call, runtime } = vi.hoisted(() => {
  const call = vi.fn(async () => ({ text: '{"results":[]}', isError: false }));
  const conn = { status: "ready", tools: [{ name: "notion-search" }, { name: "notion-fetch" }], call };
  return { call, runtime: { notionConnection: vi.fn(() => conn), subscribe: () => () => {} } };
});
vi.mock("../chat/mcp.js", () => ({ activeMcpRuntime: () => runtime, mcpRuntime: () => runtime }));
vi.mock("../shell/guest.js", () => ({ isGuest: () => false }));
vi.mock("../shell/objectDirectory.js", () => ({ forgetNotionTitles: () => {} }));

test("Quick Find and mentions send only explicitly scoped queries or a direct Notion ID", async () => {
  const id = "11111111-2222-4333-8444-555555555555";
  for (const query of ["Garden", "Meet in Notion", "my notion: notes", "notion:", "notion: a",
    "https://notion.so.example.org/" + id, "https://notion.so/" + id + " private", "https://example.org"]) {
    expect(await searchNotion(query)).toEqual([]);
  }
  expect(runtime.notionConnection).not.toHaveBeenCalled();
  expect(call).not.toHaveBeenCalled();
  await searchNotion("Notion:  Garden");
  expect(call).toHaveBeenCalledWith("notion-search", expect.objectContaining({ query: "Garden" }), undefined);
  call.mockResolvedValueOnce({ text: '{"content":"Invented"}', isError: false });
  await searchNotion("https://www.notion.so/Garden-" + id + "?view=private");
  expect(call).toHaveBeenLastCalledWith("notion-fetch", { id }, undefined);
  expect(call).toHaveBeenCalledTimes(2);
});
