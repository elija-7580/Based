// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useMemo, useState } from "react";
import { PriorityIcon, StatusCircle } from "@based/ui";
import { BasedButton, BasedField, BasedIconButton, BasedSwitcher } from "@based/ui/astryx";
import { Icon } from "../../../icons.js";
import { INITIAL_CAL_BLOCKS, INITIAL_CAL_TASKS, type CalBlock, type CalUnscheduledTask } from "./mockData.js";

interface CalendarTimeblockDemoProps {
  onNotify: (message: string, undo?: () => void) => void;
}

const DAYS = ["Thu 14 Jan", "Fri 15 Jan", "Sat 16 Jan"] as const;
const HOURS = [9, 10, 11, 12, 13, 14] as const;

export function CalendarTimeblockDemo({ onNotify }: CalendarTimeblockDemoProps) {
  const [blocks, setBlocks] = useState<readonly CalBlock[]>(INITIAL_CAL_BLOCKS);
  const [tasks, setTasks] = useState<readonly CalUnscheduledTask[]>(INITIAL_CAL_TASKS);
  const [bucket, setBucket] = useState<"all" | "today" | "overdue">("all");
  const [search, setSearch] = useState("");
  const [draggingTask, setDraggingTask] = useState<CalUnscheduledTask | null>(null);
  const [dropSlot, setDropSlot] = useState<string | null>(null);
  const [inlineSlot, setInlineSlot] = useState<{ day: number; hour: number } | null>(null);
  const [inlineTitle, setInlineTitle] = useState("");

  const visibleTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (bucket !== "all" && t.bucket !== bucket) return false;
      if (q && !t.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [bucket, search, tasks]);

  const scheduleTask = (task: CalUnscheduledTask, day: number, hour: number) => {
    const prevBlocks = blocks;
    const prevTasks = tasks;
    const newBlock: CalBlock = {
      id: `cb-task-${task.id}-${Date.now()}`,
      day,
      hour,
      title: task.title,
      kind: "task",
      done: false,
    };
    setBlocks((b) => [...b, newBlock]);
    setTasks((list) => list.filter((t) => t.id !== task.id));
    setDraggingTask(null);
    setDropSlot(null);
    onNotify(`Scheduled "${task.title}" on ${DAYS[day]} at ${hour}:00 (task drawer stayed open)`, () => {
      setBlocks(prevBlocks);
      setTasks(prevTasks);
    });
  };

  const toggleBlockDone = (id: string) => {
    setBlocks((list) => list.map((b) => (b.id === id ? { ...b, done: !b.done } : b)));
    onNotify("Updated task completion directly on calendar block");
  };

  const createInlineEvent = () => {
    if (!inlineSlot || !inlineTitle.trim()) return;
    const prev = blocks;
    const created: CalBlock = {
      id: `cb-inline-${Date.now()}`,
      day: inlineSlot.day,
      hour: inlineSlot.hour,
      title: inlineTitle.trim(),
      kind: "meeting",
    };
    setBlocks((b) => [...b, created]);
    setInlineTitle("");
    setInlineSlot(null);
    onNotify(`Created "${created.title}" inline without reflowing the grid`, () => setBlocks(prev));
  };

  return (
    <div className="uxdemo-section">
      <div className="uxdemo-banner">
        <div className="uxdemo-banner-copy">
          <strong className="t-section">6 · 1-Gesture Time-Blocking, Inline Slot Popover & Continuous All-Day Bars</strong>
          <span className="t-desc">
            Drag (or click Schedule) any task from the filterable drawer directly onto an hour slot — it creates a distinct Task Block
            with an inline completion checkbox while keeping the drawer open. Click any empty slot to create an event without reflowing the calendar.
          </span>
        </div>
        <div className="uxdemo-banner-actions">
          {tasks.length < INITIAL_CAL_TASKS.length || blocks.length > INITIAL_CAL_BLOCKS.length ? (
            <BasedButton
              label="Reset calendar"
              variant="ghost"
              onClick={() => {
                setBlocks(INITIAL_CAL_BLOCKS);
                setTasks(INITIAL_CAL_TASKS);
                setInlineSlot(null);
              }}
            />
          ) : null}
        </div>
      </div>

      <div className="uxdemo-stage">
        <div className="uxdemo-stage-bar">
          <div className="uxdemo-row-flex">
            <strong className="t-section">14–16 Jan 2027</strong>
            <span className="uxdemo-badge uxdemo-badge-synced">Free today · 12:00–14:00</span>
          </div>
          <span className="uxdemo-stage-meta">1 consolidated header bar (replaces 3 stacked rows)</span>
        </div>

        <div className="uxdemo-cal-layout">
          <div className="uxdemo-cal-drawer">
            <div className="uxdemo-row-flex">
              <strong className="t-desc">Time-block tasks</strong>
              <span className="uxdemo-grow" />
              <span className="t-meta">{visibleTasks.length} left</span>
            </div>
            <BasedField
              label="Filter tasks"
              labelHidden
              type="search"
              placeholder="Search tasks…"
              value={search}
              onChange={setSearch}
            />
            <BasedSwitcher
              label="Task bucket"
              fill
              value={bucket}
              onChange={(v) => setBucket(v as "all" | "today" | "overdue")}
              items={[
                { id: "all", label: "All" },
                { id: "today", label: "Today" },
                { id: "overdue", label: "Overdue" },
              ]}
            />
            <div className="uxdemo-stack-sm">
              {visibleTasks.map((task) => (
                <div
                  key={task.id}
                  className="uxdemo-cal-task-chip"
                  draggable
                  onDragStart={() => setDraggingTask(task)}
                  onDragEnd={() => {
                    setDraggingTask(null);
                    setDropSlot(null);
                  }}
                >
                  <div className="uxdemo-row-flex">
                    <PriorityIcon level={task.priority} size={16} />
                    <strong className="t-desc uxdemo-grow">{task.title}</strong>
                  </div>
                  <div className="uxdemo-row-flex">
                    <span className={task.bucket === "overdue" ? "uxdemo-due-overdue" : "t-meta"}>
                      {task.bucket === "overdue" ? "Overdue" : task.bucket} · {task.duration}
                    </span>
                    <span className="uxdemo-grow" />
                    <BasedButton
                      label="Drop 12:00"
                      variant="ghost"
                      onClick={() => scheduleTask(task, 0, 12)}
                    />
                  </div>
                </div>
              ))}
              {visibleTasks.length === 0 ? (
                <span className="t-meta">All filtered tasks scheduled!</span>
              ) : null}
            </div>
          </div>

          <div className="uxdemo-cal-grid-wrap">
            <div className="uxdemo-cal-allday">
              <span className="t-meta">All day</span>
              <div className="uxdemo-cal-span-bar">Beta Launch Window (continuous 2-day spanning bar)</div>
              <span className="uxdemo-badge">1 due task · draggable</span>
            </div>

            <div className="uxdemo-cal-hours">
              <div className="uxdemo-cal-hour-row">
                <div className="uxdemo-cal-hour-label">CET</div>
                {DAYS.map((day) => (
                  <div key={day} className="uxdemo-cal-hour-label">
                    <strong>{day}</strong>
                  </div>
                ))}
              </div>

              {HOURS.map((hour) => (
                <div key={hour} className="uxdemo-cal-hour-row">
                  <div className="uxdemo-cal-hour-label">{String(hour).padStart(2, "0")}:00</div>
                  {DAYS.map((dayLabel, dayIdx) => {
                    const key = `${dayIdx}-${hour}`;
                    const cellBlocks = blocks.filter((b) => b.day === dayIdx && b.hour === hour);
                    return (
                      <div
                        key={key}
                        className="uxdemo-cal-slot"
                        data-drop={dropSlot === key ? "true" : "false"}
                        aria-label={`${dayLabel} ${hour}:00`}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDropSlot(key);
                        }}
                        onDragLeave={() => setDropSlot((cur) => (cur === key ? null : cur))}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (draggingTask) scheduleTask(draggingTask, dayIdx, hour);
                        }}
                        onClick={() => {
                          if (cellBlocks.length === 0) {
                            setInlineSlot({ day: dayIdx, hour });
                            setInlineTitle("");
                          }
                        }}
                      >
                        <div className="uxdemo-stack-sm">
                          {cellBlocks.map((b) => (
                            <div
                              key={b.id}
                              className="uxdemo-cal-event"
                              data-kind={b.kind}
                              data-done={b.done ? "true" : "false"}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (b.kind === "task") toggleBlockDone(b.id);
                              }}
                            >
                              <span className="uxdemo-row-flex">
                                {b.kind === "task" ? (
                                  <StatusCircle state={b.done ? "done" : "open"} size={16} />
                                ) : null}
                                <span>{b.title}</span>
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>

            {inlineSlot ? (
              <div className="uxdemo-cal-inline-pop">
                <div className="uxdemo-row-flex">
                  <strong className="t-desc">
                    Quick create · {DAYS[inlineSlot.day]} {String(inlineSlot.hour).padStart(2, "0")}:00–{String(inlineSlot.hour + 1).padStart(2, "0")}:00
                  </strong>
                  <span className="uxdemo-grow" />
                  <BasedIconButton label="Cancel quick create" icon={<Icon name="close" size={16} />} onClick={() => setInlineSlot(null)} />
                </div>
                <div className="uxdemo-row-flex">
                  <div className="uxdemo-grow">
                    <BasedField
                      label="Event title"
                      labelHidden
                      placeholder="New event title (grid stays steady, no 384 px reflow)…"
                      value={inlineTitle}
                      onChange={setInlineTitle}
                      onEnter={createInlineEvent}
                    />
                  </div>
                  <BasedButton label="Create" variant="primary" disabled={!inlineTitle.trim()} onClick={createInlineEvent} />
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
