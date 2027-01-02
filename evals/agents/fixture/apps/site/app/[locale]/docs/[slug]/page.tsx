// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { findDoc } from "../../../../lib/content";

export const revalidate = 3600;

export default async function DocPage({ params }: { params: { locale: string; slug: string } }) {
  const doc = await findDoc(params.locale, params.slug);
  return <article><h1>{doc.title}</h1></article>;
}
