// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// 26.12.2026: Ein Briefing endete mit „I've created the page and I'm now summarizing …“, stand als „Done“ da und die
// Seite war nirgends verlinkt. Ankündigung oder nichts: einmal weiter, dann ehrlich gescheitert. Mit Seite: die Seite.
import { expect, it } from "vitest";
import { createPage, derivedID, MemoryPersistence, plainText, RUN_ROW_PROPERTIES, valueCase, WorkspaceStore } from "@based/core";
import { AgentRunner, AgentStore, ChatStore, FINISH_PROMPT, MAIN_AGENT_ID, NO_RESULT, RunRows, runWritten, type AgentRunBackend, type ChatEngine, type ChatEvent, type ChatRequest } from "../src/index.js";

const ANNOUNCE = "I've created the “Daily plan” page and I'm now summarizing what's on it for you.";

async function run(turns: ((store: WorkspaceStore) => ChatEvent[])[]) {
  const store = new WorkspaceStore({ node: "a", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store), chats = new ChatStore(store);
  const a = <T>(f: () => T) => Promise.resolve().then(f);
  const backend: AgentRunBackend = {
    runs: () => a(() => agents.runs()), claimRun: (id, o) => a(() => agents.claimRun(id, o)), updateRun: (id, p) => a(() => agents.updateRun(id, p)),
    createRun: (d) => a(() => agents.createRun(d)), main: () => a(() => agents.main()), projects: () => a(() => agents.projects()),
    schedules: () => a(() => agents.schedules()), claimSchedule: (id, n) => a(() => agents.claimSchedule(id, n)),
    chatCreate: (title) => a(() => chats.create({ title })), chatSave: (id, b, e) => a(() => chats.save(id, b, e)), chatLoad: (id) => a(() => chats.load(id)),
  };
  const asked: ChatRequest[] = [];
  const engine: ChatEngine = { label: "plan", async *run(request) { asked.push(request); yield* turns[asked.length - 1]!(store); } };
  const id = agents.createRun({ kind: "schedule", status: "queued", agentID: MAIN_AGENT_ID, title: "Daily plan", instructions: "Write my plan" }).id;
  await new AgentRunner({ backend, engine: () => engine }).start(id);
  const rows = new RunRows(store, agents);
  rows.sync(id);
  const rowID = derivedID("run-row", id);
  const body = store.children("b:" + rowID).map((b) => store.blocks.get(b)!);
  return { store, asked, run: agents.run(id)!, row: store.blocks.get(rowID)!, body };
}
const say = (text: string): ChatEvent => ({ type: "text", text });

it("Ankündigung ohne Seite: der Lauf geht einmal weiter, das Ergebnis ist die zweite Antwort", async () => {
  const r = await run([() => [say("Now I'll write the summary.")], () => [say("Two meetings, nothing overdue.")]]);
  expect(r.asked.map((x) => x.prompt)).toEqual(["Write my plan", FINISH_PROMPT]);
  expect(JSON.stringify(r.asked[1]!.history)).toContain("Now I'll write the summary.");
  expect(r.run.data).toMatchObject({ status: "done", result: "Two meetings, nothing overdue." });
  expect(r.body.map((b) => plainText(b.text))).toEqual(["Two meetings, nothing overdue."]);
});

it("auch danach kein Ergebnis: gescheitert statt „Done“, und nur ein weiterer Durchgang", async () => {
  for (const second of [[], [say("Let me check the calendar first.")]]) {
    const r = await run([() => [], () => second]);
    expect(r.asked).toHaveLength(2);
    expect(r.run.data).toMatchObject({ status: "failed", result: NO_RESULT });
  }
});

it("Ankündigung mit angelegter Seite: kein zweiter Durchgang, die Seite ist das Ergebnis", async () => {
  let pageID = "";
  const r = await run([(store) => {
    pageID = createPage(store, { title: "Daily plan" });
    return [
      { type: "toolUse", id: "1", name: "based: create_page", input: { kind: "other", rawInput: { title: "Daily plan", markdown: "## Today\n- 9:00 Call with Lena" } } },
      { type: "toolResult", id: "1", output: `Created page “Daily plan” (id: ${pageID})`, isError: false },
      say(ANNOUNCE),
    ];
  }]);
  expect(r.asked).toHaveLength(1);
  expect(r.run.data.status).toBe("done");
  expect(r.run.data.result).not.toContain("summarizing");
  expect(valueCase(r.row.values?.[RUN_ROW_PROPERTIES.summary])?.[1]).toBe("9:00 Call with Lena");
  expect(JSON.stringify(r.body.map((b) => b.text))).toContain(pageID);
  expect(JSON.stringify(r.body)).not.toContain("summarizing");
  expect(runWritten(r.store, r.run)).toEqual({ pages: [{ pageID, label: "Daily plan", created: true }], pageOnly: true });
});

it("eine echte Antwort bleibt neben der Seite stehen", async () => {
  const r = await run([(store) => [
    { type: "toolUse", id: "1", name: "create_page", input: { title: "Daily plan" } },
    { type: "toolResult", id: "1", output: `Created page “Daily plan” (id: ${createPage(store, { title: "Daily plan" })})`, isError: false },
    say("Two meetings today, the contract is due."),
  ]]);
  expect(r.run.data.result).toBe("Two meetings today, the contract is due.");
  expect(runWritten(r.store, r.run)).toMatchObject({ pageOnly: false, pages: [{ created: true }] });
});
