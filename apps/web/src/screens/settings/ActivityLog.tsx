// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Settings → Sync & server → „Activity log“ (24.12.2026): das Protokoll des eigenen Servers ansehen, nach Bereich
// filtern und als CSV oder JSON holen. Nur lesen; Server: apps/server/src/audit.ts.
import { BasedButton, BasedEmpty, BasedMenu, BasedPicker } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { download } from "../../shell/download.js";
import { ACTIVITY_FILTERS, activityActor, activityText, exportActivity, readActivity, readNotices, type NoticeSummary, type ActivityEntry } from "../../shell/activityLog.js";
import { syncConfig } from "../../shell/storage.js";
import { ActivityRetention } from "./ActivityRetention.js";
import { Group, Lines, Note, Row } from "./parts.js";
import type { SettingsSectionProps } from "./registry.js";

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
const NOTHING_CHECKED: NoticeSummary = { signIns: 0, refusals: 0, locks: 0, partial: true, urgent: [], details: [] };
const when = (at: number) => new Date(at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });

interface NoticesProps { url: string; token: string; onOpenRun: (id: string) => void }

// Eigene Anfrage, unabhängig von Filter und Liste: Ein Hinweis verschwindet nicht, weil Einträge noch laden (#854).
function Notices({ url, token, onOpenRun }: NoticesProps) {
  const [summary, setSummary] = useState<NoticeSummary>();
  useEffect(() => {
    let closed = false, running = false;
    const refresh = async () => {
      if (running) return;
      running = true;
      try {
        const next = await readNotices({ url, token });
        if (!closed) setSummary(next);
      } catch {
        // Nur ein kurzer Ausfall. Entzogener Zugriff kommt oben als leere Antwort und räumt alles weg.
        if (!closed) setSummary(old => old ? { ...old, partial: true } : NOTHING_CHECKED);
      } finally { running = false; }
    };
    void refresh();
    const timer = window.setInterval(refresh, 45000);
    window.addEventListener("online", refresh);
    return () => { closed = true; window.clearInterval(timer); window.removeEventListener("online", refresh); };
  }, [url, token]);
  if (!summary || !(summary.locks || summary.signIns || summary.refusals || summary.details.length || summary.partial)) return null;
  return <div role="status" data-testid="activity-notices">
    {summary.locks > 0 && <Row label="Server access temporarily blocked" hint={`Groups in the last 24 hours: ${summary.locks}. Review sign-ins below.`} />}
    {summary.signIns > 0 && <Row label="Successful sign-in after repeated failures" hint={`Groups in the last 24 hours: ${summary.signIns}. Review sign-ins below.`} />}
    {summary.refusals > 0 && <Row label="Repeated agent requests declined" hint={`Groups in the last 24 hours: ${summary.refusals}. Review agent activity below.`} />}
    {summary.details.map(item => <Row key={item.id} label={`${item.label} · ${item.count} requests ${item.blocked ? "blocked by rules" : "declined"}`} hint={`${when(item.first)} – ${when(item.last)}`}>
      {item.runID ? <BasedButton label="Open run" ariaLabel={`Open run: ${item.label}`} variant="ghost" onClick={() => onOpenRun(item.runID!)} /> : null}
    </Row>)}
    {summary.partial && <Note>Some recent activity could not be checked.</Note>}
  </div>;
}

export function ActivityLogSection(props: SettingsSectionProps) {
  const server = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  // Bei einem Kontowechsel dürfen auch während des Ladens keine alten Zeilen stehen bleiben.
  return <ActivityBody key={JSON.stringify([server?.url, server?.token])} {...props} />;
}

function ActivityBody({ state, navigate }: SettingsSectionProps) {
  const server = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const [category, setCategory] = useState("");
  const [entries, setEntries] = useState<ActivityEntry[]>();
  const [more, setMore] = useState(false);
  const [access, setAccess] = useState<"ok" | "refused" | "missing">("ok");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const url = server?.url, token = server?.token;

  const load = useCallback(async (before?: number) => {
    if (!url || !token) return;
    const mine = ++asked.current;
    setBusy(true);
    setError("");
    try {
      const page = await readActivity({ url, token }, { category, ...(before !== undefined ? { before } : {}) });
      if (mine !== asked.current) return;
      setAccess(page.state);
      if (page.state !== "ok") return;
      setEntries((old) => (before !== undefined && old ? [...old, ...page.entries] : page.entries));
      setMore(page.more);
    } catch (e) { if (mine === asked.current) setError(message(e, "Could not load the activity log.")); } finally { if (mine === asked.current) setBusy(false); }
  }, [url, token, category]);
  useEffect(() => { void load(); }, [load]);
  // Der Export selbst steht auch im Protokoll: danach neu laden, mit dem Filter von jetzt (Astra, 27.12.2026, E14-019).
  const latest = useRef(load);
  latest.current = load;

  const save = async (format: "csv" | "json") => {
    if (!url || !token || busy) return;
    setBusy(true);
    setError("");
    try {
      download(await exportActivity({ url, token }, format, category));
      await latest.current();
    } catch (e) { setError(message(e, "Could not export the activity log.")); setBusy(false); }
  };

  if (access === "refused") return <BasedEmpty testID="activity-refused" title="Only the owner and admins see this log" description="Sign in with an owner or admin account." />;
  if (access === "missing") return <BasedEmpty testID="activity-missing" title="This server keeps no activity log yet" description="Update the server to start one." />;

  return <Group>
    {url && token ? <Notices url={url} token={token} onOpenRun={id => navigate({ name: "agent", id })} /> : null}
    <Row label="What happened on this server" hint="Holds no page contents, passwords or codes.">
      <BasedPicker label="Show" options={ACTIVITY_FILTERS} value={category} defaultValue="" onChange={(id) => { setEntries(undefined); setMore(false); setCategory(id); }} testID="activity-filter" />
      <span data-testid="activity-export"><BasedMenu label="Export" align="end" items={[
        { label: "CSV", onSelect: () => void save("csv") },
        { label: "JSON", onSelect: () => void save("json") },
      ]} /></span>
    </Row>
    {server && access === "ok" && entries ? <ActivityRetention key={server.url + server.token} server={server} onChanged={() => void load()} /> : null}
    {error ? <><p role="alert" className="dialog-error">{error}</p>{entries ? null : <span><BasedButton label="Try again" disabled={busy} onClick={() => void load()} /></span>}</> : null}
    {entries?.length ? <Lines gap={3} testID="activity-list">
      {entries.map((e) => <Row key={e.seq} label={activityText(e, (id) => state.titles.get(id))} hint={`${activityActor(e)} · ${when(e.at)}`} />)}
    </Lines> : null}
    {entries && !entries.length ? <BasedEmpty testID="activity-empty" title={category ? "Nothing here yet" : "Nothing recorded yet"} {...(category ? {} : { description: "Sign-ins, invitations, shared pages and approvals appear here." })} /> : null}
    {!entries && !error ? <Note testID="activity-loading">Loading…</Note> : null}
    {more ? <span><BasedButton label="Show older" busy={busy} onClick={() => void load(entries?.at(-1)?.seq)} /></span> : null}
  </Group>;
}
