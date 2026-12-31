// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { AgentStore, getRecord, PROJECT_TYPE, type ProjectData, isAgentDeviceID, onAgentDevice, type AgentDeviceData, type Rec, type RunData } from "@based/brain";

/** Advisory only. A request ID must change whenever its project, folder or tool requirements change. */
export interface PlacementRequest {
  requestID: string;
  projectID: string;
  phase: "new" | "assigned" | "started" | "unknown" | "cancelled";
  deviceID?: string;
  /** Absent keeps the workspace default. An empty group explicitly allows no devices. */
  group?: { projectID: string; devices: readonly string[] };
}

/** Target's answer to this request only. No local paths, tool inventories or account details. */
export interface PlacementReport {
  requestID: string;
  projectID: string;
  deviceID: string;
  checkedAt: number;
  projectAllowed: boolean;
  folderReady: boolean;
  toolsReady: boolean;
  freeSlots: number;
}

type Wait = { state: "wait"; reason: string };
type Placement = Wait | { state: "usual" } | { state: "fixed"; deviceID: string }
  | { state: "recommend"; deviceID: string; reason: string };

const wait = (reason: string): Wait => ({ state: "wait", reason });
const recent = (at: number, now: number, age: number) => Number.isSafeInteger(at) && at >= 0 && at <= now && now - at < age;

function blocked(job: PlacementRequest, report: PlacementReport, now: number): string | undefined {
  if (!job.requestID.trim() || !job.projectID.trim() || job.requestID !== report.requestID || job.projectID !== report.projectID
    || !recent(report.checkedAt, now, 30_000)) return "Waiting for a fresh device check.";
  if (report.projectAllowed !== true) return "Project access is unconfirmed.";
  if (report.folderReady !== true) return "Waiting for the shared project folder.";
  if (report.toolsReady !== true) return "Waiting for the required tools.";
  if (!Number.isSafeInteger(report.freeSlots) || report.freeSlots < 1) return "Waiting for a free execution slot.";
}

/** Only a coordinator can recommend a new binding. No recommendation is a claim or permission to start. */
export function recommendDevice(job: PlacementRequest, coordinator: boolean, devices: readonly AgentDeviceData[],
  reports: readonly PlacementReport[], now: number): Placement {
  if (job.phase === "cancelled") return wait("The request was cancelled.");
  if (job.phase === "unknown") return wait("The previous start is unconfirmed. No second device will run this request.");
  if (job.deviceID !== undefined) {
    if (!isAgentDeviceID(job.deviceID) || !devices.some(d => d.deviceID === job.deviceID && recent(d.seenAt, now, 180_000))) {
      return wait("Waiting for the assigned device to reconnect.");
    }
    return { state: "fixed", deviceID: job.deviceID };
  }
  if (job.phase !== "new") return wait("Waiting for the original assignment.");
  if (!job.group) return { state: "usual" };
  if (!coordinator) return wait("Waiting for the workspace coordinator.");
  if (job.group.projectID !== job.projectID || !job.group.devices.length || !job.group.devices.every(isAgentDeviceID)) {
    return wait("No valid device group is available for this project.");
  }
  let best: PlacementReport | undefined;
  const reasons = new Set<string>();
  for (const id of new Set(job.group.devices)) {
    if (!devices.some(d => d.deviceID === id && recent(d.seenAt, now, 180_000))) {
      reasons.add("Waiting for a device to reconnect.");
      continue;
    }
    const matches = reports.filter(r => r.deviceID === id && r.requestID === job.requestID && r.projectID === job.projectID);
    const report = matches.length === 1 ? matches[0] : undefined;
    if (!report) { reasons.add("Waiting for a current device check."); continue; }
    const reason = blocked(job, report, now);
    if (reason) { reasons.add(reason); continue; }
    // Project order breaks ties independent of the order in which the reports arrived.
    if (!best || report.freeSlots > best.freeSlots) best = report;
  }
  if (!best) return wait([...reasons].join(" "));
  return { state: "recommend", deviceID: best.deviceID, reason: "Project, folder and tools confirmed. Most free slots in the group." };
}

/** Re-read the stored run and recheck local resources immediately before the normal runner claim.
 * The local report must come from the target itself, never from the coordinator's cached answers. */
export function recheckPlacement(job: PlacementRequest, run: Rec<RunData> | undefined,
  localDeviceID: string, local: PlacementReport | undefined, now: number): Wait | { state: "eligible" } {
  if (job.phase !== "assigned" || run?.data.status !== "queued" || job.requestID !== run.id || job.projectID !== run.data.projectID
    || !job.deviceID || job.deviceID !== run.data.deviceID || !onAgentDevice(run.data, localDeviceID, true)) return wait("No queued assignment for this device.");
  if (!job.group || job.group.projectID !== job.projectID || !job.group.devices.includes(localDeviceID)) {
    return wait("The project no longer allows this device.");
  }
  if (!local || local.deviceID !== localDeviceID) return wait("Waiting for a local device check.");
  const reason = blocked(job, local, now);
  return reason ? wait(reason) : { state: "eligible" };
}

/** Only workspace-visible responses travel across replicas. The probe stays local. */
export type DeviceProbe = (folder: string | null, tool: string | undefined) => { folderReady: boolean; toolsReady: boolean };

export class ProjectPlacement {
  constructor(private readonly agents: AgentStore, private readonly probe: DeviceProbe,
    private readonly free: () => number, private readonly now: () => number) {}

  private local(run: Rec<RunData>): PlacementReport {
    const { projectID, placement, projectFolderAtDispatch } = run.data;
    const project = getRecord<ProjectData>(this.agents.store, PROJECT_TYPE, projectID!)?.data;
    const deviceID = this.agents.deviceID!;
    const projectAllowed = project?.status === "active" && !!project.deviceGroup?.devices.includes(deviceID)
      && project.deviceGroup.tool === placement?.tool && (project.codeFolder ?? null) === projectFolderAtDispatch;
    return { requestID: run.id, projectID: projectID!, deviceID, checkedAt: this.now(), projectAllowed,
      ...(projectAllowed ? this.probe(projectFolderAtDispatch ?? null, placement?.tool) : { folderReady: false, toolsReady: false }),
      freeSlots: this.free() };
  }

  private request(run: Rec<RunData>): PlacementRequest {
    const { projectID, placement, deviceID } = run.data;
    return { requestID: run.id, projectID: projectID!, group: { projectID: projectID!, devices: placement!.devices },
      ...(deviceID ? { deviceID, phase: "assigned" } : { phase: "new" }) };
  }

  ready(run: Rec<RunData>) {
    if (!run.data.placement) return true;
    const id = this.agents.deviceID;
    if (!id || !run.data.projectID || run.data.deviceID !== id) return false;
    const check = recheckPlacement(this.request(run), this.agents.run(run.id), id, this.local(run), this.now());
    this.agents.placementWait(run.id, check.state === "wait" ? check.reason : undefined);
    return check.state === "eligible";
  }

  refresh() {
    const id = this.agents.deviceID;
    if (!id || this.agents.store.isReadOnly) return;
    const runs = this.agents.runs();
    const pending = runs.filter(({ data: r }) => r.status === "queued" && !r.paused && !r.deviceID
      && r.projectID && Array.isArray(r.placement?.devices));
    const previous = this.agents.devices().find(d => d.data.deviceID === id)?.data.checks ?? [];
    const checks = pending.filter(r => r.data.placement!.devices.includes(id)).map(run => {
      const current = this.local(run);
      const old = previous.find(c => c.requestID === run.id);
      // Avoid writing on every observer wakeup. Capacity and access changes go out immediately.
      if (old && recent(old.checkedAt, current.checkedAt, 15_000) && old.projectID === current.projectID
        && old.folderReady === current.folderReady && old.toolsReady === current.toolsReady
        && old.projectAllowed === current.projectAllowed && old.freeSlots === current.freeSlots) return old;
      const { requestID, projectID, checkedAt, projectAllowed, folderReady, toolsReady, freeSlots } = current;
      return { requestID, projectID, checkedAt, projectAllowed, folderReady, toolsReady, freeSlots };
    });
    this.agents.announceDevice(checks);
    if (this.agents.pinnedOnly || !pending.length) return;
    const devices = this.agents.devices().map(d => d.data);
    // A coordinator can wake several times before a target sees its binding. Reserve
    // freshly assigned slots until the next report no longer lists those requests.
    const queued = new Map(runs.filter(r => r.data.status === "queued" && r.data.deviceID && r.data.placement)
      .map(r => [r.id, r.data.deviceID]));
    const reports = devices.flatMap(d => {
      const current = Array.isArray(d.checks) ? d.checks : [];
      const reserved = current.filter(check => queued.get(check.requestID) === d.deviceID).length;
      return current.map(check => ({ ...check, deviceID: d.deviceID, freeSlots: check.freeSlots - reserved }));
    });
    for (const run of pending.reverse()) {
      const project = getRecord<ProjectData>(this.agents.store, PROJECT_TYPE, run.data.projectID!)?.data;
      const job = this.request(run);
      job.group!.devices = job.group!.devices.filter(device => project?.deviceGroup?.devices.includes(device));
      const pick = recommendDevice(job, true, devices, reports, this.now());
      if (pick.state === "wait") this.agents.placeRun(run.id, pick.reason);
      if (pick.state === "recommend") {
        this.agents.placeRun(run.id, pick.reason, pick.deviceID);
        for (const report of reports) if (report.deviceID === pick.deviceID) report.freeSlots--;
      }
    }
  }
}
