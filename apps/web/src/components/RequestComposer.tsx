// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useRef, useState, useSyncExternalStore } from "react";
import type { AgentSnapshot } from "@based/brain";
import { BasedButton } from "@based/ui/astryx";
import { composerDraft } from "../shell/composerDraft.js";
import { DocumentNotice, useDocumentDraft, useDocumentPicker } from "./DocumentDraft.js";
import { Composer, type ComposerProps } from "./Composer.js";
import { usePictures } from "./PictureDraft.js";
import { agentPictureDraft, pictureTarget, pictureUnavailable, sendAgentPictures } from "../chat/agentPictures.js";
import { serverRuntime } from "../chat/serverRuntime.js";
import { syncConfig } from "../shell/storage.js";

export const mainDraftKey = JSON.stringify(["main-conversation"]);

export function homeDraftKey(projectID: string, followID: string | undefined, legacy: boolean, converse: boolean) {
  if (legacy) return "home";
  if (followID) return JSON.stringify(["home-follow", followID]);
  if (projectID) return JSON.stringify(["project-chat", projectID]);
  return converse ? mainDraftKey : "home";
}

type Props = ComposerProps & { pictureContext?: (() => string | undefined) | undefined; overrideModel?: string | undefined; draftKey: string; snap: AgentSnapshot | undefined; projectID: string; followID?: string | undefined };

/** Switching the recipient may keep the words, never the decision to send them. */
export function RequestComposer(props: Props) {
  return <BoundRequest key={props.draftKey} {...props} />;
}

function BoundRequest({ snap, projectID, followID, draftKey, onDraftChange, notice, pictureContext, overrideModel, ...props }: Props) {
  const project = projectID ? snap?.projects.find(p => p.id === projectID) : undefined;
  const lead = project?.data.lead;
  const recipient = followID ? JSON.stringify(["follow", followID])
    : JSON.stringify(["request", projectID, lead?.agentID, lead?.squadID]);
  const name = lead ? snap?.agents?.find(a => a.id === lead.agentID)?.name : "Main agent";
  const label = followID ? "this follow-up" : [project?.name, name].filter(Boolean).join(" · ");
  // A restored draft without its tab's binding must be reviewed. Store no text or account data here.
  const binding = composerDraft(JSON.stringify(["recipient", draftKey]), { tabOnly: true });
  const [bound, setBound] = useState(() => composerDraft(draftKey).read().trim() ? binding.read() : undefined);
  const current = useRef(bound);
  const bind = (key: string | undefined) => {
    current.current = key;
    binding.write(key ?? "");
    setBound(key);
  };
  const changed = bound !== undefined && bound !== recipient;
  const onChange = (text: string) => {
    if (text.trim()) {
      if (current.current === undefined) bind(binding.read() || recipient);
    } else if (current.current !== undefined) {
      // Composer also reports acknowledgements from a state updater.
      current.current = undefined;
      binding.write("");
      queueMicrotask(() => { if (current.current === undefined) setBound(undefined); });
    }
    onDraftChange?.(text);
  };
  // Home and the panel share the same draft. Neither may send only its caption.
  const pictures = props.client && props.onSubmit && !followID && (draftKey === mainDraftKey || draftKey === JSON.stringify(["project-chat", projectID]))
    ? agentPictureDraft(props.client, draftKey) : undefined;
  const runtime = serverRuntime();
  useSyncExternalStore(runtime.subscribe, runtime.getState);
  useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const attached = usePictures(pictures);
  const target = pictures && snap ? pictureTarget(snap, projectID, overrideModel) : undefined;
  const documents = draftKey === mainDraftKey && pictures ? props.client : undefined;
  const { draft, state } = useDocumentDraft(documents);
  const picker = useDocumentPicker(draft, documents ? target?.key : undefined, !!props.disabled || !!state.file || !!state.busy);
  const conflict = "Send pictures and documents separately.";
  const issue = state.file && attached.images.length ? conflict
    : state.file && state.file.recipient !== target?.key ? "Recipient or model changed. Switch back or reattach the document."
      : attached.images.length && !attached.busy && pictures?.matches(target?.key) ? pictureUnavailable(target) : undefined;
  const info = <>{notice}{documents && <DocumentNotice state={state} draft={draft} />}
    {issue && <p className="t-desc" role="status">{issue}</p>}</>;
  const submit = (text: string) => {
    const doc = draft.snapshot();
    if (documents && (doc.busy || doc.error || doc.file)) {
      if (pictures?.snapshot().images.length) throw new Error(conflict);
      if (doc !== state || !props.onSubmit) return false;
      return draft.send(text, pictureTarget(snap, projectID, overrideModel).key, props.onSubmit);
    }
    if (!pictures?.snapshot().images.length) return props.onSubmit?.(text);
    return sendAgentPictures(pictures, text, target, pictureContext?.());
  };
  return <Composer {...props} pictures={pictures} pictureRecipient={target?.key} {...(pictures ? { onSubmit: submit } : {})} draftKey={draftKey} onDraftChange={onChange} sendDisabled={changed || !!props.sendDisabled || !!state.busy || !!state.error || !!issue}
    documentAction={picker?.action} tools={<>{picker?.input}{props.tools}</>}
    notice={!changed ? info : <>{info}<div className="thread-actions" role="status">
      <span className="t-desc">{bound ? "Recipient changed." : "Review the recipient of this draft."}</span>
      <BasedButton label={"Use " + label} disabled={!!props.disabled || (!followID && !!projectID && !name)}
        onClick={() => bind(recipient)} />
    </div></>} />;
}
