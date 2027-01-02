// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { SyncConfig } from "../worker/protocol.js";
import { desktopAlerts } from "../inbox/alerts.js";
import { readNotices } from "./activityLog.js";
import { syncConfig } from "./storage.js";

const key = "based.security.delivered.v1";
const CHECK_MS = 40000;
// How long an answer counts as the last known state. Browsers run the timer of a hidden tab only once a minute,
// so this leaves room for one failed check there, and still never keeps an unconfirmed alert on screen for long.
const KEEP_MS = 180000;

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
  // The age decides, not the number of failed checks: timers stand still while the computer sleeps. Counted from the
  // request, since its answer can be just as late. A clock set back says nothing about the age.
  const outdated = () => { const age = Date.now() - checkedAt; return age < 0 || age >= KEEP_MS; };
  const reset = () => {
    epoch++;
    previous = undefined;
    for (const alert of displayed.values()) alert.close();
    displayed.clear();
  };
  // A single failed request says nothing about access. Dropping the known notices would silence
  // whatever arrives meanwhile, because the next answer would count as the first one again (#854).
  const failed = (generation: number) => {
    if (generation === epoch && outdated()) reset();
  };
  const refresh = async () => {
    if (!current()) { reset(); return; }
    if (busy) return;
    busy = true;
    const generation = epoch;
    try {
      const asked = Date.now();
      const summary = await readNotices(server);
      if (generation !== epoch) return;
      if (!current() || !summary || summary.partial) { reset(); return; }
      // After a long gap everything new is a backlog. It stays in the log, and this answer is the new starting point.
      const known = outdated() ? undefined : previous, urgent = new Set(summary.urgent);
      checkedAt = asked;
      for (const [id, alert] of displayed) if (!urgent.has(id)) { alert.close(); displayed.delete(id); }
      if (!known || !navigator.locks) { previous = urgent; return; }
      // Each new notice counts as known only once handled, so a failure halfway leaves the rest for the next check.
      const handled = new Set(summary.urgent.filter(id => known.has(id)));
      previous = handled;
      for (const id of urgent) {
        if (handled.has(id)) continue;
        await navigator.locks.request(key, async () => {
          if (epoch !== generation) return;
          if (!current()) { reset(); return; }
          if (!document.hidden && document.hasFocus()) return;
          const askedAgain = Date.now();
          const checked = await readNotices(server);
          if (epoch !== generation) return;
          // Waiting for the lock or for this answer can outlast the last known state as well.
          if (!current() || !checked || checked.partial || outdated()) { reset(); return; }
          checkedAt = askedAgain;
          if (!checked.urgent.includes(id)
            || (!document.hidden && document.hasFocus()) || !claimNotice(id, Date.now())) return;
          const alert = new Notification("New security notice in Based", { tag: id });
          displayed.set(id, alert);
          alert.onclose = () => displayed.delete(id);
          alert.onclick = async () => {
            alert.close();
            if (!current()) return;
            try {
              const latest = await readNotices(server);
              if (generation !== epoch) return;
              if (!current() || !latest || latest.partial) { reset(); return; }
              if (latest.urgent.includes(id)) { window.focus(); open(); }
            } catch { failed(generation); }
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
