// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Settings → Sync & server → Activity log → „Keep entries“ (26.12.2026): wie lange der Server das Protokoll behält. Ohne
// Wahl für immer. Ändern kann es nur der Besitzer mit seinem Passwort; der Dialog nennt vorher, wie viel sofort wegfällt.
import { BasedButton, BasedDialog, BasedField, BasedPicker } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSecondFactor } from "../../components/SecondFactor.js";
import { readRetention, RETENTION_OPTIONS, retentionLabel, saveRetention, type Retention } from "../../shell/activityLog.js";
import type { SyncConfig } from "../../worker/protocol.js";
import { Row } from "./parts.js";

export function ActivityRetention({ server, onChanged }: { server: SyncConfig; onChanged: () => void }) {
  const [now, setNow] = useState<Retention>();
  const [open, setOpen] = useState(false);
  const [years, setYears] = useState("0");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const second = useSecondFactor();
  const latest = useRef(server);
  latest.current = server;
  const [counting, setCounting] = useState(false);
  // Nur die jüngste Zählung gilt: Eine frühere gäbe „Save“ mit der falschen Zahl frei (Astra, 27.12.2026, E14-006).
  const asked = useRef(0);
  const load = useCallback(async (count = false) => {
    const mine = ++asked.current;
    // Eine frühere Zählung gilt nicht mehr: gezeigt wird nur, was jetzt gezählt ist.
    setCounting(count);
    if (count) setNow((n) => { if (!n) return n; const { expired: _, ...rest } = n; return rest; });
    const next = await readRetention(latest.current, count).catch(() => undefined);
    if (mine !== asked.current) return;
    if (next) setNow(next);
    setCounting(false);
  }, []);
  useEffect(() => { void load(); }, [load, server.url, server.token]);
  if (!now) return null;

  const same = Number(years) === now.years, deletes = years !== "0" && !same;
  // `undefined`: nicht gezählt. Das ist nicht dasselbe wie „keine“ (C14-3).
  const expired = now.expired ? now.expired[years] ?? 0 : undefined, waiting = deletes && counting;
  const save = async () => {
    if (busy || same || waiting || !password || second.missing) return;
    setBusy(true);
    setError("");
    try {
      const next = await saveRetention(server, Number(years), password, second.value);
      asked.current++;
      setNow(next);
      setOpen(false);
      onChanged();
    } catch (e) { setError(second.explain(e, "Could not save the setting.")); } finally { setBusy(false); }
  };
  const effect = years === "0" ? "Nothing is deleted from now on."
    : `Entries older than ${retentionLabel(Number(years))} are deleted now, and from then on once a week. ${waiting ? "Counting how many that is…" : expired === undefined ? "Based couldn't count them. Deleted entries can't be brought back. Export the log first if you need them." : expired ? `${expired.toLocaleString("en")} ${expired === 1 ? "entry goes" : "entries go"} right away and can't be brought back. Export the log first if you need ${expired === 1 ? "it" : "them"}.` : "No entry is that old yet."}`;
  const who = !now.canChange ? " Only the owner of this server can change this." : now.hasAccount ? "" : " To change this, create your account on this server first.";
  return <>
    <Row label="Keep entries" hint={<span data-testid="activity-retention">{now.years ? `For ${retentionLabel(now.years)}. Older entries are deleted once a week.` : "Forever. Nothing is deleted."}{who}</span>}>
      {now.canChange && now.hasAccount ? <BasedButton label="Change…" ariaLabel="Change how long entries are kept" onClick={() => { setYears(String(now.years)); setPassword(""); setError(""); second.reset(); setOpen(true); void load(true); }} /> : null}
    </Row>
    {open ? (
      <BasedDialog open form busy={busy} onClose={() => { if (!busy) setOpen(false); }} onSubmit={() => void save()} title="Keep entries" testID="retention-dialog"
        subtitle="Applies to the activity log of this server. The change itself is recorded in the log."
        actions={<>
          <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={() => setOpen(false)} />
          <BasedButton label={deletes && !waiting && expired !== 0 ? "Save and delete" : "Save"} variant={deletes && !waiting && expired !== 0 ? "danger" : "primary"} busy={busy} disabled={same || waiting || !password || second.missing} onClick={() => void save()} keys="Mod+Enter" />
        </>}>
        <BasedPicker label="Keep" value={years} onChange={(id) => { setYears(id); setError(""); }} options={RETENTION_OPTIONS} testID="retention-years" />
        <p className="t-desc" data-testid="retention-effect" aria-live="polite">{same ? "This is the current setting." : effect}</p>
        <BasedField label="Your password" type="password" autoComplete="current-password" value={password} onChange={(v) => { setPassword(v); setError(""); }} disabled={busy} hint="The password of your account on this server." />
        {second.field({ disabled: busy, onEnter: () => void save() })}
        {error ? <p role="alert" className="dialog-error">{error}</p> : null}
      </BasedDialog>
    ) : null}
  </>;
}
