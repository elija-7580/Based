// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { Block } from "./records.js";

/** Kennzeichen am Block eines Aufgaben-Trackers (`props.tracker`): seine Zeilen sind Aufgaben, die Agenten übernehmen können. */
export const TASK_TRACKER_KIND = "tasks";

/** Ist das der Block eines Aufgaben-Trackers? */
export const isTaskTracker = (b: Block | undefined): boolean => b?.props?.tracker === TASK_TRACKER_KIND;
