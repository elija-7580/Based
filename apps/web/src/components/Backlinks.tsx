// Backlinks am Seitenende: Seiten, die diese Seite erwähnen oder verlinken (Index im Store-Worker). Frischt sich
// auf, wenn sich Titel oder Seitenstruktur ändern und wenn das Fenster wieder in den Vordergrund kommt; unverlinkte
// Erwähnungen nur, wenn sich der eigene Titel ändert (sie durchsuchen den ganzen Text).
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { IconView } from "@based/editor";
import { BasedButton, BasedLinkRow } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import type { StoreClient } from "../worker/client.js";
import type { PageInfo, UnlinkedMentionInfo } from "../worker/protocol.js";
import "./backlinks.css";

/** Ruhe nach Änderungen an Titeln/Outline, bevor neu abgefragt wird. */
const REFRESH_MS = 1500;
/** Fensterfokus fragt höchstens so oft neu ab. */
const FOCUS_MS = 30_000;

/** Zähler, der REFRESH_MS nach der letzten Änderung von `deps` einen Schritt weiterzählt (nicht beim ersten Aufbau). */
function useSettled(deps: readonly unknown[]): number {
  const [n, setN] = useState(0);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => setN((x) => x + 1), REFRESH_MS);
    return () => clearTimeout(t);
  }, deps); // `deps` bestimmt der Aufrufer (gleich lang bei jedem Aufruf)
  return n;
}

/** Seiten, die auf diese zeigen. */
export function useBacklinks(client: StoreClient, pageID: string, tick = 0): PageInfo[] {
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const [links, setLinks] = useState<PageInfo[]>([]);
  // Backlinks kommen aus einem Index (billig) und zeigen Titel anderer Seiten: nach Titel- und Strukturänderungen neu.
  const settled = useSettled([state.titles, state.outline]);
  useEffect(() => {
    let alive = true;
    void client.backlinks(pageID).then((r) => alive && setLinks(r), () => undefined);
    return () => {
      alive = false;
    };
  }, [client, pageID, tick, settled]);
  return links;
}

export function Backlinks({ client, pageID, onOpenPage }: { client: StoreClient; pageID: string; onOpenPage: (id: string) => void }) {
  const state = useSyncExternalStore(client.subscribe, client.getState);
  // BSD-90: unverlinkte Erwähnungen (eingeklappt wie in Obsidian; „Link“ macht die Stelle zur Erwähnung)
  const [unlinked, setUnlinked] = useState<UnlinkedMentionInfo[]>([]);
  const [showUnlinked, setShowUnlinked] = useState(false);
  const [linking, setLinking] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  // Feedback 20. 11.: Jede Sync-Änderung (Titel, Outline) und jedes Zurückkommen ins Fenster fragte Backlinks und
  // unverlinkte Erwähnungen sofort neu ab. Die Abfragen stellen sich im Store-Worker vor alles andere – Seiten aus
  // Suche und Seitenleiste öffneten dann erst nach dem zweiten, dritten Klick. Jetzt: beim Öffnen einmal, danach
  // gebündelt (Ruhe von REFRESH_MS), beim Fokus höchstens alle FOCUS_MS.
  const last = useRef(0);
  useEffect(() => {
    const again = () => { if (Date.now() - last.current >= FOCUS_MS) setTick((n) => n + 1); };
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, []);
  const links = useBacklinks(client, pageID, tick);
  // Unverlinkte Erwähnungen hängen am Titel dieser Seite (gesucht wird er im Text der anderen, bei 20 000 Seiten
  // ~120 ms im Worker): nur neu, wenn sich dieser Titel ändert – nicht bei jedem anderen Titel im Workspace.
  const unlinkedSettled = useSettled([state.titles.get(pageID)]);
  useEffect(() => {
    let alive = true;
    last.current = Date.now();
    void client.unlinkedMentions(pageID).then((r) => alive && setUnlinked(r), () => undefined);
    return () => {
      alive = false;
    };
  }, [client, pageID, tick, unlinkedSettled]);
  const list = useRef<HTMLUListElement>(null);
  const retry = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (linking || !failed) return;
    if (document.activeElement === document.body) retry.current?.focus();
    retry.current = null;
  }, [failed, linking]);
  const returnTo = useRef<{ id: string; trigger: Element } | null>(null);
  useLayoutEffect(() => {
    const pending = returnTo.current;
    if (!pending) return;
    returnTo.current = null;
    if (document.activeElement !== pending.trigger && document.activeElement !== document.body) return;
    const index = links.findIndex(p => p.id === pending.id);
    list.current?.children[index]?.querySelector("button")?.focus();
  }, [links]);
  if (links.length === 0 && unlinked.length === 0) return null;
  const link = (m: UnlinkedMentionInfo) => {
    if (linking) return;
    const trigger = document.activeElement;
    retry.current = trigger instanceof HTMLElement && trigger.closest(".unlinked") ? trigger : null;
    setLinking(m.blockID + ":" + m.start);
    setFailed(false);
    void client.command<boolean>({ op: "linkMention", blockID: m.blockID, start: m.start, length: m.length, pageID }).then(ok => {
      if (ok && trigger?.closest(".unlinked")) returnTo.current = { id: m.pageID, trigger };
      if (ok) retry.current = null;
      setFailed(!ok);
      setTick(n => n + 1);
    }, () => setFailed(true)).finally(() => setLinking(undefined));
  };
  return (
    <section className="backlinks" aria-label="Backlinks" data-testid="backlinks">
      {links.length > 0 ? <h2 className="t-meta backlinks-head">{links.length} {links.length === 1 ? "backlink" : "backlinks"}</h2> : null}
      <ul ref={list} className="backlinks-list">
        {links.map((p) => (
          <li key={p.id}>
            <BasedLinkRow label={p.title || "Untitled"} onClick={() => onOpenPage(p.id)} showKey
              icon={<IconView icon={p.icon} fallback={<Icon name={p.kind === "database" ? "database" : "page"} size={18} />} />} />
          </li>
        ))}
      </ul>
      {unlinked.length > 0 ? (
        <>
          <button type="button" className="t-meta backlinks-head backlinks-toggle" aria-expanded={showUnlinked} onClick={() => setShowUnlinked((v) => !v)} data-testid="unlinked-toggle">
            <Icon name="chevron" size={14} />{unlinked.length} unlinked {unlinked.length === 1 ? "mention" : "mentions"}
          </button>
          {failed && <span role="alert">Could not link this mention. Try again.</span>}
          {showUnlinked ? (
            <ul className="backlinks-list" data-testid="unlinked-list">
              {unlinked.map((m) => (
                <li key={`${m.blockID}:${m.start}`} className="unlinked">
                  <BasedLinkRow label={m.pageTitle || "Untitled"} onClick={() => onOpenPage(m.pageID)} showKey
                    icon={<Icon name="page" size={18} />} snippet={m.snippet} />
                  <BasedButton label="Link" variant="ghost" disabled={!!linking} busy={linking === m.blockID + ":" + m.start} ariaLabel={`Link the mention in ${m.pageTitle}`} onClick={() => link(m)} />
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
