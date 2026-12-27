// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine abgebrochene Anmeldung hört sofort auf zu warten (Prüfung 26.12.2026): vorher lief sie bis zur Frist weiter.
import { afterEach, expect, it, vi } from "vitest";
import { waitAtServer } from "./oauth.js";

afterEach(() => vi.unstubAllGlobals());

it("Cancel beendet das Warten auf den Browser, auch mitten in einer Anfrage", async () => {
  const server = { url: "http://127.0.0.1:1", token: "example" };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ pending: true })));
  const between = new AbortController(), waiting = waitAtServer(server, "s1", between.signal);
  setTimeout(() => between.abort(), 20);
  await expect(waiting).rejects.toThrow("Cancelled.");

  vi.stubGlobal("fetch", (_: string, init?: RequestInit) => new Promise((_ok, no) => init!.signal!.addEventListener("abort", () => no(new DOMException("aborted", "AbortError")))));
  const during = new AbortController(), hanging = waitAtServer(server, "s2", during.signal);
  setTimeout(() => during.abort(), 20);
  await expect(hanging).rejects.toThrow("Cancelled.");
});
