// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it, vi } from "vitest";
import { localDesktop } from "../src/desktop-control-native.js";

// Runs the shipped adapter with its real prompt against a disposable counter app. It clicks in the signed-in
// session, so it belongs on a throwaway runner (.github/workflows/desktop-control.yml), never on someone's Mac.
const enabled = process.platform === "darwin" && process.env.BASED_DESKTOP_SESSION_TEST === "1";

const counterSource = String.raw`
import AppKit

final class Counter: NSObject, NSApplicationDelegate {
  let folder = URL(fileURLWithPath: Bundle.main.object(forInfoDictionaryKey: "BasedTestFolder") as! String)
  var window: NSWindow!
  var reported = false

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

// Presses one button of Based's own prompt, like the person at the computer would.
const answerPrompt = String.raw`
function run(argv) {
  var system = Application("System Events");
  for (var i = 0; i < 100; i++) {
    var prompts = system.applicationProcesses.whose({ name: "osascript" })();
    for (var p = 0; p < prompts.length; p++) {
      var windows = prompts[p].windows();
      for (var w = 0; w < windows.length; w++) {
        if (windows[w].name() !== "Based · Desktop access") continue;
        windows[w].buttons.byName(argv[0]).click();
        return "clicked";
      }
    }
    delay(0.1);
  }
  throw Error("no prompt");
}
`;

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

it.skipIf(!enabled)("a local approval ends with the window it was given for", async () => {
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
  const ask = async (button: "Allow once" | "Deny"): Promise<boolean> => {
    const [allowed] = await Promise.all([
      desktop.confirm("Press Add in the test counter?", undefined, app),
      promisify(execFile)("/usr/bin/osascript", ["-l", "JavaScript", "-e", answerPrompt, button], { timeout: 20_000 }),
    ]);
    return allowed;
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
