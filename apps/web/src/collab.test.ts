// BSD-220 Teil 3: Adresse von /collab aus der Sync-Adresse (Token nie in der URL).
import { createPage, type WorkspaceStore } from "@based/core";
import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { collabURL, connectHocuspocus, createCollab } from "./collab.js";
import { liveTextOn } from "./worker/protocol.js";

describe("collabURL", () => {
  it("http → ws, https → wss, Pfad bleibt, Query/Fragment fallen weg", () => {
    expect(collabURL("http://127.0.0.1:8787")).toBe("ws://127.0.0.1:8787/collab");
    expect(collabURL("https://based.example.com/sync/")).toBe("wss://based.example.com/sync/collab");
    expect(collabURL("https://based.example.com/?token=x#y")).toBe("wss://based.example.com/collab");
  });

  it("mit Server an, solange niemand ausschaltet", () => {
    expect(liveTextOn({ url: "https://s", token: "t" })).toBe(true);
    expect(liveTextOn({ url: "https://s", token: "t", collab: true })).toBe(true);
    expect(liveTextOn({ url: "https://s", token: "t", collab: false })).toBe(false);
    expect(liveTextOn({ url: "", token: "" })).toBe(false);
    expect(liveTextOn(undefined)).toBe(false);
  });

  it("aus oder ohne Server: kein Collab-Dokument", async () => {
    const docs = { load: () => undefined, save: () => undefined };
    expect(await createCollab(docs, () => undefined).open("P")).toBeUndefined();
    expect(await createCollab(docs, () => ({ url: "https://s", token: "t", collab: false })).open("P")).toBeUndefined();
  });
});

interface TestServer { share: { createLink(kind: "access", page: string, role: "edit", by: { kind: "owner" }): { link: { id: string }; secret?: string }; revokeLink(id: string, by: { kind: "owner" }): unknown }; sync: { store: WorkspaceStore }; listen(port: number, host: string): Promise<{ port: number }>; close(): Promise<void> }

describe("Der Server beendet nur das Dokument, die Leitung bleibt offen", () => {
  it("das Gerät erfährt es sofort und schickt seinen Text danach als Records", async () => {
    const { createApp } = await vi.importActual<{ createApp(o: Record<string, unknown>): TestServer }>("../../server/src/app.ts");
    const { silentLogger } = await vi.importActual<{ silentLogger: unknown }>("../../server/src/log.ts");
    const app = createApp({ token: "test-token-0123456789", log: silentLogger });
    try {
      const { port } = await app.listen(0, "127.0.0.1"), page = createPage(app.sync.store, { title: "Shared" });
      const link = app.share.createLink("access", page, "edit", { kind: "owner" });
      const conn = connectHocuspocus({ url: `http://127.0.0.1:${port}`, token: link.secret! }, "text:" + page, new Y.Doc());
      const lost = vi.fn();
      conn.onLost!(lost);
      await conn.synced;
      expect(lost).not.toHaveBeenCalled();
      app.share.revokeLink(link.link.id, { kind: "owner" });
      await vi.waitFor(() => expect(lost).toHaveBeenCalledTimes(1));
      conn.destroy();
    } finally { await app.close(); }
  });
});
