// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine laufende Coding-Sitzung an ihrer Aufgabe (tasks/TaskCoding.tsx): offene Fragen gleich dort beantworten, Sitzung öffnen.
import type { CodingTaskRun } from "@based/brain";
import { BasedButton } from "@based/ui/astryx";
import { useEffect, useSyncExternalStore } from "react";
import type { StoreClient } from "../worker/client.js";
import { Ask } from "./CodingScreen.js";
import { codingModelFor, useCodingConnection } from "./connection.js";
import type { CodingModel } from "./model.js";
import { followCodingWork } from "./work.js";

export function TaskSession({ client, run }: { client: StoreClient; run: CodingTaskRun }) {
  const { connection, pending } = useCodingConnection();
  if (pending) return null;
  return connection ? <Session model={codingModelFor(connection)} client={client} run={run} /> : <Elsewhere />;
}

const Elsewhere = () => <span className="t-desc">This session runs on another computer.</span>;

function Session({ model, client, run }: { model: CodingModel; client: StoreClient; run: CodingTaskRun }) {
  const s = useSyncExternalStore(model.subscribe, model.getState);
  useEffect(() => model.watch(), [model]);
  useEffect(() => followCodingWork(client, model), [client, model]);
  const session = s.sessions.find((x) => x.id === run.coding.session);
  if (!session) return s.loading ? null : <Elsewhere />;
  return (
    <>
      <BasedButton label="Open session" variant="ghost" onClick={() => { location.hash = "coding/" + encodeURIComponent(session.id); }} />
      {s.inbox.filter((i) => i.sessionId === session.acpSessionId).map((it) => <Ask key={it.id} it={it} onAnswer={(id, option) => model.answer(id, option)} />)}
    </>
  );
}
