// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { NotificationData } from "@based/brain";
import { BasedButton, BasedField, BasedPicker } from "@based/ui/astryx";
import { workspaceAPI } from "../home/BackgroundWork.js";
import { syncConfig } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";

export const ideaRoute = "/agents/v1/capture-ideas";
export type IdeaRule = { enabled: boolean; parentID?: string; voiceParentID?: string; dailyLimit?: number; model?: string };

export function ideaProgress(data: NotificationData) {
  const idea = data.captureIdea;
  const pageID = idea?.status === "filed" && idea.pageID !== data.target?.id ? idea.pageID : undefined;
  const state = pageID ? "filed" : idea?.stage ?? "saved";
  return { state, pageID, reason: idea?.runID ? idea.reason : undefined };
}

export function Filing({ client, back }: { client: StoreClient; back: () => void }) {
  const target = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const { outline } = useSyncExternalStore(client.subscribe, client.getState);
  const [choice, setChoice] = useState<{ server: typeof target; rule: IdeaRule }>();
  const [filter, setFilter] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const rule = choice?.server === target ? choice?.rule : undefined;

  useEffect(() => {
    const controller = new AbortController();
    setChoice(undefined);
    setMessage("");
    if (target) void workspaceAPI<IdeaRule>(target, ideaRoute, undefined, controller.signal).then(value => {
      if (!controller.signal.aborted) setChoice({ server: target, rule: value });
    }).catch(() => {
      if (!controller.signal.aborted) setMessage("Ablage nicht erreichbar. Prüfe die Serververbindung und öffne die Regel erneut.");
    });
    return () => controller.abort();
  }, [target]);

  async function submit(enabled: boolean) {
    if (!rule || !target || writing.current) return;
    writing.current = true;
    setBusy(true);
    try {
      await workspaceAPI(target, ideaRoute, { enabled, parentID: rule.parentID, voiceParentID: rule.voiceParentID ?? "",
        dailyLimit: rule.dailyLimit ?? 10, model: rule.model ?? "subscription" });
      back();
    } catch {
      setMessage("Änderung nicht bestätigt. Prüfe die Verbindung und die Zielseiten.");
    } finally { writing.current = false; setBusy(false); }
  }

  function picker(field: "parentID" | "voiceParentID", label: string) {
    const selected = rule?.[field] ?? "";
    const options = [{ id: "", label: field === "parentID" ? "Seite wählen" : "Nur fertiger Text" }];
    const name = (id: string) => {
      const title = client.title(id);
      const parent = outline?.nodes[id]?.parent;
      return { id, label: title.length > 21 ? title.slice(0, 20) + "…" : title, description: parent ? client.title(parent) + " / " + title : title.length > 21 ? title : "" };
    };
    if (selected) options.push(name(selected));
    const query = filter.trim().toLowerCase();
    for (const [id, node] of Object.entries(outline?.nodes ?? {})) {
      if (node.kind !== "page" || id === selected || !client.title(id).toLowerCase().includes(query)) continue;
      options.push(name(id));
      if (options.length >= 10) break;
    }
    return <BasedPicker label={label} value={selected} options={options} onChange={id => {
      if (rule) { setMessage(""); setChoice({ server: target, rule: { ...rule, [field]: id } }); }
    }} />;
  }

  return <>
    <p className="idea-hint" role={message ? "alert" : "status"}>{message || (!target ? "Verbinde zuerst deinen Server unter Sync & server."
      : !rule ? "Lade die Regel vom Server…" : busy ? "Speichere die Regel…"
      : "Neue Texte und fertige Transkripte gehen an dein Abo. Ein Sprachziel aktiviert lokale WAV-Transkription auf dem Server.")}</p>
    {rule && !busy && <>
      <BasedField type="search" label="Zielseiten filtern" labelHidden placeholder="Zielseiten filtern" value={filter} onChange={setFilter} autoFocus />
      <div className="idea-choices">{picker("parentID", "Text")}{picker("voiceParentID", "Sprache")}</div>
    </>}
    <footer>
      <BasedButton label="Zurück" variant="ghost" onClick={back} disabled={busy} />
      {rule?.enabled && <BasedButton label="Regel ausschalten" disabled={busy} onClick={() => void submit(false)} />}
      {rule && <BasedButton label={rule.enabled ? "Regel speichern" : "Regel aktivieren"} variant="primary" disabled={busy || !rule.parentID} onClick={() => void submit(true)} />}
    </footer>
  </>;
}
