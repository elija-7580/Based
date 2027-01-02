// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Inhalt einer Seite: Editor, Datenbank-Ansichten und was unter einer Zeile steht. Alles hier lädt nach dem Start
// (slotParts.ts); bei einer Seite als erster Ansicht sofort, sonst im Leerlauf nach dem ersten Bild.
import { RowConnected } from "./components/Connected.js";
import { connectLiveText } from "./editorView.js";
import { connectPenInk } from "./shell/penInk.js";
import type { RowActivityProps } from "./slots.js";
import { connectGoalAgent, GoalAgent } from "./tasks/GoalAgent.js";
import { connectTaskActivity, TaskActivity } from "./tasks/TaskActivity.js";
import { connectTaskCoding, TaskCoding } from "./tasks/TaskCoding.js";
import { connectTaskGithub, TaskGithub } from "./tasks/TaskGithub.js";
import { connectTaskSubtasks, TaskSubtasks } from "./tasks/TaskSubtasks.js";
import { connectRunRow, RunRow } from "./team/RunRowSlot.js";
import type { StoreClient } from "./worker/client.js";

export { ShellDatabaseView } from "./databaseSlot.js";
export { ShellPageEditor } from "./editorView.js";
export { RunBody } from "./team/RunRowSlot.js";

/** Unter einer Aufgabe: zuerst das Angebot an einen Agenten (nur bei der ersten Aufgabe aus dem Einstieg), dann die Unteraufgaben, dann GitHub (nur bei einem gespiegelten Issue), Coding, Verbundenes (jede Zeile), dann Kommentare und Verlauf. */
export function TaskRowExtras(p: RowActivityProps) { return <><RunRow {...p} /><GoalAgent {...p} /><TaskSubtasks {...p} /><TaskGithub {...p} /><TaskCoding {...p} /><RowConnected {...p} /><TaskActivity {...p} /></>; }

/** Einmal nach dem Laden, bevor ein Teil zeichnet. */
export function connectPageParts(client: StoreClient) {
  connectLiveText(client);
  connectPenInk(client);
  connectTaskActivity(client);
  connectRunRow(client);
  connectGoalAgent(client);
  connectTaskGithub(client);
  connectTaskCoding(client);
  connectTaskSubtasks(client);
}
