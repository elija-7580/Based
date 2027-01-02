// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zeilen eines Importberichts mit ihren Zielen (#898). Ob es ein Ziel hier gibt, sagt der Store beim Anzeigen.
import type { ImportReportLine, ResolvedPlace } from "@based/core";
import { useEffect, useState } from "react";
import type { StoreClient } from "../worker/client.js";

const MAX_LINES = 50, MAX_PLACES = 5;

export function ImportReportLines({ client, title, lines, onOpen }: { client: StoreClient; title: string; lines: readonly ImportReportLine[]; onOpen?: ((id: string) => void) | undefined }) {
  const shown = lines.slice(0, MAX_LINES);
  const [places, setPlaces] = useState<ResolvedPlace[][]>([]);
  // Der Bericht steht fest, sein Objekt entsteht bei jedem Zeichnen neu.
  const ask = JSON.stringify(shown.map((l) => l.places));
  useEffect(() => {
    let alive = true;
    const wanted = JSON.parse(ask) as ImportReportLine["places"][];
    setPlaces([]);
    // Ohne Antwort bleibt der Text der Zeilen stehen, nur ohne Links.
    if (wanted.some((p) => p.length > 0)) void client.importPlaces(wanted).then((r) => { if (alive) setPlaces(r); }, () => undefined);
    return () => { alive = false; };
  }, [client, ask]);
  if (shown.length === 0) return null;
  return (
    <div className="dialog-report">
      <div className="t-meta">{title}</div>
      <ul className="t-desc">
        {shown.map((l, i) => <li key={i}>{l.text}<Places places={places[i] ?? []} onOpen={onOpen} /></li>)}
        {lines.length > shown.length ? <li>and {lines.length - shown.length} more</li> : null}
      </ul>
    </div>
  );
}

function Places({ places, onOpen }: { places: readonly ResolvedPlace[]; onOpen: ((id: string) => void) | undefined }) {
  if (places.length === 0) return null;
  const more = places.length - MAX_PLACES;
  return (
    <span className="import-places" data-testid="import-places">
      {places.slice(0, MAX_PLACES).map((p, i) => p.open !== undefined && onOpen
        ? <a key={i} href={`#page-${p.open}`} onClick={(e) => { e.preventDefault(); onOpen(p.open!); }}>{p.title}</a>
        : <span key={i}>{p.missing !== undefined ? `${p.title}: ${p.missing}` : p.title}</span>)}
      {more > 0 ? <span>and {more} more</span> : null}
    </span>
  );
}
