// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Mac als Brücke (28.12.2026): ein Dienst, der nur auf Elijás Mac oder in dessen Netz läuft, für Handy und Agenten
// am Based-Server. Nichts öffnet sich nach außen: der Server der Mac-App (`BridgeWorker`) fragt beim Based-Server nach
// Arbeit (langes Warten), führt sie dort aus, wo auch die Anmeldung liegt, und schickt die Antwort zurück.
//  - Der Based-Server (`BridgeHub`) kennt weder Adresse im Innern noch Zugangsdaten, nur die Kennung der Verbindung.
//  - Der Mac führt nur aus, was der Besitzer dort selbst als Brücke eingetragen hat (`bridge` am Eintrag).
//  - Ein zufälliger Schlüssel je Mac bindet beide Seiten: ein anderes Gerät kann die Aufrufe nicht abholen.
import { createHash, randomUUID } from "node:crypto";
import { SharedAccountError, type SharedAccounts } from "./shared-accounts.js";

const WAIT_MS = 25_000;
const CALL_MS = 120_000;
/** So lange gilt ein Mac noch als da, wenn gerade keine Anfrage von ihm wartet (er holt eben Arbeit ab). */
const GRACE_MS = 8000;
const RECONNECT_MS = 4000;
export const BRIDGE_BYTES = 8 << 20;

export interface BridgeCall { call: string; id: string; message: unknown; session?: string | undefined; version?: string | undefined }
export interface BridgeAnswer { call: string; status: number; type?: string | undefined; session?: string | undefined; body?: string | undefined; /** Meldung statt Antwort. */ error?: string | undefined; signIn?: boolean | undefined }

const digest = (key: string) => createHash("sha256").update(key).digest("hex");
interface Side { queue: BridgeCall[]; waiting?: ((calls: BridgeCall[]) => void) | undefined; seen: number }

export class BridgeHub {
  private readonly sides = new Map<string, Side>();
  private readonly open = new Map<string, { side: string; done: (a: BridgeAnswer) => void }>();

  constructor(private readonly o: { waitMs?: number; now?: () => number } = {}) {}
  private now() { return (this.o.now ?? Date.now)(); }
  private side(key: string): Side {
    const k = digest(key);
    let s = this.sides.get(k);
    if (!s) { s = { queue: [], seen: 0 }; this.sides.set(k, s); }
    return s;
  }
  online(key: string): boolean {
    const s = this.sides.get(digest(key));
    return !!s && (!!s.waiting || this.now() - s.seen < GRACE_MS);
  }

  /** Der Mac holt Arbeit ab; ohne Arbeit antwortet das nach 25 Sekunden leer. */
  poll(key: string, signal: AbortSignal): Promise<BridgeCall[]> {
    const s = this.side(key);
    s.seen = this.now();
    s.waiting?.([]);
    if (s.queue.length) return Promise.resolve(s.queue.splice(0));
    return new Promise((resolve) => {
      const finish = (calls: BridgeCall[]) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", gone);
        if (s.waiting === finish) s.waiting = undefined;
        s.seen = this.now();
        resolve(calls);
      };
      const gone = () => { finish([]); s.seen = 0; };
      const timer = setTimeout(() => finish([]), this.o.waitMs ?? WAIT_MS);
      s.waiting = finish;
      signal.addEventListener("abort", gone, { once: true });
    });
  }

  /** Beim Beenden: wartende Macs sofort gehen lassen, sonst hielte ihre Anfrage den Server auf. */
  close() { for (const s of this.sides.values()) s.waiting?.([]); }

  answer(key: string, a: BridgeAnswer): boolean {
    const open = this.open.get(a.call);
    if (!open || open.side !== digest(key)) return false;
    open.done(a);
    return true;
  }

  async call(key: string, computer: string, input: Omit<BridgeCall, "call">, signal: AbortSignal): Promise<Response> {
    const away = () => new SharedAccountError(`${computer} is not reachable. Open Based there and try again.`, 503);
    const until = this.now() + RECONNECT_MS;
    while (!this.online(key)) {
      if (this.now() >= until || signal.aborted) throw away();
      await new Promise((r) => setTimeout(r, 150));
    }
    const s = this.side(key), call: BridgeCall = { ...input, call: randomUUID() };
    const a = await new Promise<BridgeAnswer | undefined>((resolve) => {
      const finish = (v: BridgeAnswer | undefined) => {
        clearTimeout(timer); signal.removeEventListener("abort", stop);
        this.open.delete(call.call);
        // Niemand wartet mehr: was der Mac noch nicht hat, führt er auch nicht mehr aus.
        s.queue = s.queue.filter((x) => x !== call);
        resolve(v);
      };
      const stop = () => finish(undefined);
      const timer = setTimeout(stop, CALL_MS);
      signal.addEventListener("abort", stop, { once: true });
      this.open.set(call.call, { side: digest(key), done: finish });
      if (s.waiting) s.waiting([call]); else s.queue.push(call);
    });
    signal.throwIfAborted();
    if (!a) throw new SharedAccountError(`${computer} did not answer in time.`, 504);
    if (a.error !== undefined) throw new SharedAccountError(a.error, a.signIn ? 409 : 502, a.signIn);
    const headers = new Headers({ ...(a.type ? { "Content-Type": a.type } : {}), ...(a.session ? { "mcp-session-id": a.session } : {}) });
    return new Response([204, 205, 304].includes(a.status) ? null : a.body ?? null, { status: a.status, headers });
  }
}

export interface BridgeTarget { url: string; token: string; key: string }

/** Läuft im Server der Mac-App. Die Zugangsdaten zum Based-Server liegen nur im Speicher; die App gibt sie bei jedem Start. */
export class BridgeWorker {
  private target: BridgeTarget | undefined;
  private stopped: AbortController | undefined;
  private state: "off" | "connecting" | "connected" | "refused" = "off";

  constructor(private readonly shared: SharedAccounts, private readonly o: { fetch?: typeof fetch; retryMs?: number } = {}) {}

  status() { return { state: this.state }; }
  start(target: BridgeTarget) {
    if (this.target && this.state !== "refused" && JSON.stringify(this.target) === JSON.stringify(target)) return;
    this.stop();
    this.target = target;
    this.state = "connecting";
    const abort = new AbortController();
    this.stopped = abort;
    void this.loop(target, abort.signal);
  }
  stop() { this.stopped?.abort(); this.stopped = undefined; this.target = undefined; this.state = "off"; }

  private send(t: BridgeTarget, path: string, body: unknown, signal: AbortSignal) {
    return (this.o.fetch ?? fetch)(`${t.url.replace(/\/+$/, "")}/connections/v1/bridge/${path}`, { method: "POST", redirect: "error", headers: { Authorization: `Bearer ${t.token}`, "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  }

  private async loop(t: BridgeTarget, stop: AbortSignal) {
    let wait = this.o.retryMs ?? 2000;
    const first = wait;
    while (!stop.aborted) {
      try {
        const r = await this.send(t, "poll", { key: t.key }, AbortSignal.any([stop, AbortSignal.timeout(WAIT_MS + 15_000)]));
        if (stop.aborted) return;
        // Zugang beendet oder keine Brücke mehr eingetragen: aufhören, bis die App es neu sagt.
        if ([401, 403, 404, 410].includes(r.status)) { this.state = "refused"; await r.body?.cancel(); return; }
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        this.state = "connected";
        wait = first;
        const { calls } = (await r.json()) as { calls: BridgeCall[] };
        for (const c of calls) void this.run(t, c, stop);
      } catch {
        if (stop.aborted) return;
        this.state = "connecting";
        await new Promise<void>((next) => { const timer = setTimeout(next, wait); stop.addEventListener("abort", () => { clearTimeout(timer); next(); }, { once: true }); });
        wait = Math.min(30_000, wait * 2);
      }
    }
  }

  private async run(t: BridgeTarget, c: BridgeCall, stop: AbortSignal) {
    const answer = await this.execute(t, c, stop).catch((e: unknown): BridgeAnswer => ({
      call: c.call, status: 502, error: e instanceof SharedAccountError ? e.message : "The service could not be reached.", ...(e instanceof SharedAccountError && e.signIn ? { signIn: true } : {}),
    }));
    // Die Antwort zählt: ein kurzer Aussetzer im Netz soll einen erledigten Schritt nicht als gescheitert zeigen.
    for (let i = 0; i < 3 && !stop.aborted; i++) {
      try { const r = await this.send(t, "answer", { key: t.key, ...answer }, AbortSignal.any([stop, AbortSignal.timeout(30_000)])); await r.body?.cancel(); if (r.status < 500) return; } catch { /* noch einmal */ }
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }

  private async execute(t: BridgeTarget, c: BridgeCall, stop: AbortSignal): Promise<BridgeAnswer> {
    const row = this.shared.connections().find((x) => x.id === c.id);
    if (!row?.own?.bridge || !this.shared.bridgesWith(c.id, t.key)) throw new SharedAccountError("This service is no longer set up on this computer.", 404);
    const r = await this.shared.fetchFor(row.id)(row.url, {
      method: "POST", body: JSON.stringify(c.message), signal: AbortSignal.any([stop, AbortSignal.timeout(CALL_MS)]),
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(c.session ? { "mcp-session-id": c.session } : {}), ...(c.version ? { "mcp-protocol-version": c.version } : {}) },
    });
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (r.body) for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > BRIDGE_BYTES - 65_536) throw new SharedAccountError("The answer of this service is too large.", 502);
      chunks.push(chunk);
    }
    return { call: c.call, status: r.status, type: r.headers.get("content-type") ?? undefined, session: r.headers.get("mcp-session-id") ?? undefined, body: Buffer.concat(chunks).toString("utf8") };
  }
}
