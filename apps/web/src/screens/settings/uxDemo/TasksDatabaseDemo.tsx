// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useMemo, useState, type KeyboardEvent } from "react";
import { PriorityIcon, StatusCircle, type CircleState, type PriorityLevel } from "@based/ui";
import { BasedButton, BasedField, BasedIconButton, BasedPicker, BasedTabs } from "@based/ui/astryx";
import { Icon } from "../../../icons.js";
import { INITIAL_TASKS, type DemoTask, type TaskStatus } from "./mockData.js";

interface TasksDatabaseDemoProps {
  onNotify: (message: string, undo?: () => void) => void;
}

const STATUS_META: Record<TaskStatus, { label: string; circle: CircleState }> = {
  review: { label: "In review", circle: "needs" },
  progress: { label: "In progress", circle: "running" },
  open: { label: "Todo", circle: "open" },
  done: { label: "Done", circle: "done" },
};

const NEXT_STATUS: Record<TaskStatus, TaskStatus> = {
  review: "done",
  progress: "review",
  open: "progress",
  done: "open",
};

const NEXT_PRIORITY: Record<PriorityLevel, PriorityLevel> = {
  urgent: "high",
  high: "medium",
  medium: "low",
  low: "urgent",
};

const ASSIGNEES = ["Ann (Me)", "Main Agent", "Coding Agent", "Design Agent", "Unassigned"] as const;

export function TasksDatabaseDemo({ onNotify }: TasksDatabaseDemoProps) {
  const [tasks, setTasks] = useState<readonly DemoTask[]>(INITIAL_TASKS);
  const [viewTab, setViewTab] = useState("all");
  const [filterPriority, setFilterPriority] = useState<string>("all");
  const [filterOverdueOnly, setFilterOverdueOnly] = useState(false);
  const [focusedId, setFocusedId] = useState<string>("t-1");
  // Geschlossen starten: die kompakten Eigenschaften der Zeilen bleiben sichtbar, Leertaste öffnet die Vorschau.
  const [peekId, setPeekId] = useState<string | null>(null);
  const [showEmptyProps, setShowEmptyProps] = useState(false);
  const [revertedAi, setRevertedAi] = useState<Record<string, boolean>>({});
  const [addingGroup, setAddingGroup] = useState<TaskStatus | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [newPriority, setNewPriority] = useState<PriorityLevel>("high");
  const [newAssignee, setNewAssignee] = useState("Main Agent");

  const visibleTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (filterPriority !== "all" && t.priority !== filterPriority) return false;
      if (filterOverdueOnly && t.dueKind !== "overdue") return false;
      return true;
    });
  }, [filterOverdueOnly, filterPriority, tasks]);

  const focusedTask = useMemo(
    () => visibleTasks.find((t) => t.id === focusedId) ?? visibleTasks[0] ?? null,
    [focusedId, visibleTasks],
  );
  const peekTask = useMemo(() => tasks.find((t) => t.id === peekId) ?? null, [peekId, tasks]);

  const updateTask = (id: string, patch: Partial<DemoTask>, msg: string) => {
    const prev = tasks;
    setTasks((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    onNotify(msg, () => setTasks(prev));
  };

  const addTask = (status: TaskStatus) => {
    const title = newTitle.trim();
    if (!title) return;
    const nextNum = 122 + tasks.length;
    const created: DemoTask = {
      id: `t-new-${nextNum}`,
      key: `BAS-${nextNum}`,
      title,
      status,
      priority: newPriority,
      dueLabel: "Today",
      dueKind: "today",
      project: "Shell v14",
      assignee: newAssignee,
      assigneeIsAgent: newAssignee.includes("Agent"),
      notes: "Created via rapid inline group entry with trailing chips.",
      aiBlock: "No AI edits yet.",
    };
    setTasks((list) => [created, ...list]);
    setFocusedId(created.id);
    setNewTitle("");
    onNotify(`Added ${created.key} to ${STATUS_META[status].label}`);
  };

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (!visibleTasks.length || !focusedTask) return;
    if (e.key === "j" || e.key === "ArrowDown") {
      e.preventDefault();
      const idx = visibleTasks.findIndex((t) => t.id === focusedTask.id);
      const next = visibleTasks[(idx + 1) % visibleTasks.length];
      if (next) setFocusedId(next.id);
    } else if (e.key === "k" || e.key === "ArrowUp") {
      e.preventDefault();
      const idx = visibleTasks.findIndex((t) => t.id === focusedTask.id);
      const next = visibleTasks[(idx - 1 + visibleTasks.length) % visibleTasks.length];
      if (next) setFocusedId(next.id);
    } else if (e.key === "s") {
      e.preventDefault();
      const nextStatus = NEXT_STATUS[focusedTask.status];
      updateTask(focusedTask.id, { status: nextStatus }, `${focusedTask.key} → ${STATUS_META[nextStatus].label}`);
    } else if (e.key === "p") {
      e.preventDefault();
      const nextPri = NEXT_PRIORITY[focusedTask.priority];
      updateTask(focusedTask.id, { priority: nextPri }, `${focusedTask.key} priority → ${nextPri}`);
    } else if (e.key === "a") {
      e.preventDefault();
      const curIdx = ASSIGNEES.findIndex((a) => a.startsWith(focusedTask.assignee));
      const nextAssignee = ASSIGNEES[(curIdx + 1) % ASSIGNEES.length]!;
      updateTask(
        focusedTask.id,
        { assignee: nextAssignee, assigneeIsAgent: nextAssignee.includes("Agent") },
        `${focusedTask.key} assigned to ${nextAssignee}`,
      );
    } else if (e.key === "d") {
      e.preventDefault();
      updateTask(focusedTask.id, { dueLabel: "Today", dueKind: "today" }, `${focusedTask.key} due date → Today`);
    } else if (e.key === "e") {
      e.preventDefault();
      updateTask(focusedTask.id, { status: "done" }, `Completed ${focusedTask.key}`);
    } else if (e.key === " ") {
      e.preventDefault();
      setPeekId((cur) => (cur === focusedTask.id ? null : focusedTask.id));
    }
  };

  const hasFacets = filterPriority !== "all" || filterOverdueOnly;
  const groups: readonly TaskStatus[] = ["review", "progress", "open", "done"];

  return (
    <div className="uxdemo-section">
      <div className="uxdemo-banner">
        <div className="uxdemo-banner-copy">
          <strong className="t-section">5 · Linear-Grade Single-Key Triage, Two-Tier Facet Toolbar & Smart Side Peek</strong>
          <span className="t-desc">
            Focus a row and press S (status), P (priority), A (humans + agents unified), D (due Today), E (done), or Space (Side Peek).
            Row 1 keeps view tabs untruncated; Row 2 holds 1-click removable filter pills; Side Peek hides empty properties by default.
          </span>
        </div>
      </div>

      <div className="uxdemo-stage" tabIndex={0} onKeyDown={onListKey}>
        <div className="uxdemo-db-row1">
          <BasedTabs
            label="Task views"
            value={viewTab}
            onChange={setViewTab}
            tabs={[
              { id: "all", label: "All tasks", panelId: "uxdemo-tasks-panel" },
              { id: "board", label: "Board", panelId: "uxdemo-tasks-panel" },
              { id: "gantt", label: "Timeline", panelId: "uxdemo-tasks-panel" },
              { id: "calendar", label: "Calendar", panelId: "uxdemo-tasks-panel" },
            ]}
          />
          <div className="uxdemo-row-flex">
            <BasedPicker
              label="Priority"
              value={filterPriority}
              defaultValue="all"
              emptyLabel="Filter: Priority"
              onChange={setFilterPriority}
              options={[
                { id: "all", label: "All priorities" },
                { id: "urgent", label: "Urgent" },
                { id: "high", label: "High" },
                { id: "medium", label: "Medium" },
                { id: "low", label: "Low" },
              ]}
            />
            <BasedButton
              label={filterOverdueOnly ? "Overdue only: On" : "Overdue only"}
              variant={filterOverdueOnly ? "primary" : "secondary"}
              onClick={() => setFilterOverdueOnly((v) => !v)}
            />
            <BasedButton
              label="New task"
              variant="secondary"
              icon={<Icon name="plus" size={16} />}
              onClick={() => setAddingGroup("open")}
            />
          </div>
        </div>

        {hasFacets ? (
          <div className="uxdemo-db-row2">
            <span className="t-meta">Active facets (Row 2 — never truncates view tabs):</span>
            {filterPriority !== "all" ? (
              <span className="uxdemo-facet-pill">
                <span>Priority: {filterPriority}</span>
                <BasedIconButton label="Remove priority filter" icon={<Icon name="close" size={16} />} onClick={() => setFilterPriority("all")} />
              </span>
            ) : null}
            {filterOverdueOnly ? (
              <span className="uxdemo-facet-pill">
                <span>Due: Overdue</span>
                <BasedIconButton label="Remove overdue filter" icon={<Icon name="close" size={16} />} onClick={() => setFilterOverdueOnly(false)} />
              </span>
            ) : null}
          </div>
        ) : null}

        <div id="uxdemo-tasks-panel" role="tabpanel" className="uxdemo-task-split">
          <div className="uxdemo-task-list">
            {groups.map((status) => {
              const items = visibleTasks.filter((t) => t.status === status);
              if (items.length === 0 && addingGroup !== status) return null;
              return (
                <div key={status}>
                  <div className="uxdemo-task-group">
                    <span className="uxdemo-task-group-left">
                      <StatusCircle state={STATUS_META[status].circle} size={16} />
                      <span>{STATUS_META[status].label}</span>
                      <span className="t-meta">{items.length}</span>
                    </span>
                    <BasedIconButton
                      label={`Add task in ${STATUS_META[status].label}`}
                      icon={<Icon name="plus" size={16} />}
                      onClick={() => setAddingGroup((cur) => (cur === status ? null : status))}
                    />
                  </div>

                  {addingGroup === status ? (
                    <div className="uxdemo-inline-create">
                      <div className="uxdemo-grow">
                        <BasedField
                          label="New task title"
                          labelHidden
                          placeholder={`Add task in ${STATUS_META[status].label}…`}
                          value={newTitle}
                          onChange={setNewTitle}
                          onEnter={() => addTask(status)}
                        />
                      </div>
                      <BasedPicker
                        label="Priority"
                        brief
                        value={newPriority}
                        onChange={(v) => setNewPriority(v as PriorityLevel)}
                        options={[
                          { id: "urgent", label: "Urgent" },
                          { id: "high", label: "High" },
                          { id: "medium", label: "Medium" },
                          { id: "low", label: "Low" },
                        ]}
                      />
                      <BasedPicker
                        label="Assignee"
                        brief
                        value={newAssignee}
                        onChange={setNewAssignee}
                        options={ASSIGNEES.map((a) => ({ id: a, label: a }))}
                      />
                      <BasedButton label="Add" variant="primary" onClick={() => addTask(status)} />
                      <BasedButton label="Cancel" variant="ghost" onClick={() => setAddingGroup(null)} />
                    </div>
                  ) : null}

                  {items.map((task) => (
                    <div
                      key={task.id}
                      className="uxdemo-task-row"
                      data-focused={focusedTask?.id === task.id ? "true" : "false"}
                      data-done={task.status === "done" ? "true" : "false"}
                      onClick={() => {
                        setFocusedId(task.id);
                        setPeekId(task.id);
                      }}
                    >
                      <div className="uxdemo-task-row-left">
                        <StatusCircle state={STATUS_META[task.status].circle} size={16} />
                        <span className="uxdemo-task-id">{task.key}</span>
                        <span className="uxdemo-task-title">{task.title}</span>
                      </div>
                      <div className="uxdemo-task-meta">
                        <PriorityIcon level={task.priority} size={16} />
                        <span className="uxdemo-badge">{task.project}</span>
                        <span className={task.dueKind === "overdue" ? "uxdemo-due-overdue" : task.dueKind === "today" ? "uxdemo-due-today" : "uxdemo-due-later"}>
                          {task.dueLabel}
                        </span>
                        <span className={task.assigneeIsAgent ? "uxdemo-badge uxdemo-badge-marker" : "uxdemo-badge"}>
                          {task.assignee}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>

          {peekTask ? (
            <div className="uxdemo-peek-drawer" aria-label="Task side peek">
              <div className="uxdemo-peek-head">
                <span className="uxdemo-row-flex">
                  <span className="uxdemo-task-id">{peekTask.key}</span>
                  <span className="uxdemo-badge">Side Peek</span>
                </span>
                <BasedIconButton label="Close Side Peek" icon={<Icon name="close" size={16} />} onClick={() => setPeekId(null)} />
              </div>
              <div className="uxdemo-peek-body">
                <strong className="t-heading">{peekTask.title}</strong>

                <div className="uxdemo-prop-grid">
                  <span className="t-meta">Status</span>
                  <BasedPicker
                    label="Status"
                    brief
                    value={peekTask.status}
                    onChange={(v) => updateTask(peekTask.id, { status: v as TaskStatus }, `${peekTask.key} status updated`)}
                    options={[
                      { id: "review", label: "In review" },
                      { id: "progress", label: "In progress" },
                      { id: "open", label: "Todo" },
                      { id: "done", label: "Done" },
                    ]}
                  />
                  <span className="t-meta">Priority</span>
                  <BasedPicker
                    label="Priority"
                    brief
                    value={peekTask.priority}
                    onChange={(v) => updateTask(peekTask.id, { priority: v as PriorityLevel }, `${peekTask.key} priority updated`)}
                    options={[
                      { id: "urgent", label: "Urgent" },
                      { id: "high", label: "High" },
                      { id: "medium", label: "Medium" },
                      { id: "low", label: "Low" },
                    ]}
                  />
                  <span className="t-meta">Assignee</span>
                  <BasedPicker
                    label="Assignee"
                    brief
                    value={ASSIGNEES.find((a) => a.startsWith(peekTask.assignee)) ?? "Unassigned"}
                    onChange={(v) =>
                      updateTask(peekTask.id, { assignee: v, assigneeIsAgent: v.includes("Agent") }, `${peekTask.key} assigned to ${v}`)
                    }
                    options={ASSIGNEES.map((a) => ({ id: a, label: a }))}
                  />
                  <span className="t-meta">Due</span>
                  <span className={peekTask.dueKind === "overdue" ? "uxdemo-due-overdue" : peekTask.dueKind === "today" ? "uxdemo-due-today" : "t-desc"}>
                    {peekTask.dueLabel}
                  </span>
                </div>

                <BasedButton
                  label={showEmptyProps ? "Hide 4 empty properties" : "Show 4 empty properties"}
                  variant="ghost"
                  onClick={() => setShowEmptyProps((s) => !s)}
                />

                {showEmptyProps ? (
                  <div className="uxdemo-muted-box uxdemo-prop-grid">
                    <span className="t-meta">Start</span><span className="t-meta">Empty</span>
                    <span className="t-meta">Blocked by</span><span className="t-meta">Empty</span>
                    <span className="t-meta">Parent</span><span className="t-meta">Empty</span>
                    <span className="t-meta">Subtasks</span><span className="t-meta">Empty</span>
                  </div>
                ) : null}

                <div className="uxdemo-stack-sm">
                  <strong className="t-desc">Notes</strong>
                  <span className="t-desc">{peekTask.notes}</span>
                </div>

                {!revertedAi[peekTask.id] ? (
                  <div className="uxdemo-ai-block">
                    <div className="uxdemo-row-flex">
                      <span className="uxdemo-badge uxdemo-badge-marker">Edited by Main Agent · 5m ago</span>
                      <span className="uxdemo-grow" />
                      <BasedButton
                        label="Revert"
                        variant="ghost"
                        onClick={() => {
                          setRevertedAi((prev) => ({ ...prev, [peekTask.id]: true }));
                          onNotify(`Reverted AI paragraph on ${peekTask.key}`);
                        }}
                      />
                    </div>
                    <span className="t-desc">{peekTask.aiBlock}</span>
                  </div>
                ) : (
                  <span className="t-meta">AI paragraph reverted to human version.</span>
                )}
              </div>
            </div>
          ) : null}
        </div>

        <div className="uxdemo-key-strip">
          <span className="uxdemo-key-hint"><span className="uxdemo-kbd">J</span><span className="uxdemo-kbd">K</span> Move</span>
          <span className="uxdemo-key-hint"><span className="uxdemo-kbd">S</span> Status</span>
          <span className="uxdemo-key-hint"><span className="uxdemo-kbd">P</span> Priority</span>
          <span className="uxdemo-key-hint"><span className="uxdemo-kbd">A</span> Humans + Agents</span>
          <span className="uxdemo-key-hint"><span className="uxdemo-kbd">D</span> Due Today</span>
          <span className="uxdemo-key-hint"><span className="uxdemo-kbd">Space</span> Side Peek</span>
        </div>
      </div>
    </div>
  );
}
