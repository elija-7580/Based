// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { afterEach, describe, expect, it, vi } from "vitest";
import { executeTool, type ToolHost } from "@based/brain";
import { InteractiveBrowsers } from "../src/interactive-browser.js";
import * as net from "../src/interactive-browser-network.js";

const origin = "https://demo.example.com";
const env = { BASED_BROWSER_ORIGINS: origin };
const browsers = new InteractiveBrowsers();
afterEach(async () => {
  await browsers.close();
  vi.restoreAllMocks();
});

describe("Interactive browser", () => {
  it("requires a run and an exact local allowlist, rejects invalid configuration as a whole", async () => {
    expect(browsers.host(undefined, env)).toBeUndefined();
    expect(browsers.host("r", {})).toBeUndefined();
    for (const bad of ["*", "*.example.com", "https://*.example.com", "http://example.com", "file:///etc/passwd",
      "https://u:p@example.com", "https://localhost", "https://host.local", "https://[::1]", "https://0177.0.0.1",
      "https://10.0.0.1", "https://x.ts.net", origin + "/foo", origin + "?foo", origin + ":8443", origin + "#foo"]) {
      expect(browsers.host("r", { BASED_BROWSER_ORIGINS: origin + "," + bad }), bad).toBeUndefined();
    }
    const host = browsers.host("r", env)!;
    for (const url of ["https://demo.example.com.attacker.net", "https://attacker.net@" + new URL(origin).hostname, "data:text/html,hello", "javascript:alert()", "https://127.0.0.1"]) {
      expect((await host.call("browser_open", { url })).isError).toBe(true);
    }
    expect((await host.call("browser_open", { url: origin, extra: true })).isError).toBe(true);
    expect((await host.call("browser_open", { url: origin }, AbortSignal.abort())).isError).toBe(true);
    expect((await host.call("browser_click", { selector: "body" })).isError).toBe(true);
    expect((await host.call("browser_snapshot", {})).isError).toBe(true);
  });

  it("revokes existing hosts when device grants or origin settings change", async () => {
    const config = { ...env };
    let granted = true;
    const host = browsers.host("r", config, () => granted)!;
    config.BASED_BROWSER_ORIGINS = "https://changed.example.com";
    expect((await host.call("browser_open", { url: origin })).text).toContain("allowed HTTPS");
    expect((await host.call("browser_open", { url: config.BASED_BROWSER_ORIGINS })).text).toContain("allowed HTTPS");
    config.BASED_BROWSER_ORIGINS = origin;
    granted = false;
    expect(browsers.host("r", config, () => granted)).toBeUndefined();
    expect((await host.call("browser_open", { url: origin })).isError).toBe(true);
  });

  it("blocks private and non-routable addresses even from DNS", () => {
    for (const ip of ["10.0.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "100.64.20.10", "0.0.0.0",
      "198.18.0.1", "192.0.2.1", "198.51.100.1", "203.0.113.1", "::ffff:10.0.0.1", "fc00::1", "255.255.255.255"]) {
      expect(net.publicBrowserAddress(ip), ip).toBe(false);
    }
    expect(net.publicBrowserAddress("93.184.216.34")).toBe(true);
  });

  it("never executes browser actions without one-shot approval, even with an allow rule", async () => {
    const host = browsers.host("r", env)!;
    const call = vi.spyOn(host, "call");
    const approve = vi.fn(async () => false);
    for (const name of ["browser_open", "browser_click", "browser_fill", "browser_select", "browser_snapshot"]) {
      const out = await executeTool(host, { id: name, name, arguments: { url: origin } },
        { mode: "free", rules: () => "allow", approve }, new AbortController().signal, () => {});
      expect(out.isError).toBe(true);
    }
    expect(approve).toHaveBeenCalledTimes(5);
    expect(call).not.toHaveBeenCalled();
  });

  // Browser integration uses real Chromium but never contacts the site or an external service.
  it.runIf(process.env.BASED_BROWSER_TEST_EXECUTABLE)("resumes across approvals and binds actions to one page, control, label and run", async () => {
    const fetch = vi.spyOn(net, "browserFetch").mockImplementation(async (url, _signal, form) => ({
      status: 200, headers: { "content-type": "text/html" },
      body: Buffer.from(url.pathname === "/save" ? "<p>" + form?.body.toString() + "</p>" : `
        <form method="post" action="/save">
          <label>Name<input name="name"></label>
          <select name="colour" aria-label="Colour"><option value="a">Red</option><option value="b">Blue</option></select>
          <button>Save</button>
        </form>
        <input type="password" placeholder="Secret"><input type="file"><a href="https://other.com">Other</a>
        <script>fetch("https://other.com").catch(()=>{});fetch("/unexpected", {method:"POST"}).catch(()=>{})</script>
      `),
    }));
    const config = { ...env, BASED_BROWSER_EXECUTABLE: process.env.BASED_BROWSER_TEST_EXECUTABLE };
    const host = () => browsers.host("one", config)!;
    const run = async (...args: Parameters<ToolHost["call"]>) => {
      const result = await host().call(...args);
      expect(result.isError, result.text).toBe(false);
      return JSON.parse(result.text) as { url: string; text: string; controls: { ref: string; label: string }[] };
    };
    const page = await run("browser_open", { url: origin });
    expect(page.controls.map(c => c.label)).toEqual(["Name", "Colour", "Save"]);
    expect((await browsers.host("two", config)!.call("browser_snapshot", {})).isError).toBe(true);
    const first = { ref: page.controls[0]!.ref, label: "Name", url: page.url, value: "Ada" };
    expect((await host().call("browser_fill", { ...first, label: "Different" })).isError).toBe(true);
    expect((await host().call("browser_fill", { ...first, url: page.url + "other" })).isError).toBe(true);
    const filled = await run("browser_fill", first);
    expect((await host().call("browser_fill", first)).isError).toBe(true);
    const selected = await run("browser_select", { url: filled.url, ref: filled.controls[1]!.ref, label: "Colour", value: "b" });
    const sent = await run("browser_click", { url: selected.url, ref: selected.controls[2]!.ref, label: "Save", postURL: origin + "/save" });
    expect(sent.text).toContain("name=Ada&colour=b");
    expect(fetch.mock.calls.map(([url]) => url.href)).toEqual([origin + "/", origin + "/save"]);
    expect((await host().call("browser_close", {})).isError).toBe(false);
    expect((await host().call("browser_snapshot", {})).isError).toBe(true);
    const next = await run("browser_open", { url: origin });
    const denied = await host().call("browser_click", { url: next.url, ref: next.controls[2]!.ref, label: "Save", postURL: origin + "/elsewhere" });
    expect(denied.isError).toBe(true);
    expect(fetch.mock.calls.map(([url]) => url.href)).toEqual([origin + "/", origin + "/save", origin + "/"]);
  }, 30_000);
});
