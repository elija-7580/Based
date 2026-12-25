// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Die Startvorlagen zur Auswahl; angelegt werden sie in starter-templates.ts.
export type StarterTemplateID = "tasks" | "notes" | "journal" | "wiki";

export interface StarterTemplate {
  readonly id: StarterTemplateID;
  readonly title: string;
  readonly description: string;
  /** Symbolname (apps/web icons.tsx), kein Emoji. */
  readonly icon: string;
}

export const STARTER_TEMPLATES: readonly StarterTemplate[] = [
  { id: "tasks", title: "Tasks", description: "A board from Not started to Done.", icon: "check" },
  { id: "notes", title: "Notes", description: "A list of notes with tags.", icon: "edit" },
  { id: "journal", title: "Journal", description: "One entry per day, on a calendar.", icon: "calendar" },
  { id: "wiki", title: "Wiki", description: "Pages for how things work.", icon: "outline" },
];
