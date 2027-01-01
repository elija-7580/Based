// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useMemo, useState, type KeyboardEvent } from "react";
import { StatusCircle } from "@based/ui";
import { BasedButton, BasedField, BasedIconButton, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import { Icon } from "../../../icons.js";
import { INITIAL_THREADS, type MailSplit, type MailThread } from "./mockData.js";

interface MailInboxDemoProps {
  onNotify: (message: string, undo?: () => void) => void;
}

const SPLITS: readonly { id: MailSplit; label: string }[] = [
  { id: "important", label: "Important" },
  { id: "ai", label: "AI Replies" },
  { id: "vip", label: "VIP" },
  { id: "newsletters", label: "Newsletters" },
  { id: "inbox", label: "Agent Inbox" },
];

export function MailInboxDemo({ onNotify }: MailInboxDemoProps) {
  const [threads, setThreads] = useState<readonly MailThread[]>(INITIAL_THREADS);
  const [split, setSplit] = useState<MailSplit>("ai");
  const [selectedId, setSelectedId] = useState<string>("m-2");
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [snoozeInput, setSnoozeInput] = useState("");
  const [draftMap, setDraftMap] = useState<Record<string, string>>({});
  const [questionChoice, setQuestionChoice] = useState<string | null>(null);

  const visibleThreads = useMemo(() => threads.filter((t) => t.split === split), [split, threads]);
  const active = useMemo(
    () => visibleThreads.find((t) => t.id === selectedId) ?? visibleThreads[0] ?? null,
    [selectedId, visibleThreads],
  );

  const currentDraft = active ? draftMap[active.id] ?? active.aiDraft ?? "" : "";

  const setDraft = (id: string, value: string) => {
    setDraftMap((prev) => ({ ...prev, [id]: value }));
  };

  const archiveThread = (thread: MailThread, verb = "Archived") => {
    const idx = visibleThreads.findIndex((t) => t.id === thread.id);
    const next = visibleThreads[idx + 1] ?? visibleThreads[idx - 1] ?? null;
    setThreads((prev) => prev.filter((t) => t.id !== thread.id));
    if (next) setSelectedId(next.id);
    setSnoozeOpen(false);
    onNotify(`${verb} "${thread.subject}" · auto-advanced`, () => {
      setThreads((prev) => [thread, ...prev]);
      setSelectedId(thread.id);
    });
  };

  const applySnooze = (when: string) => {
    if (!active) return;
    archiveThread(active, `Snoozed (${when})`);
    setSnoozeInput("");
  };

  const refineDraft = (style: "shorter" | "warmer") => {
    if (!active) return;
    if (style === "shorter") {
      setDraft(active.id, `Hi ${active.sender.split(" ")[0]},\n\nConfirmed — looks good to lock today.\n\nBest,\nAnn`);
      onNotify("Shortened inline AI draft");
    } else {
      setDraft(
        active.id,
        `Hi ${active.sender.split(" ")[0]},\n\nThanks so much for sending this over! Page 3 matches our ledger completely — happy to lock this in whenever you're ready.\n\nWarmly,\nAnn`,
      );
      onNotify("Updated inline AI draft tone");
    }
  };

  const sendInline = () => {
    if (!active || !currentDraft.trim()) return;
    const sent = active;
    archiveThread(sent, "Sent (10s Undo-Send)");
  };

  const onWorkbenchKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (e.key === "j" || e.key === "ArrowDown") {
      if (!visibleThreads.length) return;
      e.preventDefault();
      const idx = visibleThreads.findIndex((t) => t.id === active?.id);
      const next = visibleThreads[(idx + 1) % visibleThreads.length];
      if (next) setSelectedId(next.id);
    } else if (e.key === "k" || e.key === "ArrowUp") {
      if (!visibleThreads.length) return;
      e.preventDefault();
      const idx = visibleThreads.findIndex((t) => t.id === active?.id);
      const next = visibleThreads[(idx - 1 + visibleThreads.length) % visibleThreads.length];
      if (next) setSelectedId(next.id);
    } else if (e.key === "e" && active) {
      e.preventDefault();
      archiveThread(active, "Done");
    } else if (e.key === "h" && active) {
      e.preventDefault();
      setSnoozeOpen((o) => !o);
    } else if (e.key === "m" && active) {
      e.preventDefault();
      archiveThread(active, "Muted thread");
    } else if (e.key === "Tab") {
      e.preventDefault();
      const idx = SPLITS.findIndex((s) => s.id === split);
      const next = SPLITS[(idx + 1) % SPLITS.length]!;
      setSplit(next.id);
      const first = threads.find((t) => t.split === next.id);
      if (first) setSelectedId(first.id);
    }
  };

  return (
    <div className="uxdemo-section">
      <div className="uxdemo-banner">
        <div className="uxdemo-banner-copy">
          <strong className="t-section">4 · Superhuman Split Inbox, Restored Split Hover Actions & Inline AI Replies</strong>
          <span className="t-desc">
            Click inside the list and try J/K, E (done + auto-advance), H (natural-language snooze), M (mute), and Tab (switch Split Inbox).
            AI replies open directly inside the real thread composer — eliminating the cramped double-confirmed modal.
          </span>
        </div>
        <div className="uxdemo-banner-actions">
          {threads.length < INITIAL_THREADS.length ? (
            <BasedButton
              label="Restore all threads"
              variant="secondary"
              onClick={() => {
                setThreads(INITIAL_THREADS);
                setSelectedId("m-2");
                setSplit("ai");
              }}
            />
          ) : null}
        </div>
      </div>

      <div className="uxdemo-stage" tabIndex={0} onKeyDown={onWorkbenchKey}>
        <div className="uxdemo-stage-bar">
          <BasedSwitcher
            label="Split inbox tabs"
            value={split}
            onChange={(v) => {
              const nextSplit = v as MailSplit;
              setSplit(nextSplit);
              const first = threads.find((t) => t.split === nextSplit);
              if (first) setSelectedId(first.id);
              setSnoozeOpen(false);
            }}
            items={SPLITS.map((s) => {
              const count = threads.filter((t) => t.split === s.id).length;
              return { id: s.id, label: count > 0 ? `${s.label} (${count})` : s.label };
            })}
          />
          <span className="uxdemo-stage-meta">Auto-selects row 1 · Hover actions work in Split mode</span>
        </div>

        <div className="uxdemo-mail-split">
          <div className="uxdemo-mail-list-col">
            {visibleThreads.length === 0 ? (
              <div className="uxdemo-mail-reader">
                <div className="uxdemo-stack-sm">
                  <StatusCircle state="done" size={20} />
                  <strong className="t-heading">Inbox Zero in {SPLITS.find((s) => s.id === split)?.label}</strong>
                  <span className="t-desc">Press Tab to jump to the next split, or restore sample threads above.</span>
                </div>
              </div>
            ) : (
              visibleThreads.map((thread) => {
                const isSelected = active?.id === thread.id;
                return (
                  <div
                    key={thread.id}
                    className="uxdemo-mail-row"
                    data-active={isSelected ? "true" : "false"}
                    data-unread={thread.unread ? "true" : "false"}
                    onClick={() => {
                      setSelectedId(thread.id);
                      setSnoozeOpen(false);
                    }}
                  >
                    <div className="uxdemo-mail-row-body">
                      <div className="uxdemo-mail-row-top">
                        {thread.agentEvent ? (
                          <StatusCircle state={thread.agentEvent.status} size={16} />
                        ) : null}
                        <span className="uxdemo-mail-sender">{thread.sender}</span>
                        {thread.aiDraft ? <span className="uxdemo-badge uxdemo-badge-accent">AI draft</span> : null}
                      </div>
                      <span className="uxdemo-mail-subject">{thread.subject} — {thread.snippet}</span>
                    </div>

                    <span className="uxdemo-mail-time">{thread.time}</span>
                    <div className="uxdemo-mail-row-actions">
                      <BasedIconButton
                        label="Mark done (E)"
                        icon={<Icon name="check" size={16} />}
                        onClick={() => archiveThread(thread, "Done")}
                      />
                      <BasedIconButton
                        label="Snooze (H)"
                        icon={<Icon name="history" size={16} />}
                        onClick={() => {
                          setSelectedId(thread.id);
                          setSnoozeOpen(true);
                        }}
                      />
                      <BasedIconButton
                        label="Mute (M)"
                        icon={<Icon name="bellOff" size={16} />}
                        onClick={() => archiveThread(thread, "Muted")}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="uxdemo-mail-reader">
            {active ? (
              <>
                <div className="uxdemo-stack">
                  <div className="uxdemo-row-flex">
                    <div className="uxdemo-grow uxdemo-stack-sm">
                      <strong className="t-heading">{active.subject}</strong>
                      <span className="t-meta">{active.sender} · {active.address} · {active.time}</span>
                    </div>
                    <BasedButton label="Snooze (H)" variant="secondary" onClick={() => setSnoozeOpen((o) => !o)} />
                    <BasedButton label="Done (E)" variant="secondary" onClick={() => archiveThread(active, "Done")} />
                  </div>

                  {snoozeOpen ? (
                    <div className="uxdemo-snooze-panel">
                      <strong className="t-desc">Remind me (Superhuman-style natural language)</strong>
                      <div className="uxdemo-row-flex">
                        <div className="uxdemo-grow">
                          <BasedField
                            label="Snooze until"
                            labelHidden
                            placeholder="Try: tomorrow 9am · mon 8:30 · in 3d if no reply…"
                            value={snoozeInput}
                            onChange={setSnoozeInput}
                            onEnter={() => applySnooze(snoozeInput.trim() || "Tomorrow 09:00")}
                          />
                        </div>
                        <BasedButton
                          label="Apply"
                          variant="primary"
                          onClick={() => applySnooze(snoozeInput.trim() || "Tomorrow 09:00")}
                        />
                      </div>
                      <div className="uxdemo-row-flex">
                        <BasedButton label="Later today 18:00" variant="ghost" onClick={() => applySnooze("Today 18:00")} />
                        <BasedButton label="Tomorrow 08:00" variant="ghost" onClick={() => applySnooze("Tomorrow 08:00")} />
                        <BasedButton label="3d if no reply" variant="ghost" onClick={() => applySnooze("In 3d if no reply")} />
                      </div>
                    </div>
                  ) : null}

                  <div className="uxdemo-muted-box uxdemo-stack-sm">
                    <span className="t-body">{active.body}</span>
                    {active.agentEvent ? (
                      <div className="uxdemo-row-flex">
                        {active.agentEvent.changedPages.map((p) => (
                          <span key={p} className="uxdemo-badge">
                            <Icon name="page" size={16} />
                            <span>{p}</span>
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  {active.agentEvent?.status === "needs" ? (
                    <div className="uxdemo-ai-draft-box">
                      <strong className="t-desc">Answer inline without leaving Inbox:</strong>
                      <div className="uxdemo-row-flex">
                        <BasedButton
                          label="Lead with product story"
                          variant={questionChoice === "story" ? "primary" : "secondary"}
                          onClick={() => {
                            setQuestionChoice("story");
                            archiveThread(active, "Answered: Product story");
                          }}
                        />
                        <BasedButton
                          label="Lead with sync reliability"
                          variant={questionChoice === "sync" ? "primary" : "secondary"}
                          onClick={() => {
                            setQuestionChoice("sync");
                            archiveThread(active, "Answered: Sync reliability");
                          }}
                        />
                      </div>
                    </div>
                  ) : null}
                </div>

                {!active.agentEvent ? (
                  <div className="uxdemo-ai-draft-box">
                    <div className="uxdemo-ai-draft-bar">
                      <span className="uxdemo-row-flex">
                        <Icon name="mainAgent" size={16} />
                        <strong className="t-desc">
                          {active.aiDraft ? "AI-prepared reply (inline — no modal)" : "Inline reply"}
                        </strong>
                      </span>
                      <div className="uxdemo-row-flex">
                        {!currentDraft ? (
                          <BasedButton
                            label="Draft with AI"
                            variant="secondary"
                            onClick={() => {
                              setDraft(
                                active.id,
                                `Hi ${active.sender.split(" ")[0]},\n\nThanks for flagging this. I reviewed the notes and will follow up with the updated clause by Thursday noon.\n\nBest,\nAnn`,
                              );
                              onNotify("Generated inline AI draft from thread context");
                            }}
                          />
                        ) : (
                          <>
                            <BasedButton label="Shorter" variant="ghost" onClick={() => refineDraft("shorter")} />
                            <BasedButton label="Warmer" variant="ghost" onClick={() => refineDraft("warmer")} />
                          </>
                        )}
                      </div>
                    </div>
                    <BasedTextArea
                      label="Reply message"
                      labelHidden
                      placeholder="Write a reply or click Draft with AI…"
                      value={currentDraft}
                      onChange={(v) => setDraft(active.id, v)}
                      rows={3}
                    />
                    <div className="uxdemo-row-flex">
                      <span className="t-meta">Sends with 10s Undo-Send toast (no extra confirmation modal)</span>
                      <span className="uxdemo-grow" />
                      <BasedButton label="Send (⌘↵)" variant="primary" disabled={!currentDraft.trim()} onClick={sendInline} />
                    </div>
                  </div>
                ) : null}
              </>
            ) : (
              <span className="t-desc">Select a conversation to preview.</span>
            )}
          </div>
        </div>

        <div className="uxdemo-key-strip">
          <span className="uxdemo-key-hint"><span className="uxdemo-kbd">J</span><span className="uxdemo-kbd">K</span> Move</span>
          <span className="uxdemo-key-hint"><span className="uxdemo-kbd">E</span> Done + auto-advance</span>
          <span className="uxdemo-key-hint"><span className="uxdemo-kbd">H</span> Natural-language Snooze</span>
          <span className="uxdemo-key-hint"><span className="uxdemo-kbd">M</span> Mute thread</span>
          <span className="uxdemo-key-hint"><span className="uxdemo-kbd">Tab</span> Next Split Inbox</span>
        </div>
      </div>
    </div>
  );
}
