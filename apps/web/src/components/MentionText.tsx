// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { BasedObjectLink } from "@based/ui/astryx";
import type { ReactNode } from "react";
import { readMentions } from "../shell/composeMention.js";
import { routeOfObject } from "../shell/objects.js";
import { routeToHash } from "../shell/router.js";

/** Eigene Klartexte bleiben Text. Nur die von Based verstandenen Objektadressen werden zu Sprüngen. */
export function MentionText({ text, preview, comment }: { text: string; comment?: boolean; preview?: () => void }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const { ref, label, start, end } of readMentions(text)) {
    const route = routeOfObject(ref);
    if (!route) continue;
    if (!preview) parts.push(text.slice(last, start));
    else if (parts.length) parts.push(" · ");
    parts.push(<BasedObjectLink key={start} href={`#${routeToHash(route)}`} label={comment ? label.replaceAll("&#64;", "@").replaceAll("&amp;", "&") : label} onOpen={preview} />);
    last = end;
  }
  if (!preview) parts.push(text.slice(last));
  return preview && parts.length ? <span>{parts}</span> : <>{parts}</>;
}
