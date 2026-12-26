// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Opt-in owner-to-owner replication. Both direct and asynchronous peers use the same
// encrypted change log. The regular SyncService, HTTP token and file format stay local.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { isIP } from "node:net";
import { isAbsolute, sep } from "node:path";
import { z } from "zod";
import { FolderAssets, FolderSync, type FolderSyncState, type FolderTarget } from "@based/sync";
import type { App } from "./app.js";
import { assetHashesIn, referencedAssets } from "./assets.js";
import { serverBlobs } from "./folder-sync.js";
import type { Logger } from "./log.js";
import { MailVault } from "./mail/store.js";
import { connectPeer, encryptedLog, listenPeer, requirePrivateFile } from "./peer-transport.js";

const MAX_PAYLOAD = 32 * 1024 * 1024;
const path = z.string().refine(isAbsolute);
const name = z.string().regex(/^[a-z0-9_-]{1,48}$/).refine(n => n !== "asset" && !(n in Object.prototype));
const base = {
  ownerOnly: z.literal(true), space: z.string().regex(/^[a-f0-9]{32}$/), device: name, peer: name.optional(), devices: z.array(name).min(3).max(8).optional(), primary: name.optional(), keyFile: path,
  intervalMs: z.number().int().min(1_000).max(3_600_000).default(5_000),
};
const host = z.string().refine(h => !!isIP(h));
const network = { port: z.number().int().min(1).max(65535), cert: path, privateKey: path, discover: z.boolean().optional() };
const schema = z.discriminatedUnion("mode", [
  z.strictObject({ ...base, ...network, mode: z.literal("listen"), host, peerCert: path.optional(), peerCerts: z.record(name, path).optional(), dir: path, initialize: z.boolean().default(false) }),
  z.strictObject({ ...base, ...network, mode: z.literal("connect"), host: host.optional(), peerCert: path }),
  z.strictObject({ ...base, mode: z.literal("folder"), dir: path, initialize: z.boolean().default(false) }),
]);

type PeerApp = Pick<App, "sync" | "assets" | "folderSync">;
type Config = z.infer<typeof schema>;

const roster = (cfg: Config) => [...(cfg.devices ?? [cfg.device, cfg.peer!])].sort();
const primary = (cfg: Config) => cfg.primary ?? roster(cfg)[0]!;
const pins = (cfg: Extract<Config, {mode: "listen"}>) => cfg.peerCerts ?? { [cfg.peer!]: cfg.peerCert! };

function privateIPv4(ip: string) {
  const [a, b] = ip.split(".").map(Number);
  return isIP(ip) === 4 && (a === 127 || a === 10 || (a === 172 && b! >= 16 && b! <= 31) || (a === 192 && b === 168));
}

function config(configFile: string, node: string, agentDeviceID?: string): Config {
  const parsed = schema.safeParse(JSON.parse(readFileSync(configFile, "utf8")));
  if (!parsed.success) throw new Error("Invalid owner peer config");
  const cfg = parsed.data;
  if (cfg.device === cfg.peer || node !== cfg.device || (agentDeviceID !== undefined && agentDeviceID !== cfg.device)) {
    throw new Error("Use distinct peer names and set BASED_NODE and BASED_AGENT_DEVICE_ID to device.");
  }
  if (!!cfg.devices === !!cfg.peer) throw new Error("Specify either peer or devices.");
  const devices = roster(cfg);
  if (new Set(devices).size !== devices.length || !devices.includes(node)) throw new Error("Invalid owner roster.");
  if ((cfg.devices && !cfg.primary) || !devices.includes(primary(cfg))) throw new Error("Choose one primary from the roster.");
  if (cfg.mode === "listen") {
    const others = devices.filter(d => d !== cfg.device);
    if (cfg.devices ? cfg.peerCert || !cfg.peerCerts : cfg.peerCerts || !cfg.peerCert) throw new Error("Invalid peer certificates.");
    if (Object.keys(pins(cfg)).sort().join(".") !== others.join(".")) throw new Error("Pin every remote device exactly once.");
    if (cfg.discover && !privateIPv4(cfg.host)) throw new Error("Discovery needs a private IPv4 listener.");
  }
  if (cfg.mode === "connect" && !cfg.discover && !cfg.host) throw new Error("Specify host or enable discovery.");
  requirePrivateFile(cfg.keyFile);
  if (statSync(cfg.keyFile).size !== 32) throw new Error("Peer workspace key must be 32 bytes.");
  return cfg;
}

/** Validate configuration before the scheduler starts. Disconnecting never promotes the secondary. */
export function peerPinnedOnly(configFile: string, node: string, agentDeviceID?: string): boolean {
  const cfg = config(configFile, node, agentDeviceID);
  return cfg.device !== primary(cfg);
}

// Reuse the existing authenticated encryption implementation with a separate, required
// workspace key. Bind every ciphertext to the roster, protocol and exact logical object name.
function sealed(target: FolderTarget, cfg: Config, protocol: number): FolderTarget {
  const vault = new MailVault(cfg.keyFile);
  const ids = roster(cfg).join(".");
  const aad = (p: string) => `based.peer.v1/${cfg.space}/${protocol}/${ids}/${primary(cfg)}/${p}`;
  return {
    list: dir => dir === "devices" ? Promise.resolve(roster(cfg)) : target.list(dir),
    async write(p, data) {
      if (data.length > MAX_PAYLOAD) throw new Error("Peer payload exceeds 32 MiB");
      await target.write(p, vault.seal(aad(p), Buffer.from(data).toString("base64")));
    },
    async read(p) {
      const value = vault.open(aad(p), await target.read(p));
      if (value === undefined) throw new Error("Peer data authentication failed");
      return Buffer.from(value, "base64");
    },
  };
}

const LOST_HISTORY = "Peer checkpoint outside retained local history";

function replication(app: PeerApp, cfg: Config, target: FolderTarget, log: Logger) {
  const { sync, assets } = app;
  const { store, persistence } = sync;
  const key = `peer.v1.${cfg.space}.${cfg.device}.${cfg.peer ?? roster(cfg).join(".")}`;
  let saved = persistence.meta(key);
  const state = saved === undefined ? undefined : JSON.parse(saved) as FolderSyncState;
  // Beim allerersten Start gibt es im neuen Log noch nichts, dem früher aufgeräumte Löschungen fehlen könnten.
  if (state === undefined && sync.oldestSeq > 0) persistence.setMeta(key + ".base", String(sync.oldestSeq));
  const base = Number(persistence.meta(key + ".base") ?? 0);
  const runner = new FolderSync({
    store, target, device: cfg.device, enabled: true, exportRemote: true, changeLog: persistence,
    ...(state ? { state } : {}), segmentBytes: 4 << 20,
    applySegment: ({ puts, dels, stamps }) => {
      if (dels.some(k => !stamps.has(k))) throw new Error("Peer deletion lacks a timestamp");
      const submitted = puts.length + dels.length;
      const push = { records: puts, deletions: dels, stamps };
      const reply = sync.pushDecoded(push, true);
      const protectedCount = submitted - push.records.length - push.deletions.length;
      if (protectedCount || reply.restamped?.length) {
        log.warning("peer sync applied owner policy", { protectedCount, restamped: reply.restamped?.length ?? 0 });
        return true;
      }
      return false;
    },
    saveState: s => {
      const text = JSON.stringify(s);
      if (text === saved) return;
      persistence.setMeta(key, text);
      saved = text;
    },
  });
  // Solange der Abgleich eingerichtet ist und wartet (Gegenstelle aus), bleiben Löschungen, die er noch nicht hat.
  const hold = () => runner.state().pushedSeq ?? 0;
  sync.holds.add(hold);
  const blobs = serverBlobs(assets);
  const files = new FolderAssets(target, blobs);
  let pending = new Set<string>();
  let rounds = 0;
  const unobserve = store.observe(c => {
    for (const k of c.keys) {
      const r = store.record(k);
      if (r) assetHashesIn(r.data, pending);
    }
  });

  async function round() {
    // Check the manifest even on reconnect. A wrong key must never start a second log.
    const marker = await target.read("manifest");
    if (Buffer.from(marker).toString() !== "based.peer.v1") throw new Error("Peer workspace mismatch");
    const current = runner.state();
    if (((current.pushedSeq ?? 0) < sync.oldestSeq && sync.oldestSeq > base) || (current.pushedSeq ?? 0) > sync.seq) {
      throw new Error(LOST_HISTORY);
    }
    const mine = await target.list("devices/" + cfg.device);
    if (current.nextSeq > 1 && !mine.includes(String(current.nextSeq - 1).padStart(12, "0") + ".jsonl")) {
      throw new Error("Incomplete local peer history");
    }
    for (const device of roster(cfg)) {
      const last = current.seen[device] ?? 0;
      if (last && !(await target.list("devices/" + device)).includes(String(last).padStart(12, "0") + ".jsonl")) {
        throw new Error("Incomplete peer history");
      }
    }
    const result = await runner.round();
    if (result.waiting) log.warning("peer sync waiting for complete authenticated segments");
    if (result.pushed || result.received) log.info("peer sync", { pushed: result.pushed, received: result.received });
    // Send only assets referenced from this workspace. Recheck delayed arrivals and
    // periodically drop obsolete requests. A missing attachment doesn't block records.
    if (rounds++ % 120 === 0) pending = referencedAssets(store);
    if (pending.size) {
      const wanted = pending;
      pending = new Set();
      try {
        const available = new Set(await target.list("assets"));
        const send: string[] = [];
        let tooLarge = 0;
        for (const id of wanted) {
          const status = assets.status(id);
          if (status.complete) {
            if (status.received > MAX_PAYLOAD) tooLarge++;
            else if (!available.has(id)) send.push(id);
          } else if (!available.has(id) || !(await files.get(id))) pending.add(id);
        }
        if (tooLarge) log.warning("peer attachments exceed 32 MiB and remain local", { count: tooLarge });
        if (send.length) await files.push(send);
      } catch (error) {
        for (const id of wanted) pending.add(id);
        throw error;
      }
    }
    return result;
  }

  return { round, stop() { sync.holds.delete(hold); unobserve(); runner.stop(); } };
}

export async function startPeerSync(app: PeerApp, configFile: string, log: Logger) {
  const cfg = config(configFile, app.sync.store.clock.node);
  if (app.folderSync) throw new Error("Disable unencrypted folder sync before enabling peer sync.");
  const abort = new AbortController();
  if (cfg.mode !== "connect") {
    const dir = realpathSync(cfg.dir) + sep;
    const privateFiles = [cfg.keyFile, configFile, ...(cfg.mode === "listen" ? [cfg.privateKey] : [])];
    if (privateFiles.some(f => realpathSync(f).startsWith(dir))) throw new Error("Peer keys and configuration must stay outside the log.");
  }
  const remote = cfg.mode === "connect" ? { ...cfg, host: cfg.host ?? "" } : undefined;
  const raw = cfg.mode === "connect" ? connectPeer(remote!, abort.signal) : encryptedLog(cfg.dir, roster(cfg));
  const target = sealed(raw, cfg, app.sync.protocol);
  if (cfg.mode !== "connect") {
    if (cfg.initialize && (await readdir(cfg.dir)).length === 0) {
      await target.write("manifest", Buffer.from("based.peer.v1"));
    }
    await target.read("manifest");
  }
  const service = replication(app, cfg, target, log);
  const server = cfg.mode === "listen" ? await listenPeer(cfg, raw, pins(cfg)).catch(error => { service.stop(); throw error; }) : undefined;
  let discovery: { resolve(): Promise<string>; stop(): void } | undefined;
  try {
    if (cfg.mode !== "folder" && cfg.discover) {
      const { startPeerDiscovery } = await import("./peer-discovery.js");
      discovery = await startPeerDiscovery({
        mode: cfg.mode, space: cfg.space, keyFile: cfg.keyFile, port: cfg.port,
        ...(cfg.host ? { host: cfg.host } : {}),
      });
    }
  } catch (error) {
    service.stop();
    server?.stop();
    throw error;
  }
  async function run() {
    if (remote && discovery) {
      const ip = await discovery.resolve();
      if (!privateIPv4(ip) || abort.signal.aborted) throw new Error("Invalid discovery response.");
      remote.host = ip;
    }
    return service.round();
  }
  let active: ReturnType<typeof service.round> | undefined;
  async function round() {
    if (abort.signal.aborted) throw new Error("Peer sync stopped");
    if (active) return active;
    active = run().finally(() => { active = undefined; });
    return active;
  }
  const tick = () => void round().catch((e: unknown) => {
    if (abort.signal.aborted) return;
    // Das löst sich nicht von selbst: eigens melden, nicht als vorübergehende Störung.
    if (e instanceof Error && e.message === LOST_HISTORY) log.error("peer sync stopped: older deletions are gone, start a new peer log (docs/peer-sync.md)");
    else log.warning("peer sync paused, check connection, certificates, workspace key and history");
  });
  const timer = setInterval(tick, cfg.intervalMs);
  timer.unref();
  tick();
  return {
    round,
    async stop() {
      clearInterval(timer);
      abort.abort();
      discovery?.stop();
      server?.stop();
      await active?.catch(() => undefined);
      service.stop();
    },
  };
}
