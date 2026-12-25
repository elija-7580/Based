// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Buchungslinks für den Chat und die Agenten der App (Elija, 24.12.2026: der Agent soll „Scheduling Links ausschicken“
// können). Der Based-Server des Workspace führt die Werkzeuge aus; die App fragt nur, ob er es kann.
import type { ToolHost } from "@based/brain";
import { httpBookingTools } from "@based/brain/calendar";
import { serverAccess } from "../mail/store.js";
import { isGuest } from "../shell/guest.js";

type Server = { url: string; token: string };
let state: { server: Server; at: number; configured?: boolean } | undefined;
let loading: Promise<void> | undefined;

/** Nachsehen, ob der Server Buchungslinks als Werkzeuge kann (höchstens einmal je Minute und Server). Wirft nie. */
export function loadBookingTools(): Promise<void> {
  return (loading ??= (async () => {
    const server = isGuest() ? undefined : await serverAccess().catch(() => undefined);
    if (!server) { state = undefined; return; }
    const known = state?.server.url === server.url && state.server.token === server.token ? state : undefined;
    if (known && Date.now() - known.at < 60_000) return;
    // Beim selben Server gilt der letzte Stand, bis die Antwort da ist. Der eines anderen Servers nie.
    const next: NonNullable<typeof state> = state = { ...known, server, at: Date.now() };
    try {
      const res = await fetch(server.url.replace(/\/+$/, "") + "/calendar/v1/booking-links", { headers: { Authorization: `Bearer ${server.token}` }, signal: AbortSignal.timeout(10_000) });
      const data = res.ok ? (await res.json()) as { configured?: boolean; tools?: boolean } : {};
      if (data.tools === true) next.configured = data.configured === true;
      else delete next.configured;
    } catch {
      next.at = 0; // Server gerade nicht da: beim nächsten Mal neu fragen.
    }
  })().finally(() => { loading = undefined; }));
}

/** `booking_link_*`, sobald `loadBookingTools` einen passenden Server gefunden hat. */
export function bookingTools(): ToolHost | undefined {
  return state?.configured === undefined ? undefined : httpBookingTools(state.server, { configured: state.configured });
}
