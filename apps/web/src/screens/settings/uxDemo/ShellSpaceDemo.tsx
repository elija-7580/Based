// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useState } from "react";
import { StatusCircle } from "@based/ui";
import { BasedButton, BasedIconButton, BasedSwitcher } from "@based/ui/astryx";
import { Icon } from "../../../icons.js";

interface ShellSpaceDemoProps {
  onNotify: (message: string) => void;
}

export function ShellSpaceDemo({ onNotify }: ShellSpaceDemoProps) {
  const [mode, setMode] = useState<"proposed" | "current">("proposed");
  const [split, setSplit] = useState(true);
  const [activePane, setActivePane] = useState<"left" | "right">("right");
  const [peekOpen, setPeekOpen] = useState(false);

  // Pixel budget at 1280px laptop width
  const currentShowsAreaCol = activePane === "right";
  const sidebarPx = mode === "current" ? 256 : split ? 56 : 232;
  const areaColPx = mode === "current" && currentShowsAreaCol ? 208 : 0;
  const contentPx = 1280 - sidebarPx - areaColPx;
  const perPanePx = split ? Math.floor((contentPx - 8) / 2) : contentPx;
  const contentPct = Math.round((contentPx / 1280) * 100);
  const sidebarPct = (sidebarPx / 1280) * 100;
  const areaPct = (areaColPx / 1280) * 100;
  const panePct = (contentPx / 1280) * 100;

  return (
    <div className="uxdemo-section">
      <div className="uxdemo-banner">
        <div className="uxdemo-banner-copy">
          <strong className="t-section">1 · Collapse the 464 px Double-Rail & Stop the 208 px Split Jump</strong>
          <span className="t-desc">
            Click between the Left Pane (Page) and Right Pane (Tasks) in both modes. Current Based pops AreaColumn in and out on focus switch,
            shifting both split panes by 208 px and squeezing each pane to 404 px. The upgrade auto-folds the rail to 56 px and moves area places inline.
          </span>
        </div>
        <div className="uxdemo-banner-actions">
          <BasedSwitcher
            label="Layout mode"
            value={mode}
            onChange={(v) => setMode(v as "proposed" | "current")}
            items={[
              { id: "proposed", label: "Proposed upgrade" },
              { id: "current", label: "Current Based" },
            ]}
          />
          <BasedButton
            label={split ? "Single pane" : "Split view"}
            variant="secondary"
            icon={<Icon name="split" size={16} />}
            onClick={() => setSplit((s) => !s)}
          />
          <BasedButton
            label={peekOpen ? "Close Quick Peek" : "Quick Peek (Space)"}
            variant="secondary"
            onClick={() => setPeekOpen((o) => !o)}
          />
        </div>
      </div>

      <div className="uxdemo-stage">
        <div className="uxdemo-meter">
          <div className="uxdemo-meter-legend">
            <span>
              <strong>1280 px viewport budget:</strong> Sidebar {sidebarPx} px
              {areaColPx > 0 ? ` + AreaColumn ${areaColPx} px` : " + Inline switcher 0 px"}
            </span>
            <span className={contentPct >= 75 ? "uxdemo-badge uxdemo-badge-synced" : "uxdemo-badge uxdemo-badge-danger"}>
              Usable canvas: {contentPx} px ({contentPct}%){split ? ` · ${perPanePx} px per pane` : ""}
            </span>
          </div>
          <div className="uxdemo-meter-track" aria-hidden="true">
            <div className="uxdemo-meter-chrome" style={{ width: `${sidebarPct}%` }} />
            <div className="uxdemo-meter-area" style={{ width: `${areaPct}%` }} />
            <div className="uxdemo-meter-content" style={{ width: `${panePct}%` }} />
          </div>
        </div>

        <div className="uxdemo-shell-frame">
          <div className="uxdemo-shell-sidebar" data-rail={mode === "proposed" && split ? "true" : "false"}>
            <div className="uxdemo-shell-navitem" data-active={activePane === "left" ? "true" : "false"} onClick={() => setActivePane("left")}>
              <Icon name="home" size={16} />
              {mode === "proposed" && split ? null : <span>Home</span>}
            </div>
            <div className="uxdemo-shell-navitem">
              <Icon name="inbox" size={16} />
              {mode === "proposed" && split ? null : <span>Inbox</span>}
            </div>
            <div className="uxdemo-shell-navitem" data-active={activePane === "right" ? "true" : "false"} onClick={() => setActivePane("right")}>
              <Icon name="tasks" size={16} />
              {mode === "proposed" && split ? null : <span>Tasks</span>}
            </div>
            <div className="uxdemo-shell-navitem">
              <Icon name="calendar" size={16} />
              {mode === "proposed" && split ? null : <span>Calendar</span>}
            </div>
            <div className="uxdemo-shell-navitem">
              <Icon name="mail" size={16} />
              {mode === "proposed" && split ? null : <span>Mail</span>}
            </div>
          </div>

          {areaColPx > 0 ? (
            <div className="uxdemo-shell-areacol">
              <span className="t-meta">Tasks places (208 px)</span>
              <div className="uxdemo-shell-navitem" data-active="true">
                <Icon name="tasks" size={16} />
                <span>Task list</span>
              </div>
              <div className="uxdemo-shell-navitem">
                <Icon name="inbox" size={16} />
                <span>Requests</span>
              </div>
              <div className="uxdemo-shell-navitem">
                <Icon name="folder" size={16} />
                <span>Projects</span>
              </div>
            </div>
          ) : null}

          <div className="uxdemo-shell-main">
            {split ? (
              <div className="uxdemo-shell-tabs">
                {mode === "proposed" ? (
                  <div className="uxdemo-shell-pair">
                    <div className="uxdemo-shell-tab" data-active={activePane === "left" ? "true" : "false"} onClick={() => setActivePane("left")}>
                      <Icon name="page" size={16} />
                      <span>Q1 Launch Plan</span>
                    </div>
                    <div className="uxdemo-shell-tab" data-active={activePane === "right" ? "true" : "false"} onClick={() => setActivePane("right")}>
                      <Icon name="tasks" size={16} />
                      <span>Tasks</span>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="uxdemo-shell-tab" data-active={activePane === "left" ? "true" : "false"} onClick={() => setActivePane("left")}>
                      <Icon name="split" size={16} />
                      <span>Q1 Launch Plan</span>
                    </div>
                    <div className="uxdemo-shell-tab" data-active={activePane === "right" ? "true" : "false"} onClick={() => setActivePane("right")}>
                      <Icon name="split" size={16} />
                      <span>Tasks</span>
                    </div>
                  </>
                )}
                <span className="uxdemo-grow" />
                {mode === "proposed" ? (
                  <BasedButton
                    label="Swap panes"
                    variant="ghost"
                    onClick={() => {
                      setActivePane((p) => (p === "left" ? "right" : "left"));
                      onNotify("Swapped split panes (ratio persisted)");
                    }}
                  />
                ) : (
                  <span className="t-meta">Paired tabs lose route icons</span>
                )}
              </div>
            ) : null}

            <div className="uxdemo-shell-panes">
              <div
                className="uxdemo-shell-pane"
                data-active={activePane === "left" ? "true" : "false"}
                data-flat-active={mode === "current" ? "true" : "false"}
                onClick={() => setActivePane("left")}
              >
                <div className="uxdemo-shell-pane-head">
                  <span className="uxdemo-row-flex">
                    <Icon name="page" size={16} />
                    <strong>Q1 Launch Plan</strong>
                  </span>
                  <span className="t-meta">{perPanePx} px</span>
                </div>
                <div className="uxdemo-shell-pane-body">
                  <span className="t-desc">
                    {mode === "current"
                      ? "Click the right pane to see AreaColumn snap in and push this document sideways by 208 px."
                      : "Active pane carries a clear top hairline. Switching focus never shifts pane width."}
                  </span>
                  <div className="uxdemo-shell-row" onClick={() => setPeekOpen(true)}>
                    <span className="uxdemo-row-flex">
                      <StatusCircle state="needs" size={16} />
                      <span>BAS-104 · Fix offline sync queue retry</span>
                    </span>
                    <span className="uxdemo-kbd">Space</span>
                  </div>
                  <div className="uxdemo-shell-row" onClick={() => setPeekOpen(true)}>
                    <span className="uxdemo-row-flex">
                      <StatusCircle state="running" size={16} />
                      <span>BAS-109 · Auto-fold sidebar rail in split</span>
                    </span>
                    <span className="uxdemo-kbd">Space</span>
                  </div>
                </div>
              </div>

              {split ? (
                <div
                  className="uxdemo-shell-pane"
                  data-active={activePane === "right" ? "true" : "false"}
                  data-flat-active={mode === "current" ? "true" : "false"}
                  onClick={() => setActivePane("right")}
                >
                  <div className="uxdemo-shell-pane-head">
                    <span className="uxdemo-row-flex">
                      <Icon name="tasks" size={16} />
                      <strong>Tasks</strong>
                      {mode === "proposed" ? (
                        <span className="uxdemo-badge">Task list · Requests · Projects</span>
                      ) : null}
                    </span>
                    <span className="t-meta">{perPanePx} px</span>
                  </div>
                  <div className="uxdemo-shell-pane-body">
                    <div className="uxdemo-shell-row" onClick={() => setPeekOpen(true)}>
                      <span className="uxdemo-row-flex">
                        <StatusCircle state="needs" size={16} />
                        <span>Verify offline queue recovery</span>
                      </span>
                      <span className="uxdemo-due-overdue">3d overdue</span>
                    </div>
                    <div className="uxdemo-shell-row" onClick={() => setPeekOpen(true)}>
                      <span className="uxdemo-row-flex">
                        <StatusCircle state="running" size={16} />
                        <span>Add natural-language snooze parser</span>
                      </span>
                      <span className="uxdemo-due-today">Today</span>
                    </div>
                    <div className="uxdemo-shell-row" onClick={() => setPeekOpen(true)}>
                      <span className="uxdemo-row-flex">
                        <StatusCircle state="open" size={16} />
                        <span>Keep shortcuts visible in open menus</span>
                      </span>
                      <span className="t-meta">Jan 6</span>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          {peekOpen ? (
            <div className="uxdemo-peek-drawer" aria-label="Quick Peek drawer">
              <div className="uxdemo-peek-head">
                <span className="uxdemo-row-flex">
                  <span className="uxdemo-task-id">BAS-104</span>
                  <span className="uxdemo-badge uxdemo-badge-accent">Quick Peek</span>
                </span>
                <span className="uxdemo-row-flex">
                  <BasedButton
                    label="Expand to Split"
                    variant="ghost"
                    onClick={() => {
                      setSplit(true);
                      setPeekOpen(false);
                      onNotify("Expanded BAS-104 into Split View");
                    }}
                  />
                  <BasedIconButton label="Close Quick Peek" icon={<Icon name="close" size={16} />} onClick={() => setPeekOpen(false)} />
                </span>
              </div>
              <div className="uxdemo-peek-body">
                <strong className="t-heading">Fix offline sync queue retry after sleep wake</strong>
                <span className="t-desc">
                  Inspect and edit without losing scroll position or mutating the tab bar. Matches Notion Side Peek and Macro Quick View.
                </span>
                <div className="uxdemo-muted-box">
                  <span className="t-meta">Status: In review · Priority: Urgent · Assignee: Main Agent</span>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        <div className="uxdemo-key-strip">
          <span className="uxdemo-key-hint"><span className="uxdemo-kbd">V S</span> Split view (replaces S collision)</span>
          <span className="uxdemo-key-hint"><span className="uxdemo-kbd">V X</span> Swap panes</span>
          <span className="uxdemo-key-hint"><span className="uxdemo-kbd">Space</span> Quick Peek slide-over</span>
          <span className="uxdemo-key-hint"><span className="uxdemo-kbd">⇧⌘T</span> Reopen closed tab</span>
        </div>
      </div>
    </div>
  );
}
