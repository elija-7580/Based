// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useCallback, useState } from "react";
import { BasedButton, BasedSwitcher, BasedTabs, BasedToast } from "@based/ui/astryx";
import type { Appearance } from "../../../appearance.js";
import { Icon } from "../../../icons.js";
import { CalendarTimeblockDemo } from "./CalendarTimeblockDemo.js";
import { CommandBarDemo } from "./CommandBarDemo.js";
import { FeelMechanicsDemo } from "./FeelMechanicsDemo.js";
import { HomeApprovalDemo } from "./HomeApprovalDemo.js";
import { MailInboxDemo } from "./MailInboxDemo.js";
import { BENCHMARKS } from "./mockData.js";
import { ShellSpaceDemo } from "./ShellSpaceDemo.js";
import { TasksDatabaseDemo } from "./TasksDatabaseDemo.js";
import "./uxDemo.css";

export interface UxUpgradeDemoProps {
  appearance: Appearance;
  onChangeAppearance: (next: Appearance) => void;
}

type DemoTab = "shell" | "cmd" | "home" | "mail" | "tasks" | "cal" | "feel";

export function UxUpgradeDemo({ appearance, onChangeAppearance }: UxUpgradeDemoProps) {
  const [tab, setTab] = useState<DemoTab>("shell");
  const [showScores, setShowScores] = useState(false);
  const [toast, setToast] = useState<{ message: string; undo?: () => void } | null>(null);

  const notify = useCallback((message: string, undo?: () => void) => {
    setToast(undo ? { message, undo } : { message });
  }, []);

  const toggleTheme = useCallback(() => {
    const nextTheme = appearance.theme === "dark" ? "light" : "dark";
    onChangeAppearance({ ...appearance, theme: nextTheme });
  }, [appearance, onChangeAppearance]);

  const toggleDensity = useCallback(() => {
    const nextDensity = appearance.density === "compact" ? "comfortable" : "compact";
    onChangeAppearance({ ...appearance, density: nextDensity });
  }, [appearance, onChangeAppearance]);

  return (
    <div className="uxdemo-root" data-testid="ux-upgrade-demo">
      <div className="uxdemo-header">
        <div className="uxdemo-header-copy">
          <span className="uxdemo-kicker">
            <Icon name="palette" size={16} />
            <span>Interactive UX Upgrade Lab · Mock Data Only</span>
          </span>
          <h1 className="t-title">Based UX Benchmark &amp; Prototypes</h1>
          <p className="t-desc">
            Seven interactive workbenches demonstrating concrete upgrades and live tactile mechanics for Based v13 compared against Linear,
            Macro, Notion, Superhuman Mail, and Amie. Everything below runs on isolated sample data and leaves your workspace untouched.
          </p>
        </div>

        <div className="uxdemo-header-controls">
          <BasedSwitcher
            label="Preview theme"
            value={appearance.theme === "dark" ? "dark" : "light"}
            onChange={(v) => onChangeAppearance({ ...appearance, theme: v as "light" | "dark" })}
            items={[
              { id: "light", label: "Light" },
              { id: "dark", label: "Dark" },
            ]}
          />
          <BasedSwitcher
            label="Preview density"
            value={appearance.density}
            onChange={(v) => onChangeAppearance({ ...appearance, density: v as "comfortable" | "compact" })}
            items={[
              { id: "comfortable", label: "Comfortable" },
              { id: "compact", label: "Compact" },
            ]}
          />
          <BasedButton
            label={showScores ? "Hide scorecard" : "Show scorecard"}
            variant="ghost"
            onClick={() => setShowScores((s) => !s)}
          />
        </div>
      </div>

      {showScores ? (
        <div className="uxdemo-score-grid" aria-label="Benchmark scorecard">
          {BENCHMARKS.map((item) => (
            <div
              key={item.id}
              className="uxdemo-score-card"
              role="button"
              tabIndex={0}
              aria-label={`Open ${item.area} · ${item.score}`}
              onClick={() => setTab(item.id as DemoTab)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                setTab(item.id as DemoTab);
              }}
            >
              <div className="uxdemo-score-head">
                <strong className="t-desc">{item.area}</strong>
                <span className="uxdemo-score-val">{item.score}</span>
              </div>
              <div className="uxdemo-score-bar" aria-hidden="true">
                <div className="uxdemo-score-fill" style={{ width: `${item.pct}%` }} />
              </div>
              <span className="t-meta">vs. {item.reference}</span>
              <span className="t-meta">{item.gap}</span>
            </div>
          ))}
        </div>
      ) : null}

      <div className="uxdemo-tab-strip">
        <BasedTabs
          label="UX prototype modules"
          value={tab}
          onChange={(v) => setTab(v as DemoTab)}
          tabs={[
            { id: "shell", label: "1 · Shell & Split", panelId: "uxdemo-panel-shell" },
            { id: "cmd", label: "2 · Contextual ⌘K", panelId: "uxdemo-panel-cmd" },
            { id: "home", label: "3 · Home & Approvals", panelId: "uxdemo-panel-home" },
            { id: "mail", label: "4 · Mail & Inbox", panelId: "uxdemo-panel-mail" },
            { id: "tasks", label: "5 · Tasks & DB", panelId: "uxdemo-panel-tasks" },
            { id: "cal", label: "6 · Calendar", panelId: "uxdemo-panel-cal" },
            { id: "feel", label: "7 · Feel & Mechanics", panelId: "uxdemo-panel-feel" },
          ]}
        />
      </div>

      <div id={`uxdemo-panel-${tab}`} role="tabpanel">
        {tab === "shell" ? <ShellSpaceDemo onNotify={(m) => notify(m)} /> : null}
        {tab === "cmd" ? (
          <CommandBarDemo
            onNotify={(m) => notify(m)}
            onToggleTheme={toggleTheme}
            onToggleDensity={toggleDensity}
          />
        ) : null}
        {tab === "home" ? <HomeApprovalDemo onNotify={notify} /> : null}
        {tab === "mail" ? <MailInboxDemo onNotify={notify} /> : null}
        {tab === "tasks" ? <TasksDatabaseDemo onNotify={notify} /> : null}
        {tab === "cal" ? <CalendarTimeblockDemo onNotify={notify} /> : null}
        {tab === "feel" ? <FeelMechanicsDemo onNotify={(m) => notify(m)} /> : null}
      </div>

      <BasedToast
        open={toast !== null}
        onClose={() => setToast(null)}
        action={
          toast?.undo ? (
            <BasedButton
              label="Undo"
              variant="ghost"
              onClick={() => {
                toast.undo?.();
                setToast(null);
              }}
            />
          ) : undefined
        }
      >
        {toast?.message}
      </BasedToast>
    </div>
  );
}
