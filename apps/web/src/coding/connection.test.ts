import { describe, expect, it } from "vitest";
import { chooseConnection, pickConnection } from "./connection.js";

describe("BSD-251 Verbindung für Coding und CLI-Verlauf", () => {
  it("der lokale Server geht vor, sonst der Sync-Server, sonst nichts", () => {
    const local = { url: "http://127.0.0.1:47821", token: "l" };
    const sync = { url: "https://based.example", token: "s" };
    expect(pickConnection(local, sync)).toEqual({ ...local, source: "local" });
    expect(pickConnection(undefined, sync)).toEqual({ ...sync, source: "server" });
    expect(pickConnection(undefined, undefined)).toBeUndefined();
    expect(pickConnection({ url: "", token: "" }, undefined)).toBeUndefined();
  });

  it("solange der lokale Server anläuft, springt der Sync-Server nicht ein", () => {
    const url = "http://127.0.0.1:47821";
    const sync = { url: "https://based.example", token: "s" };
    const waiting = { connection: undefined, pending: true };
    expect(chooseConnection({ status: "starting", url: undefined }, undefined, sync)).toEqual(waiting);
    expect(chooseConnection({ status: "running", url }, undefined, sync)).toEqual(waiting);
    expect(chooseConnection({ status: "running", url }, { url: "http://127.0.0.1:1", config: { url: "http://127.0.0.1:1", token: "old" } }, sync)).toEqual(waiting);
    expect(chooseConnection({ status: "running", url }, { url, config: { url, token: "l" } }, sync)).toEqual({ connection: { url, token: "l", source: "local" }, pending: false });
    // Lokal aus oder Token nicht lesbar: dann gilt der Sync-Server
    for (const [local, access] of [[{ status: "off" as const, url: undefined }, undefined], [{ status: "running" as const, url }, { url, config: undefined }]] as const) {
      expect(chooseConnection(local, access, sync)).toEqual({ connection: { ...sync, source: "server" }, pending: false });
    }
  });
});
