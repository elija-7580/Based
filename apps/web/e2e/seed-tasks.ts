// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { Page } from "@playwright/test";

/** Vier Aufgaben im Bereich Tasks; die Sortierung nach Priorität legt die Reihenfolge fest. */
export async function seedTasks(page: Page) {
  await page.evaluate(async () => {
    type Prop = { id: string; name: string; type: string; options?: { id: string; name: string }[] };
    type Store = { blocks: Map<string, { props: { databaseID: string } }>; databases: Map<string, { id: string; properties: Prop[] }>; transact(n: string, f: (tx: { put(r: unknown): void }) => void): void };
    const client = (window as unknown as { __based: { client: { command(c: unknown): Promise<{ blockID: string }>; openPage(id: string): Promise<{ store: Store }> } } }).__based.client;
    const { blockID } = await client.command({ op: "ensureTasks" });
    const { store } = await client.openPage(blockID);
    const db = store.databases.get(store.blocks.get(blockID)!.props.databaseID)!;
    const by = (n: string) => db.properties.find((p) => p.name === n)!;
    const pick = (p: Prop, n: string) => p.options!.find((o) => o.name === n)!.id;
    const now = Date.now() / 1000 - 978307200, midnight = new Date().setHours(0, 0, 0, 0) / 1000 - 978307200;
    store.transact("Seed", (tx) => [["Alpha", "Urgent", 0], ["Beta", "High", -1], ["Gamma", "Medium", 2], ["Delta", "Low", null]].forEach(([text, priority, day], i) => tx.put({ kind: "block", data: {
      id: crypto.randomUUID(), type: "page", parent: "d:" + db.id, sk: "a" + String(i).padStart(4, "0"), createdAt: now, updatedAt: now, text, values: {
        [by("Status").id]: { status: { _0: pick(by("Status"), "Not started") } }, [by("Priority").id]: { select: { _0: pick(by("Priority"), priority as string) } },
        ...(day === null ? {} : { [by("Due").id]: { date: { _0: { start: midnight + (day as number) * 86400 + 43200, includeTime: false } } } }),
      } } })));
  });
}
