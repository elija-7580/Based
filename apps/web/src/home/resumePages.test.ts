// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createPage } from "@based/core";
import { afterEach, expect, it, vi } from "vitest";
import { recentPages, resumePages } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";
import { PageReplica } from "../worker/pageReplica.js";

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

it("ranks confirmed work ahead of later visits without reordering the sidebar or storing titles", async () => {
  recentPages.touch("draft", 1);
  const request = vi.fn().mockResolvedValue(undefined);
  const page = new PageReplica({ request, refused: new Map() } as unknown as StoreClient, { pageID: "draft", records: [], node: "local" });
  createPage(page.store, { title: "A private draft" });
  await Promise.resolve();
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ type: "applyLocal" }));
  const stamp = recentPages.get()[0]?.editedAt;
  expect(stamp).toBeGreaterThan(1);
  recentPages.touch("draft", 20);
  recentPages.touch("reference", 30);
  const history = recentPages.get();
  expect(resumePages(history).map(p => p.id)).toEqual(["draft", "reference"]);
  expect(history.map(p => p.id)).toEqual(["reference", "draft"]);
  expect(history[1]?.editedAt).toBe(stamp);
  expect(localStorage.getItem("based.recent")).not.toContain("private");
});

it("does not promote failed writes or add pages absent from history", async () => {
  recentPages.touch("draft", 1);
  const request = vi.fn().mockRejectedValue(new Error("read only"));
  const page = new PageReplica({ request, refused: new Map() } as unknown as StoreClient, { pageID: "draft", records: [], node: "local" });
  createPage(page.store, { title: "Rejected" });
  await Promise.resolve();
  expect(page.lastError).toBe("read only");
  recentPages.edited("other");
  expect(recentPages.get()).toEqual([{ id: "draft", at: 1 }]);
});

it("keeps old visits stable, orders multiple edits and ignores invalid metadata", () => {
  const entries = [{ id: "read", at: 41 }, { id: "invalid", at: 40, editedAt: Infinity },
    { id: "one", at: 30, editedAt: 21 }, { id: "two", at: 20, editedAt: 34 }];
  expect(resumePages(entries).map(p => p.id)).toEqual(["two", "one", "read", "invalid"]);
});
