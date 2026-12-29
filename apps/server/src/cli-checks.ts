// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abfragen der Abo-CLIs (`--version`, `codex login status`), die jeder Lauf, jeder neue Chat und jeder Blick auf die
// Anbieter braucht. Gleichzeitige Aufrufer teilen sich einen Prozess; ein Ergebnis gilt, solange sich die Dateien
// dahinter nicht ändern: bei der Version das Programm, bei der Anmeldung die Datei, die Codex beim An- und Abmelden
// schreibt bzw. löscht (Based liest sie nicht, nur ihre Kennung auf der Platte). Gemerkt wird nur „mit ChatGPT
// angemeldet“; „abgemeldet“ und „unklar“ werden immer neu gefragt.
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { CodexLogin } from "@based/brain";
import { codexLoginState, toolVersion } from "@based/brain/acp-node";
import type { CodingHost } from "./plan-backend.js";

/** Obergrenze, falls sich etwas ändert, das die Dateien nicht zeigen (Starter wie Volta, Schlüsselbund). */
const KEEP_MS = 5 * 60_000;
/** Ohne Antwort auf `--version` nicht jedes Mal neu warten; die Version steht nur im Text. */
const VERSION_RETRY_MS = 60_000;
const VERSION_WAIT_MS = 2000;
/** So lange gilt eine CLI, die gerade nicht geantwortet hat, für Übersichten als „unklar“, ohne wieder zu warten. */
const STUCK_MS = 60_000;

/** Kennung einer Datei (Verweise aufgelöst), `undefined` = gibt es nicht. */
async function mark(path: string): Promise<string | undefined> {
  const s = await stat(path, { bigint: true }).catch(() => undefined);
  return s && `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
}

export class CliChecks {
  private static readonly all = new WeakMap<CodingHost, CliChecks>();
  /** Eine Merkstelle je Rechner: Läufe, Routen und Übersicht fragen gemeinsam. */
  static of(host: CodingHost): CliChecks {
    let c = this.all.get(host);
    if (!c) this.all.set(host, c = new CliChecks(host));
    return c;
  }

  private readonly versions = new Map<string, { mark: string | undefined; until: number; value: Promise<string | undefined> }>();
  private revision = 0;
  private login: { mark: string; until: number } | undefined;
  private asking: { mark: string; value: Promise<CodexLogin> } | undefined;
  private stuck: { mark: string; until: number } | undefined;

  /** Wartezeit auf `codex login status` (Tests kürzen sie). */
  askMs = 8000;

  private constructor(private readonly host: CodingHost) {}

  /** Nach An- oder Abmelden über Based: nichts Gemerktes und keine laufende Abfrage weiterverwenden. */
  forget(): void {
    this.revision++;
    this.login = this.asking = this.stuck = undefined;
  }

  /** Wartet höchstens zwei Sekunden: eine Übersicht oder ein Lauf hängt nicht an der Versionsnummer. */
  async version(path: string): Promise<string | undefined> {
    const now = Date.now(), m = await mark(path);
    let v = this.versions.get(path);
    if (!v || v.mark !== m || now >= v.until) {
      const next = { mark: m, until: now + KEEP_MS, value: toolVersion(path, this.host.env) };
      void next.value.then((x) => { if (x === undefined) next.until = Date.now() + VERSION_RETRY_MS; });
      this.versions.set(path, v = next);
    }
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), VERSION_WAIT_MS); });
    return Promise.race([v.value, late]).finally(() => clearTimeout(timer));
  }

  /** Dateien, an denen Codex eine Anmeldung ändert. `file`: es gibt eine Anmeldedatei (sonst z. B. Schlüsselbund). */
  private async loginMark(path: string): Promise<{ key: string; file: boolean }> {
    const env = this.host.env, dir = env.CODEX_HOME || join(env.HOME || this.host.home, ".codex");
    const [bin, auth, config] = await Promise.all([mark(path), mark(join(dir, "auth.json")), mark(join(dir, "config.toml"))]);
    return { key: [path, bin, auth, config].join("|"), file: auth !== undefined };
  }

  /** Auch wenn die Version erst nach dem Login vorliegt, muss die Anmeldung noch aktuell sein. */
  async codexStatus(path: string, overview: boolean): Promise<[string | undefined, CodexLogin]> {
    const revision = this.revision;
    const initial = this.loginMark(path);
    let versionReady = false;
    const pending = this.version(path).then(value => { versionReady = true; return value; });
    const login = await this.codex(path, overview, initial);
    // Nur bei einer langsameren Versionsabfrage das Zeitfenster nach dem Login erneut prüfen.
    const recheck = login === "chatgpt" && !versionReady;
    const version = await pending;
    if (recheck && (await initial).key !== (await this.loginMark(path)).key) return [version, "unknown"];
    return [version, revision === this.revision ? login : "unknown"];
  }

  /**
   * Anmeldung von Codex. `overview`: hat die CLI eben erst nicht geantwortet, sofort „unklar“ sagen und im Hintergrund
   * weiterfragen; ein Lauf wartet dagegen immer auf die Antwort.
   */
  async codex(path: string, overview = false, initial = this.loginMark(path)): Promise<CodexLogin> {
    const revision = this.revision;
    const { key, file } = await initial;
    if (revision !== this.revision) return "unknown";
    if (this.login?.mark === key && Date.now() < this.login.until) return "chatgpt";
    if (this.asking?.mark !== key) {
      const from = Date.now();
      const value = codexLoginState(path, this.host.env, this.askMs).then(async (state): Promise<CodexLogin> => {
        // Auch die wartenden Aufrufer dürfen keine inzwischen überholte Antwort erhalten.
        const current = await this.loginMark(path);
        if (this.asking?.value !== value) return "unknown";
        this.asking = undefined;
        if (current.key !== key) return "unknown";
        this.login = state === "chatgpt" && file ? { mark: key, until: from + KEEP_MS } : undefined;
        this.stuck = state === "unknown" ? { mark: key, until: Date.now() + STUCK_MS } : undefined;
        return state;
      });
      this.asking = { mark: key, value };
    }
    if (overview && this.stuck?.mark === key && Date.now() < this.stuck.until) return "unknown";
    return this.asking!.value;
  }

  /** Woran eine schon gestartete CLI erkennt, dass sich ihre Anmeldung geändert hat; `undefined` = nicht erkennbar. */
  async loginKey(agentId: string): Promise<string | undefined> {
    if (agentId === "codex") {
      const { key, file } = await this.loginMark("codex");
      return file ? key : undefined;
    }
    // Claude Code liest die Anmeldung erst mit der Sitzung; die Datei zählt trotzdem mit, wo es sie gibt.
    if (agentId === "claude") return (await mark(join(this.host.env.CLAUDE_CONFIG_DIR || join(this.host.home, ".claude"), ".credentials.json"))) ?? "keychain";
    return undefined;
  }
}
