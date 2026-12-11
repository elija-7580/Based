// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Customers: feste Listen, die Datenschicht und Oberfläche teilen (ohne den Store – die Oberfläche lädt nur das).

/** In Kontakt bleiben: feste Options-IDs (zwei Geräte legen dieselbe Spalte an), Abstand in Tagen. */
export const RHYTHMS: readonly { id: string; name: string; days: number }[] = [
  { id: "crmEveryWeek", name: "Every week", days: 7 }, { id: "crmEveryMonth", name: "Every month", days: 30 }, { id: "crmEveryQuarter", name: "Every 3 months", days: 91 },
  { id: "crmEveryHalfYear", name: "Every 6 months", days: 182 }, { id: "crmEveryYear", name: "Every year", days: 365 },
];

/** Arten von Beziehungen. Ohne `reverse` gilt die Art in beide Richtungen. Feste IDs, die Namen darf man ändern. */
export const RELATION_TYPES: readonly { id: string; name: string; reverse?: string }[] = [
  { id: "crmRelKnows", name: "Knows" }, { id: "crmRelColleague", name: "Colleague of" }, { id: "crmRelFriend", name: "Friend of" },
  { id: "crmRelFamily", name: "Family of" }, { id: "crmRelPartner", name: "Partner of" },
  { id: "crmRelReports", name: "Reports to", reverse: "Manages" }, { id: "crmRelIntro", name: "Introduced by", reverse: "Introduced" },
  { id: "crmRelMentor", name: "Mentored by", reverse: "Mentors" },
];

/** Auswahl in der Oberfläche und für Agenten: jede Richtung als eigener Eintrag. */
export const RELATION_CHOICES: readonly { id: string; label: string }[] = RELATION_TYPES.flatMap((t) => [
  { id: t.id, label: t.name }, ...(t.reverse ? [{ id: t.id + ":reverse", label: t.reverse }] : []),
]);
