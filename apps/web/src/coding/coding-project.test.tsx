// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CodingScreen } from "./CodingScreen.js";

const connection = { url: "http://127.0.0.1:1234", token: "test" };
const projectFolder = "/Users/example/Based Projects";
const state = { agents: [{ id: "codex", name: "Codex" }], sessions: [], events: [], items: [], inbox: [] };
const fetch = vi.fn<(url: string) => Promise<Response>>();
const model = {
  client: { opts: { ...connection, fetch } }, watch: () => () => undefined, create: vi.fn(),
  getState: () => state, subscribe: () => () => {},
};
vi.mock("./connection.js", () => ({
  useCodingConnection: () => ({ connection }),
  codingModelFor: () => model,
}));

let host: HTMLElement;
let root: Root;
const folder = () => host.querySelector<HTMLInputElement>('[aria-label="New session"] input[type="text"], [aria-label="New session"] input[placeholder]')!;
function choose(value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(folder(), value);
  folder().dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("offers the desktop project folder and uses it for the first session without typing", async () => {
  fetch.mockImplementation(async url => Response.json(url.endsWith("/accounts") ? { accounts: [], projectFolder } : []));
  await act(async () => root.render(<CodingScreen />));
  expect(folder().value).toBe(projectFolder);
  const start = host.querySelector<HTMLButtonElement>('[data-testid="coding-start"]')!;
  await act(async () => start.click());
  expect(model.create).toHaveBeenCalledWith({ agent: "codex", cwd: projectFolder });
  await act(async () => choose(""));
  expect(folder().value).toBe("");
  expect(start.disabled).toBe(true);
});

it("keeps a manually selected subfolder if the local server responds later", async () => {
  let ready!: (response: Response) => void;
  const settings = new Promise<Response>(resolve => { ready = resolve; });
  fetch.mockImplementation(async url => url.endsWith("/accounts") ? settings : Response.json([]));
  await act(async () => root.render(<CodingScreen />));
  expect(folder().value).toBe("");
  await act(async () => choose(projectFolder + "/Example"));
  await act(async () => ready(Response.json({ accounts: [], projectFolder })));
  expect(folder().value).toBe(projectFolder + "/Example");
});

it("displays a short home path and sends the full local folder, including subfolders", async () => {
  const projectFolderLabel = "~/Based Projects";
  fetch.mockImplementation(async url => Response.json(url.endsWith("/accounts") ? { accounts: [], projectFolder, projectFolderLabel } : []));
  await act(async () => root.render(<CodingScreen />));
  expect(folder().value).toBe(projectFolderLabel);
  const start = host.querySelector<HTMLButtonElement>('[data-testid="coding-start"]')!;
  await act(async () => start.click());
  expect(model.create).toHaveBeenLastCalledWith({ agent: "codex", cwd: projectFolder });
  await act(async () => choose(projectFolderLabel + "/Example"));
  await act(async () => start.click());
  expect(model.create).toHaveBeenLastCalledWith({ agent: "codex", cwd: projectFolder + "/Example" });
  await act(async () => choose("/work/another"));
  await act(async () => start.click());
  expect(model.create).toHaveBeenLastCalledWith({ agent: "codex", cwd: "/work/another" });
});
