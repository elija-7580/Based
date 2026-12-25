// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { Page } from "@playwright/test";

// Ein voller Workspace für Bilder und Layout-Tests (24. 12. 2026). Die Vorschau der Designsprache hatte acht Zeilen und
// kurze Namen; mit echten Daten sah die App anders aus. Hier stehen deshalb lange Namen, viele Zeilen, viele Meldungen.
// Alles erfunden, nichts davon stammt aus einem echten Workspace.

const TITLES = [
  "Plan the garden party: guest list, music, chairs and what to do when it rains", "Water the plants on the balcony", "Paint the kitchen shelf before the weekend",
  "Return the library books", "Sort the photo boxes: summer, winter, mountains, sea", "Buy lamp oil", "Ask the neighbours for the long ladder",
  "Repair the red bicycle", "Clean the old aquarium and find a new place for it by spring", "Bake bread",
  "Donaudampfschifffahrtsgesellschaftskapitänskajüte neu ausmessen", "Oil the squeaky garden gate", "Tune the piano", "Fold the paper lanterns",
];

export interface FullWorkspace { database: string; page: string }

type Tx = { put(r: unknown): void };
type Client = {
  command(c: unknown): Promise<unknown>; agents(a: unknown): Promise<{ id: string }>; chatTool(n: string, i: unknown): Promise<{ text: string }>; settled?(): Promise<void>;
  openPage(id: string): Promise<{ store: { blocks: Map<string, { id: string; props: Record<string, unknown> }>; databases: Map<string, { id: string; properties: { id: string; type: string; options?: { id: string }[] }[] }>; transact(n: string, f: (tx: Tx) => void): void } }>;
};

/** Füllt den offenen Workspace: 60 Aufgaben, eine Datenbank mit 80 Zeilen, 12 Seiten mit offenen Kästchen, 16 Läufe mit Meldungen. */
export async function fillWorkspace(page: Page): Promise<FullWorkspace> {
  return page.evaluate(async (titles) => {
    const c = (globalThis as unknown as { __based: { client: Client } }).__based.client;
    const now = Date.now() / 1000 - 978307200, day = 86400;
    const name = (i: number) => titles[i % titles.length]! + (i >= titles.length ? " " + (Math.floor(i / titles.length) + 1) : "");
    const fill = async (blockID: string, rows: number) => {
      const { store } = await c.openPage(blockID);
      const db = store.databases.get(store.blocks.get(blockID)!.props.databaseID as string)!;
      const status = db.properties.find((p) => p.type === "status"), date = db.properties.find((p) => p.type === "date");
      store.transact("Fill", (tx) => {
        for (let i = 0; i < rows; i++) {
          const option = status?.options?.[i % (status.options.length || 1)];
          tx.put({ kind: "block", data: { id: crypto.randomUUID(), type: "page", parent: "d:" + db.id, sk: "m" + String(i).padStart(4, "0"), text: name(i), createdAt: now, updatedAt: now,
            values: { ...(status && option ? { [status.id]: { status: { _0: option.id } } } : {}), ...(date ? { [date.id]: { date: { _0: { start: now + ((i % 20) - 6) * day, includeTime: false } } } } : {}) } } });
        }
      });
    };
    const tasks = await c.command({ op: "ensureTasks" }) as { blockID: string };
    await fill(tasks.blockID, 60);
    const database = await c.command({ op: "createDatabase", title: "Content plan", rows: 0 }) as string;
    const { store } = await c.openPage(database);
    const db = store.databases.get(store.blocks.get(database)!.props.databaseID as string)!;
    store.transact("Fields", (tx) => tx.put({ kind: "database", data: { ...db, properties: [
      { id: "title", name: "Name", type: "title" },
      { id: "status", name: "Status", type: "status", options: [{ id: "idea", name: "Idea", color: "gray" }, { id: "draft", name: "Drafting", color: "blue" }, { id: "out", name: "Published", color: "green" }],
        statusGroups: [{ id: "g1", name: "To-do", color: "gray", optionIDs: ["idea"] }, { id: "g2", name: "In progress", color: "blue", optionIDs: ["draft"] }, { id: "g3", name: "Complete", color: "green", optionIDs: ["out"] }] },
      { id: "publish", name: "Publish", type: "date" }, { id: "words", name: "Words", type: "number" },
    ] } }));
    await fill(database, 80);
    let first = "";
    for (let p = 0; p < 12; p++) {
      const made = await c.chatTool("create_page", { title: name(p), markdown: `# Overview\n\nThe garden opens in May. This page collects what is still missing, who brings what and where the tables go.\n\n## Open\n\n- [ ] ${name(p)}\n- [ ] ${name(p + 5)}\n- [x] ${name(p + 9)}\n\n- Tables from the attic\n\n1. Mow the lawn\n2. Hang the lanterns\n` });
      first ||= /[0-9A-Fa-f]{8}-[0-9A-Fa-f-]{27}/.exec(made.text)?.[0] ?? "";
    }
    const states = ["done", "failed", "running", "needsYou"];
    for (let i = 0; i < 16; i++) {
      const run = await c.agents({ op: "createRun", data: { kind: "subagent", status: "running", agentID: "00000000-0000-4000-8000-0000000a6e17", title: name(i), instructions: name(i), startedAt: now } });
      const status = states[i % 4]!;
      await c.agents({ op: "updateRun", id: run.id, patch: { status, ...(status === "needsYou" ? { approval: { callID: "c" + i, name: "trash_page", arguments: { id: first } } } : status === "done" ? { result: "Done. Three pages changed, two sources linked." } : status === "failed" ? { result: "The model did not answer." } : {}) } });
    }
    await c.agents({ op: "inboxSync" });
    await c.settled?.();
    return { database, page: first };
  }, TITLES);
}
