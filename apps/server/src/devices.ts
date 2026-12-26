// BSD-315: eigene Geräte des Besitzers (Handy im Tailnet). Jedes Gerät bekommt ein eigenes Token (`bdo_…`), nie das
// Haupt-Token; gespeichert wird nur der SHA-256-Hash. Ein Geräte-Token gilt wie der Besitzer für alle Routen außer
// der Geräteverwaltung selbst und ist einzeln widerrufbar.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { SqlDatabase, SqlValue } from "@based/sync";
import { shortName } from "./names.js";

export interface OwnerDevice { scope?: "mcp"; id: string; name: string; createdAt: number; lastSeenAt: number | undefined }

const hash = (t: string) => createHash("sha256").update(t).digest("hex");
/** Verglichen wird mit dem gespeicherten Zeitpunkt: fragt ein Gerät öfter als jede Minute, veraltet er sonst für immer. */
const due = (saved: SqlValue | undefined, now: number) => saved == null || Math.abs(now - Number(saved)) > 60_000;

export class OwnerDevices {
  private readonly seen = new Map<string, number>();
  /** Wird nach jedem Widerruf gerufen: offene Verbindungen dieses Geräts enden, Zuordnungen fallen weg. */
  readonly removed = new Set<(id: string) => void>();
  constructor(private readonly db: SqlDatabase, private readonly now: () => number = Date.now) {
    db.exec("CREATE TABLE IF NOT EXISTS owner_devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, created REAL NOT NULL, last_seen REAL)");
    db.exec("CREATE TABLE IF NOT EXISTS mcp_commands (device TEXT PRIMARY KEY, commands TEXT NOT NULL)");
  }

  /** Absent only for legacy unrestricted clients. An empty list grants nothing. */
  commands(id: string): Set<string> | undefined {
    const row = this.db.all("SELECT commands FROM mcp_commands WHERE device=?", [id])[0];
    if (!row) return undefined;
    try {
      const names: unknown = JSON.parse(String(row.commands));
      if (Array.isArray(names) && names.every(n => typeof n === "string")) return new Set<string>(names);
    } catch { /* Invalid configuration grants nothing. */ }
    return new Set();
  }

  setCommands(id: string, commands: string[]) {
    this.db.run("INSERT INTO mcp_commands VALUES (?, ?) ON CONFLICT(device) DO UPDATE SET commands=excluded.commands",
      [id, JSON.stringify([...new Set(commands)].sort())]);
  }

  /** Neues Gerät; das Token gibt es nur hier, einmal. */
  // Separate namespaces keep app tokens unusable even on a downgraded server.
  add(name: string, scope: "device" | "mcp" = "device"): { device: OwnerDevice; token: string } {
    const clean = shortName(name) || "Device";
    const token = (scope === "mcp" ? "bdm_" : "bdo_") + randomBytes(32).toString("base64url");
    const device: OwnerDevice = { ...(scope === "mcp" ? { scope, id: "mcp-" + randomUUID() } : { id: randomUUID() }), name: clean, createdAt: this.now(), lastSeenAt: undefined };
    this.db.run("INSERT INTO owner_devices(id, name, hash, created, last_seen) VALUES(?, ?, ?, ?, NULL)", [device.id, clean, hash(token), device.createdAt]);
    return { device, token };
  }

  name(id: string): string | undefined {
    const r = this.db.all("SELECT name FROM owner_devices WHERE id = ?", [id])[0];
    return r ? String(r.name) : undefined;
  }

  list(): OwnerDevice[] {
    return this.db.all("SELECT id, name, created, last_seen FROM owner_devices ORDER BY created").map((r) => ({
      ...(String(r.id).startsWith("mcp-") ? { scope: "mcp" as const } : {}),
      id: String(r.id), name: String(r.name), createdAt: Number(r.created), lastSeenAt: this.seen.get(String(r.id)) ?? (r.last_seen == null ? undefined : Number(r.last_seen)),
    }));
  }

  remove(id: string): boolean {
    const before = this.db.all("SELECT id FROM owner_devices WHERE id = ?", [id]).length;
    this.db.run("DELETE FROM owner_devices WHERE id = ?", [id]);
    this.db.run("DELETE FROM mcp_commands WHERE device=?", [id]);
    this.seen.delete(id);
    if (before > 0) for (const tell of this.removed) tell(id);
    return before > 0;
  }

  /** Nur eine Anzeige: lässt sie sich gerade nicht speichern (Platte voll), bleibt das Gerät trotzdem angemeldet. */
  private saveSeen(id: string, now: number) {
    try { this.db.run("UPDATE owner_devices SET last_seen = ? WHERE id = ?", [now, id]); } catch { /* beim nächsten Mal */ }
  }

  /** Gibt es den Eintrag noch? Merkt sich „zuletzt gesehen“ wie `check` (Anmeldung über OAuth, mcp-oauth.ts). */
  touch(id: string): boolean {
    const r = this.db.all("SELECT last_seen FROM owner_devices WHERE id = ?", [id])[0];
    if (!r) return false;
    const now = this.now();
    this.seen.set(id, now);
    if (due(r.last_seen, now)) this.saveSeen(id, now);
    return true;
  }

  /** Gerät zu einem Token (oder `undefined`); merkt sich „zuletzt gesehen“ (höchstens einmal pro Minute auf Platte). */
  check(token: string, scope: "device" | "mcp" = "device"): OwnerDevice | undefined {
    if (!token.startsWith(scope === "mcp" ? "bdm_" : "bdo_")) return undefined;
    const r = this.db.all("SELECT id, name, created, last_seen FROM owner_devices WHERE hash = ?", [hash(token)])[0];
    if (!r) return undefined;
    const id = String(r.id), now = this.now();
    if (id.startsWith("mcp-") !== (scope === "mcp")) return undefined;
    this.seen.set(id, now);
    if (due(r.last_seen, now)) this.saveSeen(id, now);
    return { ...(scope === "mcp" ? { scope } : {}), id, name: String(r.name), createdAt: Number(r.created), lastSeenAt: now };
  }
}
