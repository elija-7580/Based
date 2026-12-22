// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useRef, useState } from "react";
import { BasedButton, BasedDialog, BasedIconButton, BasedSwitcher } from "@based/ui/astryx";
import { download } from "../components/ImportExport.js";
import { Icon } from "../icons.js";
import { printHTML } from "../shell/print.js";
import { paperBrief, paperDocument, paperEpub, paperLogo, type BriefInput, type PaperBrief } from "./paperBrief.js";
import "./paperBrief.css";

const range = [{ id: "home", label: "Home" }, { id: "focus", label: "Today & pending" }];

function PaperView({ brief }: { brief: PaperBrief }) {
  return <article className="paper-brief" aria-label={brief.title}>
    <header>
      <img src={paperLogo} alt="" />
      <h2 className="t-section">{brief.title}</h2>
    </header>
    <time dateTime={brief.when.toISOString()}>{brief.stamp}</time>
    {brief.note && <p>{brief.note}</p>}
    {brief.sections.map(section => (
      <section key={section.heading}>
        <h3>{section.heading}</h3>
        <ul>{section.rows.map((row, index) => (
          <li key={index}><strong dir="auto">{row.title}</strong><span>{row.detail}</span></li>
        ))}</ul>
      </section>
    ))}
  </article>;
}

/**
 * Das Briefing zum Drucken. Am Telefon mit eigenem Knopf neben der Begrüßung; sonst öffnet es das Menü „More“ der
 * Kopfzeile: jeder neue Wert von `request` steht für einen Klick.
 */
export function HomeBriefExport({ request, ...props }: BriefInput & { request?: number | undefined }) {
  const [snapshot, setSnapshot] = useState<{ home: PaperBrief; focus: PaperBrief }>();
  const [focus, setFocus] = useState(false);
  const [error, setError] = useState("");
  const [printing, setPrinting] = useState(false);
  const brief = focus ? snapshot?.focus : snapshot?.home;

  function open() {
    setFocus(false);
    setError("");
    setSnapshot({ home: paperBrief(props), focus: paperBrief(props, true) });
  }
  async function print() {
    if (!brief) return;
    setPrinting(true);
    setError("");
    try {
      await printHTML(paperDocument(brief), brief.title);
    } catch {
      setError("The print dialog could not open. Try Save EPUB.");
    } finally {
      setPrinting(false);
    }
  }
  function save() {
    if (!brief) return;
    setError("");
    try {
      download(paperEpub(brief));
    } catch {
      setError("The EPUB could not be saved. Try Print / PDF.");
    }
  }

  const show = useRef(open);
  show.current = open;
  useEffect(() => { if (request) show.current(); }, [request]);

  return <>
    {request === undefined ? <BasedIconButton label="Briefing" tooltip="Briefing" icon={<Icon name="export" size={16} />} onClick={open} /> : null}
    {brief && <BasedDialog open onClose={() => setSnapshot(undefined)} title="Briefing" width={640} testID="paper-brief"
      actions={<>
        <BasedButton label="Print / PDF" disabled={printing} onClick={print} />
        <BasedButton label="Save EPUB" variant="primary" onClick={save} />
      </>}>
      <BasedSwitcher label="Include in briefing" items={range} value={focus ? "focus" : "home"} onChange={v => setFocus(v === "focus")} />
      <p className="t-desc paper-help">For reMarkable, import the saved EPUB or PDF. This copy won’t sync changes.</p>
      {error && <p role="alert" className="home-error">{error}</p>}
      <PaperView brief={brief} />
    </BasedDialog>}
  </>;
}
