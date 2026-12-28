// Place-Property von Hand: Name, Adresse, Breite/Länge (kein Geocoding, kein fremder Server). Übernommen wird beim
// Schließen bzw. mit Enter, wenn die Koordinaten stimmen; unbekannte Felder (z. B. google_place_id) bleiben.
import { useLayoutEffect, useRef, useState } from "react";
import { pv, setValue, valueCase } from "@based/core";
import { useDB } from "../context.js";
import { coordinateError, encodePlace, parseCoordinate, parsePlace } from "../logic/place.js";
import { composing, Popover } from "../ui.js";
import type { CellFieldProps } from "./CellEditor.js";

export function PlaceEditor({ row, prop, anchor, onClose, mayWrite }: CellFieldProps) {
  const { store } = useDB();
  const c = valueCase(row.values?.[prop.id]);
  const stored = c?.[0] === "place" && typeof c[1] === "string" ? c[1] : "";
  const initial = parsePlace(stored);
  const now = {
    name: initial.name ?? "", address: initial.address ?? "",
    lat: initial.lat !== undefined ? String(initial.lat) : "", lon: initial.lon !== undefined ? String(initial.lon) : "",
  };
  const [opened] = useState(now);
  const [f, setF] = useState(now);
  const [error, setError] = useState<string | undefined>();
  const done = useRef(false);
  /** `leaving`: daneben geklickt. Dann gehen unbrauchbare Koordinaten nicht mit, Name und Adresse schon. */
  const commit = (leaving = false): boolean => {
    if (done.current) return true;
    const changed = (...keys: (keyof typeof f)[]) => keys.some((k) => f[k] !== opened[k]);
    if (!mayWrite() || !changed("name", "address", "lat", "lon")) { done.current = true; return true; }
    // Nur was hier geändert wurde; alles andere bleibt, wie es inzwischen dasteht.
    const name = changed("name") ? f.name : now.name, address = changed("address") ? f.address : now.address;
    const at = { lat: changed("lat") ? f.lat : now.lat, lon: changed("lon") ? f.lon : now.lon };
    const e = coordinateError(at.lat, at.lon);
    if (e && !leaving) { setError(e); return false; }
    done.current = true;
    if (e && !changed("name", "address")) return true;
    const lat = e ? initial.lat : parseCoordinate(at.lat), lon = e ? initial.lon : parseCoordinate(at.lon);
    const raw = encodePlace({
      ...(name.trim() ? { name } : {}), ...(address.trim() ? { address } : {}),
      ...(lat !== undefined && lon !== undefined ? { lat, lon } : {}), ...(initial.extra ? { extra: initial.extra } : {}),
    });
    if ((raw ?? "") !== stored) setValue(store, row.id, prop.id, raw === undefined ? null : pv("place", raw));
    return true;
  };
  // Verschwindet das Feld, ohne geschlossen zu werden: wie daneben geklickt (Reihenfolge beim Abbau: siehe TextEditor).
  const commitNow = useRef(commit);
  commitNow.current = commit;
  useLayoutEffect(() => {
    done.current = false;
    return () => { if (!store.isReadOnly) commitNow.current(true); };
  }, [store]);
  const field = (key: keyof typeof f, label: string, extra: Record<string, string> = {}) => (
    <label className="dbui-field">
      <span className="dbui-field-label">{label}</span>
      <input className={"dbui-input" + (error && (key === "lat" || key === "lon") ? " invalid" : "")} aria-label={label} value={f[key]} {...extra}
        onChange={(e) => { setF({ ...f, [key]: e.target.value }); setError(undefined); }}
        onKeyDown={(e) => { if (e.key === "Enter" && !composing(e)) { e.preventDefault(); if (commit()) onClose(); } }} />
    </label>
  );
  return (
    <Popover anchor={anchor} onClose={() => { commit(true); onClose(); }} className="dbui-place-editor" label={`Edit ${prop.name}`}>
      {field("name", "Name")}
      {field("address", "Address")}
      <div className="dbui-place-coords">
        {field("lat", "Latitude", { inputMode: "decimal", placeholder: "48.2082" })}
        {field("lon", "Longitude", { inputMode: "decimal", placeholder: "16.3738" })}
      </div>
      {error ? <p className="dbui-hint danger" role="alert">{error}</p> : <p className="dbui-hint">Coordinates put the page on map views. Based doesn’t look up addresses.</p>}
    </Popover>
  );
}
