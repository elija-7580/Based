// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Settings → Sync & server → „Backups“ (26.12.2026): eine ruhige Zeile mit der letzten guten Sicherung des Servers; ist die
// letzte gescheitert oder über zwei Tage alt, steht davor der rote Kreis mit dem Wort. Nur Besitzer und Admins.
import { useEffect, useState } from "react";
import { backupText, readBackupStatus, type BackupReport } from "../../shell/backupStatus.js";
import type { SyncConfig } from "../../worker/protocol.js";
import { Problem, Row } from "./parts.js";

const NAME: Record<string, string> = { folder: "Backup folder", service: "Backup service" };

export function BackupStatusRow({ server }: { server: SyncConfig }) {
  const [reports, setReports] = useState<BackupReport[]>();
  useEffect(() => {
    let live = true, asked = 0;
    // Nur die jüngste Antwort: Eine späte alte ließe eine Warnung wieder verschwinden (Astra, 27.12.2026, E14-031).
    const load = () => { const mine = ++asked; void readBackupStatus(server).then((r) => { if (live && mine === asked && r) setReports(r); }); };
    load();
    // Wer das Fenster nach Tagen wieder nach vorn holt, soll keinen alten Stand lesen.
    window.addEventListener("focus", load);
    return () => { live = false; window.removeEventListener("focus", load); };
  }, [server.url, server.token]);
  if (!reports) return null;
  if (!reports.length) return <div data-testid="backup-status"><Row label="Backups" hint="This server does not report its backups here. The server guide explains how to turn that on." /></div>;
  return <div data-testid="backup-status">
    {reports.map((b) => {
      const { text, problem } = backupText(b);
      return <Row key={b.source} label={reports.length > 1 ? NAME[b.source] ?? "Backups" : "Backups"} hint={text}>
        {problem ? <Problem>{problem}</Problem> : null}
      </Row>;
    })}
  </div>;
}
