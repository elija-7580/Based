// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Website oder LinkedIn-Seite im Browser öffnen: wie ein Klick auf einen Link, den die Mac-App nach außen gibt (LINKS_JS in der Hülle). */
export function openWeb(href: string): void {
  const a = document.createElement("a");
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
}
