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

/** Zählt hoch, sobald hier eine Ablage-Regel gespeichert wurde: offene Hinweise an Ideen sehen dann neu nach (Astra, E1-025). */
let ruleRev = 0;
const ruleListeners = new Set<() => void>();
export const ideaRuleChanged = {
  get: () => ruleRev,
  subscribe: (fn: () => void) => { ruleListeners.add(fn); return () => { ruleListeners.delete(fn); }; },
  say: () => { ruleRev += 1; for (const fn of ruleListeners) fn(); },
};

export function ideaProgress(data: NotificationData) {
  const idea = data.captureIdea;
  const pageID = idea?.status === "filed" && idea.pageID !== data.target?.id ? idea.pageID : undefined;
  const state = pageID ? "filed" : idea?.stage ?? "saved";
  return { state, pageID, reason: idea?.runID ? idea.reason : undefined };
}

/** So viele Seiten stehen auf einmal zur Wahl; der Rest über den Filter. */
const CHOICES = 50, MORE = "more";

export function Filing({ client, back, onServer }: { client: StoreClient; back: () => void; /** Fehlt im eigenen Fenster für Ideen: Dort gibt es keine Einstellungen. */ onServer?: () => void }) {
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
      if (!controller.signal.aborted) setMessage("Couldn't load filing. Check the server connection and open it again.");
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
      ideaRuleChanged.say();
      back();
    } catch {
      setMessage("Change not confirmed. Check the connection and the destination pages.");
    } finally { writing.current = false; setBusy(false); }
  }

  function picker(field: "parentID" | "voiceParentID", label: string) {
    const selected = rule?.[field] ?? "";
    const options: { id: string; label: string; description?: string }[] = [{ id: "", label: field === "parentID" ? "Choose page" : "Transcripts only" }];
    const name = (id: string) => {
      const title = client.title(id);
      const parent = outline?.nodes[id]?.parent;
      return { id, label: title.length > 21 ? title.slice(0, 20) + "…" : title, description: parent ? client.title(parent) + " / " + title : title.length > 21 ? title : "" };
    };
    if (selected) options.push(name(selected));
    const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
    // Gesucht wird im ganzen Pfad: gleich benannte Seiten unterscheidet nur, worunter sie liegen (Astra, E1-026).
    const path = (id: string) => {
      const names: string[] = [];
      for (let at: string | undefined = id, i = 0; at && i < 20; at = outline?.nodes[at]?.parent ?? undefined, i++) names.push(client.title(at));
      return names.join(" ").toLowerCase();
    };
    let more = 0;
    for (const [id, node] of Object.entries(outline?.nodes ?? {})) {
      if (node.kind !== "page" || id === selected) continue;
      if (words.length) { const at = path(id); if (!words.every((w) => at.includes(w))) continue; }
      if (options.length < CHOICES) options.push(name(id)); else more += 1;
    }
    if (more) options.push({ id: MORE, label: `${more} more`, description: "Filter by page or parent above" });
    return <BasedPicker label={label} value={selected} options={options} onChange={id => {
      if (rule && id !== MORE) { setMessage(""); setChoice({ server: target, rule: { ...rule, [field]: id } }); }
    }} />;
  }

  return <>
    <p className="idea-hint" role={message ? "alert" : "status"}>{message || (!target ? "Connect your server in Sync & server first."
      : !rule ? "Loading…" : busy ? "Saving…"
      : "New text and transcripts go to your subscription. Choosing a voice page also turns on transcription on your server.")}</p>
    {rule && !busy && <>
      <BasedField type="search" label="Filter pages" labelHidden placeholder="Filter pages" value={filter} onChange={setFilter} autoFocus />
      <div className="idea-choices">{picker("parentID", "Text")}{picker("voiceParentID", "Voice")}</div>
    </>}
    <footer>
      <BasedButton label="Back" variant="ghost" onClick={back} disabled={busy} />
      {!target && onServer && <BasedButton label="Open Sync & server" variant="primary" onClick={onServer} />}
      {rule?.enabled && <BasedButton label="Turn off rule" disabled={busy} onClick={() => void submit(false)} />}
      {rule && <BasedButton label={rule.enabled ? "Save rule" : "Turn on rule"} variant="primary" disabled={busy || !rule.parentID} onClick={() => void submit(true)} />}
    </footer>
  </>;
}
