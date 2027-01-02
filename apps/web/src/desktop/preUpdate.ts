// BSD-456: Sicherung vor jedem App-Update (auch ohne lokalen Server). Logik in @based/core (`writePreUpdateBackup`);
// hier nur der Dateizugriff der Hülle: ~/Library/Application Support/<bundle-id>/pre-update (BaseDirectory.AppData –
// je App getrennt, Based Beta und Based Next kommen sich nicht in die Quere). Rechte: capabilities/default.json
// ($APPDATA/pre-update). Geschrieben wird atomar (.tmp, dann umbenennen).
import { PRE_UPDATE_DIR, type BackupTarget, type PreUpdateResult, writePreUpdateBackup } from "@based/core";
import type { ExportFile } from "../worker/interop.js";
import { nextMessage } from "../worker/nextMessage.js";

/** Archiv des ganzen Workspaces (main.tsx setzt es: Store-Tab → „Export → Based archive“). */
type Copy = Pick<ExportFile, "data" | "name" | "missingAttachments">;
let archiveSource: (() => Promise<Copy>) | undefined;
export function setPreUpdateArchive(source: (() => Promise<Copy>) | undefined): void {
  archiveSource = source;
}

/** Darf die App jetzt neu starten? main.tsx fragt offene Entwürfe und wartet auf das Speichern; ein Satz nennt, was dagegen spricht. */
let restartCheck: (() => Promise<string | true>) | undefined;
export function setRestartCheck(check: (() => Promise<string | true>) | undefined): void {
  restartCheck = check;
}
/** Hinweis in der App, solange das Update lädt (main.tsx: `client.showNotice`). */
let tell: ((message: string) => void) | undefined;
export function setUpdateNotice(show: ((message: string) => void) | undefined): void {
  tell = show;
}
/** Nach einem Server-Update gleich wieder abgleichen, statt auf den nächsten Versuch zu warten (main.tsx: `client.syncNow`). */
let sync: (() => Promise<boolean>) | undefined;
export function setSyncAgain(now: (() => Promise<boolean>) | undefined): void {
  sync = now;
}
/** `true`: abgeglichen (oder es gibt nichts abzugleichen). */
export const syncAgain = async (): Promise<boolean> => (await sync?.()) ?? true;
export const updateNotice = (message: string) => tell?.(message);
/** Überträgt der Sidecar gerade einen neuen Stand an den Server (serverUpdate.ts)? Der Merker allein sagt das nicht. */
let serverSending = false;
export function setServerSending(sending: boolean): void {
  serverSending = sending;
}
export const readyToRestart = async (): Promise<string | true> => {
  // Mit der App endete auch die Übertragung an den Server.
  if (serverSending) return "A new version is being sent to your server. Try again when it’s sent.";
  return (await restartCheck?.()) ?? true;
};

/** Dateizugriff im pre-update-Ordner der App (Tauri fs). */
export async function tauriPreUpdateTarget(): Promise<BackupTarget> {
  const fs = await import("@tauri-apps/plugin-fs");
  const { BaseDirectory } = await import("@tauri-apps/api/path");
  const baseDir = BaseDirectory.AppData;
  const at = (p: string) => (p ? `${PRE_UPDATE_DIR}/${p}` : PRE_UPDATE_DIR);
  return {
    async list() {
      if (!(await fs.exists(PRE_UPDATE_DIR, { baseDir }))) return [];
      return (await fs.readDir(PRE_UPDATE_DIR, { baseDir })).filter((e) => e.isFile).map((e) => e.name);
    },
    exists: (p) => fs.exists(at(p), { baseDir }),
    async write(p, data) {
      await fs.mkdir(PRE_UPDATE_DIR, { baseDir, recursive: true });
      const tmp = `${at(p)}.tmp`;
      await fs.writeFile(tmp, data, { baseDir });
      await fs.rename(tmp, at(p), { oldPathBaseDir: baseDir, newPathBaseDir: baseDir });
    },
    read: (p) => fs.readFile(at(p), { baseDir }),
    remove: (p) => fs.remove(at(p), { baseDir }),
  };
}

/** Was der Sicherung fehlt, in einem Satz; `undefined`: Seiten und Dateien sind drin (Astra E18-031). */
export function copyGap(copy: Copy): string | undefined {
  if (copy.name.endsWith(".jsonl")) return "The copy made before this update has all your pages. Your files aren’t in it, they stay in the app.";
  const n = copy.missingAttachments ?? 0;
  return n ? `The copy made before this update has all your pages. ${n === 1 ? "1 file isn’t" : `${n} files aren’t`} in it, because ${n === 1 ? "it isn’t" : "they aren’t"} on this device.` : undefined;
}

/** Vor dem Installieren: Sicherung schreiben. Ohne Archivquelle (z. B. Gast-Tab) gilt das als Fehler. */
export async function backupBeforeUpdate(from: string, to: string, target?: BackupTarget): Promise<PreUpdateResult & { gap?: string }> {
  const source = archiveSource;
  if (!source) return { ok: false, message: "The workspace isn't open in this window" };
  try {
    let gap: string | undefined;
    const archive = async () => { const copy = await source(); gap = copyGap(copy); return copy.data; };
    const saved = await writePreUpdateBackup(target ?? (await tauriPreUpdateTarget()), { archive, from, to, steps: { pause: nextMessage } });
    return gap ? { ...saved, gap } : saved;
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
