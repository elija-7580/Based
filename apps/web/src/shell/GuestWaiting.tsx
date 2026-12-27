// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Teilen-Link, dessen Server noch nicht geantwortet hat: sagen, dass er nicht zu erreichen ist, und von selbst weiter
// versuchen. Vorher startete der Gast-Tab ohne Seite und behauptete, der Link zeige nichts.
import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { fetchGuestMe, type GuestConfig, type GuestMe } from "./guest.js";

export function GuestWaiting({ away, busy, onRetry }: { away: boolean; busy: boolean; onRetry: () => void }) {
  return (
    <Center minHeight="100dvh" padding={6} data-testid="guest-waiting">
      {away
        ? <EmptyState headingLevel={1} title="Can’t reach the server" description="The shared page opens here as soon as the server answers."
          actions={<Button variant="secondary" label="Try again" isLoading={busy} onClick={onRetry} />} />
        : <EmptyState headingLevel={1} title="Opening…" description="Waiting for the server." />}
    </Center>
  );
}

export interface GuestWaitingView { away: boolean; busy: boolean; retry: () => void }

/** Fragt, bis der Server antwortet. `show` zeichnet, was währenddessen dasteht; antwortet er gleich, kommt es nicht dazu. */
export async function reachGuestServer(config: GuestConfig, show: (view: GuestWaitingView) => void, o: { fetcher?: typeof fetch; events?: Pick<EventTarget, "addEventListener" | "removeEventListener">; openingMs?: number; againMs?: number } = {}): Promise<GuestMe | "revoked"> {
  const events = o.events ?? globalThis;
  let away = false, again = () => {};
  const retry = () => again();
  const opening = setTimeout(() => show({ away: false, busy: true, retry }), o.openingMs ?? 1000);
  events.addEventListener("online", retry);
  try {
    for (;;) {
      const me = await fetchGuestMe(config, o.fetcher);
      if (me) return me;
      clearTimeout(opening);
      away = true;
      show({ away, busy: false, retry });
      await new Promise<void>((done) => {
        const timer = setTimeout(done, o.againMs ?? 4000);
        again = () => { clearTimeout(timer); show({ away, busy: true, retry }); done(); };
      });
      again = () => {};
    }
  } finally {
    clearTimeout(opening);
    events.removeEventListener("online", retry);
  }
}
