// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Die fertigen Vorlagen zur Auswahl (Bereich „Templates“); gebaut werden sie in template-gallery.ts. Alle Texte sind
// eigene. Die vier Startvorlagen des Willkommensbildschirms gehören dazu und heißen gleich.
import type { StarterTemplateID } from "./starter-template-list.js";

export type TemplateCategory = "Work" | "Personal" | "Knowledge";
export const TEMPLATE_CATEGORIES: readonly TemplateCategory[] = ["Work", "Personal", "Knowledge"];

export type GalleryTemplateID = StarterTemplateID | "projects" | "meetings" | "content" | "launch" | "bugs" | "one-on-one" | "decisions"
  | "weekly-review" | "goals" | "habits" | "budget" | "trip" | "recipes" | "applications" | "reading";

/** Was das kleine Bild auf der Karte zeigt: die Form der ersten Ansicht. */
export type TemplateShape = "board" | "table" | "list" | "calendar" | "timeline" | "gallery" | "page";

export interface GalleryTemplate {
  readonly id: GalleryTemplateID;
  readonly title: string;
  readonly description: string;
  readonly category: TemplateCategory;
  /** Symbolname (apps/web icons.tsx), kein Emoji. */
  readonly icon: string;
  readonly shape: TemplateShape;
}

export const GALLERY_TEMPLATES: readonly GalleryTemplate[] = [
  { id: "tasks", title: "Tasks", description: "A board from Not started to Done.", category: "Work", icon: "check", shape: "board" },
  { id: "projects", title: "Projects", description: "Projects with their own tasks and progress.", category: "Work", icon: "folder", shape: "board" },
  { id: "meetings", title: "Meeting notes", description: "Agenda, decisions and next steps in every note.", category: "Work", icon: "comments", shape: "list" },
  { id: "content", title: "Content calendar", description: "Plan posts from idea to published.", category: "Work", icon: "calendar", shape: "calendar" },
  { id: "launch", title: "Product launch", description: "A timeline, a checklist and the message.", category: "Work", icon: "flag", shape: "timeline" },
  { id: "bugs", title: "Bug tracker", description: "Reports with steps, sorted by severity.", category: "Work", icon: "junk", shape: "board" },
  { id: "one-on-one", title: "1:1 notes", description: "Topics and promises for regular talks.", category: "Work", icon: "person", shape: "page" },
  { id: "weekly-review", title: "Weekly review", description: "Look back, clear up and pick three things.", category: "Personal", icon: "history", shape: "page" },
  { id: "goals", title: "Goals", description: "What you want, by when, and how far you are.", category: "Personal", icon: "star", shape: "table" },
  { id: "habits", title: "Habit tracker", description: "One line per day, one tick per habit.", category: "Personal", icon: "tasks", shape: "table" },
  { id: "budget", title: "Budget", description: "Spending by category, with a chart.", category: "Personal", icon: "database", shape: "table" },
  { id: "trip", title: "Trip plan", description: "Days, bookings and a packing list.", category: "Personal", icon: "browser", shape: "calendar" },
  { id: "recipes", title: "Recipes", description: "Cards with ingredients and steps.", category: "Personal", icon: "library", shape: "gallery" },
  { id: "applications", title: "Job applications", description: "Every application and what comes next.", category: "Personal", icon: "buildings", shape: "board" },
  { id: "journal", title: "Journal", description: "One entry per day, on a calendar.", category: "Personal", icon: "calendar", shape: "calendar" },
  { id: "notes", title: "Notes", description: "A list of notes with tags.", category: "Knowledge", icon: "edit", shape: "list" },
  { id: "wiki", title: "Wiki", description: "Pages for how things work.", category: "Knowledge", icon: "outline", shape: "page" },
  { id: "decisions", title: "Decision log", description: "What was decided, why, and by whom.", category: "Knowledge", icon: "branch", shape: "table" },
  { id: "reading", title: "Reading list", description: "Books and articles, with your notes.", category: "Knowledge", icon: "page", shape: "gallery" },
];
