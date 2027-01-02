// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Ansichten und Dialoge, deren Code erst bei Bedarf kommt (shell/part.tsx). Was gleich nach dem Start gebraucht werden
// kann, holt main.tsx vorab (`idleParts` im Leerlauf); der Rest lädt beim ersten Öffnen.
import { lazy } from "react";
import { lazyView } from "../shell/lazyView.js";
import { backgroundPart, part, sidePart } from "../shell/part.js";
import { slotParts } from "../slotParts.js";

// Beide Ansichten liegen im selben Modul. Die erste Vollansicht muss das laufende Diktat
// im selben Renderdurchgang übernehmen, in dem das Panel sein Eingabefeld abgibt.
export const ChatPage = lazyView(() => import("../chat/ChatDock.js").then((m) => m.ChatPage));
export const ChatDock = lazy(async () => {
  const { ChatDock } = await import("../chat/ChatDock.js");
  await ChatPage.preload();
  return { default: ChatDock };
});

/** Eine Seite samt Editor und Datenbank: erst zeichnen, wenn alles da ist, damit sie in einem Stück erscheint. */
export const PageView = part(() => Promise.all([import("../screens/PageView.js"), slotParts.preload()]).then(([m]) => m.PageView));
export const BoardView = sidePart("Board", () => import("@based/editor").then((m) => m.BoardView));
export const PhoneBar = sidePart("Phone bar", () => import("../phone/PhoneBar.js").then((m) => m.PhoneBar));
/** Kommt mit der Leiste: Ihr Mikrofon soll beim ersten Tipp schon jemanden erreichen. */
export const PhoneCapture = sidePart("Phone capture", () => import("../phone/PhoneBar.js").then((m) => m.PhoneCapture));
/** Schirm und Blätter, die iOS aus dem gezeichneten Web liest (nur iPhone-App). */
export const NativePanel = backgroundPart("Phone screen", () => import("../mobile/NativePanel.js").then((m) => m.NativePanel));
export const NativeDialogs = backgroundPart("Phone sheets", () => import("../mobile/NativePanel.js").then((m) => m.NativeDialogs));
export const NativeGuest = backgroundPart("Phone guest", () => import("../mobile/NativeGuest.js").then((m) => m.NativeGuest));

export const ImportDialog = sidePart("ImportDialog", () => import("./ImportExport.js").then((m) => m.ImportDialog));
export const ExportDialog = sidePart("ExportDialog", () => import("./ImportExport.js").then((m) => m.ExportDialog));
export const MoveDialog = sidePart("MoveDialog", () => import("./MoveDialog.js").then((m) => m.MoveDialog));
export const PagePickerDialog = sidePart("PagePickerDialog", () => import("./MoveDialog.js").then((m) => m.PagePickerDialog));
export const ObjectActionDialog = sidePart("ObjectActions", () => import("./ObjectActions.js").then((m) => m.ObjectActionDialog));
export const VersionHistory = sidePart("VersionHistory", () => import("./VersionHistory.js").then((m) => m.VersionHistory));
export const TeamspaceDialog = sidePart("TeamspaceDialog", () => import("./TeamspaceDialog.js").then((m) => m.TeamspaceDialog));
export const DeleteTeamspaceDialog = sidePart("DeleteTeamspaceDialog", () => import("./TeamspaceDialog.js").then((m) => m.DeleteTeamspaceDialog));
export const MemberAccount = sidePart("MemberAccount", () => import("../screens/settings/MemberAccount.js").then((m) => m.MemberAccount));
/** Grenze und Fehlerseite: shell/ReportProblemHost.tsx. */
export const ReportProblemDialog = part(() => import("./ReportProblem.js").then((m) => m.ReportProblemDialog));
export const DevOverlay = sidePart("DevOverlay", () => import("./DevOverlay.js").then((m) => m.DevOverlay));
/** Bedienung einer laufenden Sprachnotiz (kommt mit dem Editor-Paket). */
export const VoiceRecording = sidePart("Voice note", () => import("../inbox/VoiceRecording.js").then((m) => m.VoiceRecording));
export const IdeaFilingHost = sidePart("Idea filing", () => import("../capture/FilingDialog.js").then((m) => m.IdeaFilingHost));
export const EventReminders = backgroundPart("Event reminders", () => import("../calendar/EventReminders.js").then((m) => m.EventReminders));

/** In dieser Reihenfolge im Leerlauf, sobald der Workspace offen ist (`PageView` lädt main.tsx meist schon vorher). */
export const idleParts = [PageView, BoardView, MoveDialog, ImportDialog, VersionHistory, TeamspaceDialog] as const;
