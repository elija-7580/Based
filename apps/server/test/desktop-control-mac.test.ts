// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it, vi } from "vitest";
import { localDesktop, macConfirm } from "../src/desktop-control-native.js";

// Runs the shipped adapter with its real prompt against a disposable counter app. It clicks in the signed-in
// session, so the switch alone is not enough: it also has to be a throwaway machine that GitHub hosts
// (.github/workflows/desktop-control.yml), never someone's Mac and never a self-hosted runner.
const requested = process.platform === "darwin" && process.env.BASED_DESKTOP_SESSION_TEST === "1";
const throwaway = process.env.GITHUB_ACTIONS === "true" && process.env.RUNNER_ENVIRONMENT === "github-hosted";

const counterSource = String.raw`
import AppKit

final class Counter: NSObject, NSApplicationDelegate {
  let folder = URL(fileURLWithPath: Bundle.main.object(forInfoDictionaryKey: "BasedTestFolder") as! String)
  var window: NSWindow!
  var reported = false
  var active = ""

  func applicationDidFinishLaunching(_ notification: Notification) {
    open()
    Timer.scheduledTimer(timeInterval: 0.1, target: self, selector: #selector(tick), userInfo: nil, repeats: true)
  }

  // Every window looks the same to an accessibility client. Only its number differs.
  func open() {
    window = NSWindow(contentRect: NSRect(x: 200, y: 200, width: 320, height: 120),
                      styleMask: [.titled, .closable], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.title = "Based test counter"
    window.contentView = NSStackView(views: ["Add", "Not approved"].map {
      NSButton(title: $0, target: self, action: #selector(record(_:)))
    })
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    reported = false
  }

  @objc func tick() {
    let now = NSApp.isActive ? "yes" : "no"
    if now != active {
      active = now
      try! now.write(to: folder.appendingPathComponent("active"), atomically: true, encoding: .utf8)
    }
    if (try? FileManager.default.removeItem(at: folder.appendingPathComponent("replace"))) != nil {
      window.close()
      open()
    } else if !reported && NSApp.isActive && window.isVisible {
      reported = true
      let state = "\(ProcessInfo.processInfo.processIdentifier):\(window.windowNumber)"
      try! state.write(to: folder.appendingPathComponent("state"), atomically: true, encoding: .utf8)
    }
  }

  @objc func record(_ sender: NSButton) {
    let events = folder.appendingPathComponent("events")
    let before = (try? String(contentsOf: events, encoding: .utf8)) ?? ""
    try! (before + sender.title + "\n").write(to: events, atomically: true, encoding: .utf8)
  }
}

let counter = Counter()
NSApplication.shared.delegate = counter
NSApplication.shared.setActivationPolicy(.regular)
NSApplication.shared.run()
`;

// Presses one button like the person at the computer would, but only in the process this test started and only
// below this run's own question. Anything else on screen stays untouched, and the answer says what was there.
// The process is not resolved first: System Events would then find it by name, and this script has the same one.
const answerPrompt = String.raw`
function run(argv) {
  var system = Application("System Events"), end = Date.now() + 15000, seen = "nothing", pressing = false;
  while (Date.now() < end) {
    try {
      var windows = system.applicationProcesses.whose({ unixId: Number(argv[0]) })[0].windows;
      var count = windows.length;
      seen = count + " windows";
      for (var w = 0; w < count; w++) {
        var texts = windows[w].staticTexts.value();
        seen = JSON.stringify(texts);
        if (texts.indexOf(argv[1]) < 0) continue;
        var button = windows[w].buttons.byName(argv[2]);
        if (!button.exists()) throw Error("no button in " + seen);
        pressing = true;
        button.click();
        return "clicked";
      }
    } catch (error) {
      // The prompt may be gone before the click is confirmed.
      if (pressing) return "clicked";
      seen = String(error);
    }
    delay(0.1);
  }
  return seen;
}
`;

// The shipped prompt answers every problem with a plain refusal. This names the problem, and gives up by itself.
const explainRefusal = macConfirm.replace("catch (_) {}", "catch (error) { return String(error); }").replace("givingUpAfter: 45", "givingUpAfter: 1");

const script = async (source: string, ...args: string[]): Promise<string> =>
  (await promisify(execFile)("/usr/bin/osascript", ["-l", "JavaScript", "-e", source, ...args], { timeout: 30_000 })).stdout.trim();

/** The prompt is the only osascript this test has running at that point. */
const promptProcess = (): Promise<string> => vi.waitFor(
  () => execFileSync("/usr/bin/pgrep", ["-P", String(process.pid), "-x", "osascript"], { encoding: "utf8" }).trim(),
  { timeout: 5_000, interval: 50 });

function buildCounter(bundle: string, id: string, folder: string): void {
  mkdirSync(join(bundle, "Contents/MacOS"), { recursive: true });
  writeFileSync(join(bundle, "Contents/Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${id}</string>
<key>CFBundleName</key><string>Based Test Counter</string>
<key>CFBundleExecutable</key><string>counter</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>BasedTestFolder</key><string>${folder}</string>
</dict></plist>
`);
  writeFileSync(join(folder, "main.swift"), counterSource);
  execFileSync("/usr/bin/xcrun", ["swiftc", "-swift-version", "5", join(folder, "main.swift"), "-o", join(bundle, "Contents/MacOS/counter")]);
}

// Without this, a wrong machine would only skip the test and still look green.
it.runIf(requested)("clicks only on a machine hosted by GitHub", () => expect(throwaway).toBe(true));

it.runIf(requested && throwaway)("a local approval ends with the window it was given for", async () => {
  const folder = mkdtempSync(join(tmpdir(), "based-desktop-mac-"));
  const name = randomUUID();
  const app = `app.based.test.counter.${name}`;
  const bundle = `/Applications/Based Test Counter ${name}.app`;
  const file = (path: string): string => existsSync(join(folder, path)) ? readFileSync(join(folder, path), "utf8") : "";
  const inFront = (previous: string): Promise<string> => vi.waitFor(() => {
    const state = file("state");
    if (!state || state === previous) throw new Error("The test counter did not come to the front");
    return state;
  }, { timeout: 20_000, interval: 100 });
  const desktop = localDesktop()!;
  const question = `Press Add in the test counter ${name}?`;
  // The prompt takes the focus. Wait until macOS has given it back, as it does for a person.
  const focused = () => vi.waitFor(() => {
    if (file("active") !== "yes") throw new Error("The test counter is not in front");
  }, { timeout: 10_000, interval: 50 });
  const ask = async (button: "Allow once" | "Deny"): Promise<boolean> => {
    await focused();
    const end = new AbortController();
    const allowed = desktop.confirm(question, end.signal, app);
    allowed.catch(() => undefined);
    try {
      const seen = await promptProcess().then(
        pid => script(answerPrompt, pid, question, button).catch((error: { stderr?: string }) => error.stderr || "no reply from System Events"),
        () => "no prompt process");
      if (seen !== "clicked") {
        end.abort();
        throw new Error(`No question from this test to answer. Seen: ${seen}. Asked again: ${await script(explainRefusal, JSON.stringify({ app, message: question }))}`);
      }
      const answer = await allowed;
      await focused();
      return answer;
    } finally { end.abort(); }
  };
  const inspect = { app, buttons: ["Add"] };
  const press = { ...inspect, press: "Add" };
  let state = "";
  try {
    buildCounter(bundle, app, folder);
    execFileSync("/usr/bin/open", ["-n", bundle]);
    state = await inFront("");

    expect(await ask("Deny")).toBe(false);
    await expect(desktop.control(press)).rejects.toThrow("No matching desktop approval");

    expect(await ask("Allow once")).toBe(true);
    expect(JSON.parse(await desktop.control(inspect))).toEqual(["Add"]);
    expect(file("events")).toBe("");

    expect(await ask("Allow once")).toBe(true);
    expect(await desktop.control(press)).toBe("pressed");
    await vi.waitFor(() => expect(file("events")).toBe("Add\n"));

    // Same process, title and buttons, but not the window the person looked at.
    expect(await ask("Allow once")).toBe(true);
    writeFileSync(join(folder, "replace"), "");
    const replaced = await inFront(state);
    expect(replaced.split(":")[0]).toBe(state.split(":")[0]);
    state = replaced;
    await expect(desktop.control(press)).rejects.toMatchObject({ stderr: expect.stringContaining("changed window") });
    expect(file("events")).toBe("Add\n");

    // A fresh approval covers the new window.
    expect(await ask("Allow once")).toBe(true);
    expect(await desktop.control(press)).toBe("pressed");
    await vi.waitFor(() => expect(file("events")).toBe("Add\nAdd\n"));
  } finally {
    const pid = Number(state.split(":")[0]);
    if (pid) process.kill(pid);
    rmSync(bundle, { recursive: true, force: true });
    rmSync(folder, { recursive: true, force: true });
  }
}, 180_000);
