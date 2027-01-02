// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Offene Diskussionen aus Notion (#900): eigene, fortsetzbare Phase nach dem Seitenimport. Alle Daten sind erfunden.
import { describe, expect, it } from "vitest";
import {
  HybridNotionImport, MemoryHybridState, MemoryPersistence, NotionClient, notionCommentsReport, NotionWorkspaceImport, openNotionExport, runNotionComments, storeHybridTarget, trashPages, WorkspaceStore,
  type NotionCommentsState, type NotionCommentScope,
} from "@based/core";
import { AgentStore, changePageComment, commentPages, commentOwner, InboxStore, pageDiscussion, postPageComment, storeCommentsTarget } from "../src/index.js";
import { IDS, smallWorld, uid, type World } from "../../core/test/fixtures/hybrid-world.js";

const nap = { requestsPerSecond: 0, sleep: async () => {} };
const C = (n: number) => uid(0xc0, n), TALK = uid(0xd0, 1), OTHER = uid(0xd0, 2);
const P1 = uid(0xb, 90), IMG = uid(0xb, 91);

function talkWorld(): World {
  const w = smallWorld();
  w.pages.get(IDS.HOME)!.body.push({ t: "p", id: P1, text: "Launch on Friday" }, { t: "raw", id: IMG, type: "divider", body: {} });
  w.comment(IDS.HOME, C(1), TALK, "Is this still the plan?", { by: "Mira", at: "2026-09-01T10:00:00.000Z" });
  w.comment(IDS.HOME, C(2), TALK, "Yes, unchanged.", { by: "Jo", at: "2026-09-01T10:00:00.000Z" });
  w.comment(IDS.HOME, C(3), OTHER, "Another topic", { by: "Ada", at: "2026-09-02T10:00:00.000Z" });
  w.comment(P1, C(4), uid(0xd0, 3), "Friday or Monday?", { by: "Mira" });
  w.comment(IMG, C(5), uid(0xd0, 4), "About the line", { by: "Jo" });
  w.comment(IDS.T1, C(6), uid(0xd0, 5), "On a row", { by: "Jo" });
  return w;
}

async function imported(w: World, path: "api" | "hybrid" = "api") {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
  const again = async () => {
    if (path === "api") await new NotionWorkspaceImport("secret_x", w.transport(), { client: nap }).run([], store, undefined);
    else await new HybridNotionImport(new NotionClient("secret_x", w.transport(), nap), openNotionExport(w.zip()), storeHybridTarget(store, new MemoryHybridState()), undefined).run("full");
  };
  await again();
  let saved: NotionCommentsState | undefined;
  const target = storeCommentsTarget(store, { load: () => saved, save: (s) => { saved = structuredClone(s); } });
  const pages = [...w.pages.keys()];
  const run = (scope: NotionCommentScope = "pages") => runNotionComments(new NotionClient("secret_x", w.transport(), nap), target, { start: { scope, pageIDs: pages } });
  const resume = () => runNotionComments(new NotionClient("secret_x", w.transport(), nap), target);
  const talk = (page: string = IDS.HOME) => pageDiscussion(store, page, commentOwner());
  return { store, again, run, resume, talk, saved: () => saved };
}

describe.each(["api", "hybrid"] as const)("Notion-Kommentare · %s", (path) => {
  it("übernimmt Gespräche mit Antworten, Verfasser und Zeit; erneut entsteht nichts doppelt", async () => {
    const w = talkWorld(), { run, again, talk } = await imported(w, path);
    expect(w.get("comments")).toBe(0);
    const s = await run();
    expect(s.phase).toBe("done");
    const list = talk();
    expect(list.map((c) => [c.name, c.body, c.threadID === undefined])).toEqual([["Mira", "Is this still the plan?", true], ["Jo", "Yes, unchanged.", false], ["Ada", "Another topic", true]]);
    expect(list[1]!.threadID).toBe(list[0]!.id);
    expect(new Date(list[0]!.atMs).toISOString()).toBe("2026-09-01T10:00:00.000Z");
    expect(list[0]).toMatchObject({ from: "notion", canEdit: false, canDelete: true });
    await again();
    const second = await run();
    expect(talk()).toEqual(list);
    expect(second.added).toBe(0);
  });
});

describe("Notion-Kommentare", () => {
  it("fragt Zeilen nicht ab und nennt sie im Bericht", async () => {
    const w = talkWorld(), { store, run } = await imported(w);
    const s = await run();
    expect(w.get("comments")).toBe([...w.pages.values()].filter((p) => p.row === undefined).length);
    expect(s.rows).toBeGreaterThan(0);
    expect(notionCommentsReport(s).join("\n")).toMatch(/database rows/);
    expect(pageDiscussion(store, IDS.T1, commentOwner())).toEqual([]);
  });

  it("hängt Kommentare an einen Textblock, wenn er eindeutig ist; sonst stehen sie an der Seite und im Bericht", async () => {
    const w = talkWorld(), { run, talk } = await imported(w);
    const s = await run("blocks");
    const on = talk().find((c) => c.body === "Friday or Monday?")!;
    expect(on.anchor).toEqual({ blockID: P1, quote: "Launch on Friday", start: 0 });
    expect(talk().find((c) => c.body === "About the line")!.anchor).toBeUndefined();
    expect(s.unanchored).toBe(1);
    expect(notionCommentsReport(s).join("\n")).toMatch(/1 comment .*whole page/);
  });

  it("ohne Leserecht: kein Kommentar, ein klarer Hinweis, und später geht es dort weiter", async () => {
    const w = talkWorld(), { run, resume, talk } = await imported(w);
    w.canReadComments = false;
    const s = await run();
    expect(s.phase).toBe("blocked");
    expect(w.get("comments")).toBe(1);
    expect(notionCommentsReport(s)[0]).toMatch(/Read comments/);
    w.canReadComments = true;
    expect((await resume()).phase).toBe("done");
    expect(talk()).toHaveLength(3);
  });

  it("liest lange Gespräche ganz", async () => {
    const w = smallWorld();
    for (let i = 0; i < 230; i++) w.comment(IDS.HOME, C(1000 + i), TALK, `Nr ${i}`);
    const { run, talk } = await imported(w);
    await run();
    expect(talk().map((c) => c.body)).toEqual(Array.from({ length: 230 }, (_, i) => `Nr ${i}`));
  });

  it("nach einer Unterbrechung geht es weiter, ohne fertige Seiten noch einmal zu lesen", async () => {
    const w = talkWorld(), { run, resume, talk, saved } = await imported(w);
    w.failAfter = w.total + 1;
    await expect(run()).rejects.toThrow();
    const left = saved()!.todo.length, before = w.get("comments");
    expect(saved()!.phase).toBe("running");
    w.failAfter = undefined;
    const s = await resume();
    expect(s.phase).toBe("done");
    expect(w.get("comments") - before).toBe(left);
    expect(talk()).toHaveLength(3);
  });

  it("offene Seiten, die hier nicht mehr da sind, nennt der Bericht mit ihrer Zahl", async () => {
    const w = talkWorld(), { store, run, resume } = await imported(w);
    w.canReadComments = false;
    const open = await run();
    w.canReadComments = true;
    trashPages(store, [IDS.HOME]);
    const s = await resume(), left = open.todo.length - (w.get("comments") - 1);
    expect(left).toBeGreaterThan(0);
    expect(s.missingPages).toBe(left);
    expect(notionCommentsReport(s).join("\n")).toMatch(new RegExp(`${left} pages? .*no longer in this workspace`));
  });

  it("neu begonnen: gelöschte und unbekannte Seiten zählt der Bericht auch dann", async () => {
    const w = talkWorld(), { store, run } = await imported(w);
    const all = await run();
    trashPages(store, [IDS.HOME]);
    const gone = all.total - commentPages(store, [...w.pages.keys()]).pageIDs.length;
    expect(gone).toBeGreaterThan(0);
    const s = await run();
    expect(s.missingPages).toBe(gone);
    w.page(uid(1, 77), "Never imported", { body: [] });
    expect(commentPages(store, [uid(1, 77), IDS.HOME, IDS.T1]).missing).toEqual([uid(1, 77), IDS.HOME]);
  });

  it("Based gewinnt: Gelöschtes kommt nicht zurück, Erledigtes bleibt erledigt, eigene Antworten bleiben", async () => {
    const w = talkWorld(), { store, run, talk } = await imported(w);
    await run();
    const [root, , other] = talk();
    expect(changePageComment(store, IDS.HOME, other!.id, commentOwner(), { remove: true })).toBe("ok");
    postPageComment(store, IDS.HOME, commentOwner(), "Ours", root!.id);
    expect(changePageComment(store, IDS.HOME, root!.id, commentOwner(), { resolved: true })).toBe("ok");
    w.comment(IDS.HOME, C(7), TALK, "One more", { by: "Jo", at: "2026-09-03T10:00:00.000Z" });
    w.comment(IDS.HOME, C(8), OTHER, "Reply to a deleted thread", { by: "Jo", at: "2026-09-03T10:00:00.000Z" });
    await run();
    expect(talk().map((c) => c.body).sort()).toEqual(["Is this still the plan?", "One more", "Ours", "Yes, unchanged."]);
    expect(talk().find((c) => c.id === root!.id)!.resolvedAtMs).toBeDefined();
  });

  it("folgt einer Änderung in Notion; fehlt dort der erste Kommentar, bleibt das Gespräch zusammen", async () => {
    const w = talkWorld(), { run, talk } = await imported(w);
    await run();
    w.comments.set(IDS.HOME, []);
    w.comment(IDS.HOME, C(2), TALK, "Yes, changed.", { by: "Jo", at: "2026-09-01T10:00:00.000Z" });
    await run();
    const talkNow = talk();
    expect(talkNow.map((c) => c.body)).toEqual(["Is this still the plan?", "Yes, changed.", "Another topic"]);
    expect(talkNow[1]!.threadID).toBe(talkNow[0]!.id);
  });

  it("nennt ausgelassene Inhalte: Anhänge, gelöschte und gekürzte Kommentare, nicht lesbare Seiten", async () => {
    const w = smallWorld();
    w.comment(IDS.HOME, C(1), TALK, "See file", { more: { attachments: [{ category: "image", file: { url: "https://x.test/a.png" } }] } });
    w.comment(IDS.HOME, C(2), TALK, "", { more: { original_content_deleted: true } });
    w.comment(IDS.HOME, C(3), TALK, "x".repeat(9000));
    const { run, talk } = await imported(w);
    const gone = [...w.pages.values()].find((p) => p.row === undefined && p.id !== IDS.HOME)!;
    gone.shared = false;
    const s = await run(), report = notionCommentsReport(s).join("\n");
    expect(talk().map((c) => c.body.length)).toEqual(["See file".length, 8000]);
    expect(s).toMatchObject({ attachments: 1, omitted: 1, shortened: 1 });
    expect(report).toContain(`“${gone.title}”`);
    expect(report).toMatch(/attachment/);
  });

  it("schreibt nichts an gelöschte Seiten und meldet alte Kommentare nicht als neu", async () => {
    const w = talkWorld();
    w.comment(IDS.HOME, C(9), uid(0xd0, 9), "Just now", { at: new Date().toISOString() });
    const { store, run, talk } = await imported(w);
    await run();
    const inbox = new InboxStore(store, new AgentStore(store));
    inbox.sync();
    expect(inbox.notifications().filter((n) => n.data.kind === "comment")).toEqual([]);
    trashPages(store, [IDS.HOME]);
    w.comment(IDS.HOME, C(10), uid(0xd0, 10), "After trash");
    await run();
    expect(talk().some((c) => c.body === "After trash")).toBe(false);
  });
});
