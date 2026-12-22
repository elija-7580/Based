// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verbindungen (Elija 11.12.2026): eine Seite für alles, was Based mit der Außenwelt verbindet. Oben die Suche, dann
// die bestehenden Verbindungen in drei Gruppen (Mail & calendar, Agent tools, AI models) mit ihrem Zustand
// (connected, paused, reconnect), darunter, was sich noch verbinden lässt. Die Suche filtert beides. Woher die Zeilen
// kommen, steht in ./sources.ts (Registry) und ./builtin.tsx; gerechnet wird in ./model.ts.
import { AreaActions } from "../shell/AreaActions.js";
import { guarded } from "../shell/ViewBoundary.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { BasedSwitcher, BasedButton, BasedConfirm, BasedDialog, BasedField, BasedMenu, BasedPicker, BasedToast, type BasedMenuItem } from "@based/ui/astryx";
import { openOverlay } from "@based/ui/native";
import { ownsPlainKeys } from "../shell/goKeys.js";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as FieldKey, useContext } from "react";
import { ActivePane } from "../shell/areaSidebar.js";
import { Icon } from "../icons.js";
import { syncConfig } from "../shell/storage.js";
import { isGuest } from "../shell/guest.js";
import type { Route } from "../shell/router.js";
import { AI_OPTION, aiSetting } from "../shell/ai.js";
import type { StoreClient } from "../worker/client.js";
import { MARKET_ORDER, registerBuiltinConnections } from "./builtin.js";
import { registerServerAgentConnections } from "./serverAgents.js";
import { serverLabel, ACCESS_LABEL, grouped, listKey, marketplace, mergeAccounts, moveRow, primaryAction, searchConnections, searchOffers, sortConnections, STATE_LABEL, summary } from "./model.js";
import { connectIntent } from "./intent.js";
import { connectionSources, type ConnectionAction, type ConnectionItem, type ConnectionOffer } from "./sources.js";
import { SetupDialog } from "./SetupDialog.js";
import { ConnectionIcon, providerCatalog, ProviderMenus } from "./ProviderMenus.js";
import "./connections.css";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Open =
  | { kind: "add"; offer: ConnectionOffer }
  | { kind: "edit"; name: string; Edit: NonNullable<ConnectionItem["Edit"]> }
  | { kind: "confirm"; name: string; action: ConnectionAction };

export interface ConnectionsScreenProps {
  client: StoreClient;
  /** In den Einstellungen: die Seite dort hat schon Titel und Rand. */
  embedded?: boolean;
  setup?: "welcome" | "guided";
  navigate?: (route: Route) => void;
}

export const ConnectionsScreen = guarded("ConnectionsScreen", ConnectionsScreenContent);
function ConnectionsScreenContent({ client, embedded = false, setup, navigate }: ConnectionsScreenProps) {
  registerBuiltinConnections(client);
  registerServerAgentConnections();
  const version = useSyncExternalStore(connectionSources.subscribe, connectionSources.getVersion);
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Open>();
  const [busy, setBusy] = useState<string>();
  const [note, setNote] = useState<string>();
  const hideNote = useCallback(() => setNote(undefined), []);
  useEffect(() => { connectionSources.refresh(); }, []);

  // `version` ist der Stand der Quellen: ändert er sich, wird neu gelesen.
  const all = useMemo(() => sortConnections(mergeAccounts(connectionSources.items())), [version]);
  const offers = useMemo(() => connectionSources.offers(), [version]);
  // Aus einem anderen Bereich gekommen (Drive → „Connect Google Drive“): gleich dessen Dialog öffnen.
  useEffect(() => {
    const want = connectIntent.take();
    const offer = want ? offers.find((o) => o.id === want) : undefined;
    if (offer) setOpen({ kind: "add", offer });
  }, []);
  const view = { ai };
  const [scope, setScope] = useState("all");
  const mcp = ai && scope === "mcp";
  const [browse, setBrowse] = useState(false);
  const searching = query.trim() !== "";
  const showOffers = !mcp || browse || searching;
  const custom = ai ? offers.find((o) => o.id === "tool:custom") : undefined;
  const visible = grouped(all, view).flatMap((g) => g.items).filter((i) => !mcp || i.id.startsWith("tool:"));
  const catalog = mcp ? offers.filter((o) => o.id.startsWith("tool:") && o !== custom) : offers;
  const groups = grouped(searchConnections(visible, query), view);
  const [category, setCategory] = useState("all");
  const sections = marketplace(catalog, { ...view, order: MARKET_ORDER });
  const listing = !mcp && !searching && category === "all" ? providerCatalog(catalog) : catalog;
  const available = !showOffers ? [] : marketplace(searchOffers(listing, query), { ...view, order: MARKET_ORDER, ...(category !== "all" ? { category } : {}) });
  const offerCount = available.reduce((n, g) => n + g.items.length, 0);

  // 11.12.2026: Aktionen laufen nacheinander statt verworfen zu werden. Vorher ging ein zweites p (fortsetzen) verloren,
  // wenn die Zeile schon „Paused“ zeigte, das erste Anhalten aber noch nicht ganz fertig war.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const run = (item: ConnectionItem, action: ConnectionAction) => {
    setBusy(item.id);
    const next = queue.current.then(() => action.run()).catch((e: unknown) => setNote(message(e)));
    queue.current = next;
    void next.finally(() => { if (queue.current === next) setBusy(undefined); });
  };
  const pick = (item: ConnectionItem, action: ConnectionAction) => (action.danger ? setOpen({ kind: "confirm", name: item.name, action }) : run(item, action));
  const menu = (item: ConnectionItem): BasedMenuItem[] => [
    ...(item.Edit ? [{ label: "Edit…", onSelect: () => setOpen({ kind: "edit", name: item.name, Edit: item.Edit! }) }] : []),
    ...item.actions.filter((a) => !a.danger).map((a) => ({ label: a.label, onSelect: () => pick(item, a) })),
    {},
    ...item.actions.filter((a) => a.danger).map((a) => ({ label: a.label, danger: true, onSelect: () => pick(item, a) })),
  ];
  const done = (text?: string) => { setOpen(undefined); if (text) setNote(text); };

  // Tastatur (wie Home und Notifications): j/k oder Pfeile wandern durch Verbundenes und Verbindbares, Enter öffnet,
  // p hält an oder setzt fort, r verbindet neu, ⌫ entfernt (mit Rückfrage), Esc löst die Auswahl. „/“, „c“, „g“ und „s“ gehören der Hülle.
  const [current, setCurrent] = useState<string>();
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rows = [...groups.flatMap((g) => g.items.map((i) => ({ key: i.id, item: i }))), ...available.flatMap((g) => g.items.map((o) => ({ key: "add:" + o.id, offer: o })))];
  const live = useRef({ rows, current, busy: open !== undefined });
  live.current = { rows, current, busy: open !== undefined };
  const select = (key: string | undefined) => {
    setCurrent(key);
    if (key) queueMicrotask(() => listRef.current?.querySelector(`[data-row="${CSS.escape(key)}"]`)?.scrollIntoView({ block: "nearest" }));
  };
  const act = useRef({ run, pick, select, setOpen });
  act.current = { run, pick, select, setOpen };
  // Codex-Review F08: in der geteilten Ansicht hört nur die aktive Hälfte auf die Tasten
  const paneActive = useContext(ActivePane);
  useEffect(() => {
    if (!paneActive) return;
    const onKey = (e: KeyboardEvent) => {
      const cmd = listKey(e);
      const { rows, current, busy } = live.current;
      // ⌫ ohne Textfeld hält die App immer an (WebKit ginge sonst zurück): das zählt hier nicht als verbraucht.
      if (!cmd || busy || (e.defaultPrevented && cmd !== "remove")) return;
      // Ein eben geschlossener Dialog ist schon unsichtbar (display: none), trägt aber bis zum nächsten Effekt noch `open`
      // und den Fokus. In WebKit kam die erste Taste danach (Esc, End …) oft genau dann: sie zählt jetzt für die Liste.
      const raw = e.target as Element | null;
      const holder = raw?.closest?.("dialog");
      const target = holder && !shown(holder) ? null : raw;
      // Textfelder, Menüs, Dialoge und Tabellen behalten ihre Tasten (dieselbe Regel wie in der Hülle).
      if (ownsPlainKeys(target)) return;
      // Enter auf einem Knopf mit Fokus drückt den Knopf, nicht die gewählte Zeile.
      if (cmd === "open" && target?.closest?.("button, a")) return;
      if (e.repeat && cmd !== "next" && cmd !== "prev") return;
      // Geschlossene Dialoge bleiben im DOM (<dialog> ohne open): nur offene zählen.
      if (openOverlay(document, "[role=menu], [role=listbox]") || Array.from(document.querySelectorAll("dialog[open]")).some(shown)) return;
      const row = rows.find((r) => r.key === current);
      const item = row && "item" in row ? row.item : undefined;
      const byID = (id: string) => item?.actions.find((a) => a.id === id);
      const go = () => { e.preventDefault(); };
      if (cmd === "next" || cmd === "prev") { go(); (document.activeElement as HTMLElement | null)?.blur?.(); act.current.select(moveRow(rows.map((r) => r.key), current, cmd === "next" ? 1 : -1)); return; }
      if (cmd === "first" || cmd === "last") { if (rows.length) { go(); act.current.select(rows[cmd === "first" ? 0 : rows.length - 1]!.key); } return; }
      if (cmd === "leave") { if (current !== undefined) { go(); act.current.select(undefined); } return; }
      if (!row) return;
      if (cmd === "open") {
        go();
        if ("offer" in row) return act.current.setOpen({ kind: "add", offer: row.offer });
        // An MCP row opens details even if disconnected. Reconnect has a separate action.
        if (row.item.id.startsWith("tool:") && row.item.Edit) {
          return act.current.setOpen({ kind: "edit", name: row.item.name, Edit: row.item.Edit });
        }
        const first = primaryAction(row.item);
        if (first?.kind === "edit") act.current.setOpen({ kind: "edit", name: row.item.name, Edit: row.item.Edit! });
        else if (first) act.current.run(row.item, byID(first.id)!);
        return;
      }
      const action = cmd === "pause" ? byID("pause") ?? byID("resume") : cmd === "reconnect" ? byID("reconnect") : byID("remove");
      if (item && action) { go(); act.current.pick(item, action); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paneActive]);
  // Aus der Suche: ↓ oder Enter geht in die Liste, Esc leert erst das Feld und gibt es dann frei.
  const onSearchKey = (e: FieldKey<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "Enter") {
      e.preventDefault();
      e.currentTarget.blur();
      select(rows[0]?.key);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (query) { setQuery(""); setCurrent(undefined); }
      else e.currentTarget.blur();
    }
  };

  const search = (
    <span className="conn-search" data-testid="connections-search">
      <BasedField label="Search connections" labelHidden type="search" placeholder="Search connections" value={query} onChange={(v) => { setQuery(v); setCurrent(undefined); }} inputRef={searchRef} onKeyDown={onSearchKey} />
    </span>
  );

  const categoryPicker = (
    <BasedPicker label="Category" testID="connections-category" value={category} defaultValue="all" onChange={(v) => { setCategory(v); setCurrent(undefined); }}
    options={[{ id: "all", label: "All" }, ...sections.map((g) => ({ id: g.id, label: g.title }))]} />
  );

  const status = useSyncExternalStore(client.subscribe, () => client.getState().status);
  const target = syncConfig.get();
  const body = (
    <>
      {!embedded ? (
        <AreaActions><p className="t-meta area-count" data-head-count="" data-testid="connections-count">{summary(visible)}</p></AreaActions>
      ) : null}
      {navigate && !isGuest() ? <div className="conn-bar" data-testid="connection-host">
        <span className="t-desc">Workspace · {target ? serverLabel(target.url) : "This device"} · {status.sync ?? status.state}</span>
        <BasedButton label="Guided setup" onClick={() => navigate({ name: "connections", setup: "guided" })} />
        <BasedButton label="Cloud storage" variant="ghost" onClick={() => navigate({ name: "drive" })} />
        <BasedButton label="Sync & server" variant="ghost" onClick={() => navigate({ name: "settings", page: "sync" })} />
        <BasedButton label="Apps with access" variant="ghost" onClick={() => navigate({ name: "settings", page: "ai-apps" })} />
      </div> : null}
      {ai ? <div className="conn-bar">
        <BasedSwitcher label="Connections view" value={scope} onChange={(v) => { setScope(v); setBrowse(false); setCurrent(undefined); setCategory("all"); setQuery(""); }}
          items={[{ id: "all", label: "All connections" }, { id: "mcp", label: "MCP servers" }]} />
        {custom && mcp ? <BasedButton label="Add MCP server" icon={<Icon name="plus" />} onClick={() => setOpen({ kind: "add", offer: custom })} /> : null}
      </div> : null}
      {navigate && !mcp && !searching && category === "all" && !isGuest()
        ? <ProviderMenus ai={ai} offers={offers} connections={visible} navigate={navigate}
            onAdd={(offer) => setOpen({ kind: "add", offer })} onAction={pick} /> : null}
      {mcp ? <p className="t-desc conn-explain">Open a server to check its address and who can use its tools. For apps that access Based, choose “Apps with access”.</p>
        : !ai && AI_OPTION && navigate && !isGuest() ? <div className="conn-bar">
          <span className="t-desc">To use external MCP servers in chat, enable AI.</span>
          <BasedButton label="Agents & AI" variant="ghost" onClick={() => navigate({ name: "settings", page: "agents" })} />
        </div> : null}
      <div className="conn-bar">
        {search}{showOffers ? categoryPicker : null}
        {mcp && !searching && catalog.length ? <BasedButton label={browse ? "Hide integrations" : "Browse integrations"}
          onClick={() => { setBrowse(!browse); setCategory("all"); setCurrent(undefined); }} /> : null}
        {embedded ? <span className="t-meta conn-count" data-testid="connections-count">{summary(visible)}</span> : null}
      </div>
      <AreaKeys testID="connections-keys" hints={[{ keys: "J / K", label: "move" }, { keys: "Enter", label: "open" }, { keys: "P", label: "pause or resume" }, { keys: "R", label: "reconnect" }, { keys: "Backspace", label: "remove" }]} />

      {visible.length === 0 && !searching ? (
        <p className="t-desc conn-empty" data-testid="connections-empty">
          {mcp ? "No MCP servers yet. Add a server by address or browse integrations." : "Nothing is connected yet. Choose an app below to get started."}
        </p>
      ) : null}

      {groups.map((g) => (
        <section key={g.id} className="conn-group" aria-label={g.title} data-testid={`connections-${g.id}`}>
          <h2 className="t-meta conn-title">{mcp ? "Your MCP servers" : g.title}</h2>
          <ul className="group lines">
            {g.items.map((item) => {
              const fix = item.state === "reconnect" ? item.actions.find((a) => a.id === "reconnect") : undefined;
              const second = [item.detail, item.stateText].filter(Boolean).join(" · ");
              return (
                <li key={item.id} className="row conn-row" aria-label={item.name} data-testid="connection" data-state={item.state} aria-busy={busy === item.id || undefined} data-row={item.id} aria-current={current === item.id || undefined}
                  onClick={(e) => {
                    const el = e.target as Element;
                    if (!e.currentTarget.contains(el) || el.closest("button, a, .conn-menu")) return;
                    if (item.Edit) setOpen({ kind: "edit", name: item.name, Edit: item.Edit });
                    else e.currentTarget.querySelector<HTMLButtonElement>(".conn-menu button")?.click();
                  }}>
                  <span className="tile"><ConnectionIcon offer={item.offerID ?? (item.group === "models" ? item.id : undefined)} fallback={item.icon} /></span>
                  <span className="grow conn-text">
                    <strong title={item.name}>{item.name}</strong>
                    {second ? <span className="t-desc" title={second} data-testid="connection-detail">{second}</span> : null}
                  </span>
                  <span className="conn-side">
                    <span className="conn-state" data-state={item.state} data-testid="connection-state">{STATE_LABEL[item.state]}</span>
                    {mcp && item.Edit ? <BasedButton label="Details" ariaLabel={"Details for " + item.name}
                      onClick={() => setOpen({ kind: "edit", name: item.name, Edit: item.Edit! })} /> : null}
                    {fix ? <BasedButton label={fix.label} ariaLabel={`${fix.label} ${item.name}`} onClick={() => run(item, fix)} busy={busy === item.id} /> : null}
                    <span className="conn-menu" data-testid="connection-menu"><BasedMenu label="Manage" variant="ghost" align="end" items={menu(item)} /></span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      {available.length ? (
        <section className="conn-group" aria-label="Marketplace" data-testid="connections-available">
          <div className="conn-market-head">
            <h2 className="t-heading conn-add-title">{mcp ? "Available MCP integrations" : "Marketplace"}</h2>
            <span className="t-meta" data-testid="connections-offer-count">{offerCount === 1 ? "1 app" : `${offerCount} apps`}</span>
          </div>
          {available.map((g) => (
            <div key={g.id} className="conn-group">
              <h3 className="t-meta conn-title">{g.title}</h3>
              <ul className="group lines" aria-label={`Add to ${g.title}`}>
                {g.items.map((o) => (
                  <li key={o.id} className="row conn-row" aria-label={o.name} data-testid="connection-offer" data-row={"add:" + o.id} aria-current={current === "add:" + o.id || undefined}
                    onClick={(e) => { if (!(e.target as Element).closest("button")) setOpen({ kind: "add", offer: o }); }}>
                    <span className="tile"><ConnectionIcon offer={o.id} fallback={o.icon} /></span>
                    <span className="grow conn-text">
                      <strong title={o.name}>{o.name}</strong>
                      <span className="conn-sub"><span className="t-desc" title={o.purpose}>{o.purpose}</span>
                      {o.access || o.how ? <span className="t-meta conn-how" data-testid="connection-how">{[o.access ? ACCESS_LABEL[o.access] : undefined, o.how].filter(Boolean).join(" · ")}</span> : null}</span>
                    </span>
                    <BasedButton label="Connect" ariaLabel={`Connect ${o.name}`} onClick={() => setOpen({ kind: "add", offer: o })} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ) : null}

      {searching && groups.length === 0 && available.length === 0 ? (
        <p className="t-desc conn-empty" data-testid="connections-no-results">Nothing matches “{query.trim()}”.{ai ? " You can connect any other tool as a custom MCP server." : ""}</p>
      ) : null}

      {setup && navigate && !isGuest() && !open ? <SetupDialog items={all} offers={offers} ai={ai}
        onClose={() => navigate(setup === "welcome" ? { name: "home" } : { name: "connections" })} /> : null}
      {open?.kind === "add" ? (
        <BasedDialog open onClose={() => setOpen(undefined)} title={`Connect ${open.offer.name}`} form width={480} testID="connection-dialog">
          {/* Nach dem Hinzufügen steht die neue Verbindung oben; die alte Auswahl (das Angebot) wird gelöst, damit j sie wählt.
              Vorher hing das an einem Esc direkt nach dem Schließen, das WebKit manchmal noch dem Dialog gab. */}
          <open.offer.Form onDone={(text) => {
            if (mcp) { setBrowse(false); setQuery(""); setCategory("all"); }
            setCurrent(undefined);
            done(text);
          }} onCancel={() => setOpen(undefined)} />
        </BasedDialog>
      ) : null}
      {open?.kind === "edit" ? (
        <BasedDialog open onClose={() => setOpen(undefined)} title={`Edit ${open.name}`} form width={480} testID="connection-dialog">
          <open.Edit onDone={done} />
        </BasedDialog>
      ) : null}
      <BasedConfirm open={open?.kind === "confirm"} onClose={() => setOpen(undefined)} title={open?.kind === "confirm" ? `${open.action.label} ${open.name}?` : ""}
        description={open?.kind === "confirm" ? open.action.confirm ?? "This cannot be undone." : ""} actionLabel={open?.kind === "confirm" ? open.action.label : "Remove"}
        onConfirm={async () => { if (open?.kind === "confirm") await Promise.resolve(open.action.run()).catch((e: unknown) => setNote(message(e))); }} />
      <BasedToast open={note !== undefined} onClose={hideNote} testID="connections-message">{note}</BasedToast>
    </>
  );

  if (embedded) return <div className="conn" data-testid="connections" ref={listRef} data-arrow-nav="off" data-list-keys="">{body}</div>;
  return (
    <div className="content" data-testid="connections-screen">
      <div className="column conn" data-testid="connections" ref={listRef} data-arrow-nav="off" data-list-keys="">{body}</div>
    </div>
  );
}

/** Sichtbar, nicht nur offen: Astryx blendet einen geschlossenen Dialog sofort aus und ruft `close()` erst im Effekt danach. */
function shown(el: Element): boolean {
  return typeof (el as HTMLElement).checkVisibility === "function" ? (el as HTMLElement).checkVisibility() : getComputedStyle(el).display !== "none";
}
