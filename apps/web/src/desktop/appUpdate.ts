// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Suche nach Updates der Mac-App (aus desktop.ts, 02.01.2027: lädt erst, wenn gesucht wird), danach die des eigenen
// Servers (serverUpdate.ts).
import { type AppIdentity, appIdentity, DESKTOP_PREVIEW } from "../desktop.js";
import { CHANNEL, productName } from "../shell/beta.js";
import { askUser, showMessage } from "../shell/prompts.js";
import { checkReleasesFallback, fallbackText, isMissingUpdateManifest, releaseLine } from "../shell/updateFallback.js";

/** Längste Zeile der Notizen im Update-Dialog; längere enden mit „…“. */
export const UPDATE_NOTE_CHARS = 110;
/** Höchstens so viele Zeilen Notizen im Update-Dialog. */
export const UPDATE_NOTE_LINES = 8;

/**
 * BSD-168: Text des Update-Dialogs mit den Notizen aus latest.json. Elija 17.11.: kurz halten – höchstens 8 Zeilen,
 * jede höchstens 110 Zeichen (die Notizen kommen vom Server; der Dialog muss auch mit langen bedienbar bleiben).
 */
export function updatePrompt(version: string, current: string, notes?: string, name = productName()): string {
  const lines = (notes ?? "").split("\n").map((l) => l.trim()).filter(Boolean)
    .map((l) => (l.length > UPDATE_NOTE_CHARS ? `${l.slice(0, UPDATE_NOTE_CHARS - 1).trimEnd()}…` : l));
  const shown = lines.slice(0, UPDATE_NOTE_LINES);
  const more = lines.length > shown.length ? `\n… and ${lines.length - shown.length} more` : "";
  const body = shown.length ? `\n\nWhat’s new:\n${shown.join("\n")}${more}` : "";
  return `${name} ${version} is available (you have ${current}).${body}\n\nInstall it and restart now?`;
}

/** Antwort auf „Check for updates…“, wenn nichts Neueres da ist – immer mit der Version, die läuft. */
export function upToDateText(app: AppIdentity): string {
  return `You’re on the newest version: ${app.name} ${app.version}.`;
}

/** Die stille Suche fragt nicht noch einmal nach einer Version, die in dieser Sitzung mit „Later“ abgelehnt wurde. */
export function shouldOfferUpdate(version: string, declined: ReadonlySet<string>, interactive: boolean): boolean {
  return interactive || !declined.has(version);
}

const declinedUpdates = new Set<string>();
let checking = false;

/** Fragt die next-Releases nach einer neueren Version; bei Ja: laden, installieren, neu starten. */
export async function checkForUpdates(opts: { interactive: boolean }) {
  if (DESKTOP_PREVIEW) {
    if (opts.interactive) await showMessage("Install a new preview build to update this app. Your other Based installations have their own updates.", { title: "Based Preview" });
    return;
  }
  if (checking) return;
  checking = true;
  let accepted = false;
  // Danach der eigene Server; `true`: er hat sich gemeldet, ein Satz: gehört mit in die Antwort.
  const server = () => import("./serverUpdate.js").then((m) => m.offerServerUpdate(opts.interactive)).catch((): boolean | string => false);
  const withNote = (text: string, note: boolean | string) => (typeof note === "string" ? `${text}\n\n${note}` : text);
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = await check();
    if (!update) {
      const note = await server();
      if (note !== true && opts.interactive) await showMessage(withNote(upToDateText(await appIdentity()), note), { title: "No update available" });
      return;
    }
    if (!shouldOfferUpdate(update.version, declinedUpdates, opts.interactive)) { await server(); return; }
    const yes = await askUser(updatePrompt(update.version, update.currentVersion, update.body, (await appIdentity()).name), {
      title: "Update available",
      okLabel: "Install and Restart",
      cancelLabel: "Later",
    });
    if (!yes) { declinedUpdates.add(update.version); await server(); return; }
    // BSD-456: vor dem Installieren den ganzen Workspace sichern (auch ohne lokalen Server); scheitert das, kein Update.
    accepted = true;
    const { backupBeforeUpdate, readyToRestart, updateNotice } = await import("./preUpdate.js");
    // Der Neustart fragt nichts mehr: Entwürfe, Aufnahme und Ungespeichertes zuerst, dann enthält sie auch die Sicherung.
    const ready = await readyToRestart();
    if (ready !== true) { if (ready) await showMessage(ready, { title: "Update not installed" }); return; }
    const { preUpdateFailureText } = await import("@based/core");
    const { diagnosticsLog } = await import("../shell/diagnostics.js");
    const saved = await backupBeforeUpdate(update.currentVersion, update.version);
    if (!saved.ok) {
      diagnosticsLog.add("error", `pre-update backup failed: ${saved.message}`);
      await showMessage(preUpdateFailureText(saved.message), { title: "Update not installed" });
      return;
    }
    diagnosticsLog.add("info", `pre-update backup: ${saved.name} (${saved.records} records, ${saved.bytes} bytes)`);
    updateNotice(["Installing the update. Based restarts by itself.", saved.gap].filter(Boolean).join(" "));
    await update.downloadAndInstall();
    // Das Laden dauert, und inzwischen lässt sich weiterarbeiten.
    const still = await readyToRestart();
    if (still !== true) { await showMessage(`${still ? `${still} ` : ""}The update is installed and starts the next time you open the app.`, { title: "Update installed" }); return; }
    // Neustart nach dem Update ist ein gewolltes Ende – sonst meldete der nächste Start „didn't close normally“.
    const { markSessionEnd } = await import("../shell/diagnostics.js");
    markSessionEnd();
    // Ab hier ist das Update installiert: scheitert nur der Neustart, ist das kein gescheitertes Update.
    try {
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    } catch (e) {
      diagnosticsLog.add("error", `restart after the update failed: ${e instanceof Error ? e.message : String(e)}`);
      await showMessage("The update is installed, but Based could not restart by itself. Quit Based and open it again to use the new version.", { title: "Update installed" });
    }
  } catch (e) {
    // Ohne Netz oder ohne signiertes Release still bleiben; nur auf ausdrückliche Nachfrage melden.
    // Wer „Install and Restart“ gedrückt hat, erfährt es auch bei der stillen Suche.
    // Bei der Suche von Hand steht beides da: was mit dem Server ist und warum die App-Suche scheiterte.
    const note = accepted ? false : await server();
    if (!accepted && !opts.interactive) return;
    const message = e instanceof Error ? e.message : String(e);
    if (accepted) {
      await showMessage(`The update could not be installed: ${message}`, { title: "Update failed" });
      return;
    }
    if (isMissingUpdateManifest(message)) {
      // Die öffentliche Liste kann für private Builds weder eine neue noch die aktuelle Version bestätigen.
      const app = await appIdentity();
      const line = releaseLine(CHANNEL);
      const found = line.downloadPage === null
        ? { kind: "unknown" } as const
        : await checkReleasesFallback(app.version, fetch, line.tagPrefix);
      const text = found.kind === "current" ? upToDateText(app) : fallbackText(app, found, line);
      await showMessage(withNote(text, note), { title: found.kind === "newer" ? "Update available" : "Updates" });
      return;
    }
    const app = await appIdentity().catch(() => undefined);
    await showMessage(withNote(`Could not check for updates${app ? ` (you have ${app.name} ${app.version})` : ""}: ${message}`, note), { title: "Update failed" });
  } finally {
    checking = false;
  }
}
