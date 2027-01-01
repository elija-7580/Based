// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { isTauri } from "../desktop.js";
import type { TranscriptionServer } from "../meeting/servers.js";
import { isGuest } from "../shell/guest.js";
import { profileKey } from "../shell/profileKey.js";
import { deviceNode, syncConfig } from "../shell/storage.js";
import { speechInput } from "./dictation.js";
import { languages } from "./serverDictation.js";

type Choice = { service: "local" | "server" | "apple" | "browser"; language: string; destination: string };
type Session = { choice: Choice; valid(): boolean; recognition: ReturnType<typeof speechInput> };
let sessions = new WeakMap<object, Session>();
syncConfig.subscribe(() => { sessions = new WeakMap(); });

/** A profile follows the verified account through token renewal. Neither the name,
 * URL nor credentials are written to the preference. Guests never share it. */
export function dictationProfile(workspace: object) {
  const login = syncConfig.get(), device = deviceNode.get(), guest = isGuest(), unread = syncConfig.unread();
  // Auf einem neuen Gerät kommt die Kennung erst, wenn der Speicher antwortet. Die erste gehört zu diesem Gerät und gilt
  // ab dann, jede andere ist ein Wechsel.
  let known = device;
  const sameDevice = () => { const now = deviceNode.get(); known ??= now; return now === known; };
  const valid = () => syncConfig.get() === login && sameDevice() && guest === isGuest() && syncConfig.unread() === unread;
  const slot = (id?: string) => {
    const key = id && "based.dictation." + id;
    const read = (): Choice | undefined => {
      if (!valid() || guest || unread) return;
      if (!key) {
        const session = sessions.get(workspace);
        return session?.valid() ? session.choice : undefined;
      }
      try {
        const saved = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<Choice> | null;
        if (saved && ["local", "server", "apple", "browser"].includes(saved.service ?? "")
          && typeof saved.destination === "string" && languages.some(l => l.id === saved.language)) return saved as Choice;
      } catch { /* Missing or unreadable preferences never grant access. */ }
    };
    const previous = read();
    const service = previous?.service;
    return {
      valid, previous, persistent: !!key, once: guest || unread,
      only: service === "local" || service === "server" ? service : undefined,
      forget() {
        if (!valid()) return false;
        sessions.delete(workspace);
        try { if (key) localStorage.removeItem(key); return true; }
        catch { return false; }
      },
      target(server?: TranscriptionServer) {
        const recognition = speechInput(window);
        const kind = server ? server.local ? "local" : "server" : isTauri() ? "apple" : "browser";
        const offer = (destination: string) => ({
          approved() {
            const saved = read();
            if (!previous || previous.service !== kind || previous.destination !== destination) return false;
            if (!saved || saved.language !== previous.language || saved.service !== kind || saved.destination !== destination) return false;
            return !!key || !!server || sessions.get(workspace)?.recognition === recognition;
          },
          save(language: string) {
            if (!valid() || guest || unread) return;
            const choice: Choice = { service: kind, destination, language };
            if (!key) sessions.set(workspace, { choice, recognition, valid });
            else try { localStorage.setItem(key, JSON.stringify(choice)); } catch { /* Ask again next time. */ }
          },
        });
        // The exact endpoint is pinned separately from the account. A local
        // server and the workspace's sync server may both be available.
        if (server && key) return profileKey(server.url, kind).then(hash => {
          if (!hash) throw new Error("Missing speech destination.");
          return offer(hash);
        });
        return offer(server?.url ?? (recognition === (window as Window & { SpeechRecognition?: unknown }).SpeechRecognition ? "standard" : "webkit"));
      },
    };
  };
  if (!device || guest || unread) return slot();
  return profileKey(device, "dictation", login).then(slot, () => slot());
}

export type DictationProfile = Awaited<ReturnType<typeof dictationProfile>>;
export type DictationTarget = Awaited<ReturnType<DictationProfile["target"]>>;
