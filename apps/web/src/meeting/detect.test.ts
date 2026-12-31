// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Feedback 18. 11.: Meeting-Erkennung – welche App zählt, wann das Fenster kommt und geht.
import { describe, expect, it } from "vitest";
import { ANY_APP, DETECT_IDLE, ENDED_AFTER, callEndedStep, detectDismiss, detectStep, meetingApp, meetingApps, promptText, type DetectState } from "./detect.js";

describe("meetingApp", () => {
  it("erkennt bekannte Meeting-Apps an der Bundle-ID (auch Helfer-Prozesse)", () => {
    expect(meetingApp(["us.zoom.xos"])).toBe("Zoom");
    expect(meetingApp(["com.microsoft.teams2"])).toBe("Microsoft Teams");
    expect(meetingApp(["com.tinyspeck.slackmacgap.helper"])).toBe("Slack");
  });
  it.each([
    "com.apple.Safari", "com.apple.WebKit.GPU", "com.apple.WebKit.WebContent",
    "com.google.Chrome.helper", "org.mozilla.firefox", "com.microsoft.edgemac",
    "com.brave.browser", "company.thebrowser", "com.vivaldi", "com.operasoftware",
  ])("Browser-Mikrofon allein (%s) ist kein Meeting und zeigt auch nach mehreren Abfragen keinen Hinweis (#818)", (bundleID) => {
    const ids = [bundleID];
    expect(meetingApp(ids)).toBeUndefined();
    expect(meetingApps(ids)).toEqual([]);
    let state = DETECT_IDLE;
    for (let i = 0; i < 5; i++) {
      const r = detectStep(state, { app: meetingApp(ids), recording: false, enabled: true });
      expect(r.action).toBeUndefined();
      state = r.state;
    }
  });
  it("ein Browser verdeckt eine gleichzeitig erkannte Meeting-App nicht", () => {
    expect(meetingApp(["com.apple.WebKit.GPU", "com.google.Chrome.helper", "us.zoom.xos"])).toBe("Zoom");
    expect(meetingApps(["com.apple.WebKit.GPU", "com.google.Chrome.helper", "us.zoom.xos"])).toEqual(["Zoom"]);
  });
  it("Diktat, Siri, Sprachmemos und Unbekanntes lösen nichts aus", () => {
    expect(meetingApp([])).toBeUndefined();
    expect(meetingApp(["com.apple.corespeechd", "com.apple.VoiceMemos", "com.example.tool"])).toBeUndefined();
  });
  it("ignoriert reine Mikrofonaktivität ohne erkannte App", () => {
    expect(meetingApp([ANY_APP])).toBeUndefined();
    expect(promptText("Zoom").detail).toBe("Zoom is using your microphone. Transcribe it into Based?");
  });
});

describe("detectStep", () => {
  const on = (s: DetectState, app: string | undefined, recording = false, enabled = true) => detectStep(s, { app, recording, enabled });

  it("fragt erst, wenn die App zweimal hintereinander aufnimmt, und nur einmal", () => {
    let r = on(DETECT_IDLE, "Zoom");
    expect(r.action).toBeUndefined();
    r = on(r.state, "Zoom");
    expect(r.action).toEqual({ kind: "show", app: "Zoom" });
    r = on(r.state, "Zoom");
    expect(r.action).toBeUndefined();
    // Mikrofon aus → Fenster weg
    r = on(r.state, undefined);
    expect(r.action).toEqual({ kind: "hide" });
  });

  it("ein kurzer Mikrofon-Test (ein Nachsehen) fragt nicht", () => {
    let r = on(DETECT_IDLE, "Slack");
    r = on(r.state, undefined);
    r = on(r.state, "Slack");
    expect(r.action).toBeUndefined();
  });

  it("„Not now“ gilt, bis die App das Mikrofon freigibt", () => {
    let r = on(on(DETECT_IDLE, "Zoom").state, "Zoom");
    r = detectDismiss(r.state);
    expect(r.action).toEqual({ kind: "hide" });
    for (let i = 0; i < 3; i++) {
      r = on(r.state, "Zoom");
      expect(r.action).toBeUndefined();
    }
    r = on(r.state, undefined);
    r = on(on(r.state, "Zoom").state, "Zoom");
    expect(r.action).toEqual({ kind: "show", app: "Zoom" });
  });

  it("nimmt Based selbst auf oder ist es ausgeschaltet: kein Fenster (ein offenes geht zu)", () => {
    let r = on(on(DETECT_IDLE, "Zoom").state, "Zoom");
    expect(r.action?.kind).toBe("show");
    r = on(r.state, "Zoom", true);
    expect(r.action).toEqual({ kind: "hide" });
    r = on(r.state, "Zoom", true);
    expect(r.action).toBeUndefined();
    r = on(on(DETECT_IDLE, "Zoom", false, false).state, "Zoom", false, false);
    expect(r.action).toBeUndefined();
  });

  it("Call zu Ende: erst nach drei Mal ohne die App am Mikrofon, ein kurzes Aussetzen zählt nicht", () => {
    expect(meetingApps(["us.zoom.xos", "com.microsoft.teams2", "com.apple.webkit.gpu", "com.example.other"])).toEqual(["Zoom", "Microsoft Teams"]);
    let r = callEndedStep(0, { app: "Zoom", apps: ["Microsoft Teams"] });
    r = callEndedStep(r.missed, { app: "Zoom", apps: [] });
    expect(r).toEqual({ missed: 2, ended: false });
    expect(callEndedStep(r.missed, { app: "Zoom", apps: ["Zoom"] })).toEqual({ missed: 0, ended: false });
    expect(callEndedStep(r.missed, { app: "Zoom", apps: [] })).toEqual({ missed: ENDED_AFTER, ended: true });
  });
});
