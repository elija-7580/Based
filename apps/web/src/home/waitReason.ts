// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme 22. 12. 2026: Ein eingereihter Lauf sagte nur „Queued“ oder „Tries again 12:30“. War der Server nicht
// erreichbar, dort kein Modell bereit oder der letzte Versuch gescheitert, erfuhr man es nicht und wartete ins Leere.
// Hier steht der eine Satz dazu, für die Vorschau unter Agents, die Lauf-Seite und Home.
import { BUDGET_BUSY, HOST_NAMES, isHostID, resultLine, retryText, retryWaits, type RunData } from "@based/brain";

/** Was die App vom verbundenen Server weiß (chat/serverRuntime.ts). */
export interface ServerSeen {
  /** Ein Server ist unter „Sync & server“ eingetragen. */
  configured: boolean;
  /** Er hat seit dem Start schon einmal geantwortet oder nicht geantwortet. */
  checked: boolean;
  reachable: boolean;
  executes: boolean;
  ready: boolean;
}

/** Warum ein eingereihter Lauf noch nicht läuft; `undefined`, wenn es nichts zu sagen gibt. */
export function waitReason(d: Pick<RunData, "status" | "paused" | "placement" | "deviceID" | "retryAt" | "result" | "dependsOn" | "external" | "externalAgent" | "coding">, nowMs: number, o: { server?: ServerSeen | undefined; running?: number; /** Hat dieses Gerät ein Modell dafür (tasks/runtime.ts)? */ here?: boolean } = {}): string | undefined {
  const last = resultLine(d.result);
  // Ein Agent von außen fragt in seinem eigenen Programm; hier steht, worauf er wartet und wo man antwortet.
  if (d.external && d.status === "needsYou") {
    const who = d.externalAgent?.trim() || "The agent";
    return `${last ? `${who} asks: ${last}${/[.!?…]$/.test(last) ? "" : "."}` : `${who} waits for you.`} ${d.coding ? isHostID(d.coding.host) ? `Answer in ${HOST_NAMES[d.coding.host]}.` : "Answer in its coding session on the task." : "Answer in the program where it runs."}`;
  }
  if (d.status !== "queued") return undefined;
  if (d.paused) return "Paused. Resume this step when you’re ready.";
  if (retryWaits(d as RunData, nowMs)) return `${retryText(d as RunData)} on its own.${last ? ` Last attempt: ${last}` : ""}`;
  if (d.result?.startsWith("Waiting for subscription capacity.")) {
    const reason = resultLine(d.result, 256);
    return d.deviceID ? `Assigned to ${d.deviceID}. ${reason}` : reason;
  }
  if (last === BUDGET_BUSY) return last;
  if (d.placement) {
    if (!d.deviceID) return d.placement.reason;
    return "Assigned to " + d.deviceID + ". " + (d.placement.waiting ?? "Waiting for this device to start. At assignment: " + d.placement.reason);
  }
  if (d.deviceID) return "Waiting for " + d.deviceID + ". Only this device can run this step.";
  if (d.dependsOn?.length) return undefined;
  const s = o.server;
  if (s?.configured && s.checked && !s.reachable) return "Your server is not reachable right now. This starts as soon as it answers again.";
  if (s?.configured && s.reachable && s.executes && !s.ready) return "No model is ready on your server. Sign in to a plan or add a key under Connections, then this starts.";
  if (o.here === false && !s?.executes && (!s?.configured || s.checked)) return "This device has no model for this. Add one in Settings → Models, or open Based on a device that has one.";
  // Was der Server selbst an den wartenden Lauf geschrieben hat (z. B. „wartet auf eine Anmeldung“).
  if (last) return last;
  if ((o.running ?? 0) >= 2) return "Starts when a running task finishes.";
  return undefined;
}
