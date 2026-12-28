// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { untouchedIssue, type TaskView } from "@based/brain";
import type { StoreClient } from "../worker/client.js";
import { tasksRuntime } from "./runtime.js";

export const PLAN_HINT = "“Plan a response” sends the issue title and link to your planning model";
/** „Plan a response“ an einem GitHub-Issue: derselbe Weg wie eine Antwort auf die Frage am Auftrag. */
export async function planIssue(client: StoreClient, task: Pick<TaskView, "id" | "data">): Promise<void> {
  const option = untouchedIssue(task.data) ? task.data.question?.options[0] : undefined;
  if (option) await tasksRuntime(client).runner.answer(task.id, option);
}
