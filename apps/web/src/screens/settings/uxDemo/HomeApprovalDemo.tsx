// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useState } from "react";
import { ProgressCircle, StatusCircle } from "@based/ui";
import { BasedButton, BasedField, BasedPicker, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import { Icon } from "../../../icons.js";
import { INITIAL_APPROVALS, INITIAL_OVERDUE, type ApprovalItem } from "./mockData.js";

interface HomeApprovalDemoProps {
  onNotify: (message: string, undo?: () => void) => void;
}

export function HomeApprovalDemo({ onNotify }: HomeApprovalDemoProps) {
  const [mode, setMode] = useState<"proposed" | "current">("proposed");
  const [approvals, setApprovals] = useState<readonly ApprovalItem[]>(INITIAL_APPROVALS);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState("");
  const [denyNoteOpen, setDenyNoteOpen] = useState(false);
  const [denyNote, setDenyNote] = useState("");
  const [snoozePreset, setSnoozePreset] = useState("none");
  const [overdue, setOverdue] = useState(INITIAL_OVERDUE);
  const [overdueExpanded, setOverdueExpanded] = useState(false);
  const [selectedContext, setSelectedContext] = useState("Reply to Lena on Q4 numbers");
  const [promptText, setPromptText] = useState("");
  const [inlineReply, setInlineReply] = useState<string | null>(null);

  const lead = approvals[0];

  const resolveLead = (label: string) => {
    if (!lead) return;
    const removed = lead;
    const rest = approvals.slice(1);
    setApprovals(rest);
    setEditingId(null);
    setDenyNoteOpen(false);
    setDenyNote("");
    onNotify(label, () => setApprovals((prev) => [removed, ...prev]));
  };

  const rescheduleAll = () => {
    const prev = overdue;
    setOverdue([]);
    onNotify(`Rescheduled ${prev.length} overdue items to Today`, () => setOverdue(prev));
  };

  const submitPrompt = () => {
    const q = promptText.trim();
    if (!q) return;
    setPromptText("");
    if (mode === "current") {
      onNotify("Current Home jumped away to #chat/main — dashboard context lost");
      return;
    }
    setInlineReply(
      `Looked at "${selectedContext}": drafted a 2-sentence reply removing Kim from CC and queued it in Needs You for one-click approval.`,
    );
  };

  return (
    <div className="uxdemo-section">
      <div className="uxdemo-banner">
        <div className="uxdemo-banner-copy">
          <strong className="t-section">3 · Calm Daily Home, Steerable Approvals & Zero-Jump Inline Composer</strong>
          <span className="t-desc">
            Compare binary approvals + 28-item Overdue wall + route-jumping composer against Daily Home: semantic diffs,
            Edit &amp; Allow, Deny with note, 1-click Overdue reschedule, and inline Main Agent replies anchored to what you selected.
          </span>
        </div>
        <div className="uxdemo-banner-actions">
          <BasedSwitcher
            label="Home layout mode"
            value={mode}
            onChange={(v) => setMode(v as "proposed" | "current")}
            items={[
              { id: "proposed", label: "Proposed Daily Home" },
              { id: "current", label: "Current Classic Home" },
            ]}
          />
          {approvals.length < INITIAL_APPROVALS.length || overdue.length === 0 ? (
            <BasedButton
              label="Reset demo data"
              variant="ghost"
              onClick={() => {
                setApprovals(INITIAL_APPROVALS);
                setOverdue(INITIAL_OVERDUE);
                setInlineReply(null);
              }}
            />
          ) : null}
        </div>
      </div>

      <div className="uxdemo-stage">
        <div className="uxdemo-home-grid">
          <div className="uxdemo-home-main">
            <div className="uxdemo-stack">
              <div className="uxdemo-row-flex">
                <div className="uxdemo-grow uxdemo-stack-sm">
                  {mode === "current" ? (
                    <>
                      <span className="t-meta">Thursday 24 December</span>
                      <strong className="t-title">Good evening.</strong>
                    </>
                  ) : (
                    <>
                      <strong className="t-heading">Today · {approvals.length} decisions · 2 active projects</strong>
                      <span className="t-desc">No greeting bloat — one calm focal axis with steerable agent cards.</span>
                    </>
                  )}
                </div>
                {mode === "proposed" ? (
                  <span className="uxdemo-badge uxdemo-badge-accent">Daily Home default</span>
                ) : (
                  <span className="uxdemo-badge uxdemo-badge-danger">Classic Home + duplicate AI tab</span>
                )}
              </div>

              {lead ? (
                <div className="uxdemo-approval-card">
                  <div className="uxdemo-row-flex">
                    <StatusCircle state="needs" size={18} />
                    <div className="uxdemo-grow uxdemo-stack-sm">
                      <strong className="t-section">{lead.title}</strong>
                      <span className="t-meta">{lead.agent} {lead.action}</span>
                    </div>
                    <span className="uxdemo-badge">{approvals.length} waiting</span>
                  </div>

                  {lead.newRecipientNote ? (
                    <span className="uxdemo-badge uxdemo-badge-danger">New recipient: {lead.newRecipientNote}</span>
                  ) : null}

                  {mode === "current" ? (
                    <>
                      <pre className="uxdemo-pre-raw">{lead.rawJson}</pre>
                      <div className="uxdemo-row-flex">
                        <BasedButton label="Deny" variant="secondary" onClick={() => resolveLead("Denied without feedback")} />
                        <BasedButton label="Allow" variant="primary" onClick={() => resolveLead("Allowed as-is")} />
                        <span className="t-meta">No Edit &amp; Allow · No Deny with note · Raw JSON/pre</span>
                      </div>
                    </>
                  ) : (
                    <>
                      {lead.kind === "page" && lead.diff ? (
                        <div className="uxdemo-diff" aria-label="Semantic diff preview">
                          {lead.diff.map((line, i) => (
                            <div key={i} className="uxdemo-diff-line" data-kind={line.kind}>
                              {line.text}
                            </div>
                          ))}
                        </div>
                      ) : editingId === lead.id ? (
                        <BasedTextArea
                          label="Edit outgoing email before sending"
                          value={editBody}
                          onChange={setEditBody}
                          rows={4}
                        />
                      ) : (
                        <div className="uxdemo-muted-box uxdemo-stack-sm">
                          {lead.recipient ? <span className="t-meta">To: {lead.recipient}</span> : null}
                          {lead.subject ? <strong className="t-desc">{lead.subject}</strong> : null}
                          <span className="t-desc">{lead.body}</span>
                        </div>
                      )}

                      {denyNoteOpen ? (
                        <div className="uxdemo-row-flex">
                          <div className="uxdemo-grow">
                            <BasedField
                              label="Correction for agent"
                              labelHidden
                              placeholder="Tell the agent what to fix (e.g. Remove Kim from CC)…"
                              value={denyNote}
                              onChange={setDenyNote}
                              onEnter={() => resolveLead(`Steered ${lead.agent}: "${denyNote || "Revise draft"}"`)}
                            />
                          </div>
                          <BasedButton
                            label="Send feedback"
                            variant="secondary"
                            onClick={() => resolveLead(`Steered ${lead.agent}: "${denyNote || "Revise draft"}"`)}
                          />
                        </div>
                      ) : null}

                      <div className="uxdemo-row-flex">
                        <BasedButton
                          label="Deny"
                          variant="ghost"
                          onClick={() => resolveLead(`Denied "${lead.title}"`)}
                        />
                        <BasedButton
                          label={denyNoteOpen ? "Hide note" : "Deny with note…"}
                          variant="secondary"
                          onClick={() => setDenyNoteOpen((o) => !o)}
                        />
                        {lead.kind === "mail" ? (
                          <BasedButton
                            label={editingId === lead.id ? "Save & Allow" : "Edit & Allow"}
                            variant={editingId === lead.id ? "primary" : "secondary"}
                            onClick={() => {
                              if (editingId === lead.id) {
                                resolveLead(`Edited and approved "${lead.title}"`);
                              } else {
                                setEditingId(lead.id);
                                setEditBody(lead.body);
                              }
                            }}
                          />
                        ) : null}
                        <BasedPicker
                          label="Snooze"
                          brief
                          value={snoozePreset}
                          defaultValue="none"
                          emptyLabel="Snooze (H)"
                          onChange={(v) => {
                            if (v !== "none") {
                              setSnoozePreset("none");
                              resolveLead(`Snoozed "${lead.title}" (${v}, synced)`);
                            }
                          }}
                          options={[
                            { id: "none", label: "Snooze (H)" },
                            { id: "1h", label: "In 1 hour" },
                            { id: "tonight", label: "This evening · 18:00" },
                            { id: "tomorrow", label: "Tomorrow · 08:00" },
                          ]}
                        />
                        {editingId !== lead.id ? (
                          <BasedButton
                            label="Allow once"
                            variant="primary"
                            onClick={() => resolveLead(`Approved "${lead.title}"`)}
                          />
                        ) : null}
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="uxdemo-muted-box uxdemo-row-flex">
                  <StatusCircle state="done" size={18} />
                  <strong className="t-section">All agent decisions cleared</strong>
                  <span className="t-meta">Zero queue · Undo anytime</span>
                </div>
              )}

              {inlineReply ? (
                <div className="uxdemo-agent-reply">
                  <div className="uxdemo-row-flex">
                    <Icon name="mainAgent" size={16} />
                    <strong className="t-desc">Main Agent · inline on Home (no route jump)</strong>
                    <span className="uxdemo-grow" />
                    <BasedButton label="Dismiss" variant="ghost" onClick={() => setInlineReply(null)} />
                  </div>
                  <span className="t-desc">{inlineReply}</span>
                </div>
              ) : null}
            </div>

            <div className="uxdemo-composer-box">
              {mode === "proposed" ? (
                <div className="uxdemo-row-flex">
                  <span className="uxdemo-badge uxdemo-badge-accent">Looking at: {selectedContext}</span>
                  <span className="t-meta">Context stays pinned · replies stream inline</span>
                </div>
              ) : (
                <span className="t-meta">Submitting navigates away to #chat/main and loses Home context</span>
              )}
              <div className="uxdemo-composer-row">
                <div className="uxdemo-grow">
                  <BasedField
                    label="Ask Main Agent"
                    labelHidden
                    placeholder="Ask Main Agent about this item…"
                    value={promptText}
                    onChange={setPromptText}
                    onEnter={submitPrompt}
                  />
                </div>
                <BasedButton label="Ask" variant="primary" icon={<Icon name="send" size={16} />} onClick={submitPrompt} />
              </div>
            </div>
          </div>

          <div className="uxdemo-home-side">
            <div className="uxdemo-row-flex">
              <strong className="t-section">Today</strong>
              <span className="uxdemo-grow" />
              <span className="t-meta">2 events</span>
            </div>
            <div className="uxdemo-muted-box uxdemo-stack-sm">
              <div className="uxdemo-row-flex">
                <span className="t-meta">10:00</span>
                <strong className="t-desc">Product Standup</strong>
              </div>
              <div className="uxdemo-row-flex">
                <span className="t-meta">14:00</span>
                <strong className="t-desc">Design Review w/ Lena</strong>
              </div>
            </div>

            <div className="uxdemo-row-flex">
              <strong className="t-section">Active projects</strong>
              <span className="uxdemo-grow" />
              <span className="t-meta">Click opens project</span>
            </div>
            <div
              className="uxdemo-shell-row"
              onClick={() => {
                setSelectedContext("Project: Q1 Launch Plan");
                onNotify("Opened Q1 Launch Plan (scoped composer context)");
              }}
            >
              <span className="uxdemo-row-flex">
                <ProgressCircle part={0.72} size={18} />
                <span>Q1 Launch Plan</span>
              </span>
              <span className="t-meta">8 of 11</span>
            </div>
            <div
              className="uxdemo-shell-row"
              onClick={() => {
                setSelectedContext("Project: Sync Engine v2");
                onNotify("Opened Sync Engine v2 (scoped composer context)");
              }}
            >
              <span className="uxdemo-row-flex">
                <ProgressCircle part={0.45} size={18} />
                <span>Sync Engine v2</span>
              </span>
              <span className="t-meta">5 of 11</span>
            </div>

            {overdue.length > 0 ? (
              <div className="uxdemo-stack-sm">
                <div className="uxdemo-row-flex">
                  <strong className="t-desc">Overdue ({overdue.length})</strong>
                  <span className="uxdemo-grow" />
                  {mode === "proposed" ? (
                    <BasedButton label="Reschedule to Today" variant="ghost" onClick={rescheduleAll} />
                  ) : null}
                </div>

                {mode === "proposed" && !overdueExpanded ? (
                  <BasedButton
                    label={`Show ${overdue.length} collapsed overdue tasks`}
                    variant="secondary"
                    onClick={() => setOverdueExpanded(true)}
                  />
                ) : (
                  <div className="uxdemo-overdue-scroll">
                    {overdue.map((item) => (
                      <div
                        key={item.id}
                        className="uxdemo-shell-row"
                        onClick={() => setSelectedContext(item.title)}
                      >
                        <span className="uxdemo-row-flex">
                          <StatusCircle state="open" size={16} />
                          <span>{item.title}</span>
                        </span>
                        <span className="uxdemo-due-overdue">{item.due}</span>
                      </div>
                    ))}
                    {mode === "proposed" ? (
                      <BasedButton label="Collapse overdue" variant="ghost" onClick={() => setOverdueExpanded(false)} />
                    ) : null}
                  </div>
                )}
              </div>
            ) : (
              <div className="uxdemo-muted-box">
                <span className="t-meta">Overdue queue clear · all moved to Today</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
