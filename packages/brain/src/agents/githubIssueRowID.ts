// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { derivedID } from "@based/core";

/** Kennung der Aufgabe, die ein GitHub-Issue spiegelt: stabil je Projekt, Repository und Nummer. */
export const githubIssueRowID = (projectID: string, repo: string, number: number): string => derivedID("github-issue-row", projectID, repo.toLowerCase(), String(number));
