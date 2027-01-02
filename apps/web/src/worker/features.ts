// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Was der Store-Worker erst nach dem ersten Bild braucht: Agenten, Chat, Brain, Kunden, Anrufe, Kalender, Aufgaben,
// Drive, lokale Modelle, der Suchindex und die selteneren Befehle. Ein eigener Chunk, den der Host direkt nach seiner Antwort auf
// `init` holt (host.ts `loadFeatures`); vorher muss der Worker nur die Datei öffnen und Seiten zeigen können.
// Exporte und Importe liegen noch einmal getrennt (interop.ts) und laden erst, wenn jemand sie benutzt.
//
// Nur Laufzeitcode, der wirklich warten darf, gehört hierher. Der Host nimmt aus diesen Dateien sonst nur Typen
// (`import type`): ein gewöhnlicher Import zöge den Bereich wieder ins Startskript des Workers.
export {
  addStarterTemplate,
  applySnapshot,
  blockCommands,
  captureTextParts,
  createBoardPage,
  createMeeting,
  createTaskTracker,
  deletePageTemplate,
  describeTemplate,
  ensureWorkspaceTasks,
  filterGraph,
  gallerySnapshot,
  hybridPending,
  insertBoardPageCards,
  libraryItems,
  linkUnlinkedMention,
  meetingTitleFor,
  pageGraphSteps,
  previewRowMatch,
  previewSnapshot,
  savedSnapshot,
  savedTemplates,
  savePageTemplate,
  templateEntryCount,
  unlinkedMentions,
  unlinkedMentionSteps,
  voiceNotePlace,
  voiceNoteTitleFor,
} from "@based/core";
export { datedPages, datedSources, doneValue, dueItems, heldTodos, openTasks } from "@based/brain/home";
export { checkTodo, createTask, domain, localModels, todoToTask } from "@based/brain";
export { changeWorkspaceEvent, changeWorkspaceEvents } from "@based/brain/calendar";
export { appsRequest, changeApp } from "@based/brain/apps";
export { arrived, dropAside, followAside, setAside } from "./aside.js";
export { keepLost, stillValid } from "./unsaved.js";
export { AgentHost } from "./agents.js";
export { BrainHost } from "./brain.js";
export { callsRequest } from "./calls.js";
export { ChatHost } from "./chat.js";
export { customersRequest, LINKS_DB_ID } from "./customers.js";
export { DriveHost } from "./drive.js";
export { localEmbedderLoader } from "./embedder.js";
export { placeOf, quickFindHits, SearchIndexes } from "./searchIndexes.js";
export { addWelcomeGuides } from "./welcomeGuides.js";
export { dropWelcomeWhenJoining } from "./welcomePage.js";
