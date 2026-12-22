// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme Runde 2, Kette A5 (Ideen ausarbeiten) am laufenden Server: Idee landet in der Inbox (aus der App, als Text
// einer Sprachnotiz, über MCP) → mit eingerichteter Ablage arbeitet der Server sie über das Abo aus und legt sie am
// Ziel ab, ohne offene App → das Ergebnis ist mit dem Original verlinkt und entsteht genau einmal (zweiter Abgleich,
// Neustart, Absturz). Ohne Regel bleibt die Idee in der Inbox und sagt, warum. Der Server ist der unveränderte
// `src/main.ts`; das Abo ist nachgestellt (Codex-Attrappe mit dem Fake-ACP-Agenten), siehe chain-stack.ts.
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createPage, derivedID, plainText, replaceTranscript } from "@based/core";
import { getRecord, NOTIFICATION_TYPE, saveQuickCapture, type NotificationData } from "@based/brain";
import { CHAIN_TOKEN, chainDevice, chainDir, ChainServer, eventually, fakePlan, freePort, pause } from "./chain-stack.js";

const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); });
const ROUTE = "/agents/v1/capture-ideas";

async function stack() {
  const { dir, remove } = chainDir("based-chain-ideas-");
  const plan = fakePlan(dir);
  const server = new ChainServer({ dir, port: await freePort(), args: plan.args, env: plan.env });
  closers.push(async () => { await server.stop(); remove(); });
  await server.start();
  const app = chainDevice(server);
  await app.sync();
  const ideas = createPage(app.store, { title: "Product ideas" });
  await app.sync();
  const receipt = (source: string, id: string) => getRecord<NotificationData>(app.store, NOTIFICATION_TYPE, derivedID("capture-inbox-v1", source, id))?.data;
  const status = async (source: string, id: string) => { await app.sync(); return receipt(source, id)?.captureIdea; };
  const filed = (source: string, id: string) => eventually(async () => {
    const s = await status(source, id);
    if (s?.status !== "filed") throw new Error(JSON.stringify([s, server.log.slice(-400)]));
    return s;
  }, `the ${source} idea to be filed`, 30_000);
  const children = (page: string) => app.store.children("b:" + page).map((id) => app.store.blocks.get(id)!).filter((b) => b.trashedAt === undefined);
  return { server, app, ideas, status, filed, children };
}

describe("Kette A5: Ideen ausarbeiten am laufenden Server", () => {
  it("ohne Regel bleibt die Idee in der Inbox und sagt, was fehlt; mit Regel wird sie genau einmal ausgearbeitet, abgelegt und verlinkt", async () => {
    const { server, app, ideas, status, filed, children } = await stack();
    expect(await server.get(ROUTE)).toMatchObject({ enabled: false, available: true });

    // Ohne Regel: die Idee ist gesichert, nichts wird ausgearbeitet, der Beleg nennt den Grund.
    const early = saveQuickCapture(app.store, { source: "inbox", id: "early", at: Date.now(), text: "Loyalty card for regulars" });
    await app.sync();
    await pause(1500);
    expect(await status("inbox", "early")).toMatchObject({ status: "waiting", reason: expect.stringMatching(/idea filing/i) });
    expect(children(ideas)).toHaveLength(0);
    expect(app.store.blocks.has(early)).toBe(true);

    // Ablage einrichten, wie „Set up filing“ es tut (Zielseite, Abo, Tagesgrenze). Die frühere Idee bleibt liegen:
    // die Zustimmung gilt ab jetzt.
    expect(await server.post(ROUTE, { enabled: true, parentID: ideas, model: "subscription", dailyLimit: 10 })).toMatchObject({ enabled: true, parentID: ideas });

    // Eine Idee aus der App. Danach ist die App zu; der Server arbeitet allein.
    const original = saveQuickCapture(app.store, { source: "inbox", id: "tasting", at: Date.now(), text: "Tasting evening for new visitors" });
    await app.sync();
    const result = await filed("inbox", "tasting");
    const page = app.store.blocks.get(result.pageID!)!;
    expect(page.parent).toBe("b:" + ideas);
    expect(plainText(page.text)).toBe("Tasting evening for new visitors");
    const body = children(result.pageID!);
    expect(plainText(body[0]!.text)).toContain("Proposal for: Tasting evening for new visitors");
    // Verlinkt in beide Richtungen: die Ausarbeitung zeigt auf das Original, der Beleg in der Inbox auf die Ausarbeitung.
    expect(body.find((b) => b.type === "linkToPage")?.props).toMatchObject({ linkTarget: original });
    expect(app.agents.run(result.runID!)?.data).toMatchObject({ status: "done", modelRef: "chatgpt/auto", captureIdea: { sourceID: original, pageID: result.pageID } });
    expect(app.store.blocks.has(original)).toBe(true);

    // Der Text einer Sprachnotiz: ausgearbeitet wird, sobald die Mitschrift da ist.
    const voice = saveQuickCapture(app.store, { source: "watch", id: "walk", at: Date.now(), duration: 6, asset: { id: "a".repeat(64), name: "Watch recording.m4a", size: 100, mime: "audio/mp4" } });
    await app.sync();
    await eventually(async () => (await status("watch", "walk"))?.reason?.includes("transcript"), "the voice note to wait for its transcript");
    replaceTranscript(app.store, app.store.children("b:" + voice).find((id) => app.store.blocks.get(id)?.type === "meeting")!, [{ id: "s1", s: 0, e: 4, t: "Offer a walking tour on Sundays" }]);
    await app.sync();
    const spoken = await filed("watch", "walk");
    // Die Notiz heißt nach dem Gesagten, nicht nach der Datei, und die Ausarbeitung heißt wie die Notiz.
    expect(plainText(app.store.blocks.get(spoken.pageID!)!.text)).toMatch(/walking tour/i);
    expect(plainText(children(spoken.pageID!)[0]!.text)).toMatch(/^Proposal for: .*Offer a walking tour on Sundays/);

    // Ohne App: dieselbe Idee zweimal über MCP gemeldet.
    const mcp = new Client({ name: "chain", version: "1" });
    await mcp.connect(new StreamableHTTPClientTransport(new URL(server.url + "/mcp?tools=all"), { requestInit: { headers: { Authorization: `Bearer ${CHAIN_TOKEN}` } } }));
    closers.push(() => mcp.close());
    for (let i = 0; i < 2; i++) await mcp.callTool({ name: "capture_idea", arguments: { capture_id: "from-chat", text: "Gift vouchers at the counter" } });
    await filed("mcp", "from-chat");

    // Zweiter Abgleich, dieselbe Idee noch einmal gesichert, Neustart: es bleibt bei je einer Ausarbeitung.
    saveQuickCapture(app.store, { source: "inbox", id: "tasting", at: Date.now(), text: "Tasting evening for new visitors" });
    await app.sync();
    await server.stop();
    await server.start();
    await pause(2500);
    await app.sync();
    expect(children(ideas).map((b) => plainText(b.text)).sort()).toEqual(["Gift vouchers at the counter", plainText(app.store.blocks.get(voice)!.text), "Tasting evening for new visitors"].sort());
    expect((await status("inbox", "tasting"))?.pageID).toBe(result.pageID);
    // Die Idee von vor der Regel ist weiter nur gesichert.
    expect(await status("inbox", "early")).toMatchObject({ status: "waiting" });
  }, 120_000);

  it("Absturz (SIGKILL) mitten im Ausarbeiten: nichts Halbes, nichts Doppeltes, die Idee meldet sich zum Wiederholen", async () => {
    const { server, app, ideas, status, filed, children } = await stack();
    await server.post(ROUTE, { enabled: true, parentID: ideas, model: "subscription", dailyLimit: 10 });
    saveQuickCapture(app.store, { source: "inbox", id: "crash", at: Date.now(), text: "Seasonal menu board [slow]" });
    await app.sync();
    await eventually(async () => (await status("inbox", "crash"))?.status === "running", "the idea to be in progress");
    await server.kill9();
    await server.start();
    // Ob das Abo schon geantwortet hat, weiß der Server nicht mehr: er fragt nicht von selbst noch einmal.
    const failed = await eventually(async () => {
      const s = await status("inbox", "crash");
      return s?.status === "failed" ? s : undefined;
    }, "the interrupted idea to be reported", 30_000);
    expect(failed.reason).toMatch(/interrupted/i);
    expect(children(ideas)).toHaveLength(0);
    // „Retry filing“ in der Inbox: jetzt genau eine Ausarbeitung.
    await server.post(ROUTE, { retry: derivedID("capture-inbox-v1", "inbox", "crash") });
    await filed("inbox", "crash");
    await pause(1000);
    await app.sync();
    expect(children(ideas)).toHaveLength(1);
  }, 120_000);
});
