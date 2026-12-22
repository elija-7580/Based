// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { BasedKeys } from "@based/ui/astryx";
import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { keyHints } from "../shell/keyHints.js";
import { chordHint, ownsPlainKeys } from "../shell/goKeys.js";
import { idleFocus } from "../shell/idleFocus.js";
import { listSupport, scopeOf } from "../shell/keymap.js";
import { workspaceKeys } from "../shell/jumpKeys.js";
import { readBindings } from "../shell/createPrefs.js";
import "./commands.css";

const CHORD_GROUP: Record<string, string> = { g: "Go to", s: "Split view" };

const CALL_LISTS = ["calls-view-all", "calls-view-meetings", "calls-view-voice"];
const PEOPLE_LISTS = ["customers-nav-people", "customers-nav-companies", "customers-nav-sales", "customers-nav-pipelines"];

type Props = { ai: boolean; commands: readonly { id: string }[] };

function InlineHints({ ai, commands }: Props) {
  const focus = document.activeElement;
  const scope = scopeOf(focus);
  const plain = !ownsPlainKeys(focus);
  const registry = new Map(workspaceKeys(ai).map(entry => [entry.id, entry.keys]));
  const results: ReactNode[] = [];
  const active = document.querySelector(".panel[data-active], .panel:not([data-pane])");
  const modal = document.querySelector("dialog[open], [role=dialog][aria-modal=true]");
  // Insert into controls, never the editable DOM. Position the one active editing hint
  // against its row. These portals move with their controls when the user scrolls.
  function add(target: Element | null | undefined, id: string, choice?: number) {
    const keys = choice === undefined ? registry.get(id) : registry.get(id)?.split(" / ")[choice];
    if (!target || !keys || target.matches(":disabled, [aria-disabled=true]") || target.closest("[inert], [hidden], [aria-hidden=true]")) return;
    if (modal && !modal.contains(target)) return;
    const host = target.matches("input, textarea, [contenteditable=true]") ? target.parentElement : target;
    if (!host || host.closest("[contenteditable=true]") || !host.getClientRects().length) return;
    const row = id.startsWith("list.") || target.matches(".bx2-block, [data-editable-id], [role=gridcell], [role=treeitem], #home-ask, [data-testid=block-editor], [role=grid]");
    results.push(createPortal(<span className="command-hint" data-key-target={id} data-row={row || undefined} aria-hidden="true">
      <BasedKeys keys={keys} />
    </span>, host, String(results.length)));
  }

  if (!modal) {
    const direct = readBindings(commands).direct;
    const navKeys: Record<string, string> = { search: "quickFind", create: direct ? "go.create" : "palette", settings: "settings", chat: "chat" };
    for (const button of document.querySelectorAll<HTMLElement>("nav.sidebar [data-nav-id]")) {
      const id = button.dataset.navId!;
      let key = navKeys[id] ?? "go." + id;
      if (id === "home" && !plain) key = "home";
      if (key.startsWith("go.") && !plain) continue;
      if (key === "quickFind" && scope === "editor" && !document.getSelection()?.isCollapsed) continue;
      add(button, key);
    }
    for (const button of document.querySelectorAll("[data-testid=sidebar-hide], [data-testid=sidebar-show]")) add(button, "toggleSidebar");
    add(document.querySelector("[data-testid=workspace-chat]"), "chat");
    if (plain) {
      add(document.querySelector("[data-testid=sidebar-meetings]"), "go.meetings");
      add(document.querySelector("[data-testid=sidebar-people]"), "go.customers");
      add(document.querySelector("[data-testid=sidebar-drive]"), "go.drive");
      add(active?.querySelector("#home-ask"), "home.ask");
      add(active?.querySelector(".drive-search input"), "drive.find");
      add(active?.querySelector(".mail-search input"), "mail.search");
      add(active?.querySelector(".mail-head button[data-variant=primary]"), "mail.compose");
      const list = focus?.closest("[data-list-keys]") ?? active?.querySelector(".home-list");
      if (list && listSupport(list)?.has("open")) {
        const selected = list.querySelector('[aria-selected=true], [data-cursor], .lib-title:focus');
        if (selected) add(selected, "list.open");
      }
      // Calls und People: Listen in der Leiste (oder der Umschalter im Kopf) und die Reiter einer Seite
      if (active?.querySelector("[data-testid=calls-screen]")) CALL_LISTS.forEach((id, i) => add(document.querySelector(`[data-testid=${id}]`), "calls.lists", i));
      if (active?.querySelector("[data-testid=customers-screen]")) PEOPLE_LISTS.forEach((id, i) => add(document.querySelector(`[data-testid=${id}]`), "people.lists", i));
      for (const [screen, id] of [["calls-screen", "calls.lists"], ["call-screen", "calls.lists"], ["customers-screen", "people.lists"], ["customer-screen", "people.lists"]] as const) {
        const tabs = active?.querySelectorAll(`[data-testid=${screen}] .based-switcher [role=radio]`) ?? [];
        tabs.forEach((tab, i) => add(tab, id, i));
      }
      add(active?.querySelector(".calls-search input"), "calls.search", 0);
      add(active?.querySelector(".cust-search input"), "people.search", 0);
      const calendar = active?.querySelector(".cal-planner");
      if (calendar) {
        add(calendar.querySelector('button[aria-label^="Previous "]'), "calendar.week", 0);
        add(calendar.querySelector('button[aria-label^="Next "]'), "calendar.week", 1);
        add(calendar.querySelector('button[aria-label="Search events"]'), "calendar.find");
        for (const [index, item] of [...calendar.querySelectorAll(".cal-controls .based-switcher [role=radio]")].entries()) {
          add(item, "calendar.views", index);
        }
        for (const button of calendar.querySelectorAll(".cal-selected button")) {
          if (button.textContent === "Meeting notes") add(button, "calendar.notes");
          if (button.textContent === "Open" || button.textContent?.startsWith("Move ")) add(button, "calendar.edit");
        }
        for (const button of calendar.querySelectorAll(".cal-toolbar button")) {
          if (button.textContent?.startsWith("Today")) add(button, "calendar.today");
          if (button.textContent?.startsWith("New event")) add(button, "calendar.new");
        }
      }
    }
    // Bedienelemente, die ihre Taste selbst nennen: `data-key-hint="dates.zoom:0"` = erste Taste des Eintrags. Tasten
    // einer Datenbank mitten im Text gelten nur, wenn der Fokus in ihr steht (layouts/dateViewKeys.ts).
    const dates = focus?.closest(".dbui-root")?.querySelector(".dbui-timeline, .dbui-calendar") ?? (idleFocus(focus) ? active?.querySelector(".dbui-root:not(.inline) :is(.dbui-timeline, .dbui-calendar)") : undefined);
    for (const el of dates?.querySelectorAll<HTMLElement>("[data-key-hint]") ?? []) {
      const [id, choice] = el.dataset.keyHint!.split(":");
      add(el, id!, choice === undefined ? undefined : Number(choice));
    }
    const note = active?.querySelector(".home-notes-row");
    add(note?.querySelector("button"), direct === "page" ? "palette" : "newPage");
    add(note?.querySelector(".home-search button"), "quickFind");
    add(active?.querySelector('.topbar button[aria-label="Back"]'), "back");
    add(active?.querySelector('.topbar button[aria-label="Forward"]'), "forward");
    if (scope === "graph") {
      const zoom = active?.querySelector(".gx-zoom");
      add(zoom?.querySelector('[aria-label="Zoom in"]'), "graph.zoom", 0);
      add(zoom?.querySelector('[aria-label="Zoom out"]'), "graph.zoom", 1);
      add([...zoom?.querySelectorAll("button") ?? []].find(b => b.textContent?.startsWith("Fit")), "graph.fit");
    }
    if (focus?.matches(".wb-root:not([data-editing], [data-present], [data-tool=text])")) {
      for (const button of focus.querySelectorAll<HTMLElement>('[data-testid^="board-tool-"]')) {
        add(button, "whiteboard." + button.dataset.testid?.slice("board-tool-".length));
      }
    }
  }
  if (focus?.matches("[data-editable-id]")) add(focus, "editor.slash");
  else if (scope === "blocks") add(focus?.querySelector(".bx2-block[data-selected]") ?? focus, "blocks.edit");
  else if (scope === "sidebar" && focus?.matches("[role=treeitem]")) add(focus, "sidebar.menu");
  else if (scope === "database" && focus?.matches("[role=grid], [role=gridcell]")) {
    const selected = focus.getAttribute("aria-activedescendant");
    add((selected && document.getElementById(selected)) || focus.querySelector('[role=gridcell][aria-selected=true]') || focus, "db.edit");
  }
  return <>{results}</>;
}

export function ShortcutHud(props: Props) {
  const shown = useSyncExternalStore(keyHints.subscribe, keyHints.get);
  const chord = useSyncExternalStore(chordHint.subscribe, chordHint.get);
  if (shown) return <InlineHints {...props} />;
  const group = chord && CHORD_GROUP[chord];
  if (!group) return null;
  // Keep the second-key chooser for an already started G or S sequence.
  const follow = workspaceKeys(props.ai).filter(e => e.group === group && e.keys.toLowerCase().startsWith(`${chord} `));
  return (
    <div className="keys-hud" data-jumps={chord === "g" ? "" : undefined} aria-hidden="true" data-testid="chord-hud">
      <div className="keys-hud-group">
        <div className="keys-group-title t-meta">{group}</div>
        {follow.map(e => (
          <div key={e.id} className="keys-row">
            <span className="keys-label">{e.label}</span>
            <BasedKeys keys={e.keys} />
          </div>
        ))}
      </div>
    </div>
  );
}
