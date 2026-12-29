// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BasedButton } from "@based/ui/astryx";
import { syncConfig } from "../shell/storage.js";
import { runtimeRequest } from "./Accounts.js";
import { useCodingConnection, type CodingConnection } from "./connection.js";

const labels = {
  current: "Up to date", newer: "Ahead of release", available: "New release",
  missing: "Not found", unknown: "Version unavailable", offline: "Release check unavailable",
};
type Report = { checkedAt: number; programs: Array<{
  name: string; status: keyof typeof labels; installed?: string; latest?: string; method?: string;
}> };

type Schedule = { enabled: boolean; next: number | null; report?: Report; failed: boolean };

export function VersionCheck({ target: { source, url, token } }: { target: CodingConnection }) {
  const host = useMemo(() => ({ url, token, source }), [url, token, source]);
  const [result, set] = useState<{ host: typeof host; busy?: boolean; report?: Report; error?: string }>();
  const current = result?.host === host ? result : undefined;
  const turn = useRef(0);
  const [setting, setSetting] = useState<{ host: typeof host; value?: Schedule; error?: string }>();
  const active = setting?.host === host ? setting : undefined;
  const value = active?.value;
  const report = current?.report ?? value?.report;
  const sequence = useRef(0);
  const load = useCallback(async (target: typeof host, enabled?: boolean) => {
    const id = ++sequence.current;
    setSetting({ host: target });
    try {
      const schedule = await runtimeRequest<Schedule>(target, "program-check", enabled === undefined ? undefined : { enabled });
      if (typeof schedule.enabled !== "boolean" || (schedule.report && !Array.isArray(schedule.report.programs))) throw Error();
      if (sequence.current === id) setSetting({ host: target, value: schedule });
    } catch (e) {
      const status = (e as { status?: number })?.status;
      if (sequence.current === id) setSetting({ host: target, error: status === 403 ? "Only the owner can schedule checks."
        : status === 404 ? "Update Based on this computer to schedule checks."
        : status === 409 ? "Check the private program settings on this computer." : "Check the connection and try again." });
    }
  }, []);
  useEffect(() => {
    void load(host);
    return () => { sequence.current++; };
  }, [host, load]);
  const check = async () => {
    const id = ++turn.current;
    set({ host, busy: true });
    try {
      const report = await runtimeRequest<Report>(host, "program-versions", {});
      if (!Array.isArray(report.programs)) throw Error();
      if (turn.current === id) set({ host, report });
    } catch (e) {
      const status = (e as { status?: number })?.status;
      if (turn.current === id) set({ host, error: status === 403 ? "Only the owner can check versions."
        : status === 404 ? "Update Based on this computer to check versions." : "Check the connection and try again." });
    }
  };
  const name = source === "local" ? "This Mac" : "Sync server";
  return <section aria-label={name + " program versions"}>
    <div className="ai-actions">
      <BasedButton variant="ghost" busy={!!current?.busy} disabled={!!current?.busy} label={"Check versions · " + name} onClick={() => void check()} />
      {value && <BasedButton variant="ghost" label={(value.enabled ? "Stop daily checks · " : "Enable daily checks · ") + name}
        onClick={() => void load(host, !value.enabled)} />}
      {active?.error && <BasedButton variant="ghost" label={"Reload schedule · " + name} onClick={() => void load(host)} />}
    </div>
    {active?.error && <p role="status">{active.error}</p>}
    {value?.failed ? <p role="status">Daily check failed. Check the account folder and try again.</p>
      : value?.enabled && value.next !== null && <p className="t-meta">Next check · {new Date(value.next).toLocaleString()}</p>}
    {current?.error && <p role="status">{current.error}</p>}
    {report && <>
      <p className="t-meta" role="status">{name} · Checked {new Date(report.checkedAt).toLocaleString()}</p>
      <ul className="group lines">{report.programs.map(p => <li className="row" key={p.name}>
        <div className="grow">
          <strong>{p.name} {p.installed}</strong>
          <p className="t-desc">{[labels[p.status], p.latest && p.status !== "current" && "Latest " + p.latest, p.method].filter(Boolean).join(" · ")}</p>
        </div>
      </li>)}</ul>
    </>}
  </section>;
}

export function ProgramVersions() {
  const sync = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const { connection } = useCodingConnection();
  const local = connection?.source === "local" ? connection : undefined;
  if (!local && !sync?.url) return null;
  return <section aria-label="Program updates">
    <p className="t-desc">Compare Claude Code, Codex and OpenCode with their public GitHub releases. Daily checks run on the selected computer while Based is running. Checking installs nothing.</p>
    {local && <VersionCheck target={local} />}
    {sync?.url && sync.url !== local?.url && <VersionCheck target={{ url: sync.url, token: sync.token, source: "server" }} />}
  </section>;
}
