// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Google-Anmeldung am Based-Server, ein Weg für alle, die sie auslösen (Gmail-Formular, „Google Calendar“ im
// Marktplatz, „Sign in again“ an einer Zeile): Fenster öffnen, beim Server beginnen, auf die Rückkehr warten, beim
// Server abschließen. Tokens und Client-Secret sieht dieses Gerät dabei nie; es reicht nur den Code weiter.
import type { MailAccount } from "@based/brain/mail";
import { waitAtServer } from "../connections/oauth.js";
import { isTauri } from "../desktop.js";
import { signInSheet } from "../mobile/signInSheet.js";
import { gmailRequest, type GoogleMailServer } from "./gmail.js";

const CLOSED_GRACE_MS = 4000;

/** Adresse, an die Google zurückkehrt: immer der Based-Server (er tauscht den Code ein). */
export const googleRedirect = (server: GoogleMailServer) => server.url.replace(/\/+$/, "") + "/oauth/callback";

/**
 * `start` ist der Körper von POST /mail/v1/gmail/start (ohne `redirect`). Liefert das Konto, oder nichts, wenn
 * `signal` abgebrochen wurde. Im Browser muss der Aufruf aus einem Klick kommen (das Fenster öffnet sich zuerst).
 */
export async function googleServerSignIn(server: GoogleMailServer, start: object, signal: AbortSignal): Promise<MailAccount | undefined> {
  let popup: Window | null = null;
  // In der iPhone-App gibt es kein zweites Fenster: Dort öffnet die Hülle das Anmeldeblatt von iOS.
  const sheet = signInSheet();
  const close = () => { try { popup?.close(); } catch { /* Already closed. */ } sheet?.close(); };
  signal.addEventListener("abort", close, { once: true });
  try {
    if (!sheet && !isTauri()) {
      popup = window.open("about:blank", "_blank", "popup,width=520,height=720");
      if (!popup) throw new Error("Allow the Google sign-in window and try again.");
      popup.opener = null;
    }
    const grant = await gmailRequest<{ url: string; state: string }>(server, "start", { redirect: googleRedirect(server), ...start }, signal);
    if (signal.aborted) return undefined;
    if (new URL(grant.url).origin !== "https://accounts.google.com") throw new Error("Invalid Google sign-in address.");
    if (popup) popup.location.replace(grant.url);
    else if (sheet) sheet.open(grant.url);
    else await (await import("@tauri-apps/plugin-opener")).openUrl(grant.url);
    // Wer das Fenster schließt, wartet nicht zehn Minuten: kurz danach endet der Versuch (der Server kann den Code
    // im selben Moment schon haben, deshalb die Frist).
    const wait = new AbortController();
    const stop = () => wait.abort();
    signal.addEventListener("abort", stop, { once: true });
    const watch = popup || sheet ? window.setInterval(() => {
      if (!(sheet ?? popup)?.closed) return;
      window.clearInterval(watch);
      window.setTimeout(stop, sheet?.failed ? 0 : CLOSED_GRACE_MS);
    }, 500) : undefined;
    let code: string;
    try {
      code = await waitAtServer(server, grant.state, wait.signal);
    } catch (e) {
      if (wait.signal.aborted && !signal.aborted) throw new Error(sheet?.failed ? "The Google sign-in window couldn’t open. Try again." : "The Google sign-in window was closed before it finished. Try again.");
      throw e;
    } finally {
      window.clearInterval(watch);
      signal.removeEventListener("abort", stop);
    }
    if (signal.aborted) return undefined;
    const result = await gmailRequest<{ account: MailAccount }>(server, "finish", { state: grant.state, code }, signal);
    return signal.aborted ? undefined : result.account;
  } finally {
    close();
  }
}
