// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// PATH der Login-Shell für den lokalen Server der Mac-App. Eigene Datei ohne weitere Importe: die Beilage
// (apps/desktop/sidecar/entry.ts) startet die Shell damit schon, während der Rest des Servers noch lädt.
import { execFile } from "node:child_process";
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";

const MARK = "__BASED_PATH__";

const runShell = (shell: string) => new Promise<string>((resolve, reject) => {
  const child = execFile(shell, ["-ilc", `printf "${MARK}%s" "$PATH"`], { encoding: "utf8", timeout: 5000, killSignal: "SIGKILL" }, (e, stdout) => (e ? reject(e) : resolve(stdout)));
  // Eine Shell, die beim Start etwas fragt, soll nicht auf eine Antwort warten.
  child.stdin?.end();
});

/**
 * Aus dem Finder gestartete Apps bekommen nur /usr/bin:/bin:…; Coding-Agenten (npx, codex, claude aus Homebrew/nvm)
 * fände der Sidecar sonst nicht. Fehler → `undefined` (dann bleibt der PATH, wie er ist).
 */
export async function loginShellPath(shell: string | undefined, run: (shell: string) => string | Promise<string> = runShell): Promise<string | undefined> {
  if (process.platform === "win32") return undefined;
  try {
    const out = await run(shell && shell.startsWith("/") ? shell : "/bin/zsh");
    const path = out.slice(out.lastIndexOf(MARK) + MARK.length).trim();
    return out.includes(MARK) && path.includes("/") ? path : undefined;
  } catch {
    return undefined;
  }
}

/** Login-PATH vorn, bisherige Einträge dahinter (ohne Doppelte). */
export function mergePath(login: string | undefined, current: string | undefined): string | undefined {
  if (!login) return current;
  const seen = new Set<string>();
  return [...login.split(":"), ...(current ?? "").split(":")].filter((p) => p !== "" && !seen.has(p) && (seen.add(p), true)).join(":");
}

/**
 * PATH vom letzten Start, damit der Server nicht auf die Shell wartet (mit nvm, conda oder oh-my-zsh oft über 1 s).
 * Nur ein Merkzettel neben der Datenbank: fehlt er, ist er für eine andere Shell, unlesbar oder für andere
 * beschreibbar, gilt er nicht, und der Start wartet wie ohne ihn.
 */
export const loginPathFile = (db: string): string | undefined => (db === ":memory:" ? undefined : `${db}.login-path.json`);

export function rememberedLoginPath(file: string | undefined, shell: string | undefined): string | undefined {
  if (!file) return undefined;
  try {
    const info = lstatSync(file);
    if (!info.isFile() || info.size > 65_536 || (process.platform !== "win32" && (info.uid !== process.getuid?.() || (info.mode & 0o022) !== 0))) return undefined;
    const v = JSON.parse(readFileSync(file, "utf8")) as { shell?: unknown; path?: unknown } | null;
    return v?.shell === (shell ?? "") && typeof v.path === "string" && v.path.includes("/") ? v.path : undefined;
  } catch {
    return undefined;
  }
}

export function rememberLoginPath(file: string | undefined, shell: string | undefined, path: string): void {
  if (!file) return;
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify({ shell: shell ?? "", path }), { mode: 0o600 });
    renameSync(tmp, file);
  } catch {
    rmSync(tmp, { force: true }); // der nächste Start wartet dann wieder auf die Shell
  }
}

/**
 * Setzt `env.PATH` für diesen Lauf. Mit gemerktem PATH sofort; die Antwort der Shell gilt, sobald sie da ist, und
 * `changed` läuft, wenn sie anders ausfiel. Ohne ihn wartet der Aufrufer auf die Shell. Schweigt die Shell, bleibt der
 * gemerkte. `settled` erfüllt sich, wenn nichts mehr nachkommt.
 */
export async function useLoginPath(o: { env: NodeJS.ProcessEnv; file: string | undefined; fresh: Promise<string | undefined>; changed: () => void | Promise<void> }): Promise<{ settled: Promise<void> }> {
  const before = o.env.PATH, shell = o.env.SHELL;
  const set = (login: string | undefined) => { const path = mergePath(login, before); if (path !== undefined) o.env.PATH = path; };
  const known = rememberedLoginPath(o.file, shell);
  const answer = async () => {
    const login = await o.fresh.catch(() => undefined);
    if (login === undefined || login === known) return;
    set(login);
    rememberLoginPath(o.file, shell, login);
    if (known !== undefined) await o.changed();
  };
  if (known === undefined) { await answer(); return { settled: Promise.resolve() }; }
  set(known);
  return { settled: answer().catch(() => undefined) };
}
