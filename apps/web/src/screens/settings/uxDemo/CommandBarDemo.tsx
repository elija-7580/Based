// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useMemo, useState, type KeyboardEvent } from "react";
import { BasedButton, BasedField, BasedSwitcher } from "@based/ui/astryx";
import { Icon } from "../../../icons.js";
import { COMMAND_ENTRIES, type CommandEntry, type DemoContextKind } from "./mockData.js";

interface CommandBarDemoProps {
  onNotify: (message: string) => void;
  onToggleTheme: () => void;
  onToggleDensity: () => void;
}

const CONTEXT_LABELS: Record<DemoContextKind, string> = {
  task: "Task · BAS-104",
  mail: "Mail · Contract draft v3",
  page: "Page · Q1 Launch Plan",
};

export function CommandBarDemo({ onNotify, onToggleTheme, onToggleDensity }: CommandBarDemoProps) {
  const [mode, setMode] = useState<"proposed" | "current">("proposed");
  const [context, setContext] = useState<DemoContextKind>("mail");
  const [query, setQuery] = useState("");
  const [subParent, setSubParent] = useState<CommandEntry | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const visibleEntries = useMemo(() => {
    const raw = query.trim().toLowerCase();
    let pool = COMMAND_ENTRIES.filter((entry) => !entry.contexts || entry.contexts.includes(context));
    if (mode === "current") {
      pool = pool.filter((entry) => entry.group === "Pages" || entry.group === "Navigate");
    }
    if (!raw) return pool;
    if (raw.startsWith(">")) {
      const term = raw.slice(1).trim();
      return pool.filter((e) => (e.group === "Context" || e.group === "Shell") && `${e.label} ${e.subtitle}`.toLowerCase().includes(term));
    }
    if (raw.startsWith("@")) {
      const term = raw.slice(1).trim();
      return pool.filter((e) => e.group === "People" && `${e.label} ${e.subtitle}`.toLowerCase().includes(term));
    }
    if (raw.startsWith("/")) {
      const term = raw.slice(1).trim();
      return pool.filter((e) => e.group === "Pages" && `${e.label} ${e.subtitle}`.toLowerCase().includes(term));
    }
    return pool.filter((e) => `${e.label} ${e.subtitle} ${e.group}`.toLowerCase().includes(raw));
  }, [context, mode, query]);

  const subEntries = useMemo(() => {
    if (!subParent?.subActions) return [];
    const term = query.trim().toLowerCase();
    if (!term) return subParent.subActions;
    return subParent.subActions.filter((a) => a.label.toLowerCase().includes(term));
  }, [query, subParent]);

  const activeListLength = subParent ? subEntries.length : visibleEntries.length;
  const clampedIndex = Math.min(activeIndex, Math.max(0, activeListLength - 1));
  const selectedEntry = subParent ?? visibleEntries[clampedIndex] ?? visibleEntries[0];

  const runEntry = (entry: CommandEntry) => {
    if (entry.subActions && mode === "proposed") {
      setSubParent(entry);
      setQuery("");
      setActiveIndex(0);
      return;
    }
    if (entry.id === "sh-theme") {
      onToggleTheme();
      onNotify("Switched theme from ⌘K");
      return;
    }
    if (entry.id === "sh-compact") {
      onToggleDensity();
      onNotify("Toggled density from ⌘K");
      return;
    }
    onNotify(`Executed: ${entry.label}`);
  };

  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (activeListLength > 0) setActiveIndex((clampedIndex + 1) % activeListLength);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (activeListLength > 0) setActiveIndex((clampedIndex - 1 + activeListLength) % activeListLength);
    } else if (e.key === "ArrowRight" || e.key === "Tab") {
      if (!subParent && mode === "proposed") {
        const current = visibleEntries[clampedIndex];
        if (current?.subActions) {
          e.preventDefault();
          setSubParent(current);
          setQuery("");
          setActiveIndex(0);
        }
      }
    } else if (e.key === "Backspace" && !query && subParent) {
      e.preventDefault();
      setSubParent(null);
      setActiveIndex(0);
    } else if (e.key === "Escape" && subParent) {
      e.preventDefault();
      setSubParent(null);
      setQuery("");
      setActiveIndex(0);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (subParent) {
        const sub = subEntries[clampedIndex];
        if (sub) {
          onNotify(sub.feedback);
          setSubParent(null);
          setQuery("");
        }
      } else {
        const item = visibleEntries[clampedIndex];
        if (item) runEntry(item);
      }
    }
  };

  const groups = useMemo(() => {
    const out: { title: string; items: { entry: CommandEntry; index: number }[] }[] = [];
    visibleEntries.forEach((entry, index) => {
      const title = entry.group === "Context" ? `Active: ${CONTEXT_LABELS[context]}` : entry.group;
      const existing = out.find((g) => g.title === title);
      if (existing) existing.items.push({ entry, index });
      else out.push({ title, items: [{ entry, index }] });
    });
    return out;
  }, [context, visibleEntries]);

  return (
    <div className="uxdemo-section">
      <div className="uxdemo-banner">
        <div className="uxdemo-banner-copy">
          <strong className="t-section">2 · Contextual Command Bar (⌘K) with Filterable Sub-Modes & Live Preview</strong>
          <span className="t-desc">
            Switch the active screen below and type directly in the palette. Try prefixes like &quot;&gt;&quot; (actions), &quot;@&quot; (people),
            or press Right Arrow / Tab on items with sub-actions to enter a filterable chip sub-mode.
          </span>
        </div>
        <div className="uxdemo-banner-actions">
          <BasedSwitcher
            label="Command bar version"
            value={mode}
            onChange={(v) => {
              setMode(v as "proposed" | "current");
              setSubParent(null);
              setQuery("");
            }}
            items={[
              { id: "proposed", label: "Proposed ⌘K" },
              { id: "current", label: "Current QuickFind" },
            ]}
          />
          <BasedSwitcher
            label="Simulated active screen"
            value={context}
            onChange={(v) => {
              setContext(v as DemoContextKind);
              setSubParent(null);
              setActiveIndex(0);
            }}
            items={[
              { id: "mail", label: "Mail" },
              { id: "task", label: "Task" },
              { id: "page", label: "Page" },
            ]}
          />
        </div>
      </div>

      <div className="uxdemo-stage">
        <div className="uxdemo-cmd-backdrop">
          <div className="uxdemo-cmd-window" data-narrow={mode === "current" ? "true" : "false"}>
            <div className="uxdemo-cmd-input-row">
              {subParent ? (
                <span className="uxdemo-cmd-crumb">
                  <span>{subParent.label.replace("…", "")}</span>
                  <span>›</span>
                </span>
              ) : null}
              <div className="uxdemo-cmd-field">
                <BasedField
                  label="Command palette search"
                  labelHidden
                  type="search"
                  value={query}
                  onChange={(v) => {
                    setQuery(v);
                    setActiveIndex(0);
                  }}
                  onKeyDown={onInputKeyDown}
                  placeholder={
                    subParent
                      ? "Filter sub-actions… (Backspace to go back)"
                      : mode === "proposed"
                        ? "Type a command, > action, @ person, or / page…"
                        : "Search pages and commands…"
                  }
                />
              </div>
              {subParent ? (
                <BasedButton label="Back" variant="ghost" onClick={() => setSubParent(null)} />
              ) : null}
            </div>

            {mode === "current" ? (
              <div className="uxdemo-cmd-old-filters">
                <span className="uxdemo-badge">Title only ▾</span>
                <span className="uxdemo-badge">Any time ▾</span>
                <span className="uxdemo-badge">Best match ▾</span>
                <span className="t-meta">No active-item actions · 44 px rows fit 5 items</span>
              </div>
            ) : null}

            <div className="uxdemo-cmd-body" data-single={mode === "current" ? "true" : "false"}>
              <div className="uxdemo-cmd-list" role="listbox" aria-label="Command results">
                {subParent ? (
                  <>
                    <div className="uxdemo-cmd-group">{subParent.subtitle}</div>
                    {subEntries.map((sub, i) => (
                      <div
                        key={sub.id}
                        role="option"
                        aria-selected={i === clampedIndex}
                        className="uxdemo-cmd-item"
                        data-active={i === clampedIndex ? "true" : "false"}
                        onMouseEnter={() => setActiveIndex(i)}
                        onClick={() => {
                          onNotify(sub.feedback);
                          setSubParent(null);
                          setQuery("");
                        }}
                      >
                        <span className="uxdemo-cmd-item-left">
                          <Icon name={subParent.icon} size={16} />
                          <span className="uxdemo-cmd-item-title">{sub.label}</span>
                        </span>
                        <span className="uxdemo-cmd-item-right">
                          {sub.keys ? <span className="uxdemo-kbd">{sub.keys}</span> : null}
                        </span>
                      </div>
                    ))}
                  </>
                ) : (
                  groups.map((group) => (
                    <div key={group.title} className="uxdemo-stack-sm">
                      <div className="uxdemo-cmd-group">{group.title}</div>
                      {group.items.map(({ entry, index }) => (
                        <div
                          key={entry.id}
                          role="option"
                          aria-selected={index === clampedIndex}
                          className="uxdemo-cmd-item"
                          data-active={index === clampedIndex ? "true" : "false"}
                          data-tall={mode === "current" ? "true" : "false"}
                          onMouseEnter={() => setActiveIndex(index)}
                          onClick={() => runEntry(entry)}
                        >
                          <span className="uxdemo-cmd-item-left">
                            <Icon name={entry.icon} size={16} />
                            <span className="uxdemo-cmd-item-title">{entry.label}</span>
                          </span>
                          <span className="uxdemo-cmd-item-right">
                            {mode === "proposed" && entry.subActions ? <span className="uxdemo-kbd">→</span> : null}
                            {mode === "proposed" && entry.keys ? <span className="uxdemo-kbd">{entry.keys}</span> : null}
                          </span>
                        </div>
                      ))}
                    </div>
                  ))
                )}
              </div>

              {mode === "proposed" && selectedEntry ? (
                <div className="uxdemo-cmd-preview">
                  <div className="uxdemo-row-flex">
                    <Icon name={selectedEntry.icon} size={16} />
                    <strong className="t-section">{selectedEntry.previewTitle}</strong>
                  </div>
                  <span className="t-meta">{selectedEntry.previewMeta}</span>
                  <span className="t-desc">{selectedEntry.previewBody}</span>
                  {selectedEntry.subActions ? (
                    <div className="uxdemo-muted-box uxdemo-stack-sm">
                      <span className="t-meta">Sub-actions (press → or Tab to filter)</span>
                      {selectedEntry.subActions.map((sub) => (
                        <div key={sub.id} className="uxdemo-row-flex">
                          <span className="uxdemo-grow t-desc">{sub.label}</span>
                          {sub.keys ? <span className="uxdemo-kbd">{sub.keys}</span> : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="uxdemo-key-strip">
              <span className="uxdemo-key-hint"><span className="uxdemo-kbd">↵</span> Run</span>
              <span className="uxdemo-key-hint"><span className="uxdemo-kbd">→</span> Actions sub-mode</span>
              <span className="uxdemo-key-hint"><span className="uxdemo-kbd">⌥↵</span> Open in Split</span>
              <span className="uxdemo-key-hint"><span className="uxdemo-kbd">&gt;</span> Actions only</span>
              <span className="uxdemo-key-hint"><span className="uxdemo-kbd">@</span> People</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
