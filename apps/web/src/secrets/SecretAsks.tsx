// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bitten um einen Zugang unter der Antwort, die sie gestellt hat. Die Kennung kommt aus dem Schritt, alles andere vom
// Server: Was der Agent dazu schreibt, ändert nicht, wohin ein Zugang gilt.
import { useEffect, useEffectEvent, useLayoutEffect } from "react";
import { StatusCircle } from "@based/ui";
import { secretsClient } from "./client.js";
import { SecretAskCard, useSecrets } from "./SecretForm.js";

export function SecretAsks({ ids, onShown, onDone }: { ids: readonly string[]; onShown?: (() => void) | undefined; /** Alles beantwortet und mindestens ein Zugang da. Fehlt, wenn das Gespräch schon weiter ist. */ onDone?: ((names: readonly string[]) => void) | undefined }) {
  const view = useSecrets(), key = ids.join(" ");
  useEffect(() => { void secretsClient().refresh(); }, [key]);
  const open = ids.flatMap((id) => view.asks.find((a) => a.id === id) ?? []), done = ids.filter((id) => id in view.answered);
  const shown = open.length + done.length > 0;
  const appeared = useEffectEvent(() => onShown?.());
  useLayoutEffect(() => { if (shown) appeared(); }, [shown]);
  if (!shown) return null;
  const settled = () => {
    const { asks, answered } = secretsClient().getState(), names = ids.flatMap((id) => answered[id] ?? []);
    if (names.length && !ids.some((id) => asks.some((a) => a.id === id))) onDone?.(names);
  };
  return <section className="chat-requests" aria-label="Sign-ins agents need" data-testid="secret-asks">
    {done.map((id) => <div key={id} className="chat-step-row" role="status" data-testid="secret-outcome">
      <StatusCircle state={view.answered[id] ? "done" : "stopped"} size={16} />
      <span className="chat-step-label">{view.answered[id] ? "Saved" : "Not shared"}</span>
      {view.answered[id] ? <span className="chat-step-target">{view.answered[id]}</span> : null}
    </div>)}
    {open.map((a) => <SecretAskCard key={a.id} ask={a} more={!!onDone && open.length === 1} onSettled={settled} />)}
  </section>;
}
