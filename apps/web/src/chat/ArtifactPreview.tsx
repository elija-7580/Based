// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { htmlLook, htmlPreviewDoc, htmlThemeAt, watchAppearance } from "@based/editor";
import { BasedButton, BasedEmpty } from "@based/ui/astryx";
import { ArtifactFrame, type ShownPage } from "../mobile/ArtifactFrame.js";
import { keepStill, parseStill, stillScript } from "./stills.js";
import { parseReport, previewProblem, REPORT_SCRIPT, withReport, type PreviewState } from "./previewReport.js";
import { previewInputs, readArtifact, snapshot, writeArtifact, type Snapshot } from "./artifactStorage.js";

/** Der Gerätespeicher dieser Vorschau, für das Menü daneben. */
export interface PreviewMemory { on: boolean; toggle: () => void }
type Props = {
  source: string; counts: string; data?: string | undefined; storageKey?: string | undefined;
  /** Bereitet eine Bitte an Based vor, mit diesem Auftrag. */ fix?: ((instruction: string) => void) | undefined;
  onMemory?: (memory: PreviewMemory | undefined) => void;
  /** iPhone-App: Die Seite läuft in einer eigenen Ansicht von iOS, der Rahmen im Web ist dort gesperrt. */ native?: boolean;
};

/** Ab wann eine Seite, die noch nicht steht, etwas sagt; und ab wann sie auffällig lange braucht. */
const WAIT = 300, LONG = 8000;

export function ArtifactPreview({ source, counts, data, storageKey, fix, onMemory, native = false }: Props) {
  const [state, setState] = useState<PreviewState>({});
  const [initial, setInitial] = useState<Snapshot | null>();
  const [notice, setNotice] = useState("");
  const [phase, setPhase] = useState<"loading" | "ready" | "stopped">("loading");
  const [again, setAgain] = useState(0);
  const [page, setPage] = useState<ShownPage>();
  const [look, setLook] = useState<string>();
  const frame = useRef<HTMLIFrameElement>(null);
  const place = useRef<HTMLDivElement>(null);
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
    // Auch ohne „Remember app state“ sagt die Seite, was in ihr steht: Wer es einschaltet, behält das Eingetragene. Gespeichert wird davor nichts.
    const ticket = slot ? crypto.randomUUID() : undefined;
    const inputs = previewInputs(data, initial ?? (slot ? { controls: {} } : undefined), ticket);
    // Zahlen und Daten aus dem Workspace gehören zu dieser Vorschau, nicht ins Bild im Chat. Die iPhone-App zeigt dort keines.
    const plain = !native && !counts && data === undefined && !initial, load = crypto.randomUUID();
    const init = counts ? "<script>window.basedCounts=Object.freeze(" + counts + ")</script>" : "";
    let active = true;
    let writing = false;
    let empty = false;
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
    const take = (said: unknown) => {
      if (!active) return;
      const report = parseReport(said);
      if (report) setState(now => withReport(now, report));
      if (report?.kind === "blank") empty = report.on;
      // Eine leere Seite ist kein Bild: Im Chat bliebe sonst eine weiße Fläche stehen.
      const still = plain && !empty && parseStill(said, load);
      if (still) keepStill(source, still);
      const sent = said as { ticket?: unknown; raw?: unknown } | null | undefined;
      if (!ticket || sent?.ticket !== ticket) return;
      const value = snapshot(sent.raw);
      if (!value) { if (initial) setNotice("Use valid JSON up to 64 KiB for app state."); return; }
      last.current = value;
      if (!initial) return;
      next = sent.raw as string;
      void persist();
    };
    setState({});
    setPhase("loading");
    setLook(undefined);
    const at = native ? place.current! : frame.current!;
    const doc = htmlPreviewDoc(REPORT_SCRIPT + (plain ? stillScript(load) : "") + init + inputs + source, htmlThemeAt(at));
    if (native) {
      setPage({ id: load, html: doc, take });
      return () => { active = false; };
    }
    const el = frame.current!;
    const receive = (e: MessageEvent) => { if (e.source === el.contentWindow && e.origin === "null") take(e.data); };
    window.addEventListener("message", receive);
    el.srcdoc = doc;
    return () => { active = false; window.removeEventListener("message", receive); };
  }, [source, counts, initial, data, slot, native, again]);

  // Hell und Dunkel wechseln unter der laufenden Seite. Sie neu zu laden nähme ihr den Stand.
  useEffect(() => {
    const at = native ? place.current : frame.current;
    if (!at || initial === undefined) return;
    let last = htmlLook(htmlThemeAt(at)), next = 0;
    const stop = watchAppearance(() => { cancelAnimationFrame(next); next = requestAnimationFrame(() => {
      const css = htmlLook(htmlThemeAt(at));
      if (css === last) return;
      last = css;
      if (native) setLook(css); else frame.current?.contentWindow?.postMessage({ basedLook: css }, "*");
    }); }, at);
    return () => { stop(); cancelAnimationFrame(next); };
  }, [native, initial, page]);

  // Meist steht sie sofort: Erst wer wartet, liest etwas.
  const [waited, setWaited] = useState<"" | "some" | "long">("");
  useEffect(() => {
    setWaited("");
    if (phase !== "loading") return;
    const some = setTimeout(() => setWaited("some"), WAIT), long = setTimeout(() => setWaited("long"), LONG);
    return () => { clearTimeout(some); clearTimeout(long); };
  }, [phase, page]);

  const spot = useRef(slot);
  useLayoutEffect(() => { spot.current = slot; }, [slot]);
  /** Der Haken folgt der Ablage: Er wechselt erst, wenn dort geschrieben oder gelöscht ist. */
  const remember = async (value: Snapshot | null) => {
    if (!slot || erasing.current) return;
    const was = last.current;
    erasing.current = !value;
    setNotice("");
    try {
      await writeArtifact(slot, value ? JSON.stringify(value) : undefined);
      if (spot.current !== slot) return;
      setErased(value || !was || (!Object.keys(was.controls).length && was.value === undefined) ? undefined : was);
      setInitial(value);
      if (value) setNotice("Inputs are kept on this device from now on.");
    } catch { if (spot.current === slot) setNotice(value ? "Could not enable storage." : "Could not erase saved state."); }
    finally { erasing.current = false; }
  };
  const on = !!initial, offered = !!slot && initial !== undefined;
  const toggle = useEffectEvent(() => void remember(on ? null : last.current ?? { controls: {} }));
  const publish = useEffectEvent((memory: PreviewMemory | undefined) => onMemory?.(memory));
  useLayoutEffect(() => {
    if (!offered) return;
    publish({ on, toggle: () => toggle() });
    return () => publish(undefined);
  }, [offered, on]);

  const problem = previewProblem(state);
  const hidden = phase === "stopped" || !!problem?.whole;
  const retry = () => { setPhase("loading"); setAgain(n => n + 1); };
  // Über der Seite statt an ihrer Stelle: Zeichnet sie doch noch etwas, ist es da.
  const cover = phase === "stopped" ? <BasedEmpty testID="artifact-problem" title="This preview stopped working" description="It may need more memory than this device has." action={{ label: "Try again", onClick: retry }} />
    : problem?.whole ? <BasedEmpty testID="artifact-problem" title={problem.title} description={problem.text}
      {...(fix ? { action: { label: "Ask to fix", onClick: () => fix(problem.fix) } } : {})} />
    : phase === "loading" && waited ? <p className="t-desc">{waited === "long" ? "This page is taking unusually long to load." : "Loading preview…"}</p> : null;
  return <>
    <div className="artifact-stage" aria-busy={phase === "loading" || undefined}>
      {native ? <ArtifactFrame ref={place} page={phase === "stopped" ? undefined : page} look={look} shown={phase === "ready" && !hidden} onReady={() => setPhase("ready")} onStopped={() => setPhase("stopped")} />
        : initial !== undefined && <iframe ref={frame} title="Artifact preview" sandbox="allow-scripts" referrerPolicy="no-referrer" onLoad={() => setPhase("ready")} />}
      {cover && <div className="artifact-cover" role="status" data-solid={hidden || undefined}>{cover}</div>}
    </div>
    {problem && !problem.whole && phase !== "stopped" && <div role="status" className="artifact-note t-desc"><span>{problem.text}</span>
      {fix && <BasedButton variant="ghost" label="Ask to fix" onClick={() => fix(problem.fix)} />}
    </div>}
    {erased && !initial && <BasedButton variant="ghost" label="Undo erase" onClick={() => void remember(erased)} />}
    {notice && <span role="status" className="t-desc">{notice}</span>}
  </>;
}
