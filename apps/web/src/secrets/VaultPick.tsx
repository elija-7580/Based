// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einen Eintrag aus einem verbundenen Tresor aussuchen (docs/design/elements.md, „Aus einem Tresor“). Die Liste kommt
// frisch vom Server, ohne Werte, und lebt nur, solange sie offen ist.
import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import type { VaultEntry, VaultEntryFields } from "@based/brain/secrets";
import { BasedButton, BasedField, BasedLinkRow, BasedPicker } from "@based/ui/astryx";
import { composing } from "../shell/composing.js";
import { secretsClient } from "./client.js";
import { useSecrets } from "./SecretForm.js";
import "../components/backlinks.css";

/** Der ausgesuchte Eintrag. `field` ist das Feld, das gelten soll. */
export interface VaultChoice extends VaultEntryFields { vault: string; vaultLabel: string; item: string; name: string; field: string }

/** Mehr Zeilen liest niemand; wer weiter unten sucht, tippt. */
const SHOWN = 50;
const plain = (s: string) => s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
const fits = (e: VaultEntry, host: string) => !!host && e.places.some((p) => p.host === host || host.endsWith("." + p.host) || p.host.endsWith("." + host));

/** Was zum gesuchten Ziel gehört, steht vorn; sonst bleibt die Ordnung des Tresors. */
export function vaultHits(entries: readonly VaultEntry[], query: string, host = ""): VaultEntry[] {
  const words = plain(query).split(/\s+/).filter(Boolean), at = host.toLowerCase();
  const found = entries.filter((e) => { const text = plain([e.name, e.user, e.where, ...e.places.map((p) => p.host)].filter(Boolean).join(" ")); return words.every((w) => text.includes(w)); });
  return [...found.filter((e) => fits(e, at)), ...found.filter((e) => !fits(e, at))];
}

export function VaultPick({ host, onPick, onClose }: { host?: string; onPick: (choice: VaultChoice) => void; onClose: () => void }) {
  const vaults = useSecrets().vaults ?? [], [id, setID] = useState(vaults[0]?.id ?? ""), vault = vaults.find((v) => v.id === id) ?? vaults[0];
  const [list, setList] = useState<{ entries: VaultEntry[]; cut: boolean }>(), [error, setError] = useState(""), [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState(""), [at, setAt] = useState(0), [reading, setReading] = useState<string>();
  const root = useRef<HTMLDivElement>(null), alive = useRef(true), listID = useId(), open = vault?.id;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (!open) return;
    let current = true;
    setList(undefined); setError(""); setAt(0);
    secretsClient().vaultEntries(open).then((l) => { if (current) setList(l); }, (e: unknown) => { if (current) setError(e instanceof Error ? e.message : "That didn’t work. Try again."); });
    return () => { current = false; };
  }, [open, attempt]);
  // Am Element selbst, vor dem Formular darum herum: Escape schließt nur die Auswahl, nicht das ganze Formular.
  const leave = useEffectEvent(onClose);
  useEffect(() => {
    const el = root.current!;
    const key = (e: KeyboardEvent) => { if (e.key !== "Escape" || e.isComposing || (e.target as HTMLElement).getAttribute("aria-expanded") === "true") return; e.preventDefault(); e.stopPropagation(); leave(); };
    el.addEventListener("keydown", key);
    return () => el.removeEventListener("keydown", key);
  }, []);
  const hits = useMemo(() => vaultHits(list?.entries ?? [], query, host), [list, query, host]), shown = hits.slice(0, SHOWN);
  useEffect(() => { document.getElementById(`${listID}-${at}`)?.scrollIntoView?.({ block: "nearest" }); }, [at, listID]);
  // Die Liste kommt erst nach dem Öffnen und wächst sonst unten aus dem Bild.
  useEffect(() => { if (list) root.current?.scrollIntoView?.({ block: "nearest" }); }, [list]);
  const choose = async (e: VaultEntry | undefined) => {
    if (!e || !vault || reading) return;
    setReading(e.id); setError("");
    try {
      const found = await secretsClient().vaultFields(vault.id, e.id);
      if (!alive.current) return;
      if (!found.fields.length) setError(`“${e.name}” has no password, key or token to use.`);
      else onPick({ ...found, vault: vault.id, vaultLabel: vault.label, item: e.id, name: e.name, field: found.fields[0]!.id });
    } catch (err) { if (alive.current) setError(err instanceof Error ? err.message : "That didn’t work. Try again."); }
    finally { if (alive.current) setReading(undefined); }
  };
  return <div className="secret-vault" ref={root} role="group" aria-label="Choose from vault" data-testid="vault-pick">
    {vaults.length > 1 ? <BasedPicker label="Vault" options={vaults} value={vault?.id ?? ""} onChange={(v) => { setID(v); setQuery(""); }} /> : null}
    <BasedField label={`Search ${vault?.label ?? "vault"}`} type="search" autoComplete="off" autoFocus value={query} onChange={(v) => { setQuery(v); setAt(0); }} onKeyDown={(e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(0, Math.min(shown.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))); }
      else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !composing(e)) { e.preventDefault(); void choose(shown[at]); }
    }} />
    {error ? <p className="t-desc" role="alert">{error}</p> : null}
    {list ? !shown.length ? <p className="t-desc" role="status">{query.trim() ? "Nothing found." : "There is nothing in this vault that agents could use."}</p>
      : <div className="backlinks-list object-picker-list" role="listbox" aria-label={`Entries in ${vault?.label ?? "vault"}`} aria-activedescendant={`${listID}-${at}`}>
        {shown.map((e, i) => <BasedLinkRow key={e.id} id={`${listID}-${i}`} option selected={i === at} label={e.name} {...(e.user ?? e.places[0]?.host ? { snippet: e.user ?? e.places[0]!.host } : {})}
          {...(reading === e.id ? { meta: "Opening…" } : e.where ? { meta: e.where } : {})} onClick={() => { setAt(i); void choose(e); }} />)}
      </div>
      : error ? null : <p className="t-desc" role="status">Loading…</p>}
    {hits.length > shown.length ? <p className="t-desc">{hits.length - shown.length} more. Type to narrow the list.</p> : list?.cut ? <p className="t-desc">This vault is very large; only a part of it is listed.</p> : null}
    <span className="secret-file">
      {error && !list ? <BasedButton label="Try again" onClick={() => setAttempt((n) => n + 1)} /> : null}
      <BasedButton label="Back" onClick={onClose} />
    </span>
  </div>;
}
