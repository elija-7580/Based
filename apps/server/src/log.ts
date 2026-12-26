// Strukturierte Logs (JSONL auf stderr, journald/docker logs nehmen sie auf). Grundsatz: keine Nutzerinhalte –
// nur Methode, Pfad ohne Query, Status, Dauer, Zähler. Titel, Texte, Tokens und Bodies kommen nie ins Log.

import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";

export type LogLevel = "debug" | "info" | "warning" | "error";
const ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warning: 2, error: 3 };

const HEAD = { t: 1, level: 1, category: 1 };

export type LogFields = Record<string, string | number | boolean | undefined>;

export interface Logger {
  log(level: LogLevel, message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warning(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
  debug(message: string, fields?: LogFields): void;
}

export function createLogger(opts: { minimum?: LogLevel; write?: (line: string) => void; category?: string } = {}): Logger {
  const minimum = opts.minimum ?? "info";
  const write = opts.write ?? ((line: string) => void process.stderr.write(line + "\n"));
  const category = opts.category ?? "server";
  const log = (level: LogLevel, message: string, fields: LogFields = {}) => {
    if (ORDER[level] < ORDER[minimum]) return;
    const entry: Record<string, unknown> = { t: new Date().toISOString(), level, category, message };
    // Ein Feld, das wie einer der vier Köpfe heißt, ersetzte ihn sonst: aus `message` wird `detail`, aus `t` `field_t`.
    for (const [k, v] of Object.entries(fields)) if (v !== undefined) entry[k === "message" ? "detail" : Object.hasOwn(HEAD, k) ? `field_${k}` : k] = v;
    write(JSON.stringify(entry));
  };
  return {
    log,
    info: (m, f) => log("info", m, f),
    warning: (m, f) => log("warning", m, f),
    error: (m, f) => log("error", m, f),
    debug: (m, f) => log("debug", m, f),
  };
}

/**
 * Protokoll zusätzlich in eine Datei (`BASED_LOG_DIR`): das Log des Containers verschwindet mit jedem Update, weil der
 * Container neu entsteht. `based.log` wird ab `maxBytes` zu `based.log.1` … und das älteste gelöscht. Kann die Datei
 * nicht geschrieben werden (Platte voll), geht das Log nur an stderr weiter, der Server bleibt davon unberührt; `failed`
 * hört es einmal je Ausfall, und die nächste Zeile, die gelingt, nennt die Zahl der fehlenden.
 */
export function fileLog(dir: string, opts: { maxBytes?: number; files?: number; failed?: (error: string) => void } = {}): (line: string) => void {
  const maxBytes = opts.maxBytes ?? 5 * 1024 * 1024, files = opts.files ?? 4;
  const file = join(dir, "based.log");
  let size: number | undefined, lost = 0;
  return (line) => {
    try {
      if (size === undefined) {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        size = statSync(file, { throwIfNoEntry: false })?.size ?? 0;
        // Eine halbe Zeile am Ende (Absturz, volle Platte) bleibt für sich, sonst verdirbt sie die nächste.
        if (size > 0 && !endsWithNewline(file, size)) { appendFileSync(file, "\n"); size += 1; }
      }
      const gap = lost ? JSON.stringify({ t: new Date().toISOString(), level: "warning", category: "server", message: "log file was not writable", lines: lost }) + "\n" : "";
      const data = gap + line + "\n", bytes = Buffer.byteLength(data);
      if (size > 0 && size + bytes > maxBytes) {
        for (let i = files - 1; i > 0; i--) {
          const from = i === 1 ? file : `${file}.${i - 1}`;
          if (existsSync(from)) renameSync(from, `${file}.${i}`);
        }
        size = 0;
      }
      appendFileSync(file, data, { mode: 0o600 });
      size += bytes;
      lost = 0;
    } catch (e) {
      size = undefined;
      if (lost++ === 0) opts.failed?.((e as NodeJS.ErrnoException).code ?? "unknown");
    }
  };
}

function endsWithNewline(file: string, size: number): boolean {
  const fd = openSync(file, "r"), last = Buffer.alloc(1);
  try { return readSync(fd, last, 0, 1, size - 1) === 0 || last[0] === 10; } finally { closeSync(fd); }
}

/** Logger, der nichts schreibt (Tests). */
export const silentLogger: Logger = createLogger({ write: () => {} });

export function parseLogLevel(s: string | undefined): LogLevel | undefined {
  return s === "debug" || s === "info" || s === "warning" || s === "error" ? s : undefined;
}
