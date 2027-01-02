// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
export interface Doc { title: string; locale: string }

/** Inhalte liegen im Build. revalidate der Seiten bestimmt, wann sie neu gelesen werden. */
export async function findDoc(locale: string, slug: string): Promise<Doc> {
  return { title: slug, locale };
}
