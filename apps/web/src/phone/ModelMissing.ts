// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useSyncExternalStore } from "react";
import { useModel } from "../ai/model.js";
import { aiConfig } from "../chat/aiConfig.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";

const never = () => () => undefined;

/** Kann gerade niemand antworten? Das Feld sagt es, bevor man tippt; einrichten kann man es im Blatt darunter.
 * Zeichnet nichts. Die Leiste lädt es nach, und nur mit AI: sonst stünden die Anbieter im Startpaket, auch auf beta. */
export default function ModelMissing({ client, onChange }: { client: StoreClient; onChange: (missing: boolean) => void }): null {
  const rt = tasksRuntime(client);
  const ready = useSyncExternalStore(rt?.subscribe ?? never, () => !rt || rt.getState().ready);
  const config = aiConfig();
  const model = useModel(config);
  const { loaded } = config.getState();
  useEffect(() => { if (!ready && !loaded) void config.load(); }, [config, ready, loaded]);
  const missing = !ready && loaded && !model.checking && !model.ready;
  useEffect(() => { onChange(missing); return () => onChange(false); }, [missing, onChange]);
  return null;
}
