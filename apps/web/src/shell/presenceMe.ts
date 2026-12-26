// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Wie dieses Gerät auf einer gemeinsam geöffneten Seite heißt: die Person aus dem Konto am Server, dazu das Gerät.
// Geht nur live an andere Geräte an derselben Seite und wird nirgends gespeichert.
import type { PresenceMe } from "@based/editor";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { SyncConfig } from "../worker/protocol.js";
import { accountInfo, thisDeviceName } from "./account.js";
import { syncConfig } from "./storage.js";

/** „ada.lovelace@example.com“ → „Ada Lovelace“: der Name, nie die ganze Adresse. */
export function personOf(login: string | undefined): string | undefined {
  const words = (login?.split("@")[0]?.split("+")[0] ?? "").split(/[._-]+/).filter(Boolean);
  return words.map((w) => { const [first = "", ...rest] = [...w]; return first.toLocaleUpperCase() + rest.join(""); }).join(" ") || undefined;
}

/** Vor eigenen Geräten genügt „Mac“ oder „iPhone“, „Based on“ steht überall davor. */
export const presenceDevice = (name = thisDeviceName()): string => name.replace(/^Based on /, "");

const known = new Map<string, Promise<string | undefined>>();
function person(server: SyncConfig): Promise<string | undefined> {
  const key = server.url + "\n" + server.token;
  let found = known.get(key);
  if (!found) {
    found = accountInfo(server).then((i) => personOf(i?.login), () => { known.delete(key); return undefined; });
    known.set(key, found);
  }
  return found;
}

/** `on`: nur fragen, wenn die Seite wirklich live ist. Ohne Konto am Server bleibt es beim Gerät. */
export function usePresenceMe(on: boolean): PresenceMe {
  const server = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const [me, setMe] = useState<PresenceMe>(() => ({ device: presenceDevice() }));
  const url = server?.url, token = server?.token;
  useEffect(() => {
    if (!on || !url || !token) return;
    let current = true;
    void person({ url, token }).then((name) => { if (current) setMe({ device: presenceDevice(), ...(name ? { person: name } : {}) }); });
    return () => { current = false; };
  }, [on, url, token]);
  return me;
}
