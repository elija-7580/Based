// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { CircleState, PriorityLevel } from "@based/ui";
import type { IconName } from "../../../icons.js";

export interface BenchmarkMetric {
  id: string;
  area: string;
  score: string;
  pct: number;
  reference: string;
  gap: string;
}

export const BENCHMARKS: readonly BenchmarkMetric[] = [
  { id: "shell", area: "Shell & Space", score: "5.5 / 10", pct: 55, reference: "Linear · Macro", gap: "464 px double rail + 208 px split jump" },
  { id: "cmd", area: "Command Bar", score: "6.5 / 10", pct: 65, reference: "Superhuman · Linear", gap: "No active-item actions or filterable sub-modes" },
  { id: "home", area: "Home & Approvals", score: "6.0 / 10", pct: 60, reference: "Linear · Notion AI", gap: "28-item overdue wall, route jump, binary approvals" },
  { id: "mail", area: "Mail & Inbox", score: "6.5 / 10", pct: 65, reference: "Superhuman · Linear", gap: "Split hover hidden, modal AI review, no snooze" },
  { id: "tasks", area: "Tasks & Database", score: "7.0 / 10", pct: 70, reference: "Linear · Notion", gap: "Toolbar crowding, missing P/D/L keys, empty props" },
  { id: "cal", area: "Calendar", score: "7.0 / 10", pct: 70, reference: "Amie · Notion Cal", gap: "2-step drag-to-schedule, reflowing side form" },
  { id: "feel", area: "Feel & Mechanics", score: "Fixed Live", pct: 95, reference: "Linear · macOS Native", gap: "Hover shifts, selection leaks, click traps fixed in app" },
];

export type DemoContextKind = "task" | "mail" | "page";

export interface CommandEntry {
  id: string;
  group: "Context" | "Shell" | "Navigate" | "Pages" | "People";
  label: string;
  subtitle: string;
  icon: IconName;
  keys?: string;
  contexts?: readonly DemoContextKind[];
  previewTitle: string;
  previewMeta: string;
  previewBody: string;
  subActions?: readonly { id: string; label: string; keys?: string; feedback: string }[];
}

export const COMMAND_ENTRIES: readonly CommandEntry[] = [
  {
    id: "ctx-status",
    group: "Context",
    label: "Change status…",
    subtitle: "BAS-104 · Fix offline sync queue retry",
    icon: "tasks",
    keys: "S",
    contexts: ["task"],
    previewTitle: "Status transitions",
    previewMeta: "Current: In review",
    previewBody: "Switch status without leaving the list or losing keyboard focus.",
    subActions: [
      { id: "s-progress", label: "Set to In progress", keys: "1", feedback: "BAS-104 moved to In progress" },
      { id: "s-review", label: "Set to In review", keys: "2", feedback: "BAS-104 kept in In review" },
      { id: "s-done", label: "Mark Done", keys: "E", feedback: "BAS-104 marked Done" },
    ],
  },
  {
    id: "ctx-priority",
    group: "Context",
    label: "Set priority…",
    subtitle: "BAS-104 · Fix offline sync queue retry",
    icon: "fast",
    keys: "P",
    contexts: ["task"],
    previewTitle: "Priority picker",
    previewMeta: "Current: High",
    previewBody: "Single-key priority triage missing in current Tasks.",
    subActions: [
      { id: "p-urgent", label: "Urgent", keys: "1", feedback: "BAS-104 set to Urgent" },
      { id: "p-high", label: "High", keys: "2", feedback: "BAS-104 set to High" },
      { id: "p-medium", label: "Medium", keys: "3", feedback: "BAS-104 set to Medium" },
    ],
  },
  {
    id: "ctx-snooze",
    group: "Context",
    label: "Snooze conversation…",
    subtitle: "Contract draft v3 · Jonas Weber",
    icon: "history",
    keys: "H",
    contexts: ["mail"],
    previewTitle: "Remind me",
    previewMeta: "jonas.weber@atelier.example",
    previewBody: "Type natural language like 'tomorrow 9am' or 'in 3d if no reply'.",
    subActions: [
      { id: "sn-tonight", label: "Later today · 18:00", keys: "1", feedback: "Snoozed until 18:00" },
      { id: "sn-tomorrow", label: "Tomorrow morning · 08:00", keys: "2", feedback: "Snoozed until tomorrow 08:00" },
      { id: "sn-reply", label: "In 3 days if no reply", keys: "3", feedback: "Follow-up reminder armed for 3 days" },
    ],
  },
  {
    id: "ctx-draft",
    group: "Context",
    label: "Draft reply with Main Agent",
    subtitle: "Contract draft v3 · inline in composer",
    icon: "mainAgent",
    keys: "⌘J",
    contexts: ["mail"],
    previewTitle: "Inline AI draft",
    previewMeta: "Uses thread + linked Legal page",
    previewBody: "Generates a reply directly inside the thread composer instead of a separate modal.",
  },
  {
    id: "ctx-split-page",
    group: "Context",
    label: "Open in Split View",
    subtitle: "Q1 Launch Plan · zero layout jump",
    icon: "split",
    keys: "⌥↵",
    contexts: ["page", "task", "mail"],
    previewTitle: "Macro-style side-by-side",
    previewMeta: "Auto-folds left rail to 56 px",
    previewBody: "Keeps both panes at 608 px each on 1280 px screens without AreaColumn reflow.",
  },
  {
    id: "ctx-width",
    group: "Context",
    label: "Toggle Full Width",
    subtitle: "Q1 Launch Plan",
    icon: "width",
    contexts: ["page"],
    previewTitle: "Page measure",
    previewMeta: "720 px editorial → full canvas",
    previewBody: "Useful when working with wide embedded tables or whiteboards.",
  },
  {
    id: "sh-theme",
    group: "Shell",
    label: "Switch Light / Dark theme",
    subtitle: "Global appearance command",
    icon: "night",
    keys: "⇧⌘L",
    previewTitle: "Instant theme switch",
    previewMeta: "Missing from current ⌘K",
    previewBody: "Matches Linear and Raycast where shell mutations live right inside ⌘K.",
  },
  {
    id: "sh-compact",
    group: "Shell",
    label: "Toggle Compact Density",
    subtitle: "Scales rows, topbar, and sidebar",
    icon: "bullets",
    previewTitle: "Real compact mode",
    previewMeta: "Scales chrome + lists together",
    previewBody: "Adjusts UI type, sidebar rows, topbar height, and ⌘K rows in lockstep.",
  },
  {
    id: "nav-inbox",
    group: "Navigate",
    label: "Go to Inbox",
    subtitle: "4 items need you",
    icon: "inbox",
    keys: "G I",
    previewTitle: "Unified Inbox",
    previewMeta: "Auto-selects row 1 on open",
    previewBody: "Triage approvals, mentions, and agent completions with J/K, E, H, and M.",
  },
  {
    id: "nav-tasks",
    group: "Navigate",
    label: "Go to Tasks",
    subtitle: "12 active · 2 overdue",
    icon: "tasks",
    keys: "G T",
    previewTitle: "Tasks tracker",
    previewMeta: "Linear-grade keyboard triage",
    previewBody: "Press S, P, D, A, or Space on any row without reaching for the mouse.",
  },
  {
    id: "page-launch",
    group: "Pages",
    label: "Q1 Launch Plan",
    subtitle: "Library · Edited 12m ago",
    icon: "page",
    previewTitle: "Q1 Launch Plan",
    previewMeta: "Edited by Main Agent · 2 backlinks",
    previewBody: "Beta release checklist, pricing page copy, and partner email rollout timeline.",
    subActions: [
      { id: "pg-open", label: "Open page", keys: "↵", feedback: "Opened Q1 Launch Plan" },
      { id: "pg-split", label: "Open in Split View", keys: "⌥↵", feedback: "Opened Q1 Launch Plan in split view" },
      { id: "pg-link", label: "Copy page link", keys: "⇧⌘C", feedback: "Copied link to Q1 Launch Plan" },
    ],
  },
  {
    id: "page-sync",
    group: "Pages",
    label: "Sync Engine Architecture",
    subtitle: "Library · Engineering",
    icon: "page",
    previewTitle: "Sync Engine Architecture",
    previewMeta: "14 blocks · 4 linked tasks",
    previewBody: "Record timestamp rules, offline write queue recovery, and Yjs collab merge strategy.",
    subActions: [
      { id: "ps-open", label: "Open page", keys: "↵", feedback: "Opened Sync Engine Architecture" },
      { id: "ps-split", label: "Open in Split View", keys: "⌥↵", feedback: "Opened Sync Engine Architecture in split view" },
    ],
  },
  {
    id: "person-lena",
    group: "People",
    label: "Lena Hoffmann",
    subtitle: "VP Finance · Northwind",
    icon: "person",
    previewTitle: "Lena Hoffmann",
    previewMeta: "3 open threads · 1 shared task",
    previewBody: "Last message: 'Quarterly numbers are in' (14:49). Linked to Q1 Launch Plan.",
  },
];

export interface ApprovalItem {
  id: string;
  agent: string;
  action: string;
  title: string;
  kind: "mail" | "page";
  recipient?: string;
  subject?: string;
  body: string;
  newRecipientNote?: string;
  diff?: readonly { kind: "ctx" | "del" | "add"; text: string }[];
  rawJson: string;
}

export const INITIAL_APPROVALS: readonly ApprovalItem[] = [
  {
    id: "ap-1",
    agent: "Main Agent",
    action: "wants to send an email",
    title: "Reply to Lena on Q4 numbers",
    kind: "mail",
    recipient: "lena@northwind.example, kim@outside.example",
    subject: "Re: Quarterly numbers are in",
    newRecipientNote: "kim@outside.example was not on the original thread",
    body: "Hi Lena,\n\nPage 3 looks solid. I updated the Q1 projection table and attached the signed summary for Friday's board packet.\n\nBest,\nAnn",
    rawJson: JSON.stringify({ tool: "mail_send", to: ["lena@northwind.example", "kim@outside.example"], subject: "Re: Quarterly numbers are in", body_chars: 141 }, null, 2),
  },
  {
    id: "ap-2",
    agent: "Research Agent",
    action: "wants to update Q1 Launch Plan",
    title: "Update pricing comparison section",
    kind: "page",
    body: "Replaces draft competitor rates with verified January 2027 annual seat pricing.",
    diff: [
      { kind: "ctx", text: "## Competitor pricing (per seat / month)" },
      { kind: "del", text: "- Northwind: $12 (estimated from 2025 blog post)" },
      { kind: "add", text: "+ Northwind: $9 annual / $11 monthly (verified Jan 2027)" },
      { kind: "add", text: "+ Harbor: $10 annual · includes offline sync" },
      { kind: "ctx", text: "- Lumen: $12 annual" },
    ],
    rawJson: JSON.stringify({ tool: "page_patch", page_id: "pg_91a8c2", blocks_changed: 3 }, null, 2),
  },
];

export const INITIAL_OVERDUE: readonly { id: string; title: string; due: string; project: string }[] = [
  { id: "ov-1", title: "Review Clause 7 in studio contract draft", due: "Fri 18 Dec", project: "Legal" },
  { id: "ov-2", title: "Publish macOS notarized build checklist", due: "Sat 19 Dec", project: "Launch" },
  { id: "ov-3", title: "Verify offline queue recovery on slow 3G", due: "Sun 20 Dec", project: "Sync" },
  { id: "ov-4", title: "Send beta invite cohort #4 welcome note", due: "Mon 21 Dec", project: "Launch" },
  { id: "ov-5", title: "Clean up duplicate calendar webhook keys", due: "Tue 22 Dec", project: "Calendar" },
  { id: "ov-6", title: "Audit shortcut hints inside dropdown menus", due: "Wed 23 Dec", project: "Design" },
];

export type MailSplit = "important" | "ai" | "vip" | "newsletters" | "inbox";

export interface MailThread {
  id: string;
  split: MailSplit;
  sender: string;
  address: string;
  subject: string;
  snippet: string;
  time: string;
  unread: boolean;
  body: string;
  aiDraft?: string;
  agentEvent?: { status: CircleState; summary: string; changedPages: readonly string[] };
}

export const INITIAL_THREADS: readonly MailThread[] = [
  {
    id: "m-1",
    split: "important",
    sender: "Jonas Weber",
    address: "jonas.weber@atelier.example",
    subject: "Contract draft v3",
    snippet: "Clause 7 still needs a second look before Thursday sign-off.",
    time: "12:13",
    unread: true,
    body: "Hi Ann,\n\nPlease find my comments on the third draft attached. Clause 7 (IP handover for custom connectors) still needs a quick pass from your side before Thursday.\n\nBest,\nJonas",
  },
  {
    id: "m-2",
    split: "ai",
    sender: "Lena Hoffmann",
    address: "lena@northwind.example",
    subject: "Quarterly numbers are in",
    snippet: "AI reply ready · Reviewed page 3 and attached Q1 summary.",
    time: "14:49",
    unread: true,
    body: "Hi Ann,\n\nThe Q4 numbers are finalized. Could you confirm page 3 looks right so we can lock the board deck today?\n\nThanks,\nLena",
    aiDraft: "Hi Lena,\n\nConfirmed — page 3 matches our ledger. Ready to lock the board deck whenever you are.\n\nBest,\nAnn",
  },
  {
    id: "m-3",
    split: "ai",
    sender: "Mara Lindqvist",
    address: "mara@studio.example",
    subject: "Offsite planning · room block",
    snippet: "AI reply ready · Proposed Thu 10:00 and vegetarian menu count.",
    time: "10:13",
    unread: false,
    body: "Quick question before I confirm the hotel: are we sticking to 14 rooms for Thursday night, and do we need the projector room on Friday morning?",
    aiDraft: "Hi Mara,\n\nYes, 14 rooms for Thursday night and please keep the projector room reserved for Friday 09:00–12:00.\n\nThanks!\nAnn",
  },
  {
    id: "m-4",
    split: "vip",
    sender: "Tomas Ortega",
    address: "tomas@venture.example",
    subject: "Beta feedback after 2 weeks",
    snippet: "Love the speed. Two notes on calendar time-blocking and ⌘K.",
    time: "Yesterday",
    unread: true,
    body: "Hey Ann,\n\nTwo weeks in as our daily driver. Local-first speed is unreal. The only two spots where I still reach for Linear/Amie are dragging tasks directly into calendar slots and acting on the current item from ⌘K.\n\nCheers,\nTomas",
  },
  {
    id: "m-5",
    split: "newsletters",
    sender: "The Weekly Brief",
    address: "hello@weeklybrief.example",
    subject: "Five ideas for calmer mornings",
    snippet: "Start with the window open. Leave the phone in the hall.",
    time: "Dec 24",
    unread: false,
    body: "Issue #84: Five practical habits for low-noise software teams.\n\n1. Batch asynchronous approvals into two 10-minute windows.\n2. Keep default views quiet; reveal power tools on demand.",
  },
  {
    id: "m-6",
    split: "inbox",
    sender: "Main Agent",
    address: "agent@based.local",
    subject: "Updated competitor pricing table",
    snippet: "Finished · 3 pages changed, 2 sources linked",
    time: "5m ago",
    unread: true,
    body: "Completed the pricing audit across Northwind, Harbor, and Lumen. Linked the updated table into Q1 Launch Plan and flagged one open question on annual billing.",
    agentEvent: {
      status: "done",
      summary: "Main Agent finished · 3 pages updated",
      changedPages: ["Q1 Launch Plan", "Competitor Matrix", "Pricing FAQ"],
    },
  },
  {
    id: "m-7",
    split: "inbox",
    sender: "Writer Agent",
    address: "writer@based.local",
    subject: "Question on Release Notes tone",
    snippet: "Needs your choice · Technical changelog vs. founder letter?",
    time: "18m ago",
    unread: true,
    body: "Before drafting v0.14 release notes, should we lead with the sync reliability milestones (technical) or the new Daily Home workflow (product story)?",
    agentEvent: {
      status: "needs",
      summary: "Waiting for a 1-click answer",
      changedPages: ["v0.14 Release Notes Draft"],
    },
  },
];

export type TaskStatus = "review" | "progress" | "open" | "done";

export interface DemoTask {
  id: string;
  key: string;
  title: string;
  status: TaskStatus;
  priority: PriorityLevel;
  dueLabel: string;
  dueKind: "overdue" | "today" | "later";
  project: string;
  assignee: string;
  assigneeIsAgent: boolean;
  notes: string;
  aiBlock: string;
}

export const INITIAL_TASKS: readonly DemoTask[] = [
  {
    id: "t-1",
    key: "BAS-104",
    title: "Fix offline sync queue retry after sleep wake",
    status: "review",
    priority: "urgent",
    dueLabel: "3d overdue",
    dueKind: "overdue",
    project: "Sync Engine",
    assignee: "Main Agent",
    assigneeIsAgent: true,
    notes: "Reproduced after 45m macOS clamshell sleep. Backoff timer stayed paused until tab focus.",
    aiBlock: "Added deterministic reconnect jitter (1s → 2s → 5s) and verified zero duplicate writes across 2,000 test records.",
  },
  {
    id: "t-2",
    key: "BAS-109",
    title: "Auto-fold sidebar to 56 px rail when Split View opens",
    status: "review",
    priority: "high",
    dueLabel: "Today",
    dueKind: "today",
    project: "Shell v14",
    assignee: "Ann",
    assigneeIsAgent: false,
    notes: "Reclaims 200 px at 1280 px viewport and eliminates the 208 px AreaColumn jump when switching split panes.",
    aiBlock: "Measured split pane width increase from 404 px to 608 px at 1280 px viewport.",
  },
  {
    id: "t-3",
    key: "BAS-112",
    title: "Add natural-language snooze parser to Mail & Inbox",
    status: "progress",
    priority: "high",
    dueLabel: "Today",
    dueKind: "today",
    project: "Mail",
    assignee: "Coding Agent",
    assigneeIsAgent: true,
    notes: "Parse 'tomorrow 9am', 'mon 8:30', and 'in 3d if no reply' with instant live preview.",
    aiBlock: "Shared parser between Mail reminders and Inbox snooze so H behaves identically everywhere.",
  },
  {
    id: "t-4",
    key: "BAS-115",
    title: "Separate database view tabs from active filter facet pills",
    status: "progress",
    priority: "medium",
    dueLabel: "Tomorrow",
    dueKind: "later",
    project: "Database UI",
    assignee: "Ann",
    assigneeIsAgent: false,
    notes: "Prevents Calendar tab truncation and allows 1-click × removal on filter chips.",
    aiBlock: "Row 2 facet bar collapses completely when no filter or sort is active.",
  },
  {
    id: "t-5",
    key: "BAS-118",
    title: "Allow dragging due tasks straight onto Calendar hour slots",
    status: "open",
    priority: "high",
    dueLabel: "1d overdue",
    dueKind: "overdue",
    project: "Calendar",
    assignee: "Unassigned",
    assigneeIsAgent: false,
    notes: "Skip the 12-field sidebar form on drop; create a 30m task block with inline checkbox and undo toast.",
    aiBlock: "Task blocks use a subtle border + StatusCircle so they read differently from meetings at a glance.",
  },
  {
    id: "t-6",
    key: "BAS-121",
    title: "Keep keyboard shortcuts visible inside open dropdown menus",
    status: "open",
    priority: "low",
    dueLabel: "Jan 6",
    dueKind: "later",
    project: "Shell v14",
    assignee: "Design Agent",
    assigneeIsAgent: true,
    notes: "Passive shortcut discovery without adding any resting chrome to the canvas.",
    aiBlock: "Removed resting-mode suppression of .menu-kbd inside open dropdown lists.",
  },
];

export interface CalBlock {
  id: string;
  day: number;
  hour: number;
  title: string;
  kind: "meeting" | "task";
  done?: boolean;
}

export const INITIAL_CAL_BLOCKS: readonly CalBlock[] = [
  { id: "cb-1", day: 0, hour: 9, title: "Product Standup", kind: "meeting" },
  { id: "cb-2", day: 0, hour: 11, title: "BAS-109 · Split View polish", kind: "task", done: false },
  { id: "cb-3", day: 1, hour: 10, title: "Design Review w/ Lena", kind: "meeting" },
  { id: "cb-4", day: 2, hour: 13, title: "Beta Cohort #4 Check-in", kind: "meeting" },
];

export interface CalUnscheduledTask {
  id: string;
  title: string;
  bucket: "today" | "overdue" | "backlog";
  priority: PriorityLevel;
  duration: string;
}

export const INITIAL_CAL_TASKS: readonly CalUnscheduledTask[] = [
  { id: "ct-1", title: "Review Clause 7 contract comments", bucket: "overdue", priority: "urgent", duration: "30m" },
  { id: "ct-2", title: "Finalize v0.14 release notes", bucket: "today", priority: "high", duration: "45m" },
  { id: "ct-3", title: "Test iPhone voice capture handoff", bucket: "today", priority: "medium", duration: "30m" },
  { id: "ct-4", title: "Audit dark mode contrast in Boards", bucket: "backlog", priority: "low", duration: "30m" },
];
