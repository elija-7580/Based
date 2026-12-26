// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useLayoutEffect, useRef, useState } from "react";
import { htmlPreviewDoc, htmlThemeAt } from "@based/editor";
import { BasedButton, BasedCheck } from "@based/ui/astryx";
import { keepStill, parseStill, stillScript } from "./stills.js";
import { previewInputs, readArtifact, snapshot, writeArtifact, type Snapshot } from "./artifactStorage.js";

type Props = {
  source: string; counts: string; data?: string; storageKey?: string; fix?: () => void;
};

export function ArtifactPreview({ source, counts, data, storageKey, fix }: Props) {
  const [failed, setFailed] = useState(false);
  const [initial, setInitial] = useState<Snapshot | null>();
  const [notice, setNotice] = useState("");
  const frame = useRef<HTMLIFrameElement>(null);
  /** Hält das Speichern an, solange der Stand gerade gelöscht wird: Ein später Rest käme sonst danach zurück. */
  const erasing = useRef(false);
  const last = useRef<Snapshot | undefined>(undefined);
  const [erased, setErased] = useState<Snapshot>();
  const slot = storageKey && !counts && data === undefined ? storageKey + ":state" : undefined;
  useLayoutEffect(() => {
    let active = true;
    setInitial(undefined);
    setNotice("");
    setErased(undefined);
    if (!slot) setInitial(null);
    else void readArtifact(slot).then(value => {
      if (active) setInitial(snapshot(value) ?? null);
    }, () => { if (active) { setInitial(null); setNotice("Could not open local state."); } });
    return () => { active = false; };
  }, [slot]);
  useLayoutEffect(() => {
    if (initial === undefined) return;
    last.current = initial ?? undefined;
    const el = frame.current!;
    const ticket = slot && initial ? crypto.randomUUID() : undefined;
    const inputs = previewInputs(data, initial ?? undefined, ticket);
    // Zahlen und Daten aus dem Workspace gehören zu dieser Vorschau, nicht ins Bild im Chat.
    const plain = !counts && data === undefined && !initial, load = crypto.randomUUID();
    const init = counts ? "<script>window.basedCounts=Object.freeze(" + counts + ")</script>" : "";
    let active = true;
    let writing = false;
    let next: string | undefined;
    // Coalesce rapid events so that a preview cannot build an unbounded write queue.
    const persist = async () => {
      if (!slot || writing) return;
      writing = true;
      try {
        // Auch nach dem Schließen: Was angenommen ist, wird noch gespeichert.
        while (next !== undefined && !erasing.current) {
          const value = next;
          next = undefined;
          await writeArtifact(slot, value);
          if (active) setNotice("Saved on this device.");
        }
      } catch { if (active) setNotice("Could not save app state."); }
      finally { writing = false; }
    };
    const receive = (e: MessageEvent) => {
      if (e.source !== el.contentWindow || e.origin !== "null") return;
      if (e.data === "based:artifact-error") setFailed(true);
      const still = plain && parseStill(e.data, load);
      if (still) keepStill(source, still);
      if (!ticket || e.data?.ticket !== ticket) return;
      const state = snapshot(e.data.raw);
      if (!state) { setNotice("Use valid JSON up to 64 KiB for app state."); return; }
      last.current = state;
      next = e.data.raw;
      void persist();
    };
    setFailed(false);
    window.addEventListener("message", receive);
    // Die Meldung „ResizeObserver loop …“ ist ein Hinweis des Browsers zum Layout, kein Fehler im Skript der Datei.
    // WebKit schwärzt in diesem Rahmen jede Meldung zu „Script error.“: dort zählt, ob gerade ein ResizeObserver lief.
    // Wirft dessen Funktion selbst, wird das gemeldet, bevor der Hinweis verschluckt wird.
    const report = '<script>{let sent=false,sizing=false;const send=()=>{if(sent)return;sent=true;parent.postMessage("based:artifact-error","*")};' +
      'addEventListener("error",e=>{if(/ResizeObserver loop/.test(e.message||"")||(sizing&&!e.error&&!e.lineno))return;send()});' +
      'addEventListener("unhandledrejection",send);' +
      'const RO=window.ResizeObserver;if(RO)window.ResizeObserver=class ResizeObserver extends RO{constructor(run){' +
      'super(typeof run!=="function"?run:function(...a){sizing=true;setTimeout(()=>{sizing=false},0);' +
      'try{return run.apply(this,a)}catch(error){send();throw error}})}}}</script>';
    el.srcdoc = htmlPreviewDoc(report + (plain ? stillScript(load) : "") + init + inputs + source, htmlThemeAt(el));
    return () => { active = false; window.removeEventListener("message", receive); };
  }, [source, counts, initial, data, slot]);

  const place = useRef(slot);
  useLayoutEffect(() => { place.current = slot; }, [slot]);
  /** Der Haken folgt der Ablage: Er wechselt erst, wenn dort geschrieben oder gelöscht ist. */
  const remember = async (value: Snapshot | null) => {
    if (!slot || erasing.current) return;
    const was = last.current;
    erasing.current = !value;
    setNotice("");
    try {
      await writeArtifact(slot, value ? JSON.stringify(value) : undefined);
      if (place.current !== slot) return;
      setErased(value || !was || (!Object.keys(was.controls).length && was.value === undefined) ? undefined : was);
      setInitial(value);
    } catch { if (place.current === slot) setNotice(value ? "Could not enable storage." : "Could not erase saved state."); }
    finally { erasing.current = false; }
  };
  return <>
    {initial !== undefined && <iframe ref={frame} title="Artifact preview" sandbox="allow-scripts" referrerPolicy="no-referrer" />}
    {failed && <div role="status" className="t-desc">The preview reported a script error.
      {fix && <BasedButton variant="ghost" label="Ask to fix" onClick={fix} />}
    </div>}
    {slot && initial !== undefined && <BasedCheck label="Remember app state" checked={!!initial} onChange={on => void remember(on ? { controls: {} } : null)}
      description={initial ? "Turn off to erase local state and restart." : "Restarts and saves inputs on this device. Only enable for trusted apps."} />}
    {erased && !initial && <BasedButton variant="ghost" label="Undo erase" onClick={() => void remember(erased)} />}
    {notice && <span role="status" className="t-desc">{notice}</span>}
  </>;
}
