// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useState } from "react";
import { BasedButton, BasedIconButton, BasedSwitcher, BasedToken } from "@based/ui/astryx";
import { Icon } from "../../../icons.js";

interface FeelMechanicsDemoProps {
  onNotify: (message: string) => void;
}

const SAMPLE_ROWS = [
  { id: "r1", title: "Q1 Product Architecture & Sync Protocol", badge: "Spec", count: "12" },
  { id: "r2", title: "Superhuman Split Triage & Hover Overlay", badge: "UX", count: "4" },
  { id: "r3", title: "Zero-Reflow Sidebar & Tab Bar Mechanics", badge: "Core", count: "19" },
  { id: "r4", title: "Native Selection Hygiene & Escape Layering", badge: "Feel", count: "8" },
] as const;

const SAMPLE_TABS = [
  { id: "t1", label: "Architecture", key: "⌘1" },
  { id: "t2", label: "Notifications", key: "⌘2" },
  { id: "t3", label: "Database Views", key: "⌘3" },
] as const;

export function FeelMechanicsDemo({ onNotify }: FeelMechanicsDemoProps) {
  const [mode, setMode] = useState<"fixed" | "legacy">("fixed");
  const [activeTab, setActiveTab] = useState<string>("t1");
  const [holdCmd, setHoldCmd] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set(["r1"]));
  const [anchor, setAnchor] = useState<string>("r1");

  const onRowClick = (id: string, shiftKey: boolean) => {
    if (shiftKey) {
      if (mode === "fixed") window.getSelection()?.removeAllRanges();
      const ids: readonly string[] = SAMPLE_ROWS.map((r) => r.id);
      const a = Math.max(0, ids.indexOf(anchor));
      const b = Math.max(0, ids.indexOf(id));
      const slice = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
      setPicked(new Set(slice));
      onNotify(`Range-selected ${slice.length} rows (${mode === "fixed" ? "zero text highlight leak" : "legacy text selection allowed"})`);
      return;
    }
    setAnchor(id);
    setPicked(new Set([id]));
  };

  return (
    <div className="uxdemo-section" data-testid="uxdemo-feel-mechanics">
      <div className="uxdemo-banner">
        <div className="uxdemo-banner-copy">
          <strong className="t-section">7 · Native Tactile Mechanics (Applied Live Across Based)</strong>
          <span className="t-desc">
            Every fix demonstrated below is now active in the real Based codebase: zero-reflow hover overlays, stable tab &amp; badge metrics,
            native chrome unselectability with clean prose copy, 1-click pickers, filterable ⌘K → actions, and layered Escape handling.
          </span>
        </div>
        <div className="uxdemo-banner-actions">
          <BasedSwitcher
            label="Mechanics comparison"
            value={mode}
            onChange={(v) => setMode(v as "fixed" | "legacy")}
            items={[
              { id: "fixed", label: "Fixed in Based (Live)" },
              { id: "legacy", label: "Legacy jitter & leaks" },
            ]}
          />
          <BasedButton
            label={holdCmd ? "Release ⌘ hints" : "Simulate ⌘ hold"}
            variant="secondary"
            onClick={() => setHoldCmd((v) => !v)}
          />
        </div>
      </div>

      <div className="uxdemo-feel-grid">
        <div className="uxdemo-stage uxdemo-feel-card">
          <div className="uxdemo-feel-head">
            <div className="uxdemo-stack-sm">
              <strong className="t-label">Zero-Shift Hover, Tabs &amp; Tabular Counters</strong>
              <span className="t-meta">
                Hover rows, switch tabs, or toggle ⌘ hints: {mode === "fixed" ? "0 px title & tab reflow" : "legacy flex mount & bold weight shift"}
              </span>
            </div>
            <BasedToken label={mode === "fixed" ? "0 px shift" : "Reflows"} />
          </div>

          <div className="uxdemo-feel-tabbar" data-legacy={mode === "legacy" ? "true" : undefined}>
            {SAMPLE_TABS.map((t) => {
              const isActive = activeTab === t.id;
              return (
                <div
                  key={t.id}
                  className="uxdemo-feel-tab"
                  data-active={isActive ? "true" : undefined}
                  onClick={() => setActiveTab(t.id)}
                >
                  <span>{t.label}</span>
                  <span className="uxdemo-feel-slot">
                    {holdCmd ? (
                      <span className="uxdemo-feel-kbd">{t.key}</span>
                    ) : (
                      <span className="uxdemo-feel-close" aria-hidden="true">×</span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>

          <div
            className="uxdemo-feel-list"
            data-legacy={mode === "legacy" ? "true" : undefined}
          >
            {SAMPLE_ROWS.map((row) => {
              const isPicked = picked.has(row.id);
              return (
                <div
                  key={row.id}
                  className="uxdemo-feel-row"
                  data-picked={isPicked ? "true" : undefined}
                  onMouseDownCapture={(e) => {
                    if (mode === "fixed" && e.shiftKey) e.preventDefault();
                  }}
                  onClick={(e) => onRowClick(row.id, e.shiftKey)}
                >
                  <Icon name="page" size={16} />
                  <span className="uxdemo-feel-title" title={row.title}>{row.title}</span>
                  <span className="uxdemo-feel-badge">{row.badge}</span>
                  <span className="uxdemo-feel-count">{row.count}</span>
                  <span className="uxdemo-feel-actions" onClick={(e) => e.stopPropagation()}>
                    <BasedIconButton
                      label={`More options for ${row.title}`}
                      icon={<Icon name="more" size={16} />}
                      onClick={() => onNotify(`Opened menu for "${row.title}" without shifting label`)}
                    />
                    <BasedIconButton
                      label={`Add child inside ${row.title}`}
                      icon={<Icon name="plus" size={16} />}
                      onClick={() => onNotify(`Triggered slash menu below "${row.title}"`)}
                    />
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="uxdemo-stage uxdemo-feel-card">
          <div className="uxdemo-feel-head">
            <div className="uxdemo-stack-sm">
              <strong className="t-label">Selection Hygiene &amp; Live App Upgrades</strong>
              <span className="t-meta">
                Shift+Click rows on the left vs. dragging across reader prose below
              </span>
            </div>
            <BasedToken label="Live in App" />
          </div>

          <div
            className="uxdemo-feel-prose"
            data-selectable=""
          >
            <strong className="t-label">Copyable Document &amp; Mail Reader Surface</strong>
            <p className="t-desc">
              Try dragging your cursor across this paragraph: document content, code blocks, mail bodies, transcripts, and{" "}
              <code>[data-selectable]</code> regions remain cleanly selectable while buttons, badges, split dividers, and Shift+Click rows never flash blue highlights.
            </p>
          </div>

          <div className="uxdemo-feel-checklist">
            <div className="uxdemo-feel-item">
              <Icon name="check" size={16} />
              <div className="uxdemo-stack-sm">
                <strong className="t-desc">Layout &amp; Scroll Stability</strong>
                <span className="t-meta">
                  Overlay tree/mail actions, stable scrollbar gutters, overscroll containment, aligned 40 px headers, and tabular counters.
                </span>
              </div>
            </div>
            <div className="uxdemo-feel-item">
              <Icon name="check" size={16} />
              <div className="uxdemo-stack-sm">
                <strong className="t-desc">Pointer, Drag &amp; Copy Hygiene</strong>
                <span className="t-meta">
                  Root <code>user-select: none</code> with explicit content opt-in, global drag guard, no single-click sidebar collapse, persisted split ratio.
                </span>
              </div>
            </div>
            <div className="uxdemo-feel-item">
              <Icon name="check" size={16} />
              <div className="uxdemo-stack-sm">
                <strong className="t-desc">Fewer Clicks &amp; Layered Keyboard Control</strong>
                <span className="t-meta">
                  Auto-closing date &amp; filter popovers, filterable ⌘K → actions, + gutter Slash menu, full-row click zones, and scoped Escape in comments.
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
