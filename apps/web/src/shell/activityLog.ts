// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Protokoll des eigenen Servers (apps/server/src/audit.ts, docs/server.md „Protokoll“): lesen, in Worte fassen,
// als Datei holen. Lesen dürfen nur Besitzer und Admins; ändern kann es hier niemand.
import type { SyncConfig } from "../worker/protocol.js";
import { call, failure } from "./account.js";

export interface ActivityEntry {
  seq: number; at: number; action: string;
  actor: { kind: string; label: string };
  target?: { kind: string; id?: string; label?: string };
  detail?: Record<string, string | number | boolean>;
}
/** `refused`: dieses Gerät darf nicht; `missing`: der Server kennt das Protokoll noch nicht. */
export type ActivityPage = { state: "ok"; entries: ActivityEntry[]; more: boolean } | { state: "refused" } | { state: "missing" };

export const ACTIVITY_FILTERS = [
  { id: "", label: "All" },
  { id: "sign_in", label: "Sign-in" },
  { id: "members", label: "Members" },
  { id: "devices", label: "Devices and apps" },
  { id: "sharing", label: "Sharing" },
  { id: "agents", label: "Agents" },
  { id: "log", label: "Exports and restores" },
] as const;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);

function entry(raw: unknown): ActivityEntry | undefined {
  if (!isRecord(raw) || typeof raw.seq !== "number" || typeof raw.at !== "number" || typeof raw.action !== "string") return undefined;
  const actor = isRecord(raw.actor) ? raw.actor : {}, target = isRecord(raw.target) ? raw.target : undefined;
  const id = text(target?.id), label = text(target?.label);
  return {
    seq: raw.seq, at: raw.at, action: raw.action, actor: { kind: text(actor.kind) ?? "unknown", label: text(actor.label) ?? "Someone" },
    ...(target ? { target: { kind: text(target.kind) ?? "", ...(id ? { id } : {}), ...(label ? { label } : {}) } } : {}),
    ...(isRecord(raw.detail) ? { detail: Object.fromEntries(Object.entries(raw.detail).filter((e): e is [string, string | number | boolean] => ["string", "number", "boolean"].includes(typeof e[1]))) } : {}),
  };
}

export async function readActivity(server: SyncConfig, opts: { category?: string; before?: number } = {}): Promise<ActivityPage> {
  const q = new URLSearchParams({ ...(opts.category ? { category: opts.category } : {}), ...(opts.before !== undefined ? { before: String(opts.before) } : {}) }).toString();
  const r = await call(server.url, "/audit/v1" + (q ? "?" + q : ""), { token: server.token });
  if (r.status === 401 || r.status === 403) return { state: "refused" };
  if (r.status === 404 || r.status === 405) return { state: "missing" };
  if (!r.ok) throw await failure(r, "Could not load the activity log.");
  const data = await r.json() as { entries?: unknown; more?: unknown };
  return { state: "ok", entries: (Array.isArray(data.entries) ? data.entries : []).map(entry).filter((e): e is ActivityEntry => !!e), more: data.more === true };
}

/** Das ganze Protokoll (oder ein Bereich) als Datei; der Export steht danach selbst im Protokoll. */
export async function exportActivity(server: SyncConfig, format: "csv" | "json", category = "", day = new Date()): Promise<{ name: string; data: Uint8Array; mime: string }> {
  const r = await call(server.url, `/audit/v1/export?format=${format}${category ? "&category=" + encodeURIComponent(category) : ""}`, { token: server.token });
  if (!r.ok) throw await failure(r, "Could not export the activity log.");
  return { name: `based-activity-${day.toISOString().slice(0, 10)}.${format}`, data: new Uint8Array(await r.arrayBuffer()), mime: format === "csv" ? "text/csv" : "application/json" };
}

// Aufbewahrung (apps/server/src/audit-retention.ts): 0 = für immer.
export interface Retention { years: number; canChange: boolean; hasAccount: boolean; /** Je Frist: wie viele Einträge sie jetzt löschen würde. */ expired?: Record<string, number> }
/** „2025-12-26“ → „Dec 26, 2025“; was kein Tag ist, bleibt stehen. */
const longDay = (day: string) => (/^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(day + "T00:00:00Z").toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }) : day);
export const retentionLabel = (years: number) => (years ? `${years} ${years === 1 ? "year" : "years"}` : "forever");
export const RETENTION_OPTIONS = [{ id: "0", label: "Forever" }, { id: "5", label: "5 years" }, { id: "2", label: "2 years" }, { id: "1", label: "1 year" }];

function retention(data: unknown): Retention {
  if (!isRecord(data) || typeof data.years !== "number") throw new Error("Invalid response from the server.");
  return { years: data.years, canChange: data.canChange === true, hasAccount: data.hasAccount === true, ...(isRecord(data.expired) ? { expired: data.expired as Record<string, number> } : {}) };
}
/** `undefined`: ein älterer Server, der alles behält, oder dieses Gerät darf es nicht sehen. */
export async function readRetention(server: SyncConfig, count = false): Promise<Retention | undefined> {
  const r = await call(server.url, `/audit/v1/retention${count ? "?count=1" : ""}`, { token: server.token });
  return r.ok ? retention(await r.json()) : undefined;
}
export async function saveRetention(server: SyncConfig, years: number, password: string, secondFactor?: string): Promise<Retention> {
  const r = await call(server.url, "/audit/v1/retention", { token: server.token, body: { years, current: password, secondFactor } });
  if (!r.ok) throw await failure(r, "Could not save the setting.");
  return retention(await r.json());
}

const ROLE: Record<string, string> = { view: "can view", comment: "can comment", edit: "can edit", full: "full access" };
const LINK: Record<string, string> = { access: "a link", invite: "an invitation", publish: "a public page" };
const CONNECTED: Record<string, string> = { service: "a service", model: "an AI provider", calendar: "a calendar", mail: "a mail account", github: "GitHub", secret: "a saved password or key", vault: "a password vault" };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Ein Satz ohne den Handelnden (der steht darunter). `titleOf` löst Seiten auf: das Protokoll kennt nur ihre Kennung. */
export function activityText(e: ActivityEntry, titleOf: (id: string) => string | undefined = () => undefined): string {
  const d = e.detail ?? {}, name = e.target?.label;
  const page = (e.target?.id && titleOf(e.target.id)) || "a page";
  const quoted = page === "a page" ? page : `“${page}”`;
  const link = LINK[String(d.kind)] ?? "a link", role = ROLE[String(d.role)];
  const ended = [typeof d.signedOut === "number" && d.signedOut ? plural(d.signedOut, "sign-in ended", "sign-ins ended") : "", typeof d.linksEnded === "number" && d.linksEnded ? plural(d.linksEnded, "link ended", "links ended") : ""].filter(Boolean).join(", ");
  const and = ended ? ` (${ended})` : "";
  const from = d.codeFrom ? ` from ${d.codeFrom}` : "";
  switch (e.action) {
    case "sign_in": return `Signed in on ${name ?? "a device"}${d.method === "company" ? " with the company sign-in" : ""}`;
    case "access_locked": return "Server temporarily blocked access after repeated failures";
    case "sign_in_failed": if (d.step === "company") return "Failed company sign-in";
      if (d.step === "second_factor") return `Wrong code after the password${name ? ` for ${name}` : ""}`;
      return name ? `Failed sign-in for ${name}` : "Failed sign-in with an unknown email";
    case "sign_out": return `Signed out on ${name ?? "a device"}`;
    case "account_created": return `Created the owner account ${name ?? ""}`.trim();
    case "account_recovered": return "Recovered the owner account with a code";
    case "account_reset": return "Reset the owner account on the server";
    case "account_deleted": return "Deleted the owner account";
    case "password_changed": return `Changed the password${and}`;
    case "recovery_codes_created": return "Created new recovery codes";
    case "server_token_access_changed": return d.fromOtherDevices ? "Allowed the server token from other devices" : "Blocked the server token from other devices";
    case "two_factor_enabled": return "Turned on two-step sign-in";
    case "two_factor_disabled": return "Turned off two-step sign-in";
    case "member_two_factor_removed": return `Turned off two-step sign-in for ${name ?? "someone"}`;
    case "two_factor_policy_changed": return d.required ? "Required two-step sign-in for everyone" : "Made two-step sign-in optional";
    case "two_factor_sign_out": return `Signed out ${name ?? "someone"} because two-step sign-in is not set up${and}`;
    case "run_redaction_changed": return d.enabled ? "Turned on redaction for agent runs on the server" : "Turned off redaction for agent runs on the server";
    case "company_sign_in_changed": return `Set up the company sign-in${d.issuer ? ` at ${d.issuer}` : ""}${d.autoJoin ? ", people can join on their own" : ""}`;
    case "company_sign_in_removed": return "Removed the company sign-in";
    case "company_sign_in_connected": return "Connected their account to the company sign-in";
    case "company_sign_in_disconnected": return "Disconnected their account from the company sign-in";
    case "member_invited": return `Invited ${name ?? "someone"} as ${d.role === "admin" ? "admin" : "member"}`;
    case "member_code_withdrawn": return `Withdrew the code for ${name ?? "someone"}`;
    case "member_joined": return `Joined as ${d.role === "admin" ? "admin" : "member"}${d.codeFrom ? ` with a code from ${d.codeFrom}` : ""}${d.method === "company" ? " with the company sign-in" : ""}`;
    case "member_role_changed": return `Made ${name ?? "someone"} ${d.to === "admin" ? "an admin" : "a member"}${and}`;
    case "member_reset_code_created": return `Created a password reset code for ${name ?? "someone"}`;
    case "member_password_reset": return `Set a new password with a code${from}`;
    case "member_removed": return `Removed ${name ?? "someone"}${and}`;
    case "member_deleted_account": return "Deleted their account";
    case "device_added": return `Added the device ${name ?? ""}`.trim();
    case "device_paired": return `Paired the device ${name ?? ""}`.trim();
    case "device_revoked": return `Removed the device ${name ?? ""}`.trim();
    case "app_added": return `Connected the app ${name ?? ""}`.trim();
    case "app_commands_changed": return `Changed what the app ${name ?? ""} may do`.replace("  ", " ");
    case "app_revoked": return name ? `Disconnected the app ${name}` : "Disconnected an app";
    case "share_link_created": return d.kind === "publish" ? `Published ${quoted} to the web` : `Created ${link} to ${quoted}${role ? ` (${role})` : ""}`;
    case "share_link_changed": return `Changed ${link} to ${quoted}${role ? ` (${role})` : ""}`;
    case "share_link_revoked": return d.kind === "publish" ? `Unpublished ${quoted}` : `Ended ${link} to ${quoted}`;
    case "share_invite_accepted": return `Accepted an invitation to ${quoted}`;
    case "share_access_set": return `Gave ${d.person ?? "someone"} access to ${quoted}${role ? ` (${role})` : ""}`;
    case "share_access_removed": return `Removed access to ${quoted} from ${d.person ?? "someone"}`;
    case "agent_request_allowed": return `Allowed an agent to use ${d.tool ?? "a tool"}`;
    case "agent_policy_blocked": return `A rule blocked an agent from using ${d.tool ?? "a tool"}`;
    case "agent_request_denied": return `Declined an agent's request to use ${d.tool ?? "a tool"}`;
    case "agent_request_closed": return `An agent's request to use ${d.tool ?? "a tool"} ended without an answer`;
    case "agent_rules_changed": {
      const parts = [d.blocked ? `${d.blocked} blocked` : "", d.asked ? `${d.asked} always asked` : "", d.everyChange ? "every change asked" : "", d.toolRules ? `${d.toolRules} for single tools` : ""].filter(Boolean);
      return parts.length ? `Changed the rules for all agents (${parts.join(", ")})` : "Removed the rules for all agents";
    }
    case "booking_link_created": return d.agent ? "An agent created a scheduling link" : "Created a scheduling link";
    case "booking_link_removed": return d.agent ? "An agent removed a scheduling link" : "Removed a scheduling link";
    case "form_link_created": return "Shared a form with a public link";
    case "form_link_removed": return "Stopped sharing a form";
    case "connection_added": return `Connected ${CONNECTED[String(d.kind)] ?? "a service"}`;
    case "connection_changed": return `Changed the connection to ${CONNECTED[String(d.kind)] ?? "a service"}`;
    case "connection_removed": return `Disconnected ${CONNECTED[String(d.kind)] ?? "a service"}`;
    case "backup_restored": return "Restored a backup";
    case "content_exported": return `${d.agent ? "An agent exported" : "Exported"} ${e.target ? quoted : "the whole workspace"} as a file`;
    case "mail_exported": return "Exported mail as a file";
    case "log_exported": return `Exported this log as ${String(d.format ?? "a file").toUpperCase()}`;
    case "log_export_stopped": return d.reason === "access_ended" ? "An export of this log stopped because the access ended" : "An export of this log did not finish";
    case "log_entries_missed": return `${plural(Number(d.count) || 1, "entry is", "entries are")} missing here because ${d.count === 1 ? "it" : "they"} could not be saved`;
    case "log_retention_changed": return d.to ? `Set this log to keep entries for ${retentionLabel(Number(d.to))}` : "Set this log to keep entries forever";
    case "log_entries_removed": return `Deleted ${plural(Number(d.count) || 0, "expired entry", "expired entries")} from this log${d.before ? `, all from before ${longDay(String(d.before))}` : ""}`;
    // Ein neuerer Server kennt mehr: lesbar statt verschwiegen.
    default: return e.action.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  }
}

const KIND: Record<string, string> = { owner: "Owner", admin: "Admin", member: "Member", guest: "Guest", device: "Paired device", app: "App" };

/** Wer es war: „mara@example.org · Admin“. Der Server und das Server-Token nennen sich selbst. */
export const activityActor = (e: ActivityEntry): string => (KIND[e.actor.kind] ? `${e.actor.label} · ${KIND[e.actor.kind]}` : e.actor.label);

/** Mehrere Anfragen desselben Auftrags. `runID` nur, wenn der Server den Lauf für dieses Konto freigibt. */
export interface NoticeDetail { id: string; blocked: boolean; label: string; first: number; last: number; count: number; runID?: string }
export interface NoticeSummary {
  signIns: number; refusals: number; locks: number; partial: boolean;
  urgent: string[];
  details: NoticeDetail[];
}
export async function readNotices(server: SyncConfig): Promise<NoticeSummary | undefined> {
  const response = await call(server.url, "/audit/v1/notices", { token: server.token });
  if ([401, 403, 404, 405].includes(response.status)) return undefined;
  if (!response.ok) throw new Error("Could not check security notices.");
  const data: unknown = await response.json();
  if (!isRecord(data) || !Array.isArray(data.notices) || !["ok", "partial"].includes(String(data.status))) return undefined;
  const signIns = new Set<string>(), refusals = new Set<string>(), locks = new Set<string>();
  const urgent = new Set<string>(), details = new Map<string, NoticeDetail>();
  for (const n of data.notices) {
    if (!isRecord(n) || !text(n.id)) continue;
    const id = String(n.id);
    if (n.rule === "access_locked") locks.add(id);
    if (n.rule === "success_after_failures") signIns.add(id);
    if ((locks.has(id) || signIns.has(id)) && n.urgency === "urgent" && Number.isSafeInteger(n.triggered) && /^[a-f0-9]{64}$/.test(id)) urgent.add(id);
    if ((n.rule === "repeated_denial" || n.rule === "repeated_policy_block") && typeof n.tool === "string" && /^[a-z_]{1,48}$/.test(n.tool)
      && typeof n.first === "number" && typeof n.last === "number" && typeof n.count === "number" && n.count >= 2
      && n.first >= 0 && n.first <= n.last && n.last <= 8.64e15) {
      details.set(id, { id, blocked: n.rule === "repeated_policy_block", label: n.tool.replaceAll("_", " "), first: n.first, last: n.last, count: n.count,
        ...(typeof n.runID === "string" && /^[A-Za-z0-9-]{1,64}$/.test(n.runID) ? { runID: n.runID } : {}) });
    }
    if (n.rule === "repeated_denial") refusals.add(String(n.id));
  }
  return { signIns: signIns.size, refusals: refusals.size, locks: locks.size, partial: data.status === "partial", urgent: [...urgent], details: [...details.values()] };
}
