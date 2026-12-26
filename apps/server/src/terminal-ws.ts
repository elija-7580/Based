// BSD-314: Terminal einer Coding-Sitzung über WebSocket (/coding/terminal/<sitzung>). Die Logik liegt in
// `@based/brain` (`Terminals`); hier nur Upgrade, Anmeldung und Weiterreichen. Browser können beim WebSocket keinen
// Authorization-Header setzen: die erste Nachricht ist {type:"auth", token, cols, rows}, sonst wird nach 5 s
// geschlossen. Das Token steht damit nie in der URL (und nie im Log).
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { createRequire } from "node:module";
import { WebSocketServer, type WebSocket } from "ws";
import { parseTerminalMessage, Terminals, type CodingSessions, type PtyFactory } from "@based/brain";
import { AuthGuard, clientAddress } from "./auth-guard.js";
import type { Logger } from "./log.js";
import { requestURL, tokenEquals } from "./router.js";

export const TERMINAL_PATH = /^\/coding\/terminal\/([^/]+)$/;

/**
 * node-pty mit fertigen Binärdateien (MIT). In der Desktop-App liegt es neben dem gebündelten Server (nicht im
 * Bundle); fehlt es, gibt es kein Terminal, der Server läuft trotzdem.
 */
export function loadPty(): PtyFactory | undefined {
  try {
    const req = createRequire(import.meta.url);
    const pty = req("@homebridge/node-pty-prebuilt-multiarch") as { spawn: PtyFactory };
    return (file, args, o) => pty.spawn(file, args, o);
  } catch {
    return undefined;
  }
}

/** So viel Ausgabe darf für einen Empfänger warten, der nicht mehr liest (Gerät schläft). */
export const TERMINAL_BACKLOG_BYTES = 32 << 20;

export class TerminalSockets {
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
  readonly terminals: Terminals | undefined;

  /** `spawn`: ohne Angabe node-pty, `null` = kein Terminal. */
  constructor(private readonly coding: CodingSessions, private readonly accept: string | ((token: string) => boolean), private readonly log: Logger, spawn?: PtyFactory | null, env: Readonly<Record<string, string | undefined>> = process.env, private readonly guard = new AuthGuard(log)) {
    const pty = spawn === undefined ? loadPty() : spawn ?? undefined;
    this.terminals = pty ? new Terminals({ spawn: pty, baseEnv: env }) : undefined;
    coding.onClosed.add((id) => this.terminals?.close(id));
  }

  /** Upgrade übernehmen, wenn der Pfad passt (sonst `false`). */
  handle = (req: IncomingMessage, socket: Duplex, head: Buffer): boolean => {
    const m = TERMINAL_PATH.exec(requestURL(req)?.pathname ?? "");
    if (!m) return false;
    let id: string;
    try { id = decodeURIComponent(m[1]!); } catch { return false; }
    this.wss.handleUpgrade(req, socket, head, (ws) => this.connect(ws, id, clientAddress(req)));
    return true;
  };

  /** Offene Terminals mit dem Token, das sie geöffnet hat. */
  private readonly open = new Map<WebSocket, string>();

  /** Nach einem Widerruf: Terminals schließen, deren Token nicht mehr gilt. */
  recheck(): number {
    let closed = 0;
    for (const [ws, token] of this.open) {
      if (typeof this.accept === "string" ? tokenEquals(token, this.accept) : this.accept(token)) continue;
      ws.close(4401, "unauthorized");
      closed++;
    }
    return closed;
  }

  private connect(ws: WebSocket, sessionId: string, client: string) {
    const send = (o: unknown) => {
      if (ws.readyState !== ws.OPEN) return;
      // Die Shell läuft weiter; beim nächsten Öffnen kommt ihre letzte Ausgabe aus dem Puffer.
      if (ws.bufferedAmount > TERMINAL_BACKLOG_BYTES) { this.log.warning("terminal reader too slow, connection closed", { session: sessionId }); ws.terminate(); return; }
      ws.send(JSON.stringify(o));
    };
    const fail = (message: string, code = 4000) => { send({ type: "error", message }); ws.close(code, message.slice(0, 100)); };
    // Wie bei /collab: `ws` schließt die Verbindung bei einem Fehler selbst.
    ws.on("error", () => this.log.debug("terminal connection failed"));
    let link: ReturnType<Terminals["attach"]> | undefined;
    const timer = setTimeout(() => { if (!link) fail("authentication timeout", 4001); }, 5000);
    ws.on("message", (data: Buffer, isBinary: boolean) => {
      if (isBinary) return;
      const text = data.toString("utf8");
      if (!link) {
        let auth: { type?: unknown; token?: unknown; cols?: unknown; rows?: unknown } | undefined;
        try { auth = JSON.parse(text) as typeof auth; } catch { auth = undefined; }
        const token = auth?.type === "auth" && typeof auth.token === "string" ? auth.token : undefined;
        if (!auth || token === undefined) return fail("unauthorized", 4401);
        const accepted = this.guard.check(client, token, "/coding/terminal/:id", () => (typeof this.accept === "string" ? tokenEquals(token, this.accept) : this.accept(token)) || undefined, () => ({ kind: "owner terminal" }));
        if (!accepted.ok) return accepted.retryAfter === undefined ? fail("unauthorized", 4401) : fail("too many failed attempts; try again later", 4429);
        clearTimeout(timer);
        if (!this.terminals) return fail("The terminal is not available on this server (node-pty missing).", 4501);
        const view = this.coding.get(sessionId);
        if (!view) return fail("session not found", 4404);
        if (view.state === "closed" || view.state === "failed") return fail(`session is ${view.state}`, 4409);
        // Mac-Test 12.12.2026: node-pty wirft synchron (z. B. „posix_spawnp failed“, falsche Shell). Ungefangen riss
        // das den ganzen Server mit; jetzt endet nur dieses Terminal, mit dem Grund.
        try {
          link = this.terminals.attach(sessionId, view.cwd, { send }, { cols: auth.cols as number, rows: auth.rows as number });
        } catch (e) {
          this.log.warning("terminal failed to start", { session: sessionId, error: e instanceof Error ? e.message : String(e) });
          return fail(`Could not start the shell: ${e instanceof Error ? e.message : String(e)}`, 4500);
        }
        this.open.set(ws, token);
        this.log.info("terminal attached", { session: sessionId });
        return;
      }
      const msg = parseTerminalMessage(text);
      if (msg) link.input(msg);
    });
    ws.on("close", () => { clearTimeout(timer); this.open.delete(ws); link?.detach(); });
  }

  close() {
    this.terminals?.closeAll();
    for (const c of this.wss.clients) c.terminate();
  }
}
