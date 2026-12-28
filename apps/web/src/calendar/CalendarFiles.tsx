// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useMemo, useRef, useState } from "react";
import { BasedButton, BasedInlineForm, BasedField } from "@based/ui/astryx";
import type { CalendarEvent } from "@based/brain/calendar";
import type { StoreClient } from "../worker/client.js";
import { appointmentsICS, importPreview } from "./transfer.js";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function CalendarFiles({ client, visible, year, writable, close }: {
  client: StoreClient; visible: CalendarEvent[]; year: number; writable: boolean; close: (message?: string) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [selectedYear, setYear] = useState(String(year));
  const [file, setFile] = useState<{ title: string; raw: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const parsed = useMemo(() => {
    if (!file) return {};
    try { return { rows: importPreview(file.raw, Number(selectedYear)) }; }
    catch (e) { return { error: e instanceof Error ? e.message : "Cannot read this file." }; }
  }, [file, selectedYear]);
  const rows = parsed.rows ?? [];
  const read = async (f: File) => {
    setFile(undefined); setError(""); setBusy(true);
    try {
      if (f.size > 4 * 1024 * 1024) throw new Error("Choose a file up to 4 MB.");
      setFile({ title: f.name, raw: await f.text() });
    } catch (e) { setError(e instanceof Error ? e.message : "Could not read the file."); }
    finally { setBusy(false); }
  };
  const apply = async () => {
    if (!writable || busy || !rows.length || rows.length > 500) return;
    setBusy(true);
    try {
      const count = await client.agents<number>({ op: "calendarImport", fields: rows });
      close(count + " added to Based · " + plural(rows.length - count, "duplicate") + " skipped");
    } catch (e) { setError(e instanceof Error ? e.message : "The appointments could not be imported."); }
    finally { setBusy(false); }
  };
  const download = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([appointmentsICS(visible)], { type: "text/calendar;charset=utf-8" }));
    link.download = "Based-Calendar.ics";
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
  };
  return <BasedInlineForm title="Calendar files" busy={busy} onClose={() => { if (!busy) close(); }}
    actions={<><BasedButton label="Close" variant="ghost" onClick={() => close()} disabled={busy} />
      {writable && file ? <BasedButton label="Import to Based" variant="primary" busy={busy} disabled={!rows.length || rows.length > 500} onClick={apply} /> : null}</>}>
    <div className="calendar-transfer">
      <strong>Export the visible dates</strong>
      <p className="t-desc">{plural(visible.length, "appointment")} from visible calendars. Includes titles, times and locations. Guest lists and task links stay in Based.</p>
      <BasedButton label="Download .ics" disabled={busy || !visible.length} onClick={download} />
      {writable ? <>
        <strong>Import appointments</strong>
        <p className="t-desc">Imports up to 500 appointments starting in the selected year. Repeated events become individual copies. Guests and reminders are omitted.</p>
        <input hidden type="file" ref={picker} accept=".ics,text/calendar" onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); e.target.value = ""; }} />
        <BasedButton label="Choose .ics file" onClick={() => picker.current?.click()} disabled={busy} />
        {file ? <>
          <BasedField label="Year" inputMode="numeric" value={selectedYear} onChange={(value) => { setYear(value); setError(""); }} />
          <p role="status">{file.title} · {plural(rows.length, "appointment")}{rows.length > 500 ? " · Choose a smaller file." : ""}</p>
          {rows.slice(0, 4).map((row, i) => <div className="t-desc" key={i}>{new Date(row.startMs).toLocaleDateString()} · {row.title}</div>)}
        </> : null}
        {error || parsed.error ? <p role="alert">{error || parsed.error}</p> : null}
      </> : null}
    </div>
  </BasedInlineForm>;
}
