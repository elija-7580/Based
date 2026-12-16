// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Do not forward arbitrary URLs, fragments, credentials or query parameters to GitHub. */
export function githubLink(text: string) {
  const match = /(?:^|[\s(<])https:\/\/github\.com\/([\da-z][\da-z-]{0,38})\/([\da-z_.-]{1,100})\/(pull|issues)\/([1-9]\d{0,9})(?=$|[\s/?#)>,]|\.(?:\s|$))/i.exec(text);
  if (!match || match[2] === "." || match[2] === "..") return;
  const repo = match[1] + "/" + match[2];
  const pull = match[3]!.toLowerCase() === "pull";
  const number = match[4]!;
  return { repo, pull, number, url: `https://github.com/${repo}/${pull ? "pull" : "issues"}/${number}` };
}
