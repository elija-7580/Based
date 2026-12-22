// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedDialog } from "@based/ui/astryx";
import { Filing } from "../capture/filing.js";
import { transcribeModel, transcribeStatus, type TranscribeStatus } from "../meeting/whisper.js";
import { Row } from "../screens/settings/parts.js";
import { syncConfig } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";

export function VoiceModel() {
  const server = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const [state, setState] = useState<{ server: typeof server; status: TranscribeStatus | undefined }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const controls = useRef<HTMLDivElement>(null);
  const restore = useRef(false);
  useLayoutEffect(() => {
    if (restore.current) {
      const area = controls.current;
      (area?.querySelector("button") ?? area)?.focus();
      restore.current = false;
    }
  }, [confirm, busy]);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    setConfirm(false);
    setError(false);
    const check = async () => {
      const status = await transcribeStatus(server);
      if (!live) return;
      setState({ server, status });
      if (status?.model.downloading) timer = setTimeout(() => void check(), 1500);
    };
    if (server) void check();
    return () => { live = false; clearTimeout(timer); };
  }, [server, attempt]);
  if (!server) return null;
  const status = state?.server === server ? state.status : undefined;
  const base = status?.models?.find(m => m.id === "whisper-base");
  const hint = error ? "Aktion fehlgeschlagen. Prüfe die Serververbindung." : state?.server !== server ? "Prüfe Sprachmodell…"
    : !status ? "Sprachstatus nicht erreichbar." : status.ready ? "Bereit für WAV."
    : !status.engineInstalled ? "Auf diesem Server fehlt whisper.cpp." : status.model.downloading ? "Modell wird geladen…"
    : status.model.error || "Kein aktives Sprachmodell.";
  const update = async () => {
    if (!base || busy || syncConfig.get() !== server) return;
    setBusy(true);
    try {
      await transcribeModel(server, base.installed ? "select" : "download", undefined, base.id);
      setState(undefined);
      setAttempt(n => n + 1);
    } catch { setError(true); } finally {
      restore.current = !!controls.current?.contains(document.activeElement) || document.activeElement === document.body;
      setBusy(false);
      setConfirm(false);
    }
  };
  return <div ref={controls} tabIndex={-1} role="group" aria-label="Sprachmodell"><Row label="Sprache auf dem verbundenen Server" hint={<span role="status">{hint}</span>}>
    {state?.server === server && !status && <BasedButton label="Erneut prüfen" onClick={() => { setState(undefined); setAttempt(n => n + 1); }} />}
    {base && status?.engineInstalled && !status.ready && !status.model.downloading &&
      (confirm ? <>
        <BasedButton label="Abbrechen" disabled={busy} onClick={() => { restore.current = true; setConfirm(false); }} />
        <BasedButton label={base.installed ? "Auswahl bestätigen" : "Download bestätigen"} busy={busy} onClick={() => void update()} />
      </> : <BasedButton label={base.installed ? "whisper-base wählen" : "whisper-base laden…"} onClick={() => { restore.current = true; setConfirm(true); }} />)}
  </Row></div>;
}

export function IdeaFiling({ client }: { client: StoreClient }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return <>
    <Row label="Ideas in Inbox" hint="Choose destination pages and a voice model for your subscription.">
      <BasedButton label="Set up filing" onClick={() => setOpen(true)} />
    </Row>
    {open && <BasedDialog open onClose={close} title="Ablage für Ideen" testID="idea-filing">
      <div className="idea-settings"><Filing client={client} back={close} /><VoiceModel /></div>
    </BasedDialog>}
  </>;
}
