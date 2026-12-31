// Tabs der Shell (wie Notion/Browser): erscheinen ab dem zweiten Tab über der Seite. Klick wechselt, Mittelklick
// oder × schließt, Ziehen sortiert um, + öffnet einen neuen Tab. Jeder Tab hat seinen eigenen Verlauf (router.ts).
import { BasedIconButton } from "@based/ui/astryx";
import { useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore, type DragEvent } from "react";
import { Icon, type IconName } from "../icons.js";
import { appIcon, appLook, appLooks } from "../apps/look.js";
import { sameRoute, type History, type Route } from "../shell/router.js";
import { objectDirectory } from "../shell/objectDirectory.js";
import { linkOf, objectOfRoute } from "../shell/objects.js";
import { beginDock } from "../shell/docking.js";
import { keyLabel } from "../shell/keyHints.js";
import { useTitles } from "../shell/shellState.js";
import type { StoreClient } from "../worker/client.js";
import { noteDragStart, releasedAsClick } from "../shell/clickSlop.js";

const DRAG_TYPE = "application/x-based-tab";

const directory = objectDirectory(() => undefined);
/** Personen, Dateien, Mails … tragen im Tab ihren Namen: zwei Tabs „Customer“ wären nicht zu unterscheiden. */
function objectTitle(r: Route): string | undefined {
  const ref = r.name === "page" ? undefined : objectOfRoute(r);
  return ref && (directory.get(linkOf({ type: ref.type, id: ref.id }))?.title || undefined);
}

export function routeTitle(r: Route, titles: ReadonlyMap<string, string>): string {
  const named = objectTitle(r);
  if (named) return named;
  switch (r.name) {
    case "page": return titles.get(r.id) || "Untitled";
    case "home": return "Home";
    case "trash": return "Trash";
    case "settings": return "Settings";
    case "graph": return "Graph";
    case "templates": return "Templates";
    case "chat": return "Chat";
    case "tasks": return "Tasks";
    case "team": return r.tab === "projects" ? "Projects" : "Agents";
    case "calendar": return "Calendar";
    case "calls": return r.voice ? "Voice notes" : "Meetings";
    case "call": return "Meeting";
    case "apps": return "Apps";
    case "app": return appLook(r.id)?.name ?? "App";
    case "customers": return "People";
    case "customer": return r.kind === "company" ? "Company" : "Person";
    case "connections": return "Connections";
    case "mail": return "Mail";
    case "foryou": return "For you";
    case "notifications": return "Inbox";
    case "drive": return "Drive";
    case "coding": return "Coding";
    case "library": return "Library";
    case "meetings": return "Meetings";
    case "agent": return "Agent";
    case "project": return "Project";
  }
}

/** Jeder Tab trägt das Icon seines Ziels (wie in der Seitenleiste), nicht pauschal das Haus. */
export function routeIcon(r: Route): IconName {
  switch (r.name) {
    case "page": return "page";
    case "home": return "home";
    case "trash": return "trash";
    case "settings": return "settings";
    case "graph": return "graph";
    case "templates": return "template";
    case "chat": return "chat";
    case "tasks": return "tasks";
    case "team": return r.tab === "projects" ? "folder" : "agent";
    case "calendar": return "calendar";
    case "calls": case "call": return "phone";
    case "apps": return "apps";
    case "app": return appIcon(appLook(r.id)?.icon);
    case "customers": return "buildings";
    case "customer": return r.kind === "company" ? "buildings" : "person";
    case "connections": return "link";
    case "mail": return "mail";
    case "foryou": return "bulb";
    case "notifications": return "inbox";
    case "drive": return "drive";
    case "coding": return "terminal";
    case "library": return "library";
    case "meetings": return "mic";
    case "agent": return "agent";
    case "project": return "teamspace";
  }
}

export function TabBar({ history, client }: { history: History; client: Pick<StoreClient, "subscribe" | "getState"> }) {
  const tabs = useSyncExternalStore(history.subscribe, () => history.tabs);
  // Nur die Titel der offenen Tabs: die Leiste bleibt still, wenn der Sync andere Seiten umbenennt.
  const titles = useTitles(client, tabs.map((t) => (t.route.name === "page" ? t.route.id : undefined)));
  const active = useSyncExternalStore(history.subscribe, () => history.activeID);
  // Geteilte Ansicht: die beiden Tabs nebeneinander tragen ein Zeichen; ein Knopf am Ende löst sie auf.
  const split = useSyncExternalStore(history.subscribe, () => history.split);
  const [drop, setDrop] = useState<{ id: string; after: boolean } | undefined>();
  const [, renamed] = useReducer((n: number) => n + 1, 0);
  const shown = tabs.length > 1;
  const selectedTab = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // The guard can defer or cancel a tab change. Follow the actual selection after React commits it.
    const tab = selectedTab.current;
    if (!tab) return;
    const focused = tab.ownerDocument.activeElement;
    if (focused?.matches('[role="tab"]') && focused.parentElement === tab.parentElement && focused !== tab) {
      tab.focus({ preventScroll: true });
    }
    tab.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active, shown]);
  useSyncExternalStore(appLooks.subscribe, appLooks.get);
  useEffect(() => shown ? directory.subscribe?.(renamed) : undefined, [shown]);
  if (!shown) return null;

  const neighbor = tabs.find((t) => !sameRoute(t.route, history.route));
  const onDragOver = (e: DragEvent<HTMLDivElement>, id: string) => {
    if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const box = e.currentTarget.getBoundingClientRect();
    const after = e.clientX > box.left + box.width / 2;
    if (drop?.id !== id || drop.after !== after) setDrop({ id, after });
  };
  const onDrop = (e: DragEvent<HTMLDivElement>, id: string) => {
    const dragged = e.dataTransfer.getData(DRAG_TYPE);
    setDrop(undefined);
    if (!dragged) return;
    e.preventDefault();
    // Feedback 20. 11.: kurz „gezogen“ und auf sich selbst losgelassen = Klick (shell/clickSlop.ts)
    if (dragged === id && releasedAsClick(e)) {
      history.activate(id);
      return;
    }
    const from = tabs.findIndex((t) => t.id === dragged);
    const box = e.currentTarget.getBoundingClientRect();
    const slot = tabs.findIndex((t) => t.id === id) + (e.clientX > box.left + box.width / 2 ? 1 : 0);
    history.move(dragged, slot > from ? slot - 1 : slot);
  };

  return (
    <div className="tabbar" role="tablist" aria-label="Tabs">
      {tabs.map((t, i) => {
        // BSD-270: ⌘1–⌘8 für die ersten Tabs, ⌘9 immer für den letzten (Plakette nur beim Halten von ⌘)
        const digit = i < 8 ? i + 1 : i === tabs.length - 1 ? 9 : undefined;
        const title = routeTitle(t.route, titles);
        const selected = t.id === active;
        const mark = drop?.id === t.id ? (drop.after ? " drop-after" : " drop-before") : "";
        return (
          <div
            key={t.id}
            ref={selected ? selectedTab : null}
            role="tab"
            aria-selected={selected}
            aria-label={title}
            tabIndex={selected ? 0 : -1}
            className={"tab" + (selected ? " active" : "") + (split && (t.id === split.left.id || t.id === split.right.id) ? " paired" : "") + mark}
            data-pane={split ? (t.id === split.left.id ? "left" : t.id === split.right.id ? "right" : undefined) : undefined}
            title={title}
            draggable
            data-tab-id={t.id}
            onClick={(e) => e.altKey ? history.dock({ tab: t.id }, "right") : history.activate(t.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                history.activate(t.id);
              } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                e.preventDefault();
                history.cycle(e.key === "ArrowRight" ? 1 : -1);
              }
            }}
            onMouseDown={(e) => e.button === 1 && e.preventDefault()}
            onAuxClick={(e) => {
              if (e.button !== 1) return;
              e.preventDefault();
              history.close(t.id);
            }}
            onDragStart={(e) => {
              noteDragStart(e);
              beginDock(e, { tab: t.id });
              e.dataTransfer.setData(DRAG_TYPE, t.id);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => onDragOver(e, t.id)}
            onDragLeave={() => setDrop(undefined)}
            onDrop={(e) => onDrop(e, t.id)}
            onDragEnd={() => setDrop(undefined)}
          >
            <Icon name={split && (t.id === split.left.id || t.id === split.right.id) ? "split" : routeIcon(t.route)} size={14} />
            <span className="tab-title">{title}</span>
            {digit ? <span className="key-badge" aria-hidden="true">{keyLabel(String(digit))}</span> : null}
            <button
              type="button"
              className="tab-close"
              aria-label="Close tab"
              title="Close tab (⌘W)"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                history.close(t.id);
              }}
            >
              <Icon name="close" size={12} />
            </button>
          </div>
        );
      })}
      <button type="button" className="icon-btn ghost tab-new" aria-label="New tab" title="New tab (⌘T)" onClick={() => history.openTab()}>
        <Icon name="plus" size={16} />
      </button>
      {split ? (
        <BasedIconButton label="Close split view" testID="split-close" icon={<Icon name="collapse" size={18} />} onClick={() => history.closeSplit()} />
      ) : neighbor ? (
        <BasedIconButton label="Pair with another tab" tooltip={"Open beside this tab: " + routeTitle(neighbor.route, titles)} testID="split-open" icon={<Icon name="split" size={18} />} onClick={() => history.dock({ tab: neighbor.id }, "right")} />
      ) : null}
    </div>
  );
}
