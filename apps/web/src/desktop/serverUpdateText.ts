// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was die Mac-App zum Server-Update sagt: Stand, Rückfrage, Schritte, Ergebnis (Ablauf in serverUpdate.ts).
import { MAX_SYNC_PROTOCOL } from "@based/sync";

export interface Last { state: "running" | "done" | "failed"; outcome: string; from: string; to: string; at: number; reason: string }
export interface ServerState { layout: "source" | "package" | "missing"; commit: string; date?: number; active: boolean; interrupted: boolean; step: string; boots: string[]; last?: Last }
export interface Offer { commit: string; date: number; protocol: number }
export interface Check {
  ok: boolean; configured?: boolean; target?: string; problem?: string; unchanged?: boolean; packages?: "ok" | "none" | "invalid" | "unreachable";
  relation?: "older" | "current" | "unknown"; app?: "same" | "newer" | "older" | "unknown"; offer?: Offer; server?: ServerState;
  /** Eine Übertragung von diesem Mac läuft noch. */ sending?: boolean;
}

const DATE = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
export const versionText = (commit: string, date?: number): string => (date ? `${DATE.format(date * 1000)} (${commit.slice(0, 7)})` : commit.slice(0, 7) || "unknown version");

export const named = (commit: string, date?: number): string => (date ? `the version from ${versionText(commit, date)}` : `version ${versionText(commit)}`);

const PROBLEMS: Record<string, string> = {
  unreachable: "This Mac couldn’t reach the server over SSH. Check your network and that the server is on.",
  "host-key": "This Mac doesn’t recognize the server’s SSH key. Connect once with ssh in Terminal and check the key.",
  denied: "The server refused this Mac’s SSH key. Check that ssh works in Terminal without a password.",
  "needs-root": "The SSH user on the server needs to be root or use sudo without a password.",
  "config-invalid": "The server update settings on this Mac aren’t valid. Check ~/.config/based/update.env.",
  "package-invalid": "The update couldn’t be verified, so Based didn’t use it.",
  "package-unreachable": "The update couldn’t be downloaded. Check your internet connection.",
  busy: "Another update or restore is already running on the server.",
  changed: "The server or the available update changed in the meantime. Check again.",
  layout: "This server can’t be updated from here.",
  space: "There isn’t enough free space on the server.",
  "not-writable": "The server folder can’t be written to, so nothing changed. Check its permissions on the server.",
  "not-started": "The server couldn’t start the update, so nothing changed. Try again later.",
};
export const problemText = (code: string | undefined): string => PROBLEMS[code ?? ""] ?? "The server couldn’t be checked. Try again later.";

export const STEPS: Record<string, string> = {
  start: "Getting ready", backup: "Saving your data", prepare: "Preparing the new version", build: "Building the new version", restart: "Restarting and checking", clean: "Finishing up",
  wait: "Waiting for the server",
};

/** Der Stand in einem Satz für die Zeile in den Einstellungen; `undefined`: nichts zeigen. */
export function checkText({ check, same }: { check?: Check; same?: boolean }): { text: string; problem?: string } | undefined {
  if (!check?.configured) return undefined;
  if (check.problem || !check.server) return { text: problemText(check.problem), problem: "Can’t check" };
  const { server, offer } = check, now = versionText(server.commit, server.date);
  if (!same) return { text: "The server in this Mac’s update settings isn’t confirmed to be the one Based is connected to, so there is no update here." };
  if (server.layout === "package") return { text: "This server was installed from the release package. Update it on the server with ./upgrade.sh." };
  if (server.layout === "missing") return { text: "There is no Based server in the folder from this Mac’s update settings." };
  const broken = server.interrupted ? { problem: "Interrupted" } : server.last?.outcome === "down" ? { problem: "Needs attention" } : {};
  const older = check.app === "older" ? " Your server is newer than this app. Update Based too." : "";
  if (!offer) return { text: `${now}. ${check.packages === "invalid" ? "The available update couldn’t be verified, so Based won’t use it." : check.packages === "none" ? "There are no server updates to download yet." : "Couldn’t look for updates. Check your internet connection."}`, ...broken };
  if (check.relation === "current") return { text: `${now}. Up to date.${older}`, ...broken };
  if (check.relation !== "older") return { text: `${now}. This version isn’t in the list of published versions. It may be newer or your own build, so Based offers no update.`, ...broken };
  if (offer.protocol > MAX_SYNC_PROTOCOL) return { text: `${now}. The new server version needs a newer Based app. Update Based first.`, ...broken };
  if (server.interrupted) return { text: `The last update was interrupted. Updating again first puts back ${named(server.commit, server.date)}, then installs ${named(offer.commit, offer.date)}.`, ...broken };
  if (server.last?.outcome === "down") return { text: `Neither version started after the last update. Updating again installs ${named(offer.commit, offer.date)}.`, ...broken };
  return { text: `${now}. The version from ${versionText(offer.commit, offer.date)} is available.${older}`, ...broken };
}

/** Hier hilft nur eine neuere App. */
export const needsApp = ({ check, same }: { check?: Check; same?: boolean }): boolean =>
  !!same && !check?.problem && (check?.app === "older" || (check?.offer?.protocol ?? 0) > MAX_SYNC_PROTOCOL);

/** Rückfrage vor dem Start: was läuft, was kommt, was dabei geschieht. */
export function askText(server: ServerState, offer: Offer): string {
  const from = named(server.commit, server.date), to = named(offer.commit, offer.date);
  return [
    server.interrupted ? `The last update was interrupted. Based first puts back ${from}, checks that it runs, and then updates to ${to}.`
      : server.last?.outcome === "down" ? `Neither version started after the last update. Based now installs ${to}. The version from before is ${versionText(server.commit, server.date)}.`
        : `Your server runs ${from}. Based updates it to ${to}.`,
    "Your data is saved on the server first. This takes a few minutes, and the server is briefly away while it restarts. If the new version doesn’t start, the old one comes back.",
    "Keep Based open until the new version is sent. After that you can close it; the update continues on the server.",
  ].join("\n\n");
}

export const NOT_SENT = { title: "Server not updated", text: "The new version wasn’t sent completely, so nothing changed on your server. Start the update again in Settings, Sync & server." };
export const NO_RESULT = { title: "Server update", text: "Based couldn’t find out how the update ended. Open Settings, Sync & server to check the server again." };

/** Was aus dem Update wurde; gefragt wird nur, wenn auf dem Server keines mehr läuft. */
export function resultText(server: ServerState, to: string, date?: number, before = 0): { title: string; text: string } {
  // `before`: das Ergebnis, das schon vor diesem Versuch dort lag.
  const last = server.last?.to === to && server.last.at !== before ? server.last : undefined;
  // Solange der neue Stand nicht geprüft ist, nennt der Server den alten.
  if (server.commit === to) return { title: "Server updated", text: `Your server now runs ${named(to, date)}.` };
  if (server.interrupted) return { title: "Server update interrupted", text: "The update was interrupted. Start it again in Settings, Sync & server: Based first puts the old version back and then updates." };
  if (last?.outcome === "down") return { title: "Server update failed", text: "Your server needs attention. Neither the new nor the old version started. Your data was saved on the server before the update; update.log in the server folder has the details." };
  if (last?.outcome === "returned") return { title: "Server not updated", text: "The new version didn’t start correctly, so your server went back to the version from before. Your data is unchanged." };
  if (last?.state !== "failed") return { title: "Server not updated", text: "The update didn’t start. Your server runs the version from before." };
  const why = last.reason === "space" ? `${PROBLEMS.space} ` : last.reason === "settings" ? "The new version needs a setting that is missing in the server’s .env file. update.log in the server folder names it. " : "";
  return { title: "Server not updated", text: `The update didn’t finish. ${why}Your server kept running the old version.` };
}
