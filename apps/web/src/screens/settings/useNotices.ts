// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useCallback, useEffect, useRef, useState } from "react";
import { readNotices, type NoticeDetail, type NoticeSummary } from "../../shell/activityLog.js";
import { syncConfig } from "../../shell/storage.js";

const REFRESH_MS = 45_000;
const NOTHING_CHECKED: NoticeSummary = { signIns: 0, refusals: 0, locks: 0, partial: true, urgent: [], details: [] };

export interface NoticeState {
  summary: NoticeSummary | undefined;
  /** Der Hinweis, dessen Lauf gerade vor dem Öffnen geprüft wird. */
  opening: string | undefined;
  open: (item: NoticeDetail) => Promise<void>;
}

/** Sicherheitshinweise einer Sitzung (#854, #855). Ein Lauf öffnet erst, wenn der Server den Hinweis beim Klick bestätigt. */
export function useNotices(url: string, token: string, onOpenRun: (id: string) => void): NoticeState {
  const [summary, setSummary] = useState<NoticeSummary>();
  const [opening, setOpening] = useState<string>();
  const asked = useRef(0), pending = useRef(0), clicked = useRef(false);

  /** Vollständige Antwort für die Sitzung von jetzt, sonst undefined. Nur die jüngste Anfrage zählt. */
  const check = useCallback(async (): Promise<NoticeSummary | undefined> => {
    const mine = ++asked.current;
    const show = (change: (old: NoticeSummary | undefined) => NoticeSummary | undefined): boolean => {
      if (mine !== asked.current) return false;
      const now = syncConfig.get(), same = now?.url === url && now?.token === token;
      setSummary(same ? change : undefined);
      return same;
    };
    pending.current++;
    try {
      const next = await readNotices({ url, token });
      return show(() => next) && !next?.partial ? next : undefined;
    } catch {
      // Nur ein kurzer Ausfall. Entzogener Zugriff kommt oben als leere Antwort und räumt alles weg.
      show(old => old ? { ...old, partial: true } : NOTHING_CHECKED);
      return undefined;
    } finally { pending.current--; }
  }, [url, token]);

  useEffect(() => {
    // Läuft schon eine Anfrage, würde eine zweite sie überholen und einen Klick ins Leere laufen lassen.
    const refresh = () => { if (!pending.current) void check(); };
    void check();
    const timer = window.setInterval(refresh, REFRESH_MS);
    window.addEventListener("online", refresh);
    // Hochzählen entwertet jede Antwort, die erst nach dem Schließen oder einem Kontowechsel ankommt.
    return () => { asked.current++; window.clearInterval(timer); window.removeEventListener("online", refresh); };
  }, [check]);

  const open = async (item: NoticeDetail): Promise<void> => {
    // Der Zustand kommt erst mit dem nächsten Zeichnen an, ein Doppelklick ist schneller.
    if (clicked.current) return;
    clicked.current = true;
    setOpening(item.id);
    const latest = await check();
    clicked.current = false;
    setOpening(undefined);
    const runID = latest?.details.find(notice => notice.id === item.id)?.runID;
    if (runID && runID === item.runID) onOpenRun(runID);
  };
  return { summary, opening, open };
}
