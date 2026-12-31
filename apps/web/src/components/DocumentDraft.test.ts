// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, vi } from "vitest";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { AgentHost, type AgentAction } from "../worker/agents.js";
import { sendMainTurn } from "../chat/sendMainTurn.js";
import { DocumentDraft, readDocument } from "./DocumentDraft.js";

vi.mock("../drive/aiTools.js", () => ({ pdfText: async () => ({ pages: ["First", "Second"], pageCount: 2 }) }));

test("33 KB CSV reaches the main agent as foreign text with no automatic memory", async () => {
  const host = new AgentHost(new WorkspaceStore({ node: "doc", persistence: new MemoryPersistence() }));
  const client = { agents: async <T>(a: AgentAction) => await host.handle(a) as T };
  try {
    const draft = new DocumentDraft();
    const csv = "a,b,c,1234\n".repeat(3000);
    await draft.add(new File([csv], "items.csv"), "main");
    expect(draft.snapshot().file?.text).toBe(csv);
    await expect(draft.send("/remember", "main", vi.fn())).rejects.toThrow("commands");
    await expect(draft.send("Read", "other", vi.fn())).rejects.toThrow("Recipient");
    await draft.send("Read", "main", () => false);
    await draft.send("Read", "main", async body => {
      const run = await sendMainTurn(client, body);
      expect(run.data.foreign).toBe(true);
      expect(run.data.keepDecisions).toBeFalsy();
      expect(run.data.instructions).toContain(JSON.stringify(csv));
    });
    expect(draft.snapshot().file).toBeUndefined();
  } finally { host.dispose(); }
});

test("handles PDF text and rejects unsupported, binary or excessive content explicitly", async () => {
  await expect(readDocument(new File(["fixture"], "test.pdf"))).resolves.toBe("First\n\nSecond");
  await expect(readDocument(new File(["x"], "test.doc"))).rejects.toThrow("PDF");
  await expect(readDocument(new File(["a\0b"], "test.txt"))).rejects.toThrow("readable");
  await expect(readDocument(new File(["a".repeat(80001)], "test.md"))).rejects.toThrow("80,000");
});

test("removing a pending file cancels delivery even after the read resolves", async () => {
  const draft = new DocumentDraft();
  const reading = draft.add(new File(["Hello"], "a.txt"), "main");
  draft.clear();
  await reading;
  expect(draft.snapshot()).toEqual({});
});
