// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// PATH der Login-Shell für den lokalen Server der Mac-App. Eigene Datei ohne weitere Importe: die Beilage
// (apps/desktop/sidecar/entry.ts) startet die Shell damit schon, während der Rest des Servers noch lädt.
import { execFile } from "node:child_process";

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
