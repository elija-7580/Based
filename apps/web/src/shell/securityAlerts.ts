// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { SyncConfig } from "../worker/protocol.js";
import { desktopAlerts } from "../inbox/alerts.js";
import { readNotices } from "./activityLog.js";
import { syncConfig } from "./storage.js";

const key = "based.security.delivered.v1";
const CHECK_MS = 40000;
// Short enough that a lost connection never keeps an alert on screen for long.
const KEEP_MS = 3 * CHECK_MS;

// Only opaque IDs and expiry times. Without a cross-window lock or durable storage,
// leave the notice in the protected activity log instead of risking duplicate alerts.
export function claimNotice(id: string, now: number): boolean {
  const saved = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, number>;
  const live = Object.entries(saved).filter(([, expiry]) => expiry > now);
  if (saved[id] && saved[id] > now || live.length >= 2048) return false;
  localStorage.setItem(key, JSON.stringify({ ...Object.fromEntries(live), [id]: now + 48 * 3600000 }));
  return true;
}

export function watchSecurityAlerts(server: SyncConfig, open: () => void) {
  let stopped = false, epoch = 0, busy = false;
  let previous: Set<string> | undefined, checkedAt = 0;
  const displayed = new Map<string, Notification>();
  const current = () => !stopped && syncConfig.get() === server && desktopAlerts.get()
    && typeof Notification !== "undefined" && Notification.permission === "granted" && navigator.onLine !== false;
  const reset = () => {
    epoch++;
    previous = undefined;
    for (const alert of displayed.values()) alert.close();
    displayed.clear();
  };
  // A single failed request says nothing about access. Dropping the known notices would silence
  // whatever arrives meanwhile, because the next answer would count as the first one again (#854).
  const failed = (generation: number) => {
    if (generation === epoch && Date.now() - checkedAt >= KEEP_MS) reset();
  };
  const refresh = async () => {
    if (!current()) { reset(); return; }
    if (busy) return;
    busy = true;
    const generation = epoch;
    try {
      const summary = await readNotices(server);
      if (generation !== epoch) return;
      if (!current() || !summary || summary.partial) { reset(); return; }
      checkedAt = Date.now();
      const known = previous, urgent = new Set(summary.urgent);
      for (const [id, alert] of displayed) if (!urgent.has(id)) { alert.close(); displayed.delete(id); }
      if (!known || !navigator.locks) { previous = urgent; return; }
      // Each new notice counts as known only once handled, so a failure halfway leaves the rest for the next check.
      const handled = new Set(summary.urgent.filter(id => known.has(id)));
      previous = handled;
      for (const id of urgent) {
        if (handled.has(id)) continue;
        await navigator.locks.request(key, async () => {
          if (epoch !== generation || !current() || (!document.hidden && document.hasFocus())) return;
          const checked = await readNotices(server);
          if (epoch !== generation) return;
          if (!current() || !checked || checked.partial) { reset(); return; }
          if (!checked.urgent.includes(id)
            || (!document.hidden && document.hasFocus()) || !claimNotice(id, Date.now())) return;
          const alert = new Notification("New security notice in Based", { tag: id });
          displayed.set(id, alert);
          alert.onclose = () => displayed.delete(id);
          alert.onclick = async () => {
            alert.close();
            if (!current()) return;
            const latest = await readNotices(server).catch(() => undefined);
            if (generation !== epoch) return;
            if (!current() || !latest || latest.partial) { reset(); return; }
            if (latest.urgent.includes(id)) { window.focus(); open(); }
          };
        });
        if (generation !== epoch) return;
        handled.add(id);
      }
    } catch { failed(generation); } finally { busy = false; }
  };
  const timer = window.setInterval(refresh, CHECK_MS);
  window.addEventListener("offline", reset);
  window.addEventListener("online", refresh);
  void refresh();
  return () => {
    stopped = true;
    reset();
    window.clearInterval(timer);
    window.removeEventListener("offline", reset);
    window.removeEventListener("online", refresh);
  };
}
