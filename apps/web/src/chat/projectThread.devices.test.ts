// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { AgentStore, fromMs, type RunApproval } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it } from "vitest";
import { projectThread } from "./projectThread.js";

/** Two devices with their own copy of the workspace and one shared, always advancing clock. */
function devices() {
  let clock = Date.UTC(2027, 0, 2, 9);
  const device = (node: string) => {
    const store = new WorkspaceStore({ node, persistence: new MemoryPersistence(), now: () => fromMs(clock += 1000) });
    const agents = new AgentStore(store, () => clock);
    return {
      agents,
      /** What this device would deliver now. A copy, so that it can arrive later than newer states. */
      delivery: () => structuredClone(store.allRecords()),
      receive: (records: ReturnType<typeof store.allRecords>) => { store.applyRemote(records); },
      cards: (projectID: string) => projectThread(agents.snapshot(), projectID)
        .map(({ key, status, needsYou, runs }) => ({ key, status, needsYou, result: runs[0]?.data.result })),
    };
  };
  return { mac: device("mac"), phone: device("phone") };
}
const question = (callID: string): RunApproval => ({ callID, name: "create_page", arguments: { title: callID } });

// #836: two parallel requests, one answered on the phone, the other stopped on the Mac, then a late delivery.
it("keeps one card per request in its final state when two offline devices decide and old states arrive late", () => {
  const { mac, phone } = devices();
  const project = mac.agents.createProject("Workshop", { createLead: true });
  const venue = mac.agents.messageProject(project.id, "Book the venue", project.data.lead!);
  const agenda = mac.agents.messageProject(project.id, "Check the agenda", project.data.lead!);
  mac.agents.updateRun(venue.id, { status: "needsYou", approval: question("venue") });
  mac.agents.updateRun(agenda.id, { status: "needsYou", approval: question("agenda") });
  const asked = mac.delivery();
  phone.receive(asked);
  const order = mac.cards(project.id).map(card => card.key);
  expect([...order].sort()).toEqual(["run:" + agenda.id, "run:" + venue.id].sort());
  expect(phone.cards(project.id)).toEqual(mac.cards(project.id));
  expect(phone.cards(project.id).every(card => card.needsYou)).toBe(true);

  // Both devices are offline. Each one still shows the other request as open.
  const approval = phone.agents.run(venue.id)!.data.approval!;
  phone.agents.updateRun(venue.id, { expectedApproval: approval, status: "queued", approval: null, lease: null, resume: { ...approval, ok: true } });
  const answered = phone.delivery();
  phone.agents.updateRun(venue.id, { status: "done", result: "Venue booked.", resume: null });
  const stale = phone.agents.run(agenda.id)!.data.approval!;
  mac.agents.stopRun(agenda.id);

  const finished = phone.delivery(), stopped = mac.delivery();
  for (const records of [finished, answered, asked]) mac.receive(records);
  for (const records of [stopped, asked, answered]) phone.receive(records);

  for (const device of [mac, phone]) {
    const cards = device.cards(project.id);
    expect(cards.map(card => card.key)).toEqual(order);
    expect(cards.find(card => card.key === "run:" + venue.id)).toMatchObject({ status: "done", needsYou: false, result: "Venue booked." });
    expect(cards.find(card => card.key === "run:" + agenda.id)).toMatchObject({ status: "cancelled", needsYou: false });
    // The answer the phone still had on screen no longer starts the stopped request.
    expect(device.agents.updateRun(agenda.id, { expectedApproval: stale, status: "queued", approval: null })).toBeUndefined();
    expect(device.agents.run(agenda.id)?.data.status).toBe("cancelled");
  }
});

// #841: both devices derive the same message ID from the question, see formReply.ts.
it("keeps a single message when Mac and phone answer the same form with different values while offline", () => {
  const { mac, phone } = devices();
  const project = mac.agents.createProject("Workshop", { createLead: true });
  const lead = project.data.lead!;
  const plan = mac.agents.messageProject(project.id, "Plan the workshop", lead);
  mac.agents.updateRun(plan.id, { status: "done", result: "Which day?" });
  phone.receive(mac.delivery());
  const messageID = crypto.randomUUID();
  const answer = (device: typeof mac, text: string) =>
    device.agents.messageProject(project.id, text, { ...lead, replyTo: plan.id }, false, messageID);
  answer(mac, "Day: Tuesday");
  answer(phone, "Day: Friday");

  const fromMac = mac.delivery(), fromPhone = phone.delivery();
  mac.receive(fromPhone);
  phone.receive(fromMac);

  for (const device of [mac, phone]) {
    expect(device.cards(project.id).filter(card => card.key === "run:" + messageID)).toHaveLength(1);
    expect(device.cards(project.id)).toHaveLength(2);
  }
  const sent = mac.agents.run(messageID)!.data.instructions;
  expect(["Day: Tuesday", "Day: Friday"]).toContain(sent);
  expect(phone.agents.run(messageID)!.data.instructions).toBe(sent);
});
