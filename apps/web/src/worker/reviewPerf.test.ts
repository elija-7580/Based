// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { AgentStore, ChatStore } from "@based/brain";
import { MemoryPersistence, SearchIndex, WorkspaceStore } from "@based/core";
import { expect, it } from "vitest";
import { cpuTime, expectWithinBudget } from "../../../../packages/core/test/perf-budget.js";
import { searchChats } from "../chat/search.js";

it("@perf searches 5000 pages, 2000 tasks and 500 chats", () => {
  const store = new WorkspaceStore({ node: "perf", persistence: new MemoryPersistence() });
  store.transact("seed", tx => {
    for (let i = 0; i < 5000; i++) tx.put({ kind: "block", data: {
      id: "p" + i, type: "page", parent: "w", sk: "a" + String(i).padStart(5, "0"),
      text: "ReviewPage" + i, createdAt: i, updatedAt: i,
    } });
  });
  const agents = new AgentStore(store);
  for (let i = 0; i < 2000; i++) agents.createTask("Task " + i);
  const chats = new ChatStore(store);
  for (let i = 0; i < 500; i++) {
    chats.save(chats.create({ title: "Conversation " + i }).id, 0, [{ type: "userMessage", text: "Message " + i }]);
  }
  const index = SearchIndex.fromSource(store);
  let rows = 0;
  const times = expectWithinBudget("mixed workspace", { search: 200, tasks: 200, chats: 200 }, () => ({
    search: cpuTime(() => expect(index.search("ReviewPage4999", {}, "bestMatch", 8).length).toBeGreaterThan(0)),
    tasks: cpuTime(() => { rows = agents.tasks().length; }),
    chats: cpuTime(() => expect(searchChats(chats.list(), id => chats.load(id), "Message 499")).toHaveLength(1)),
  }));
  expect(rows).toBeGreaterThan(0);
  console.info("Review CPU ms", times, "visible tasks", rows);
}, 30000);
