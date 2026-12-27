// BSD-138: lokaler based-server als Sidecar der Desktop-App („ohne Server“). Die Hülle startet ihn mit `--local`:
// nur 127.0.0.1, freier Port, Token aus der Umgebung (BASED_TOKEN, von der App erzeugt – nie auf der Kommandozeile).
// Damit die Kommandozeile (`based`) ihn findet, schreibt er eine Discovery-Datei (Adresse, PID, Pfad der Token-Datei;
// ohne Token) und den Token in eine eigene Datei, beide nur für den Besitzer lesbar (0600). Beim Beenden räumt er
// beides weg – aber nur, wenn die Dateien noch zu diesem Prozess gehören (ein zweiter Start überschreibt sie).
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { desktopPlaces, type DesktopChannel } from "@based/core";

export { loginPathFile, loginShellPath, mergePath, useLoginPath } from "./login-path.js";

export interface LocalDiscovery {
  v: 1;
  /** `http://127.0.0.1:<port>` */
  url: string;
  pid: number;
  startedAt: string;
  /** Datei mit dem Token (0600). */
  tokenFile: string;
  /** Wer gestartet hat (z. B. „Based Next“). */
  owner: string;
}

/**
 * Feste Orte (wie `~/.config/based/config.json` der CLI). BSD-455: pro Kanal eigene Dateien (Based Next: local.json,
 * Based Beta: local-beta.json), damit zwei Apps nebeneinander sich die Discovery nicht gegenseitig überschreiben.
 */
export const localPaths = (home: string, channel: DesktopChannel = "next") => {
  const p = desktopPlaces(channel);
  return { discovery: join(home, ".config", "based", p.discoveryFile), token: join(home, ".config", "based", p.tokenFile) };
};

/** Zufälliger Token (32 Byte, base64url), falls die Hülle keinen mitgibt. */
export const newLocalToken = () => randomBytes(32).toString("base64url");

/** Atomar schreiben, nur für den Besitzer lesbar. */
function writePrivate(path: string, contents: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, contents, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

export function writeLocalDiscovery(home: string, input: { port: number; token: string; pid?: number; owner?: string; now?: Date; channel?: DesktopChannel }): LocalDiscovery {
  const p = localPaths(home, input.channel);
  const d: LocalDiscovery = {
    v: 1,
    url: `http://127.0.0.1:${input.port}`,
    pid: input.pid ?? process.pid,
    startedAt: (input.now ?? new Date()).toISOString(),
    tokenFile: p.token,
    owner: input.owner ?? "based-server --local",
  };
  writePrivate(p.token, input.token + "\n");
  writePrivate(p.discovery, JSON.stringify(d, null, 2) + "\n");
  return d;
}

/** Discovery und Token entfernen, wenn sie noch zu `pid` gehören. */
export function removeLocalDiscovery(home: string, pid: number = process.pid, channel: DesktopChannel = "next"): boolean {
  const p = localPaths(home, channel);
  let mine = false;
  try {
    mine = (JSON.parse(readFileSync(p.discovery, "utf8")) as { pid?: unknown }).pid === pid;
  } catch {
    return false;
  }
  if (!mine) return false;
  rmSync(p.discovery, { force: true });
  rmSync(p.token, { force: true });
  return true;
}

/**
 * BSD-424: Der Port ist belegt. Gehört er laut Discovery-Datei einem älteren lokalen Server desselben Starters (z. B.
 * nach einem Absturz der App übrig geblieben) und antwortet dort ein based-server, wird dieser beendet, damit der neue
 * starten kann. Alles andere (fremdes Programm, von Hand gestarteter Server) bleibt unberührt.
 *   "replaced" – alter Server beendet, Port wieder frei
 *   "foreign"  – Port gehört einem anderen Programm oder Starter
 */
export interface StaleLocalDeps {
  alive?: (pid: number) => boolean;
  kill?: (pid: number, signal: NodeJS.Signals) => void;
  health?: (url: string) => Promise<boolean>;
  sleep?: (ms: number) => Promise<void>;
  /** Wie lange auf das Ende des alten Prozesses gewartet wird (ms). */
  waitMs?: number;
}

const isAlive = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
};
const basedHealth = async (url: string) => {
  try {
    const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1500) });
    const v = (await r.json()) as { name?: unknown };
    return r.ok && v.name === "based-server";
  } catch {
    return false;
  }
};

export async function replaceStaleLocal(home: string, port: number, owner: string, deps: StaleLocalDeps = {}, channel: DesktopChannel = "next"): Promise<"replaced" | "foreign"> {
  const alive = deps.alive ?? isAlive;
  const kill = deps.kill ?? ((pid, sig) => process.kill(pid, sig));
  const health = deps.health ?? basedHealth;
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  let d: Partial<LocalDiscovery>;
  try { d = JSON.parse(readFileSync(localPaths(home, channel).discovery, "utf8")) as Partial<LocalDiscovery>; } catch { return "foreign"; }
  const url = `http://127.0.0.1:${port}`;
  if (d.url !== url || d.owner !== owner || typeof d.pid !== "number" || d.pid <= 1 || d.pid === process.pid) return "foreign";
  if (!alive(d.pid) || !(await health(url))) return "foreign";
  kill(d.pid, "SIGTERM");
  const waitMs = deps.waitMs ?? 5000;
  for (let t = 0; t < waitMs && alive(d.pid); t += 100) await sleep(100);
  if (alive(d.pid)) {
    try { kill(d.pid, "SIGKILL"); } catch { /* schon weg */ }
    await sleep(200);
  }
  return "replaced";
}

/** BSD-424: verständliche Meldung statt Stacktrace, wenn der Port belegt ist. */
export function portInUseMessage(port: number): string {
  return `Port ${port} is already in use by another program, so the local server can't start. Quit that program (or restart the Mac) and turn the local server on again.`;
}
