// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-580: Einstellungen → Connect AI apps → „Search by meaning“. Gleiche Bauteile wie „Transcription“ bei Meeting
// notes: eine Zeile mit Hinweis und Knopf. Geladen wird nur auf Klick („Turn on“); ohne Klick geht keine Anfrage an
// fremde Server. Während Download und Indexierung fragt die Zeile jede Sekunde nach dem Stand.
import { BasedButton } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isTauri } from "../desktop.js";
import { transcriptionServers, type TranscriptionServer } from "../meeting/servers.js";
import { Lines, Row } from "../screens/settings/parts.js";
import { localServer } from "./localServer.js";
import { brainHint, brainModel, brainStatus, brainStep, type BrainStatus } from "./semanticSearch.js";

/** So oft darf der Stand hintereinander ausbleiben, bis die Zeile den Server neu sucht. */
const MISSES = 10;

interface Found { server: TranscriptionServer; status: BrainStatus }

/** Erster Server, der die Suche nach Bedeutung anbietet (lokaler zuerst). */
async function findBrain(): Promise<Found | undefined> {
  for (const server of await transcriptionServers()) {
    const status = await brainStatus(server);
    if (status) return { server, status };
  }
  return undefined;
}

export function SemanticSearchSetup({ onOpenSync }: { onOpenSync?: (() => void) | undefined }) {
  const ls = localServer();
  const local = useSyncExternalStore(ls.subscribe, ls.getState);
  const [found, setFound] = useState<Found | null>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const refresh = useCallback(() => { void findBrain().then((f) => setFound(f ?? null), () => setFound(null)); }, []);
  useEffect(refresh, [refresh, local.status, local.url]);
  const step = brainStep(found?.status);
  /** Der Server hat den Auftrag angenommen, sein Stand danach fehlt noch. */
  const [waiting, setWaiting] = useState(false);
  const server = found?.server;
  const misses = useRef(0);
  useEffect(() => {
    if (!server || (!waiting && step !== "downloading" && step !== "indexing")) return;
    let live = true;
    misses.current = 0;
    const t = setInterval(() => void brainStatus(server).then((status) => {
      if (!live) return;
      // Eine einzelne ausgebliebene Antwort beendet die Anzeige nicht.
      if (status) { misses.current = 0; setWaiting(false); setFound({ server, status }); }
      else if (++misses.current >= MISSES) { setWaiting(false); refresh(); }
    }), 1000);
    return () => { live = false; clearInterval(t); };
  }, [step, waiting, server, refresh]);
  if (found === undefined) return <Lines gap={0} testID="semantic-search"><Row label="Search by meaning" hint="Checking…" /></Lines>;
  const desktop = isTauri();
  const act = (action: "download" | "cancel" | "remove") => {
    if (!found) return;
    setBusy(true);
    setProblem(undefined);
    brainModel(found.server, action).then(
      (s) => { if (s) setFound({ server: found.server, status: s }); setWaiting(!s); },
      (e: unknown) => setProblem(e instanceof Error ? e.message : String(e)),
    ).finally(() => setBusy(false));
  };
  const hint = waiting ? "The server accepted this. Waiting for its status…" : brainHint(step, found?.status, { local: found?.server.local ?? false, desktop });
  return (
    <Lines gap={0} testID="semantic-search">
    <Row label="Search by meaning" hint={[hint, problem].filter(Boolean).join(" ")}>
      {step === "no-server" && onOpenSync ? <BasedButton label="Open Sync & server" variant="ghost" onClick={onOpenSync} /> : null}
      {step === "off" && !waiting ? <BasedButton label="Turn on" busy={busy} onClick={() => act("download")} /> : null}
      {step === "error" && !waiting ? <BasedButton label="Try again" busy={busy} onClick={() => act("download")} /> : null}
      {step === "downloading" ? <BasedButton label="Cancel" variant="ghost" onClick={() => act("cancel")} /> : null}
      {!waiting && (step === "indexing" || step === "ready" || step === "error") ? <BasedButton label="Remove" variant="ghost" busy={busy} onClick={() => act("remove")} /> : null}
    </Row>
    </Lines>
  );
}
