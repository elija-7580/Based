// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { auth, get, post, startApp } from "./helpers.js";

it("three people review a launch together while the calendar connection stays with its owner", async () => {
  const app = await startApp({ scheduleEvery: false });
  try {
    const page = app.pages.create({ title: "Studio launch", markdown: "Review the opening date" });
    const join = async (name: string, role: "admin" | "member") => {
      const login = name + "@example.org";
      const invite = await post(app.url + "/members/v1/invites", { login, role });
      const result = await post(app.url + "/members/v1/join", {
        code: invite.body!.code, name, password: "example passphrase " + name,
      }, {});
      expect(result.status).toBe(201);
      expect(result.body).toMatchObject({ login, role });
      return { Authorization: "Bearer " + result.body!.token };
    };
    const admin = await join("ari", "admin");
    const member = await join("jo", "member");
    const calendar = await fetch(app.url + "/connections/v1/calendars/launch", {
      method: "PUT", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Launch", url: "https://calendar.example.org/studio.ics" }),
    });
    expect(await calendar.json()).toMatchObject({ id: "launch", name: "Launch" });
    const members = (await get(app.url + "/members/v1")).body!.members as { shareUser?: string; role: string }[];
    expect(members).toHaveLength(2);
    const person = members.find(m => m.role === "member")!;
    expect(person.shareUser).toBeTruthy();
    const grant = await post(app.url + "/share/v1/grants", {
      userID: person.shareUser, pageID: page, role: "comment",
    });
    expect(grant.status).toBe(200);
    const comments = app.url + "/share/v1/pages/" + page + "/comments";
    expect((await post(comments, { body: "Friday works" }, member)).status).toBeLessThan(300);
    for (const headers of [auth, admin, member]) {
      expect(JSON.stringify((await get(comments, headers)).body)).toContain("Friday works");
    }
    for (const headers of [admin, member]) {
      expect((await get(app.url + "/connections/v1", headers)).status).toBe(403);
      const snapshot = JSON.stringify((await get(app.url + "/share/v1/snapshot", headers)).body);
      expect(snapshot).toContain("Studio launch");
      expect(snapshot).not.toContain("studio.ics");
    }
  } finally { await app.close(); }
});
